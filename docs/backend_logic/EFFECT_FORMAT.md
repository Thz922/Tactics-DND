# EFFECT_FORMAT.md — Effect、触发、区域与实例

本文件定义宿主无关的 `effect`（`effects/*.json`）：何时触发（trigger）与做什么（actions），以及区域 `AreaSpec` 与运行时 `EffectInstance`。Trigger 树/Probe 见 [TRIGGER_PROBE.md](TRIGGER_PROBE.md)，AST 值表达式见 [DATA_FORMAT.md](../data_format/DATA_FORMAT.md)。

结构概览：

```text
effect = { 信封字段, trigger, actions[], priority?, target?, area?, duration?, stacking?, uses? }
EffectInstance = { id, effectId, sourceId, modifiers[] }
```

## Effect 根字段

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `kind` | `"effect"` | 实体种类 |
| `schemaVersion` | 整数 `9` | 与 pack 一致 |
| `id` | `<packId>.effect.<snake_case>` | 内容 id |
| `version` | 正整数 | 内容修改版本 |
| `ruleset` | `"2014" \| "2024"` | 规则集 |
| `name` / `description` | 字符串 / 字符串（可选） | 展示信息 |
| `trigger` | TriggerNode | 触发条件树，叶子带事件与 Probe/比较 |
| `actions` | Action[]（1–500 项） | 命中后按顺序执行的动作 |
| `priority` | 整数（默认 `0`） | 同事件内降序排序 |
| `target` | 字符串（可选） | 区域目标标记；`area` 必须同时存在 |
| `area` | AreaSpec（可选） | `target: "area"` 时的区域定义 |
| `duration` | 对象（可选） | 持续时间声明，`kind` 见下表 |
| `stacking` | 对象（可选） | 叠加方式声明 |
| `uses` | 对象或 `null`（可选） | Effect 级次数/充能声明 |

`duration.kind`：`instant`、`whileEquipped`、`whileAttuned`、`rounds`、`turns`、`untilRest`、`permanent`；`rounds`/`turns` 带正整数 `value`。

`stacking`：`{ mode: "stack"\|"refresh"\|"ignore"\|"replace", key?: string, maxStacks?: 正整数 }`；`key` 缺省等于 effect id。

`uses`：`{ max: 正整数, recharge: "never"\|"dawn"\|"shortRest"\|"longRest"\|"turn"\|"round" }`，可与 `consume` 配合。

## Trigger 树

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `trigger` 根 | TriggerNode（组合节点或叶子） | 当前事件上下文中求值 |
| 组合节点 | `{ op:"all"\|"any", args: TriggerNode[] }` 或 `{ op:"not", arg: TriggerNode }` | 逻辑组合 |
| 叶子 | `{ event: string\|string[], probe?: ProbeRef }` 或 `{ event, left, cmp, right }` | 事件匹配 + Probe/比较条件 |
| `event` | 事件 kind 或数组；匹配运行时 `GameEvent.kind` | 事件订阅与过滤 |
| `probe` | 布尔 ProbeRef（字符串或 `{ id, args }`） | Probe 为真 |
| `left/cmp/right` | ValueExpr 比较，`cmp ∈ eq\|neq\|lt\|lte\|gt\|gte` | 值比较 |
| 订阅事件 | 所有叶子 `event` 的并集 | 由加载器推导 |

同一事件内排序：`priority` 降序 → effect/definition id 字典序 → 所属单位顺序 → effects 数组顺序；每个 Effect 每次事件最多执行一次。完整求值语义与 Probe 见 [TRIGGER_PROBE.md](TRIGGER_PROBE.md)。

## 动作

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `damage` | `{ op:"damage", target: ValueExpr, parts: [{ damageType: string, amount: AmountExpr }] }`，`parts` 1–16 段 | 依次对目标结算每段伤害并产生 `DamageDealt` |
| `heal` | `{ op:"heal", target: ValueExpr, amount: AmountExpr }` | 对目标治疗并产生 `HealingDone` |
| `forEach` | `{ op:"forEach", over: ValueExpr, as: "^[a-z][a-z0-9_]*$", max: 1..64, actions: Action[] }` | 按列表顺序循环执行动作，变量用 `$<as>` 引用 |
| `applyCondition` / `changeConditionLevel` / `removeCondition` | 见 [DATA_FORMAT.md](../data_format/DATA_FORMAT.md) 动作 op | 施加/改级/移除状态效果；规则见 [CONDITION_FORMAT.md](CONDITION_FORMAT.md) |
| `createAreaEffect` / `moveAreaEffect` / `removeAreaEffect` | 见 [DATA_FORMAT.md](../data_format/DATA_FORMAT.md) 动作 op | 创建/移动/移除区域效果云；规则见 [AREA_EFFECT_FORMAT.md](AREA_EFFECT_FORMAT.md) |
| `pushUnit` | `{ op:"pushUnit", target, origin, distanceFt }` | 沿远离 origin 方向强制推移，遇障碍停止，发 `Moved{forced:true}` |
| `damageObject` | `{ op:"damageObject", target, amount, damageType }` | 对地图物件结算伤害（材料/免疫/伤害阈值），发 `ObjectDamaged`/`ObjectDestroyed` |

`AmountExpr` 为受控骰子表达式字符串（`"1d6 + 2"` 等）或整数 ValueExpr；骰子字符串单表达式最多 16 项、单骰最多 100 个、总骰子最多 200、面数 2–1000。`forEach.over` 接受 ValueExpr；在 Effect 区域上下文中通常为 `{ "ref": "$area.units" }`。

归属约束：攻击命中类物品 Effect 可在 trigger 中用 `$event.attackerId eq $self` 限定持有者为攻击者，并用 `engine.probe.isActiveTurn` 限定行动者回合。

## 目标与区域

`target` 可选值：`self`、`wearer`（`self` 别名）、`target`、`attacker`、`source`、`area`、`allies`、`enemies`。`target: "area"` 必须同时提供 `area`；其他 target 不得带 `area`。

`AreaSpec`：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `shape` | `point \| sphere \| cube \| cone \| line \| cylinder \| emanation` | 区域形状 |
| `origin` | `{ kind:"self" }` / `{ kind:"unit", unit:{ref} }` / `{ kind:"cell", cell:{x,y,z?} }` / `{ kind:"selected", selected:{ref} }` | POI 来源；`self` 为施法者自身 |
| `affects` | `all \| allies \| enemies` | 受影响阵营筛选 |
| `rangeFt` | 0–300 且为 5 的倍数；仅 `origin.kind="selected"` 必填 | 施法者到 POI 射程 |
| `movesWith` | `none \| unit`（默认 `none`）；`unit` 仅用于 `origin.kind="unit"` | 持久区域是否随单位移动 |
| `radiusFt` | 正整数 5–150、5 的倍数；`sphere`/`cylinder`/`emanation` 必填 | 半径 |
| `metric` | `euclidean \| chebyshev`（默认 `euclidean`）；`sphere`/`cylinder`/`emanation` | 距离度量 |
| `sizeFt` | 正整数 5–100、5 的倍数；仅 `cube` 必填 | 立方体边长 |
| `direction` | `N \| E \| S \| W \| aimed`；仅 `cube` 必填 | 立方体朝向 |
| `lengthFt` | 正整数 5–150（line 至 200）、5 的倍数；`cone`/`line` 必填 | 锥形/直线长度 |
| `axisDeg` | 0–359 整数或 `aimed`/`towardTarget`；`cone`/`line` 必填 | 轴向角，0°=北、顺时针 |
| `elevationDeg` | -89..89 整数（可选，默认 0）；`cone`/`line` | 仰角（正值向上） |
| `spreadDeg` | 1–180 整数；仅 `cone` 必填 | 锥形总散射角，判定用半角 |
| `includeOrigin` | 布尔（默认 `false`）；`cone`/`line` | 是否包含 POI 格 |
| `widthFt` | 正整数 5–30、5 的倍数（默认 5）；仅 `line` | 直线区域宽度 |
| `heightFt` | 正整数 5–200、5 的倍数；仅 `cylinder` | 圆柱高度 |

几何约定：

- 3D 格点高度取所在层 `elevationFt`；`point` 为 origin 单格；`sphere` 比较 3D 距离（`euclidean`→xyz L2，`chebyshev`→3D Chebyshev）；`cube` 水平从 origin 前方按四正向展开，垂直覆盖 `[originElevationFt, originElevationFt+sizeFt)` 内的层；`cone` 以 origin 为顶点、由 `axisDeg`（水平方位）与 `elevationDeg`（仰角）合成 3D 轴，判定 3D 距离 ≤ `lengthFt` 且与轴夹角 ≤ `spreadDeg/2`，`includeOrigin` 决定是否含 origin 格。
- `towardTarget` 由 POI 格中心指向触发目标格中心求 0–359 角度；`aimed` 由命令给出 `axisDeg` 或 `direction`。
- 区域单位：active 生物按 `position` 是否落入足迹筛选，按 unit id 升序去重，最多 64 个；`allies`/`enemies` 依据来源单位与目标 `faction` 比较。区域格数 ≤ 4096。
- `AreaContext`（`$area`）：`origin`、`cells[]`（带 z，按 z/y/x 升序）、`units[]`、`shape`、`count`、`effectInstanceId`、`direction`、`axisDeg`、`elevationDeg`、`spreadDeg`；仅在 `target: "area"` 的 actions 执行期间可见，不参与 trigger 条件。

## 内联、引用与运行时实例

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| 内联 Effect | 宿主 `effects[]` 直接写完整定义 | 宿主专属效果 |
| 引用 Effect | `{ effectId: 完整 id }` | 复用 `effects/` 中 Effect 定义 |
| 法术 clause | 内联 `actions` 或 `{ effectId }` | 只复用 Effect 的 actions，入口由 spell VSM 决定 |
| `EffectInstance` | `{ id, effectId, sourceId: string\|null, modifiers: Modifier[] }` | 运行时挂载实例；Modifier 字段见 [ITEM_OBJECT_FORMAT.md](../data_format/ITEM_OBJECT_FORMAT.md) |
| 宿主 `$self` | 物品→持有者；法术→施法者；地图级→`null` | 效果归属来源 |
