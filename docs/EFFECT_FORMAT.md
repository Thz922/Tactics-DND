# EFFECT_FORMAT.md — Effect、触发器、持续时间与区域

| 项 | 值 |
|---|---|
| 状态 | **设计稿**：Effect、触发器、持续时间、目标/区域、叠加、EffectInstance；运行时代码尚未实现 |
| 范围 | **宿主无关**的 Effect 规范；物品、放置物件、地图、法术、单位都可挂载 |
| 不在本文件 | 物品 traits/装备槽（见 [OBJECT_FORMAT.md](OBJECT_FORMAT.md)）；Trigger/Probe 语法（见 [TRIGGER_PROBE.md](TRIGGER_PROBE.md)）；AST op（见 [DATA_FORMAT.md](DATA_FORMAT.md)）；地图 placement（见 [MAP_FORMAT.md](MAP_FORMAT.md)）；回合时序（见 [GAME_LOOP.md](GAME_LOOP.md)） |
| 内容 schema | `schemaVersion: 2`（当前）；实现时按 DATA_FORMAT 升版 |
| 运行时现状 | `EffectInstance` 仅有 `id/effectId/sourceId/modifiers`；触发器、持续时间、目标/区域为**计划字段** |

本文定义“**在某个时机发生什么**”。Effect 不绑定物品：物品的 `effects[]`、放置物件的 `interactions`、地图触发器、法术与单位特性都使用同一套 Effect/Trigger/Probe 语义。

---

## 1. Effect 在模型中的位置

[OBJECT_FORMAT.md](OBJECT_FORMAT.md) §1.2 的三层模型：

| 层 | 回答的问题 | 生命周期 | 例子 |
|---|---|---|---|
| **Trait** | 这件东西“是什么” | 装备/放置时激活 | 长剑 1d8、链甲 AC16、盾牌 +2 |
| **Modifier** | 恒定改变哪个数值 | 装备/生效期间 | 防护戒指 +1 AC |
| **Effect** | 在什么时机发生什么 | 触发器 + 持续时间 | 命中 +1d6 火焰、使用后治疗、3 回合后消失 |

Effect 的宿主：

| 宿主 | 挂载位置 | 文档 |
|---|---|---|
| 物品 | `item.effects[]` | [OBJECT_FORMAT.md](OBJECT_FORMAT.md) §10 |
| 放置物件 | `object.interactions[].effectId` / 物件效果 | [MAP_FORMAT.md](MAP_FORMAT.md) §7 |
| 地图 | 区域触发器 / `triggerId` | [MAP_FORMAT.md](MAP_FORMAT.md) §8 |
| 法术/单位 | `effectId` 引用 | [DATA_FORMAT.md](DATA_FORMAT.md) §6 |

约束：

- **Effect 是宿主无关的**：不要为物品写一套独立的 Effect 解释器；item/object/map 共用同一套 Effect/Trigger/Probe。
- 触发器只决定“何时”；Effect 只决定“做什么”；两者不互相嵌套执行。
- `EffectInstance` 是通用运行时实例；物品/物件/地图只提供 `source` 与目标上下文。

---

## 2. Effect 结构

```json
{
  "id": "flaming-on-hit",
  "name": "Flaming",
  "trigger": "onHit",
  "target": "target",
  "priority": 0,
  "condition": null,
  "actions": [
    {
      "op": "damage",
      "target": { "ref": "$target" },
      "dice": "1d6",
      "damageType": "fire"
    }
  ],
  "duration": { "kind": "instant" },
  "stacking": { "mode": "ignore", "key": null, "maxStacks": 1 },
  "uses": null
}
```

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `id` | 字符串 | 是 | 宿主内唯一；或引用可复用 Effect 时写完整 id |
| `name` | 字符串 | 否 | 展示名 |
| `trigger` | 枚举 | 是 | 见 §3 |
| `target` | 枚举 | 是 | 见 §5 |
| `area` | 对象 \| null | `target: "area"` 时必填 | 区域目标；见 §5 |
| `priority` | 整数 | 否 | 同事件内排序；默认 0，降序 |
| `condition` | AST 条件 \| null | 否 | 复用 `DATA_FORMAT.md` §7.2；为 null 表示总是触发 |
| `actions` | AST op 数组 | 是 | 复用 `DATA_FORMAT.md` §7.3 |
| `duration` | 对象 | 是 | 见 §4；`instant` 表示立即结算、不建实例 |
| `stacking` | 对象 | 否 | 见 §6 |
| `uses` | 对象 \| null | 否 | Effect 级 `{ max, recharge }`；见 §8；物品级 uses 在 OBJECT_FORMAT §10.2 |
| `consume` | 对象 | 否 | `{ resource: "reaction" }` 等，走 `prompt` 的 consume 语义 |

---

## 3. Trigger 语义

> 本节的 `trigger` 枚举是 **Effect 侧的语义标签**；真正的触发条件、AND/OR 组合、变量与事件监听（Probe）见 [TRIGGER_PROBE.md](TRIGGER_PROBE.md)。标签到事件 kind 的映射见 TRIGGER_PROBE §6.1。

| `trigger` | 时机 | 典型用途 |
|---|---|---|
| `passive` | 宿主生效期间持续 | 非数值的持续行为；**数值加值优先用 Modifier** |
| `onEquip` | 物品装备完成后 | 绑定、唤醒、获得临时资源 |
| `onUnequip` | 物品卸下前 | 解除绑定、移除持续效果 |
| `onUse` | 主动使用物品/物件 | 药水、卷轴、法杖、杠杆 |
| `onHit` | 宿主命中目标后 | 火焰剑、毒刃 |
| `onHitBy` | 宿主被命中后 | 护甲反伤、护盾格挡 |
| `onTurnStart` | 宿主回合开始 | 持续治疗、资源回复 |
| `onTurnEnd` | 宿主回合结束 | 持续伤害、倒计时 |
| `onRoundStart` | 新一轮开始 | 全局光环 |
| `onRoundEnd` | 本轮结束 | 回合数计时 |
| `onDamageTaken` | 宿主受到伤害后 | 减伤、反击 |
| `onOpen` / `onDestroyed` | 物件被打开/摧毁 | 门、宝箱、可破坏物（见 MAP_FORMAT §7.1） |

触发顺序（与 `DATA_FORMAT.md` §7.6 一致）：`priority` 降序 → trigger id 字典序 → effects 数组顺序。所有随机走引擎 `rng`。

- 物品/物件/地图可以使用同一套 trigger 标签；实际订阅由 `Trigger.events` 表达。
- `onEquip`/`onUnequip` 是物品侧语义；物件/地图用 `onOpen`/`onUse`/`AreaEntered` 等事件。
- 触发器不匹配时叶子为 false；不要用 `not` 包裹不同事件的叶子（见 TRIGGER_PROBE §3.2）。

---

## 4. 持续时间

| `duration.kind` | 含义 | 到期/移除 |
|---|---|---|
| `instant` | 立即结算，不创建实例 | 结算后即结束 |
| `whileEquipped` | 装备期间持续 | 卸下时移除 |
| `whileAttuned` | 同调期间持续 | 取消同调或卸下时移除 |
| `rounds` | 持续 N 轮 | 每轮结束递减，归零移除 |
| `turns` | 持续 N 回合 | 对应单位回合结束递减，归零移除 |
| `untilRest` | 直到短休/长休 | 休息时移除 |
| `permanent` | 直到显式移除 | 只有显式 remove 才移除 |

```json
{ "kind": "rounds", "value": 3 }
```

- 「若干回合后自行消失」= `{ "kind": "rounds", "value": N }`。
- `instant` 效果不产生 `EffectInstance`；其他持续时间产生实例，实例 id 由 `GameState.effectSeq` 分配（计划中）。
- 到期应产出 `EffectExpired` 事件（计划中）；当前事件集没有该事件。
- `whileEquipped`/`whileAttuned` 主要面向物品；物件/地图的持久效果可用 `permanent` 或显式 remove。

---

## 5. 目标与区域

| `target` | 含义 |
|---|---|
| `self` | Effect 的来源：物品为持有者；物件为交互者/拥有者；法术为施法者；地图级为 `null` |
| `wearer` | `self` 的物品别名（兼容旧内容） |
| `target` | 触发动作的目标（攻击目标、被治疗者等） |
| `attacker` | 触发 `onHitBy`/`onDamageTaken` 的攻击者 |
| `source` | 效果来源 |
| `area` | 区域目标；**必须提供 `area` 字段**；见 §5.1–§5.15 |
| `allies` | 来源阵营的友方 |
| `enemies` | 来源阵营的敌方 |

AST 内的 `{ "ref": "$self" }` / `$target` / `$source` 与上表配合；物品的 `$self` 指持有者（见 `DATA_FORMAT.md` §7.1）。`target: "area"` 时 `$target` 不再表示“区域内的单位”；区域动作使用 `$area` / `$unit`（见 §5.9–§5.10）。

---

### 5.1 两种区域与挂载规则

- **放置区域**：`MAP_FORMAT.md` §8.1 的 `rect` / `circle`，使用绝对地图坐标；地图触发器与持久地形使用。
- **效果区域**：本节 `point` / `sphere` / `cube` / `cone`，相对 POI；由 Effect 在运行时解析。
- 二者共享“格中心 POI + 格足迹”约定；`point` ≡ 1×1 `rect`。
- `Effect.target === "area"` ⇔ `Effect.area` 必须存在；其他 target 时 `area` 禁止出现；action 级不允许 `area`。
- `Effect.condition` 在区域解析前求值，**不得引用 `$area`**；条件里可用 `inArea` Probe（见 `TRIGGER_PROBE.md` §4、§5.5）。
- 区域只属于 Effect；`spell` / `trigger` 需要区域时，通过其 Effect 表达。

### 5.2 `AreaSpec`

```ts
type AreaShape = "point" | "sphere" | "cube" | "cone";
type Affects = "all" | "allies" | "enemies";
type Metric = "euclidean" | "chebyshev";
type CubeDirection = "N" | "E" | "S" | "W" | "aimed";
type ConeAxis = number | "aimed" | "towardTarget";

type AreaOrigin =
  | { kind: "unit"; unit: { ref: string } }
  | { kind: "cell"; cell: { x: number; y: number; z?: number } }
  | { kind: "selected"; selected: { ref: string } };

type AreaSpec = {
  shape: AreaShape;
  origin: AreaOrigin;
  affects: Affects;
  rangeFt?: number;              // 仅 origin.kind === "selected"：必填
  movesWith?: "none" | "unit";   // 持久区域；unit 要求 origin.kind === "unit"
  radiusFt?: number;             // sphere
  metric?: Metric;               // sphere
  sizeFt?: number;               // cube
  lengthFt?: number;             // cone
  direction?: CubeDirection;     // cube
  axisDeg?: ConeAxis;            // cone
  spreadDeg?: number;            // cone
  includeOrigin?: boolean;       // cone
};
```

| 字段 | 必填 | 适用 | 说明 |
|---|---|---|---|
| `shape` | 是 | 全部 | 判别字段 |
| `origin` | 是 | 全部 | POI 来源；见 §5.3 |
| `affects` | 是 | 全部 | `all` / `allies` / `enemies`；不设默认，避免误伤 |
| `radiusFt` | sphere | sphere | 正整数、5 的倍数、5–150 |
| `sizeFt` | cube | cube | 正整数、5 的倍数、5–100 |
| `lengthFt` | cone | cone | 正整数、5 的倍数、5–150 |
| `direction` | cube | cube | `N/E/S/W` 或 `aimed`；`aimed` 时命令必须给四正向 |
| `axisDeg` | cone | cone | 0–359 整数（1° 步长）或 `aimed`/`towardTarget`；0°=北，顺时针 |
| `spreadDeg` | cone | cone | 1–180 整数；锥体总散射角；判定用 `spreadDeg/2` |
| `metric` | 否 | 仅 sphere | 默认 `euclidean` |
| `includeOrigin` | 否 | 仅 cone | 默认 `false`；point/sphere 固定包含，cube 固定不包含 |
| `rangeFt` | origin.selected 必填 | 仅 origin.selected | 0–300、5 的倍数；从 `$self` 到 POI |
| `movesWith` | 否 | 全部；持久区域 | `none`（默认）/`unit`；`unit` 要求 `origin.kind === "unit"` |

字段互斥：

- `point` 不接受 `radiusFt/sizeFt/lengthFt/direction/axisDeg/spreadDeg/metric/includeOrigin`。
- `sphere` 不接受 `sizeFt/lengthFt/direction/axisDeg/spreadDeg/includeOrigin`。
- `cube` 不接受 `radiusFt/lengthFt/metric/includeOrigin/axisDeg/spreadDeg`；`direction` 只接受 `N/E/S/W` 或 `aimed`。
- `cone` 不接受 `radiusFt/sizeFt/metric/direction`；`axisDeg`/`spreadDeg` 必填。
- `rangeFt` 只允许 `origin.kind === "selected"`；其他 origin 出现即拒绝。

### 5.3 坐标模型与 POI

| `origin.kind` | 必填字段 | POI 解析 | 说明 |
|---|---|---|---|
| `unit` | `unit: {ref}` | 该单位当前 `position` 格中心 | 只允许 `$self/$target/$source/$event.*/$args.*`；禁止内容直接写运行时实例 id |
| `cell` | `cell: {x,y,z?}` | 固定格中心 | 加载期检查地图边界；`z` 缺省为来源层或第 1 层 |
| `selected` | `selected: {ref}` | 运行时参数解析出的 Cell `{x,y,z}` | 必须带 `rangeFt`；与 `$self` 同层且在射程内 |

- 所有 POI 都是**格中心**；格 `(x,y)` 中心在格坐标 `(x+0.5, y+0.5)`。
- `unit` 当前以单位 `position` 格为 POI；大体型多格中心随多格占位一并实现。
- 区域只作用于 POI 所在层；跨层区域本轮不支持。
- `selected` 的 `rangeFt` 用 `engine/core/grid.distanceFt`（Chebyshev，对角 5 尺）从 `$self.position` 到 POI 格。
- `$self` 为 null 时 `selected` 非法；运行期产出 `EffectSkipped`。
- `$args.point` 约定为 Cell `{x,y,z}`；内容也可以把 `selected` 指向 `$event.*` 中的 Cell。

### 5.4 方向：cube `direction` 与 cone `axisDeg`/`spreadDeg`

- `point` / `sphere` 禁止方向字段。
- `cube` 必须有 `direction`，取值为 `N/E/S/W` 或 `aimed`；`aimed` 时施放命令必须给出四正向之一。
- `cone` 必须有 `axisDeg`（0–359 整数，1° 步长）与 `spreadDeg`（1–180 整数）；`axisDeg` 也可写 `aimed`/`towardTarget`。
- 角度约定：**0° = 北（-y），90° = 东（+x），180° = 南（+y），270° = 西（-x），顺时针**；单位轴向量 `a = (sin θ, -cos θ)`（格坐标 x 向东、y 向南）。
- `towardTarget`：由 POI 格中心指向触发目标格中心求方位角 `atan2(dx, -dy)`，归一到 0–359 并四舍五入到 1°；无触发目标或与 POI 同格 → `EffectSkipped`。不要求八向对齐。
- `aimed`：施放命令必须提供 `axisDeg`（cone）或 `direction`（cube）；若 `origin.kind === "selected"`，还必须提供 origin。
- `spreadDeg` 是**总散射角**；足迹判定用半角 `spreadDeg/2`；`180` 表示半平面。
- `spreadDeg` 以 1° 为粒度；5E 的 53.13° 取 53°。

### 5.5 `point`

- 足迹 = `{ (ox,oy) }`，1 格。
- 等价于 1×1 `rect`；与 `MAP_FORMAT.md` 的单点触发器语义一致。
- origin 格固定包含；`includeOrigin` 不可写。

### 5.6 `sphere`

- `r = radiusFt / 5`；包围盒 `[ox-r, ox+r] × [oy-r, oy+r]`。
- 对每格中心：
  - `euclidean`：`(dx*5)² + (dy*5)² <= radiusFt²`（等价于 `dx²+dy² <= r²`）
  - `chebyshev`：`max(|dx|,|dy|)*5 <= radiusFt`
- 中心格包含；默认 `euclidean`。
- 参考格数：20 尺半径 = 49 格；15 尺半径 = 29 格。
- `rangeFt` 只限制 POI，不裁剪球体；球可以超出射程。

### 5.7 `cube`

- 方向限定四正向；`n = sizeFt / 5`。
- 前向 `f`、右向 `r`：

| direction | f | r |
|---|---|---|
| N | (0,-1) | (1,0) |
| E | (1,0) | (0,1) |
| S | (0,1) | (-1,0) |
| W | (-1,0) | (0,-1) |

- 对 `i = 1..n`，`j = -floor((n-1)/2) .. +floor(n/2)`：
  - 格 = `origin + i*f + j*r`。
- origin 格不在内（5E：POI 在立方体近面的中心，立方体从该面之外开始）。
- 偶数边长向 `r` 正方向偏一格（确定性）；15 尺 = 3×3 = 9 格。
- 越界格跳过；origin 越界 → `AREA_OUT_OF_BOUNDS`。

### 5.8 `cone`（任意角度轴线 + 可调散射角）

- `lengthFt` 为轴线长度；`axisDeg` 为轴线方位角（0–359，1° 步长）；`spreadDeg` 为总散射角（1–180）。
- 角度约定：0° = 北（-y），90° = 东（+x），180° = 南（+y），270° = 西（-x），顺时针；单位轴向量 `a = (sin θ, -cos θ)`（格坐标 x 向东、y 向南）。
- 半角 `φ = spreadDeg / 2`；包围盒 `[ox - L, ox + L] × [oy - L, oy + L]`，`L = ceil(lengthFt / 5)`。
- 对每个格中心 `c = (cx, cy)`：
  - `v = (cx - ox, cy - oy)`；`v² = vx² + vy²`（格²）。
  - `v = 0` 是 origin 格：默认排除；`includeOrigin: true` 时直接加入。
  - 距离：`25 * v² <= lengthFt²`（等价于欧氏距离 ≤ `lengthFt`，不用 `sqrt`）。
  - 夹角：令 `d = dot(v, a)`；要求 `d >= 0` 且 `d² >= v² * cos²(φ) - ε`（等价于夹角 ≤ φ；`cos²` 由 0.5° 步长查表得到）。
  - 边界包含：距离与夹角都用 `<=`；ε 取 1e-9（定点实现可改为 0 容差 + 查表）。
- 足迹是**连续扇形的格中心采样**，不是固定的 1/2/3 环模板；格数随 `axisDeg`/`spreadDeg`/`lengthFt` 变化。
- `spreadDeg = 180` 表示半平面；`spreadDeg` 越小越窄。
- `axisDeg = "aimed"` 时由施放命令给出 0–359 的整数；`"towardTarget"` 时由 POI→目标方位角确定（四舍五入到 1°）；无目标或同格 → `EffectSkipped`。
- 越界格跳过；结果为空 → `AREA_EMPTY`，运行期 `EffectSkipped`。
- 5E 的约 53° 锥用 `spreadDeg: 53` 近似；需要更宽/更窄的锥由内容自定。

> 说明：cube 仍是四向方块模板；cone 改为欧氏距离 + 夹角约束，二者不共享方向枚举。sphere 与 cone 都用格中心欧氏距离，但 cone 多一个夹角约束。预览与引擎必须共用同一个纯函数 `resolveAreaCells`。

### 5.9 单位选择与 `$area`

1. 候选：`state.units` 中 `status === "active"` 且 `tier !== "worldObject"` 的单位（本轮区域只作用于生物）。
2. 占据格：本轮用 `position` 单格；大体型多格足迹推迟。
3. 任一占据格 ∈ 足迹 → 命中；按 unit id 去重。
4. `affects`：
   - `all`：所有 active 生物；
   - `allies` / `enemies`：与来源单位 `$self` 的 `faction` 比较（与 `engine/core/identity.ts` 的 `isHostile` 语义一致：不同 faction 即敌对）；来源 = 效果来源单位（物品为穿戴者，法术为施法者，物件为拥有者/交互者）。
   - `$self` 为 null 时 `allies`/`enemies` 运行期 `EffectSkipped`。
5. 按 unit id 字典序升序；最多 64 个，超出 `EffectSkipped`（`AREA_UNIT_LIMIT`），不截断、不部分执行。

`$area` 在 `target: "area"` 的 Effect 的 **actions 执行期间**可见；不得出现在 `condition` 中。

```ts
type Cell = { x: number; y: number; z: number };

type AreaContext = {
  origin: Cell;
  cells: Cell[];                    // y 再 x 升序
  units: string[];                  // unit id 升序
  shape: "point" | "sphere" | "cube" | "cone";
  count: number;                    // units.length
  effectInstanceId: string | null;  // 瞬时为 null
  direction: "N" | "E" | "S" | "W" | null; // cube
  axisDeg: number | null;           // cone
  spreadDeg: number | null;         // cone
};
```

- `$area` 是只读快照；区域解析无随机、无 I/O。
- `$target` 保持原义（触发上下文的主要目标）；`onUse` 区域效果通常为 `null`。区域动作必须用 `$area` / `$unit`，不要依赖 `$target` 表示区域内单位。
- 若 action 杀死单位，`$area.units` 仍是解析时的快照；各 op 按自身规则跳过非 active 目标。
- `$area` 的字段在 `DATA_FORMAT.md` §7.1 登记；`inArea` Probe 见 §5.12。

### 5.10 `forEach`

```json
{
  "op": "forEach",
  "over": { "ref": "$area.units" },
  "as": "unit",
  "max": 64,
  "actions": [
    {
      "op": "damage",
      "target": { "ref": "$unit" },
      "dice": "8d6",
      "damageType": "fire"
    }
  ]
}
```

| 字段 | 必填 | 说明 |
|---|---|---|
| `over` | 是 | 本轮只允许 `{ "ref": "$area.units" }` |
| `as` | 是 | 裸名，`^[a-z][a-z0-9_]*$`；禁止 `self/target/source/event/args/area`；循环内用 `$<name>` 引用 |
| `max` | 是 | 1..64；必须显式写 |
| `actions` | 是 | 每轮执行的动作列表 |

- 按 `over` 顺序执行；`$area.units` 已排序，因此完全确定。
- 允许嵌套 `forEach`，但嵌套深度计入 AST 深度 ≤ 8，且 `as` 不得重复。
- 不采用隐式逐单位执行：area Effect 的 actions 只执行一次；未写 `forEach` 时不会自动命中任何单位。
- 不采用“集合目标 op”：`damage/heal/applyCondition` 等仍只接受单个 unit/cell 目标。

### 5.11 持久区域与 `EffectInstance.area`

```ts
type AreaAnchor =
  | { kind: "fixed"; cell: Cell }
  | { kind: "unit"; unitId: string };

type AreaSnapshot = {
  shape: "point" | "sphere" | "cube" | "cone";
  direction: "N" | "E" | "S" | "W" | null;   // cube
  axisDeg: number | null;                     // cone
  spreadDeg: number | null;                   // cone
  radiusFt: number | null;
  sizeFt: number | null;
  lengthFt: number | null;
  metric: "euclidean" | "chebyshev" | null;
  includeOrigin: boolean;
  affects: "all" | "allies" | "enemies";
};

type EffectArea = { anchor: AreaAnchor; spec: AreaSnapshot };
```

- `duration.kind === "instant"`：解析、结算、丢弃；不建实例、不进状态；`$area.effectInstanceId = null`。
- 其他 duration：`EffectInstance.area = EffectArea`。
- `movesWith: "none"`（默认）：施放时把 `unit`/`selected` origin 解析为固定格，存 `{ kind: "fixed", cell }`。
- `movesWith: "unit"`：存 `{ kind: "unit", unitId }`，每次求值按该单位当前位置重算（光环）；单位死亡/移除时移除该效果实例。
- `direction`/`axisDeg`/`spreadDeg`/尺寸/`metric`/`includeOrigin`/`affects` 在实例创建时冻结为 `AreaSnapshot`，状态自足。
- `cells`/`units`/`count` 是派生值，**不进状态哈希**；只存 `anchor` + `spec`。
- 把 cells/units 存入状态会与 HANDOFF §8 的“派生值不进权威状态”冲突，并造成哈希抖动。

### 5.12 与地图触发器、`inArea`、`AreaEntered/Left` 的关系

- 放置区域（`rect`/`circle`）与效果区域共用“格中心 POI + 格足迹”约定；地图触发的 `rect`/`circle` 见 `MAP_FORMAT.md` §8.1。
- `engine.probe.inArea` 的 `area` 参数扩展为三类 `AreaQuery`：

```json
{ "kind": "placement", "placementId": "trigger.aura1" }
```

```json
{ "kind": "effectInstance", "id": "effect:12" }
```

```json
{
  "kind": "inline",
  "shape": "sphere",
  "origin": { "kind": "cell", "cell": { "x": 8, "y": 8, "z": 1 } },
  "radiusFt": 15,
  "metric": "euclidean"
}
```

- `placement` 对应地图触发器；`effectInstance` 对应持久效果区域；`inline` 是只含几何字段的即时区域。
- `inline` 禁止 `origin.kind === "selected"`、`rangeFt`、`affects`、`movesWith`；只保留 shape/origin/尺寸/direction(cube)/axisDeg+spreadDeg(cone)/metric/includeOrigin。
- Probe 只读、无随机；`inArea` 返回单位 `position` 是否落在 cells 中。
- `inArea` 与 Effect 区域共用 `resolveAreaCells`，避免两套几何。
- `AreaEntered`/`AreaLeft` 本轮只服务地图触发器；持久效果区域的进入/离开事件后续扩展（未来载荷含 `effectInstanceId`/`sourceUnitId`）。

### 5.13 校验、上限与错误码

加载期：

- `target === "area"` ⇔ `area` 存在；其他 target 时 `area` 必须缺省；action 级禁止 `area`。
- `shape` 枚举合法；未知 shape → `UNKNOWN_AREA_SHAPE`。
- `radiusFt` 5–150、`sizeFt` 5–100、`lengthFt` 5–150；均为正整数且为 5 的倍数。
- `origin` 必填；`kind` 枚举合法；`cell` 的 `x/y` 为非负整数；`z` 若存在必须是非负整数。
- `direction`：仅 cube；`N/E/S/W` 或 `aimed`；`aimed` 命令必须给四正向。
- `axisDeg`：仅 cone 必填；0–359 整数或 `aimed`/`towardTarget`。
- `spreadDeg`：仅 cone 必填；1–180 整数。
- `rangeFt`：0–300、5 的倍数；仅 `origin.kind === "selected"` 允许且必填。
- `metric` 仅 sphere；`includeOrigin` 仅 cone；`movesWith` 仅持久 duration，且 `unit` 要求 origin.kind `unit`。
- `affects` 必填且枚举合法。
- 区域格数 ≤ 4096；受影响单位 ≤ 64。
- POI 必须在图层内；足迹裁剪到图层；越界 POI → `AREA_OUT_OF_BOUNDS`。
- 区域单层；跨层 `z` 不支持。
- `$area` 只在 `target: "area"` 的 Effect 中可用；`forEach.over` 只接受列表引用且本轮只允许 `$area.units`。
- 未知字段拒绝；严格 JSON。

运行期：

- `origin.kind === "unit"` 时单位不存在/非 active → `EffectSkipped`。
- `origin.kind === "selected"` 时 `$args.point` 缺失、不是 Cell、与 `$self` 不同层、超出 `rangeFt` → `EffectSkipped`。
- `axisDeg === "towardTarget"` 且无触发目标/与 POI 同格 → `EffectSkipped`；方位角四舍五入到 1°。
- `axisDeg === "aimed"` 但命令未给 0–359 整数，或 cube `direction === "aimed"` 但命令未给四正向 → `EffectSkipped`。
- `affects` 为 `allies`/`enemies` 且 `$self` 为 null → `EffectSkipped`。
- 区域 cells 为空 → `AREA_EMPTY`，跳过。
- `units.length > 64` 或 `forEach.max` 不足 → `AREA_UNIT_LIMIT`，不截断、不部分执行。
- `movesWith: "unit"` 的单位死亡/移除 → 移除效果实例。
- 所有随机仍走引擎 `rng`；区域解析本身不使用随机。

错误码：复用 `MAP_FORMAT.md` §12.2 的 `AREA_INVALID`、`AREA_OUT_OF_BOUNDS`；新增并同步到 `DATA_FORMAT.md` §8.2：`UNKNOWN_AREA_SHAPE`、`AREA_SCOPE_INVALID`、`AREA_FIELD_CONFLICT`、`AREA_ORIGIN_INVALID`、`AREA_DIRECTION_INVALID`、`AREA_RANGE_INVALID`、`AREA_TOO_LARGE`、`AREA_UNIT_LIMIT`、`AREA_EMPTY`。

### 5.14 示例

> 示例中的 `damage` 是简化结算；真实火球/燃烧之手需要 `rollSave` 与半伤分支，`rollSave` 的完整字段随 `DATA_FORMAT.md` §7.3 后续冻结。示例只验证 `area` 结构；完整物品示例见 [OBJECT_FORMAT.md](OBJECT_FORMAT.md) §11.2/§11.6/§11.8。

`point`（1×1）：

```json
{
  "id": "psychic-sting",
  "trigger": "onUse",
  "target": "area",
  "area": {
    "shape": "point",
    "origin": { "kind": "unit", "unit": { "ref": "$target" } },
    "affects": "enemies"
  },
  "actions": [
    {
      "op": "forEach",
      "over": { "ref": "$area.units" },
      "as": "unit",
      "max": 1,
      "actions": [
        {
          "op": "damage",
          "target": { "ref": "$unit" },
          "dice": "1d8",
          "damageType": "psychic"
        }
      ]
    }
  ],
  "duration": { "kind": "instant" }
}
```

`sphere`（火球，20 尺）：

```json
{
  "id": "fireball-bead",
  "trigger": "onUse",
  "target": "area",
  "area": {
    "shape": "sphere",
    "origin": { "kind": "selected", "selected": { "ref": "$args.point" } },
    "affects": "all",
    "rangeFt": 60,
    "radiusFt": 20,
    "metric": "euclidean"
  },
  "actions": [
    {
      "op": "forEach",
      "over": { "ref": "$area.units" },
      "as": "unit",
      "max": 64,
      "actions": [
        {
          "op": "damage",
          "target": { "ref": "$unit" },
          "dice": "8d6",
          "damageType": "fire"
        }
      ]
    }
  ],
  "duration": { "kind": "instant" }
}
```

`cube`（雷鸣波，15 尺）：

```json
{
  "id": "thunderwave",
  "trigger": "onUse",
  "target": "area",
  "area": {
    "shape": "cube",
    "origin": { "kind": "unit", "unit": { "ref": "$self" } },
    "affects": "all",
    "sizeFt": 15,
    "direction": "aimed"
  },
  "actions": [
    {
      "op": "forEach",
      "over": { "ref": "$area.units" },
      "as": "unit",
      "max": 64,
      "actions": [
        {
          "op": "damage",
          "target": { "ref": "$unit" },
          "dice": "2d8",
          "damageType": "thunder"
        }
      ]
    }
  ],
  "duration": { "kind": "instant" }
}
```

`cone`（燃烧之手，15 尺；轴角任意、散射角 53°）：

```json
{
  "id": "burning-hands",
  "trigger": "onUse",
  "target": "area",
  "area": {
    "shape": "cone",
    "origin": { "kind": "unit", "unit": { "ref": "$self" } },
    "affects": "all",
    "lengthFt": 15,
    "axisDeg": "aimed",
    "spreadDeg": 53,
    "includeOrigin": false
  },
  "actions": [
    {
      "op": "forEach",
      "over": { "ref": "$area.units" },
      "as": "unit",
      "max": 64,
      "actions": [
        {
          "op": "damage",
          "target": { "ref": "$unit" },
          "dice": "3d6",
          "damageType": "fire"
        }
      ]
    }
  ],
  "duration": { "kind": "instant" }
}
```

### 5.15 推迟项

| 项 | 状态 | 说明 |
|---|---|---|
| `line` / `cylinder` / `emanation` | 推迟 | `shape` 判别字段可扩展 |
| 网格交点（corner）POI | 推迟 | 当前只支持格中心 |
| 3D 高度 / 跨层区域柱 | 推迟 | 本轮单层投影 |
| LOS / 掩护 / line of effect | 推迟 | 当前不建模，所有区域视为有 line of effect |
| 大型生物多格覆盖 | 推迟 | 本轮按 `position` 单格 |
| 物件（`WorldObjectCore`）区域伤害 | 推迟 | `affects` 本轮只作用于生物 |
| 效果区域 `AreaEntered`/`AreaLeft` | 推迟 | 本轮地图触发器先用 |
| 区域移动命令 | 推迟 | 持久区域可重算，但移动命令未定义 |
| 区域预览 UI | 推迟 | 引擎先实现 `resolveAreaCells` |

---

## 6. 叠加

```json
{
  "stacking": {
    "mode": "refresh",
    "key": "burning",
    "maxStacks": 1
  }
}
```

| `mode` | 行为 |
|---|---|
| `stack` | 新建实例，层数 +1；受 `maxStacks` 限制 |
| `refresh` | 若已有同 `key` 实例，重置持续时间；否则新建 |
| `ignore` | 若已有同 `key` 实例，不新建 |
| `replace` | 移除同 `key` 旧实例，新建 |

`key` 默认等于 effect id；不同物品/物件/地图的相同效果可以用同一个 key 合并。

---

## 7. 内联与引用

- **内联**：宿主的 `effects[]` 直接写完整定义，适合宿主专属行为。
- **引用**：宿主的 `effects[]` 写 `{ "effectId": "core.effect.flask_of_fire" }`，引用 `DATA_FORMAT.md` 的 `effect` 内容实体；可附带少量 `overrides`（如 `duration`、`uses`）。
- 物品/物件/地图都可以使用同一条 `effectId`；不要复制 Effect 定义。
- 校验：每个 effect 条目必须有 `effectId` 或 `actions` 之一，不能两者都为空；引用必须解析到 `kind: "effect"`。
- 物品的 `effects[]` 挂载说明见 [OBJECT_FORMAT.md](OBJECT_FORMAT.md) §10；物件的 `interactions`/`effectId` 见 [MAP_FORMAT.md](MAP_FORMAT.md) §7.1。

---

## 8. Effect 级 uses/consume

| 字段 | 类型 | 说明 |
|---|---|---|
| `uses` | `{ max, recharge } \| null` | Effect 级次数/充能；引用可复用 Effect 时可覆盖 |
| `uses.max` | 正整数 | 最大次数/充能 |
| `uses.recharge` | 枚举 | `never`、`dawn`、`shortRest`、`longRest`、`turn`、`round` |
| `consume` | 对象 | `{ resource: "reaction" }` 等，走 `prompt` 的 consume 语义 |

- Effect 级 `uses` 与物品级 `uses`/`destroyOnUse` 不同：前者描述 Effect 自身；后者描述物品消耗。物品级见 [OBJECT_FORMAT.md](OBJECT_FORMAT.md) §10.2。
- 运行时需要记录 `remaining`；`EffectInstance` 计划字段。
- 使用后消失的消耗品用物品级 `destroyOnUse`，不是 Effect 的 duration。

---

## 9. 运行时 `EffectInstance`

当前：

```ts
{ id, effectId, sourceId, modifiers }
```

计划扩展为：

```ts
{
  id: "effect:12",
  effectId: "core.effect.spirit_guardians",
  source: { kind: "spell", id: "core.spell.spirit_guardians" },
  sourceUnitId: "pc.hero",
  targetId: null,
  trigger: "onUse",
  duration: { kind: "rounds", remaining: 10 },
  stackKey: "spirit-guardians",
  area: {
    anchor: { kind: "unit", unitId: "pc.hero" },
    spec: {
      shape: "sphere",
      direction: null,
      axisDeg: null,
      spreadDeg: null,
      radiusFt: 15,
      sizeFt: null,
      lengthFt: null,
      metric: "euclidean",
      includeOrigin: true,
      affects: "enemies"
    }
  },
  modifiers: []
}
```

- `source` 是宿主（item/object/map/spell/unit）；`sourceUnitId` 是持有者/施法者/拥有者，可为 null（地图级），供 `$self` 与阵营判断。
- `area` 仅在 `target: "area"` 的持久效果中出现；瞬时区域不创建实例。
- `anchor`/`spec` 形态见 §5.11；cells/units 是派生值，不进状态哈希。
- `duration.remaining` 到期产出 `EffectExpired`（计划事件）。
- 这些是**计划字段**，本轮不实现。`GameState.effectSeq` 已存在但尚未使用，可作为实例 id 来源。

---

## 10. 校验与版本

加载期应检查：

- `trigger`/`duration`/`stacking`/`target` 合法；`actions` 通过 AST 校验（`DATA_FORMAT.md` §7.6 的深度/数量限制）。
- 引用的 `effectId`/`conditionId` 存在且 kind 正确。
- `target: "area"` ⇔ `area` 存在；其他 target 时 `area` 必须缺省；action 级禁止 `area`。
- `area` 的 shape 与字段互斥、方向/轴角/散射角、`rangeFt`、`includeOrigin`、`metric`、`movesWith` 按 §5.13 校验；未知字段拒绝。
- 区域格数 ≤ 4096；受影响单位 ≤ 64；POI 必须在图层内。
- `$area` 只在 `target: "area"` 的 Effect 中可用；`forEach.over` 本轮只接受 `$area.units`。
- 区域错误码：`AREA_INVALID`、`AREA_OUT_OF_BOUNDS`、`UNKNOWN_AREA_SHAPE`、`AREA_SCOPE_INVALID`、`AREA_FIELD_CONFLICT`、`AREA_ORIGIN_INVALID`、`AREA_DIRECTION_INVALID`、`AREA_RANGE_INVALID`、`AREA_TOO_LARGE`、`AREA_UNIT_LIMIT`、`AREA_EMPTY`。
- 未知字段拒绝；`version` 变化时更新 `contentHash`（仍是 `id@version`）。

版本：

- 当前内容 `schemaVersion: 2`。
- 本轮不修改代码、不升 `schemaVersion`/`PROTOCOL_VERSION`；本文件只是格式设计。
- 实现区域字段时，内容 `schemaVersion` 2→3、`astVersion` 1→2；本轮不改。
- 物品自身的校验见 [OBJECT_FORMAT.md](OBJECT_FORMAT.md) §14；物品级 uses 见 [OBJECT_FORMAT.md](OBJECT_FORMAT.md) §10.2。

---

## 11. 示例

- 区域 Effect 片段见 §5.14：point / sphere / cube / cone。
- 完整物品示例见 [OBJECT_FORMAT.md](OBJECT_FORMAT.md) §11.2（火焰长剑）、§11.6（治疗药水）、§11.8（火球项链）。
- 组合示例：物品 `effects[]` 内联一个 onHit Effect；地图触发器的 `triggerId` 引用同一个 `effect` 内容实体；两者使用同一解释器。

---

## 12. 推迟项

| 项 | 状态 | 说明 |
|---|---|---|
| 效果持续时间 tick | 推迟 | `EffectInstance.duration/remaining` 计划字段 |
| `EffectExpired` 事件 | 推迟 | 当前 `GameEvent` 没有 |
| `EffectTriggered` / `EffectSkipped` 载荷扩展 | 推迟 | 需要事件 schema |
| Effect 级 uses/charges 运行时 | 推迟 | 当前只有 `ActionRef.uses` |
| `line`/`cylinder`/`emanation` | 推迟 | 本轮只做 point/sphere/cube/cone |
| 网格交点（corner）POI | 推迟 | 当前只支持格中心 |
| 3D 高度 / 跨层区域柱 | 推迟 | 本轮单层投影 |
| LOS / 掩护 / line of effect | 推迟 | 当前不建模 |
| 大型生物多格覆盖 | 推迟 | 本轮按 `position` 单格 |
| 物件（`WorldObjectCore`）区域伤害 | 推迟 | `affects` 本轮只作用于生物 |
| 效果区域 `AreaEntered`/`AreaLeft` | 推迟 | 本轮地图触发器先用 |
| 区域移动/重新瞄准命令 | 推迟 | 持久区域可重算，但命令未定义 |
| 区域预览 UI | 推迟 | 引擎先实现 `resolveAreaCells` |

---

## 13. 与其他文档的关系

- AST op、值引用、条件、事件、哈希、AST 边界：[DATA_FORMAT.md](DATA_FORMAT.md) §7、§8。
- TriggerGroup/Probe/事件载荷：[TRIGGER_PROBE.md](TRIGGER_PROBE.md)。
- 物品 traits/modifiers/装备/容器：[OBJECT_FORMAT.md](OBJECT_FORMAT.md)。
- 放置物件、地图触发器、Backpack：[MAP_FORMAT.md](MAP_FORMAT.md) §7、§8。
- 回合/动作/反应时序：[GAME_LOOP.md](GAME_LOOP.md)。
- 文档索引与落地顺序：[INDEX.md](INDEX.md)。
- 资源包文件分布、资产键与示例包：[RESOURCE_PACK.md](RESOURCE_PACK.md)。
