# SPELL_FORMAT.md — 法术（spell）与环位系统

| 项 | 值 |
|---|---|
| 状态 | **已实现子集**：spell 内容/loader、VSM 结构检测、环位状态、`CastSpell`、目标/区域、攻击检定/豁免（含半伤）、升环/戏法缩放、伤害/治疗结算、`legal.spellOptions` 与事件已落地；专注、持续时间、反制/反应详见限制 |
| 范围 | `spell` 实体格式、施法合法性中的 V/S/M 状态检测、spell 引用/内联 Effect、角色环位与 `spellcasting` 状态、`CastSpell` 契约草案 |
| 不在本文件 | Effect 的 trigger/action/area/duration 定义（见 [EFFECT_FORMAT.md](EFFECT_FORMAT.md)）；Trigger/Probe 语法（见 [TRIGGER_PROBE.md](TRIGGER_PROBE.md)）；物品 traits/装备槽（见 [OBJECT_FORMAT.md](OBJECT_FORMAT.md)）；动作经济/回合/Command 同步（见 [GAME_LOOP.md](GAME_LOOP.md)）；包结构/信封/ID/哈希（见 [DATA_FORMAT.md](DATA_FORMAT.md)）；resourcepack 布局（见 [RESOURCE_PACK.md](RESOURCE_PACK.md)） |
| 内容 schema | 当前 `schemaVersion: 7`、`astVersion: 4`；示例包包含 4 个示例法术 |
| 运行时现状 | `engine/rulesets/dnd2024/{spells/{access,vsm,options,execute},commands/cast-spell,derive/spell}.ts` 已落地；协议 v9、状态 schemaVersion 7、RULES_VERSION 7 |

**当前实现补充（2026-12-19）**

- spell damage 动作可带 `resolution`：`{ "kind": "attack" }` 或 `{ "kind": "save", "ability": "dex", "onSuccess": "none" | "half" }`；未写时为自动命中/无需豁免。法术攻击使用 d20 + 施法攻击加值，自然 1 必失、自然 20 必中且暴击（伤害骰翻倍，`bonus` 只加一次）；豁免为 d20 + 目标豁免加值 ≥ 施法 DC，`half` 时每段伤害向下取整。
- 同一 damage 动作在一次施法中对多个区域目标只掷一次伤害骰（Fireball 语义）；各目标独立掷攻击/豁免。
- 状态 `CharacterCore.spellcasting` 已实现为 `{ sources, slots[{ id, classId, recharge, levels[{ level, max, used }] }] }`；`equipped.hands` 用于空闲手检测，`economy.spellSlotUsed` 记录本回合是否已消耗法术位（2024 每回合至多一个法术位）。
- VSM 当前检测：失能类 conditionId 阻断 verbal/somatic；somatic 需要装备 hands 合计 < 2；普通材料（无 itemId、costGp=0）可用，指定 itemId 需已装备，高价值无物品材料拒绝。
- `legal.spellOptions` 给出每条“法术 × source × 环位等级”的可用性、`disabledReason`、合法 `targets` 与 `areaOrigins`；TUI 只消费该投影。
- 事件：`SpellCast`、`SpellAttackRolled`、`SavingThrowRolled`；伤害/治疗复用 `DamageDealt`（含 `damageType`/`critical`）/`HealingDone`/`UnitDied`。
- 仍未实现：专注与持续法术实例、Counterspell/Shield/反应施法、高价值材料库存消耗、怪物先天施法、物品/卷轴施法来源、条件施加。

本文定义**法术是什么、什么时候可以施放、施放时执行哪些效果**。核心选择：

- Spell 与 Effect 一样是“若干条效果的 JSON”，但 Effect 的入口是事件驱动的 `trigger`，Spell 的入口是**施法时的 VSM（Verbal / Somatic / Material）状态检测 + 动作/环位/目标合法性**。
- Spell 复用 Effect 的 Action AST、AreaSpec、持续时间/叠加语义与解释器；不建立第二套效果引擎。
- 玩家角色的环位（spell slot）作为 `CharacterCore.spellcasting.slots` 的持久状态，`used` 进入权威状态与哈希，`remaining` 派生。

---

## 1. 定位：Spell 与 Effect

| 维度 | Effect | Spell |
|---|---|---|
| 入口条件 | `trigger`：事件 + Probe 的 `all/any/not` 组合树，事件驱动 | **施法门槛**：`CastSpell` 校验期间的 VSM 状态检测、动作经济、环位、已准备/已知、目标/区域 |
| 载荷 | `actions[]` | `effects[]`：有序的 Effect clause（内联或 `effectId` 引用） |
| 是否订阅事件 | 是（叶子 `event` 并集） | 否；VSM gate 是同步只读状态查询，不出现在 `ProbeBus` 中 |
| 复用 | Trigger/Probe、Action AST、AreaSpec、duration/stacking | 同一套 Action AST、AreaSpec、duration/stacking、Probe/ValueExpr；不新增效果解释器 |
| 运行时身份 | 挂载在 item/object/map/unit 上的实例 `EffectInstance` | 由 `CastSpell` 产生的施法上下文；持久部分创建 `EffectInstance.source = { kind: "spell", id }` |
| 时机 | 匹配事件时触发 | 一次施法提交后，按 `effects[]` 顺序结算一次 |

边界规则：

1. **VSM gate 不是 TriggerNode**。`components` 是类型化字段，由引擎的施法校验函数评估；不能写 `trigger`、`event` 或任意 Probe 树作为施法入口。
2. **Spell 的 effect clause 不携带自己的事件 `trigger`**。clause 的 `condition` 是可选的结算期只读条件；不是事件订阅。
3. **引用已有 `effectId` 时只复用 payload**：取该 Effect 的 `actions`，在 spell 施法上下文中执行；该 Effect 的 `trigger`、`target`、`area`、`duration`、`stacking`、`uses` 均不参与。需要独立的目标/区域/期限时，在 spell 的 `targeting`/`duration` 与内联 clause 中表达。
4. **法术不改变 Effect 的语义**。`$self` 在 spell 上下文中是施法者；`$target`、`$targets`、`$area`、`$args`、`$spell` 由施法流程注入（见 §5）。

---

## 2. 文件、信封与 ID

- 路径：`packs/<layer>/<packId>/spells/<name>.json`，一文件一实体。
- id：`<packId>.spell.<snake_case>`；`kind: "spell"`。
- 信封字段沿用 [DATA_FORMAT.md](DATA_FORMAT.md) §5.1：`kind`、`schemaVersion`、`id`、`version`、`ruleset`、`name`、`description?`、`presentation?`。
- `presentation.icon` 可用资产键 `<packId>:spell.<name>` → `assets/spells/<name>.{svg,png,webp}`（见 [RESOURCE_PACK.md](RESOURCE_PACK.md) §4）；资产不进 `contentHash`。
- 本文示例使用当前 `schemaVersion: 7`。示例包已统一升级并含 `spells/` 内容；loader 对缺失 `spells/` 目录返回空 registry。

最小信封示例：

```json
{
  "kind": "spell",
  "schemaVersion": 7,
  "id": "dnd_5e.spell.thaumaturgy",
  "version": 1,
  "ruleset": "2024",
  "name": "Thaumaturgy",
  "description": "You manifest a minor wonder, a sign of supernatural power.",
  "level": 0,
  "school": "transmutation",
  "castingTime": { "kind": "action", "count": 1 },
  "components": {
    "verbal": true,
    "somatic": false,
    "material": null
  },
  "targeting": { "kind": "self" },
  "duration": { "kind": "timed", "amount": 1, "unit": "minute" },
  "concentration": false,
  "ritual": false,
  "effects": [
    {
      "id": "manifest",
      "actions": [
        {
          "op": "handler",
          "handlerId": "engine.handler.thaumaturgy",
          "args": {}
        }
      ]
    }
  ]
}
```

> 上例只演示信封与字段形状；`handler` 仅展示“没有现成动作 op 时使用具名处理器”的写法，该 handler 不是本轮已实现内容。完整可复用示例见 §10。

---

## 3. 顶层字段

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `level` | 整数 | 是 | 0–9；0 = 戏法（cantrip），1–9 = 有环法术 |
| `school` | 枚举 | 是 | `abjuration`、`conjuration`、`divination`、`enchantment`、`evocation`、`illusion`、`necromancy`、`transmutation` |
| `castingTime` | 对象 | 是 | `{ kind, count }`；战斗内 `kind` 为 `action`/`bonusAction`/`reaction`，`count` 必须为 1；`minute`/`hour` 用于战斗外，运行时推迟 |
| `components` | 对象 | 是 | V/S/M 声明；见 §4 |
| `targeting` | 对象 | 是 | 施法目标选择与范围；见 §5.1 |
| `duration` | 对象 | 是 | 见下 |
| `concentration` | 布尔 | 否 | 默认 `false`；`true` 时 `duration.kind` 不得为 `instant`，并进入专注生命周期（见 §7） |
| `ritual` | 布尔 | 否 | 默认 `false`；仅作标签与未来仪式施法入口，战斗内施法不自动变为仪式 |
| `effects` | SpellEffect[] | 是 | 1–32 条有序 effect clause；见 §6 |
| `presentation` | 对象 | 否 | 表现资源；`icon` 可选 |

### 3.1 `duration`

```ts
type SpellDuration =
  | { kind: "instant" }
  | { kind: "timed"; amount: number; unit: "round" | "turn" | "minute" | "hour" | "day" }
  | { kind: "untilDispelled" }
  | { kind: "untilRest" }
  | { kind: "permanent" };
```

- `timed`：`amount` 正整数；战斗内精确 tick 的 `round`/`turn` 优先，`minute`/`hour`/`day` 的时钟推进推迟（见 §11）。
- `concentration: true` 时，持续时间由施法者的专注承载；替换/打断/0 HP 结束专注时一并结束法术创建的持久效果（与 [GAME_LOOP.md](GAME_LOOP.md) §2.6 对齐；完整专注状态见 §11）。
- `ritual: true` 只声明该法术可仪式施放；仪式额外耗时与战斗外流程推迟。

### 3.2 `castingTime` 与反应法术

- `action` / `bonusAction` / `reaction` 分别消耗对应动作经济（动作/附赠/反应），受 [GAME_LOOP.md](GAME_LOOP.md) §2.3–§2.5 与附赠施法限制约束。
- `reaction` 目前只声明施法时间；**反应触发条件**（如 Shield/Counterspell 的触发事件）不在 spell 顶层定义，随 Prompt/反应法术阶段单独设计（见 §11）。不要把 VSM gate 当作反应触发条件。

### 3.3 非法组合（加载期拒绝）

- `level` 不在 0–9；`school` 未知。
- `castingTime.kind ∈ {action, bonusAction, reaction}` 但 `count !== 1`。
- `concentration: true` 且 `duration.kind === "instant"`。
- `components.material` 存在但缺少 `text`；`costGp` 为负或非整数；`consumed` 不是布尔。
- `targeting.kind === "area"` 但缺少 `area`；非 area 却带 `area`；range/AreaSpec 违反 [EFFECT_FORMAT.md](EFFECT_FORMAT.md) §5.13。
- `effects` 为空；clause 的 `id` 重复或非法；clause 同时有 `actions` 与 `effectId`，或两者都无。
- 未知顶层/嵌套字段（严格 JSON）。

---

## 4. VSM 组件与状态检测

### 4.1 内容字段

```json
{
  "components": {
    "verbal": true,
    "somatic": true,
    "material": {
      "text": "a tiny ball of bat guano and sulfur",
      "costGp": 0,
      "consumed": false
    }
  }
}
```

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `verbal` | 布尔 | 是 | 是否需要言语成分（V） |
| `somatic` | 布尔 | 是 | 是否需要姿势成分（S） |
| `material` | 对象 \| null | 是 | 需要材料成分时给出；`null` 表示不需要 M |
| `material.text` | 字符串 | 是 | 展示文案；不参与规则判定 |
| `material.costGp` | 非负整数 | 是 | 材料最低价值（gp）；0 表示普通无成本材料 |
| `material.consumed` | 布尔 | 是 | 实际使用材料物品时是否消耗；法器/材料包替代时不消耗 |
| `material.itemId` | 字符串 \| null | 否 | 指定物品内容 id；存在时要求精确物品，不能由法器/材料包替代 |
| `material.tags` | 字符串数组 | 否 | 材料标签，如 `["gem.diamond"]`；数量 ≤ 8；物品的 `tags` 必须包含声明的全部标签（其余标签不限） |

- `components` 整体必填；允许三项都不需要（此时 VSM 恒为可用，但仍是 spell 的 VSM 检测结果）。
- `material` 为 `null` 时，`costGp/consumed` 等字段不得出现。
- `costGp` 只表达门槛；物品价值换算由库存/规则集完成，MVP 仅支持 gp。

### 4.2 状态检测输入

VSM 检测是**只读、纯函数**，输入全部来自权威状态与只读注册表，不取随机数、不写状态、不读文件：

| 检测 | 输入 | 判定 |
|---|---|---|
| **V** | 施法者条件/标签、失能状态、规则集阻止项 | 能说话/发音即可；例如 `silenced`、`incapacitated` 等阻止项由规则集提供 |
| **S** | 施法者装备与 `hands` 占用、可用手数、条件阻止项 | 至少有一只可用手；被束缚/麻痹等阻止项由规则集处理 |
| **M** | 施法者装备/背包、法器/材料包提供者、物品标签与价值、`material` 声明 | 按 §4.3 解析；`itemId` 必须精确匹配；普通无成本材料可由法器或材料包替代 |

- 手的占用来自装备的 `hands`（双手武器 2、盾牌/单手武器 1 等）；`freeHands` 是派生值，不写入状态。
- **同一只手可同时满足 S 与 M 的持握/取用**（例如一手持法器并做姿势、一手取材料包并做姿势）；但至少需要一只可用手。
- 法器/材料包在物品层如何声明（trait/category）由 [OBJECT_FORMAT.md](OBJECT_FORMAT.md) 后续补充；本规范只要求库存查询返回 `hasUsableFocus` / `hasComponentPouch` 与可选物品列表。
- 规则集可提供 `componentWaivers: { verbal?, somatic?, material? }`（未来专长/超魔法/特性），由效果/特性派生；**不是 spell 内容字段**，本轮不实现。

### 4.3 材料解析顺序

1. `material === null`：M 通过，`source = "none"`。
2. `itemId !== null`：必须在装备/背包中精确找到该物品且数量 ≥ 1；不存在 → `CAST_MATERIAL_MISSING`；价值不满足（若 `costGp > 0`）→ `CAST_MATERIAL_COST`。
3. 否则若 `costGp === 0`：若持有可用法器 → `source = "focus"`；否则若持有材料包 → `source = "pouch"`；否则在装备/背包中查找包含全部声明 `tags` 的物品（无 `tags` 且无法器/材料包的普通材料无法凭空假设 → `CAST_MATERIAL_MISSING`；需要背包匹配时请写 `tags` 或 `itemId`）。
4. 否则（`costGp > 0`）：法器/材料包不能替代；在装备/背包中查找包含全部声明 `tags`（若有）且价值 ≥ `costGp` 的物品；找不到 → `CAST_MATERIAL_MISSING`；有候选但价值不足 → `CAST_MATERIAL_COST`。
5. `consumed: true` 且实际使用了物品（不是 focus/pouch）：在施法提交后标记/消耗该物品；库存事务细节见 §11。

> 法器不能替代有成本材料；材料包也不能替代有成本材料。普通无成本材料的 `text` 只是规则说明，不参与匹配。法器/材料包替代不会消耗。

### 4.4 检测结果与失败原因

```ts
type CastRejectReason =
  | "SPELL_UNKNOWN"
  | "SPELL_NOT_AVAILABLE"
  | "CAST_SOURCE_REQUIRED"
  | "NO_ACTION"
  | "NO_BONUS_ACTION"
  | "NO_REACTION"
  | "NO_SLOT"
  | "SLOT_LEVEL_INVALID"
  | "SLOT_POOL_REQUIRED"
  | "CAST_VERBAL_BLOCKED"
  | "CAST_SOMATIC_BLOCKED"
  | "CAST_NO_FREE_HAND"
  | "CAST_MATERIAL_MISSING"
  | "CAST_MATERIAL_COST"
  | "CAST_TARGET_INVALID"
  | "OUT_OF_RANGE";

type ComponentCheck = {
  ok: boolean;
  reason: CastRejectReason | null;
  source: "none" | "focus" | "pouch" | "item" | "body" | "waiver";
  itemId: string | null;
};
```

- 单次校验输出 `{ verbal, somatic, material }` 三个 `ComponentCheck`；整体 `ok = all.ok`。
- `LegalActions` 的 spell option 带出这三个结果与禁用原因；UI 只显示，不自行推导。
- 多个失败同时存在时，按固定顺序报告：spell 可用性 → 动作资源 → 环位 → V → S → M → 目标/射程。其余失败可在 `disabledReasons` 中完整列出（实现时确定字段，见 [GAME_LOOP.md](GAME_LOOP.md) §6.2）。
- VSM 检查**不取 RNG、不产生事件、不修改状态**；在 `CastSpell` 校验时执行一次。提交后若进入 pending（如反制窗口），冻结本次施法的 VSM/目标/环位上下文，不重新检查导致已扣环位却失败。
- 与事件 Trigger 的边界：VSM 不使用 `TriggerNode`、不订阅事件、不参与 `ProbeBus`；见 [TRIGGER_PROBE.md](TRIGGER_PROBE.md) §3.3。

---

## 5. 目标（targeting）与施法上下文

### 5.1 `targeting`

```ts
type SpellTargeting =
  | { kind: "self" }
  | { kind: "unit"; rangeFt: number }                         // 单体目标
  | { kind: "units"; rangeFt: number; maxTargets: number }    // 多目标，1..16
  | { kind: "area"; area: AreaSpec };                         // 区域；AreaSpec 见 EFFECT_FORMAT §5
```

| `kind` | 命令参数 | 说明 |
|---|---|---|
| `self` | 无 | 无需选择目标；`$target` 为 `null`，`$self` 为施法者 |
| `unit` | `targets: [unitId]` | 必须是 1 个合法单位；距离按规则集距离（2024 对角 5 尺）检查 `rangeFt` |
| `units` | `targets: [unitId...]` | 数量 1..`maxTargets`；去重；按选择顺序进入 `$targets`，`$target` 为第一个 |
| `area` | `areaAim` + `$args.point` | 复用 [EFFECT_FORMAT.md](EFFECT_FORMAT.md) §5 的 `AreaSpec`、POI、`selected/aimed` 与 `resolveAreaCells`；范围/方向规则同 §5.13 |

- `rangeFt` 必填于 `unit`/`units`，为 0–300 的 5 的倍数；`self` 禁止；`area` 的范围由 `area.origin.selected.rangeFt` 表达。
- `area` 的 `origin` 可用 `unit`/`cell`/`selected`，语义与 Effect 完全一致；`affects`、尺寸、方向、`axisDeg/spreadDeg` 等直接沿用 Effect。
- 多目标（`units`）不建立集合目标 op：动作仍按单位逐一执行；spell 作用域允许 `forEach.over` 使用 `$targets`（见 §6.3），或由 clause 条件筛选。
- 目标是“施法选择”而不是“Effect 内嵌目标”；clause 的 action 用 `$target`/`$targets`/`$area`/`$self` 引用已解析上下文。

### 5.2 施法上下文（ValueExpr 作用域）

| token | 类型 | 含义 |
|---|---|---|
| `$self` | unit id | 施法者（与现有 `$self` 一致） |
| `$target` | unit id \| null | `unit` 的所选目标；`units` 的第一个目标；`self`/`area` 为 `null` |
| `$targets` | unit id[] | `unit`/`units` 的所选目标列表；`self`/`area` 为空数组 |
| `$area` | AreaContext | `targeting.kind === "area"` 时按 Effect §5.9 解析后的区域上下文；其他目标为 `null` |
| `$args` | 对象 | 施法命令参数（如 `$args.point` 的 Cell、`$args.direction`、`$args.axisDeg`） |
| `$spell` | 对象 | 本次施法信息，见下表 |

`$spell` 字段：

| 字段 | 类型 | 含义 |
|---|---|---|
| `id` | 字符串 | 法术完整内容 id |
| `level` | 整数 | 法术基础环（0 = 戏法） |
| `slotLevel` | 整数 | 本次施法使用的环位等级；戏法为 0 |
| `upcast` | 整数 | `slotLevel - level`；戏法为 0 |
| `casterLevel` | 整数 | 施法者等级（角色为总职业等级；怪物/先天施法由规则集定义，可推迟） |
| `sourceId` | 字符串 \| null | 提供该法术的 `spellcasting.sources[].classId`/来源 id |
| `abilityMod` | 整数 | 该施法来源的施法属性调整值；无施法属性时为 0 |

- `$spell` 只在 spell 的 `effects[].actions` / `condition` 与 Effect payload 执行期间可见；不能出现在内容 `effect` 的自身 trigger 中（除非该内容另行声明作用域，当前不支持）。
- `$targets` 与 `$spell` 在 [DATA_FORMAT.md](DATA_FORMAT.md) §7.1 登记；`$spell` 不是可写变量。
- `$event` 在纯 VSM 校验阶段不存在；spell clause 的 `condition` 不能引用 `$event`。若由事件触发施法（反应/Readied），事件上下文通过 `$args` 显式传入，而不是隐式 `$event`。

---

## 6. `effects[]`：法术的效果组合

### 6.1 clause 结构

```ts
type SpellEffect = {
  id: string;                         // ^[a-z][a-z0-9_]*$；法术内唯一
  condition?: ValueExpr;              // 可选；结算时求值为 true 才执行本 clause
  actions?: SpellAction[];            // 内联动作；与 effectId 二选一
  effectId?: string;                  // 引用 kind: "effect"；只复用其 actions payload
};
```

- `actions` / `effectId` **恰有一个**；两者都有或都没有 → 加载期拒绝。
- `id` 用于日志、`EffectSkipped` 定位与未来按 clause 覆盖；不参与规则排序之外的语义。
- 顺序执行：按 `effects[]` 数组顺序，每条 clause 最多执行一次；`condition` 为 false 时跳过该 clause，不影响后续 clause。
- `condition` 是只读 `ValueExpr`（布尔），可用 `$self`/`$target`/`$targets`/`$area`/`$args`/`$spell` 与 Probe；不能调用会取 RNG 的操作。`$area` 在 `area` 目标解析后可见（与 Effect trigger 阶段禁止 `$area` 不同，因为 spell clause 在目标确定后求值）。
- 内联 `action` 的 `target` 仍需显式写 `{ "ref": "$target" }`、`{ "ref": "$targets" }` 经 `forEach`、或 `{ "ref": "$area.units" }` 经 `forEach`；不存在“目标自动传播”的隐式行为（与 [EFFECT_FORMAT.md](EFFECT_FORMAT.md) §5.10 一致）。
- `effectId` 引用规则：解析到 `kind: "effect"`；只读取其 `actions` 并在本次施法上下文执行；其 `trigger`、`target`、`area`、`duration`、`stacking`、`uses` 全部忽略。内联与引用都受 AST 边界（[DATA_FORMAT.md](DATA_FORMAT.md) §7.6）约束。

### 6.2 升环与戏法缩放：`ScaledAmount`

Spell 作用域在动作的 `damage.parts[].amount` 与 `heal.amount` 上允许 `ScaledAmount`（普通 Effect 仍使用原 `AmountExpr`）：

```ts
type ScaledAmount = {
  base: string;                       // 受控骰子表达式，如 "8d6"、"2d8"
  bonus?: ValueExpr;                  // 只读整数表达式，如 { "ref": "$spell.abilityMod" }
  scaling?:
    | { metric: "slotLevel"; perStep: string }                 // 每高于基础环 1 级增加 perStep
    | { metric: "characterLevel"; thresholds: number[]; perStep: string }; // 戏法按角色等级阈值
};
```

- `base` 与 `perStep` 使用现有受控骰子解析器（[DATA_FORMAT.md](DATA_FORMAT.md) §7.5）；`perStep` 可以是骰子表达式或整数项；不允许 `eval` 或任意字符串拼接。
- `metric: "slotLevel"`：
  - 只允许 `level >= 1` 的法术；`steps = slotLevel - spell.level`（0..9−level）；`slotLevel < spell.level` 在施法校验阶段已被拒绝。
  - 每步增加一次 `perStep`；roll 顺序为 `base` 各骰子 → 第 1 步 `perStep` → 第 2 步 …。
- `metric: "characterLevel"`：
  - 只允许 `level === 0` 的戏法；`thresholds` 为严格递增的正整数数组（典型 `[5, 11, 17]`），最多 4 项；`steps = thresholds 中 <= $spell.casterLevel 的数量`。
  - 每达到一个阈值增加一次 `perStep`；骰子顺序同上。
- `bonus` 在所有骰子之后以整数加上（可为负）；非整数或无法解析 → 该次求值 `EffectSkipped`，不抛异常。
- 总骰子数、表达式项数沿用 [DATA_FORMAT.md](DATA_FORMAT.md) §7.6 的上限；超限在加载期拒绝。所有随机走引擎 `rng`。
- 升环不会自动增加目标数/投射物数等其他数值；需要时用后续扩展字段或独立 clause（见 §11）。

### 6.3 多目标动作

`targeting.kind === "units"` 时，spell 作用域的 `forEach.over` 除 `$area.units` 外还允许 `$targets`：

```json
{
  "op": "forEach",
  "over": { "ref": "$targets" },
  "as": "target",
  "max": 16,
  "actions": [
    {
      "op": "damage",
      "target": { "ref": "$target" },
      "parts": [{ "damageType": "force", "amount": "1d4 + 1" }]
    }
  ]
}
```

- `forEach.max` 必须显式写明且 ≥ 目标数量；超过上限按 [EFFECT_FORMAT.md](EFFECT_FORMAT.md) §5.13 的方式产出 `EffectSkipped`，不截断、不部分执行。
- 这是对 Effect `forEach.over` 的**spell 作用域扩展**，不改变普通 Effect 仅允许 `$area.units` 的限定。

---

## 7. 施法流程与运行期契约

### 7.1 `CastSpell` 命令（已实现）

沿 [GAME_LOOP.md](GAME_LOOP.md) §6.1，在现有字段上补充：

```ts
type CastSpellCommand = {
  kind: "CastSpell";
  unitId: string;
  spellId: string;
  slotLevel?: number;         // 有环法术缺省 = spell.level；戏法省略或 0
  slotPoolId?: string;        // 多个可行 pool 时必须显式指定
  sourceId?: string;          // 多个 source 都能提供该法术时必须显式指定
  targets?: string[];         // unit: 1 个；units: 1..maxTargets；self/area: 省略
  areaAim?: {                 // area 目标时沿用 AreaSpec 的 aim 参数
    origin?: { x: number; y: number; z?: number };
    direction?: "N" | "E" | "S" | "W";
    axisDeg?: number;
  };
};
```

规则：

- `slotLevel`：戏法必须省略或为 0，且不得带 `slotPoolId`；有环法术缺省为 `spell.level`，显式值必须在 `spell.level..9`。
- `slotPoolId`：选定级别下恰有一个可用池时可省略；0 个 → `NO_SLOT`；多个 → 必须指定，否则 `SLOT_POOL_REQUIRED`。选择结果必须属于该角色 `spellcasting.slots` 且 `used < max`。
- `sourceId`：spell 必须出现在某个 source 的 `known`/`prepared` 中（规则集可决定两者何者生效；2024 施法者以 prepared 为主）；只有一个匹配时自动选择；多个匹配且未给 → `CAST_SOURCE_REQUIRED`。`$spell.abilityMod`/`sourceId` 来自选中的 source。
- `targets` / `areaAim` 的必需性由 `targeting.kind` 决定；非 `area` 时不得携带 `areaAim`；非 `unit/units` 时不得携带 `targets`。
- 反应法术（`castingTime.kind === "reaction"`）目前仍消费反应并通过反应 Prompt 进入；其触发窗口/触发条件见 §11，`CastSpell` 不是反应法术的唯一入口（将来由 `Respond` 驱动）。

### 7.2 校验与提交顺序

1. 通用循环门禁：`unitId === activeUnitId`、`status === "active"`、`pending == null`（或反应 Prompt 的响应路径）。
2. 法术存在且来源有效（known/prepared、`sourceId`）。
3. 动作经济满足 `castingTime`（动作/附赠/反应；附赠施法限制按 [GAME_LOOP.md](GAME_LOOP.md) §2.5）。
4. 环位：按 §7.1 选出 `slotPoolId`、`slotLevel`、`sourceId`，确认 `used < max`。
5. VSM 检测（§4）：全部通过。
6. 目标/区域/射程：按 `targeting` 与 [EFFECT_FORMAT.md](EFFECT_FORMAT.md) §5 校验；`area` 使用 `resolveAreaCells` 预解析。
7. 提交：扣减动作经济；`used += 1`（有环法术）；记录施法上下文（spellId、baseLevel、slotLevel、slotPoolId、sourceId、targets、area snapshot、clause 执行计划）；按 §4.3 解析结果标记 `consumed` 材料消耗（库存事务见 §11）。
8. 产生 `SpellCast` 事件并进入后续（可选 Counterspell Prompt → effects 结算；见 §7.3）。

- 校验失败不修改状态、不消耗 RNG、不产生 accepted 事件；返回拒绝原因（§4.4）。
- VSM/目标/环位校验在提交前完成；pending 中保存可 JSON 序列化的施法上下文，恢复时不再重新校验 VSM，避免“已扣环位但后来被拒绝”。
- 效果结算中的运行期错误按 [EFFECT_FORMAT.md](EFFECT_FORMAT.md) 约定转为 `EffectSkipped`，不抛异常；已提交的环位/动作不因 clause 跳过而回滚。

### 7.3 Effects 执行、反制与专注

1. **反制窗口（计划）**：`SpellCast` 之后、clause 执行之前允许 Counterspell 反应 Prompt；若被反制，产生 `SpellCountered`、不执行任何 clause；已消耗的动作与环位**不回滚**（被反制仍消耗施法资源，符合 5E 直觉；实现时由规则集确认）。反制 Prompt 深度上限沿 [GAME_LOOP.md](GAME_LOOP.md) §7.4。
2. **clause 执行**：按 `effects[]` 顺序；每条 clause 的 `condition` 为真则执行 `actions`（或 `effectId` 的 payload）。共享上下文见 §5.2；`$area` 为本次施法冻结的 `AreaContext`（与 Effect §5.9 一致）。
3. **持续时间/实例化**：`duration.kind === "instant"` 不创建实例；非 instant 时为每个需要持久化的 clause 创建 `EffectInstance`（`EFFECT_FORMAT.md` §9），`source = { kind: "spell", id: spellId }`，`sourceUnitId = casterId`；持续时间按 spell 的 `duration` 初始化。若 clause 引用 Effect 且其自身 duration 被忽略，一律以 spell 的 duration 为准。
4. **专注**：`concentration: true` 时，提交后为施法者写入专注引用；若已有专注则先结束旧专注（产生 `ConcentrationChanged`/结束旧实例，事件细节沿用 GAME_LOOP）；伤害触发 CON 豁免、0 HP、结束回合/到期等钩子按 GAME_LOOP §2.6 处理；专注结束时结束该法术创建的持久实例。
5. **非专注持续时间**：按 Effect 的 duration tick 规则处理；`minute/hour/day` 等战斗外单位目前只作为实例数据保存，时钟推进推迟。
6. **事件**：`SpellCast` 已在 `shared/effect.ts` 的 `KNOWN_EVENT_KINDS` 中；`SpellResolved`、`SpellCountered`、`ConcentrationChanged` 为计划事件，实现时同步 [DATA_FORMAT.md](DATA_FORMAT.md) §7.4、[TRIGGER_PROBE.md](TRIGGER_PROBE.md) §6.1 与协议版本。

`SpellCast` 计划载荷（供 Probe/UI 使用；实现时冻结）：

| 字段 | 类型 | 说明 |
|---|---|---|
| `casterId` | unit id | 施法者 |
| `spellId` | 字符串 | 法术内容 id |
| `baseLevel` | 整数 | 基础环 |
| `slotLevel` | 整数 | 本次环位等级（戏法 0） |
| `slotPoolId` | 字符串 \| null | 支付的环位池 |
| `sourceId` | 字符串 \| null | 施法来源 |
| `targets` | unit id[] | 选择的目标（可为空） |
| `area` | 对象 \| null | 施法已解析的区域快照（不存派生 cells；可带 origin/shape/尺寸/方向） |

### 7.4 `LegalActions` 与 UI 投影

在 [GAME_LOOP.md](GAME_LOOP.md) §6.2 的 `ActionOption` 上，为 `kind: "spell"` 增加只读投影：

```ts
type SpellOptionView = {
  spellId: string;
  baseLevel: number;
  castingTime: "action" | "bonusAction" | "reaction";
  componentStatus: {
    verbal: ComponentCheck;
    somatic: ComponentCheck;
    material: ComponentCheck;
  };
  slotOptions: Array<{
    poolId: string;
    slotLevel: number;
    available: boolean;
    disabledReason: CastRejectReason | null;
  }>;
  sourceOptions: Array<{
    sourceId: string;
    available: boolean;
    disabledReason: CastRejectReason | null;
  }>;
};
```

- `ActionOption.id` 为 spell id；`cost` 使用动作类别；`targets`/`area` 为合法目标与区域预览；`available` 为整体可施放性，`disabledReason` 取固定顺序中的首个失败原因。
- UI 只渲染 `slotOptions`/`componentStatus` 与 `legal`，**不得自行计算环位、VSM 或目标合法性**；升环选择通过 `CastSpell.slotLevel` 发送，不修改快照。
- 施法完成后快照返回更新后的 `used` 与事件；客户端动画以事件为准，数值以快照为准。

---

## 8. 环位系统（运行时状态）

### 8.1 目标状态形状

Placement：`CharacterCore.spellcasting` 从“每个 source 内嵌 slots record”演进为“sources + slots pools”。`EntityCore.spellcasting`（先天施法 `InnateSpellcasting`）保持独立，不使用环位。

```ts
type SpellSlotLevel = {
  level: number;        // 1..9
  max: number;          // >= 1
  used: number;         // 0..max；权威，进哈希
};

type SpellSlotPool = {
  id: string;           // 稳定池 id，如 "class.wizard"、"pact_magic"
  classId: string | null; // 仅职业来源有；共享/特性池可为 null
  recharge: "shortRest" | "longRest" | "dawn" | "never";
  levels: SpellSlotLevel[]; // 按 level 升序；仅保留 max > 0 的项
};

type SpellcastingSource = {
  classId: string;
  ability: AbilityKey;
  known: string[];
  prepared: string[];
};

type SpellcastingState = {
  sources: SpellcastingSource[];
  slots: SpellSlotPool[];
};
```

- `remaining = max - used` 是派生值，**不写入状态**；UI/`LegalActions` 需要时由引擎投影。
- `slots` 顶层数组排序：`pool.id` 字典序；每个 pool 内 `levels` 按 `level` 升序。排序后的数组进入状态哈希，避免 Map/Set 遍历不确定性。
- 0 环（戏法）不建 `level: 0` 记录，不消耗环位；`slotLevel` 0 仅作为施法上下文值。
- `used` 超过 `max`、`max < 1`、重复 level、重复 pool id → 状态/命令校验错误；不放任非法状态。

### 8.2 内容模板

`character` 内容文件的 `spellcasting` 写 `sources` 与池的 `max`；运行时实例化时补 `used: 0`。示例：

```json
{
  "spellcasting": {
    "sources": [
      {
        "classId": "wizard",
        "ability": "int",
        "known": ["dnd_5e.spell.fireball", "dnd_5e.spell.fire_bolt"],
        "prepared": ["dnd_5e.spell.fireball", "dnd_5e.spell.fire_bolt"]
      }
    ],
    "slots": [
      {
        "id": "class.wizard",
        "classId": "wizard",
        "recharge": "longRest",
        "levels": [
          { "level": 1, "max": 4 },
          { "level": 2, "max": 3 },
          { "level": 3, "max": 2 }
        ]
      }
    ]
  }
}
```

- 这是 character 内容摘录；`used` 不在内容中出现，由运行时初始化。
- 未来出现 class 内容 kind 后，`max` 可由职业等级表派生；**本轮不设计 class 表**，模板直接给出当前下限/上限。
- 多职业：普通施法职业的环位可在角色级共享池中合并（由模板/未来职业规则决定池 id），避免按 source 限制支付；Pact Magic 等不同恢复节奏使用独立池（如 `id: "pact_magic"`, `classId: "warlock"`, `recharge: "shortRest"`）。池与 source 的规则集级约束（哪些池可支付哪些法术）由规则集实现，本规范只定义形状、扣减与显示。
- `unit` 的 `spellcasting` 仍是 `InnateSpellcasting`（`ability`/`spells`/`uses`），不迁移到 `slots`；先天/物品施法来源见 §11。

### 8.3 恢复与初始化

| 时机 | 行为 |
|---|---|
| 遭遇初始化 | 从角色已有状态/模板复制 `used`；新角色模板初始化 `used = 0` |
| 长休（long rest） | 所有 `recharge ∈ {longRest, dawn}` 的池：`used = 0` |
| 短休（short rest） | `recharge === "shortRest"` 的池：`used = 0` |
| 其他恢复 | 法术/特性/物品通过 Effect 或具名 handler 修改 `used`（后续能力） |

休息命令与战役外时间推进不在本轮范围；状态只需能在初始化/恢复命令传入时保持 `0 <= used <= max`。环位不因战斗结束自动恢复。

### 8.4 与现有原型的差异（实现时迁移）

当前 `shared/state.ts` 的 `ClassSpellcastingSchema` 为：

```ts
type ClassSpellcastingPrototype = {
  sources: Array<{
    classId: string;
    ability: AbilityKey;
    known: string[];
    prepared: string[];
    slots: Record<string, { max: number; used: number }>;
  }>;
};
```

迁移为 `SpellcastingState`：

- `slots` 从 `sources[]` 内移出为顶层 `slots: SpellSlotPool[]`；`sources[]` 去掉 `slots`。
- 旧的 `Record<string,{max,used}>` 展开为 `levels[]`（`level` 1..9，按升序）；`max/used` 语义保留。
- 现有 `engine/rulesets/dnd2024/derive/abilities.ts` 读取 `unit.spellcasting.sources[0].ability` 的路径仍成立（`sources` 保留），但状态 `schemaVersion` 会变化；实现时统一升 `GameState.schemaVersion`、`PROTOCOL_VERSION`，并记录 HANDOFF §15。
- 类型检查与派生对 `used` 的读取改从 `slots` 顶层读取；旧原型不保留兼容分支。

---

## 9. 校验、版本与错误码

### 9.1 加载期校验

| 检查 | 错误码（建议） |
|---|---|
| `level` 不在 0–9 | `INVALID_SPELL_LEVEL` |
| `school` 不在枚举 | `UNKNOWN_SPELL_SCHOOL` |
| `castingTime` 非法（战斗 kind 的 count 不为 1 等） | `INVALID_CASTING_TIME` |
| `components` 结构/材料字段非法（缺 `text`、负价值、非法 tags 等） | `INVALID_COMPONENT` / `INVALID_MATERIAL` |
| `targeting` 非法（缺 area、非 area 带 area、range 非法） | `INVALID_TARGETING`；area 内部复用 Effect 的 `AREA_*` 错误码 |
| `duration`/`concentration` 组合非法 | `INVALID_SPELL_DURATION` |
| `effects` 为空/超过 32/clause id 重复/`actions` 与 `effectId` 不互斥 | `INVALID_SPELL_EFFECT` |
| `effectId` 未解析到 `kind: "effect"` | `MISSING_REFERENCE` |
| `ScaledAmount` 非法（base/perStep 骰子非法、metric 与 level 不匹配、thresholds 非递增、步骤超限） | `INVALID_SCALING` |
| `$spell`/`$targets` 出现在不允许的作用域（普通 Effect trigger 等） | `INVALID_SPELL_SCOPE` |
| 动作 AST 深度/数量/骰子上限 | 复用 `AST_TOO_DEEP`、`INVALID_DICE` 等（[DATA_FORMAT.md](DATA_FORMAT.md) §8.2） |

- 所有 `spell` 的 `effects[].actions` 仍按 [DATA_FORMAT.md](DATA_FORMAT.md) §7.3/§7.6 校验；`ScaledAmount` 是 spell 作用域对 `amount` 的受限扩展，不改变普通 Effect 的 `AmountExpr`。
- 未知字段（顶层或嵌套）一律拒绝；严格 JSON；错误收集方式与 [DATA_FORMAT.md](DATA_FORMAT.md) §8.2 一致。

### 9.2 运行期拒绝原因

见 §4.4 的 `CastRejectReason`；补充：

- 目标/区域相关复用 `AREA_*` 与 `OUT_OF_RANGE`；目标不存在/非 active/重复/数量不符 → `CAST_TARGET_INVALID`。
- 未知/失效 spell 内容在运行期按前向兼容不计入 `legal`；若硬调用则 `SPELL_UNKNOWN`。
- 已实现原因：`NO_SPELLCASTING`、`SPELL_NOT_PREPARED`、`CAST_SOURCE_INVALID`、`CAST_SOURCE_REQUIRED`、`SPELL_DURATION_UNSUPPORTED`、`SPELL_CASTING_TIME_UNSUPPORTED`、`NO_ACTION`/`NO_BONUS_ACTION`、`SLOT_LEVEL_INVALID`、`SLOT_POOL_INVALID`、`SLOT_POOL_REQUIRED`、`NO_SLOT`、`SPELL_SLOT_USED_THIS_TURN`、`VSM_VERBAL_BLOCKED`、`VSM_SOMATIC_BLOCKED`、`VSM_SOMATIC_NO_FREE_HAND`、`VSM_MATERIAL_MISSING`、`INVALID_TARGETING_ARGS`。
- `ScaledAmount` 的 `bonus` 非整数、clause 的 `condition` 非布尔等运行期数据问题 → `EffectSkipped`（不会抛异常），不撤销已提交施法。
- `CastSpell` 校验失败不得产生 accepted 事件或 RNG 变化。

### 9.3 版本与哈希

- 已实施版本：内容 `schemaVersion` 7、`astVersion` 4；`PROTOCOL_VERSION = 9`、`GameState.schemaVersion = 7`、`RULES_VERSION = 7`。
- 本轮已实现 `CastSpell`、环位池与攻击/豁免；后续实现专注/反应时再升版本并同步 `HANDOFF.md` §15、[DATA_FORMAT.md](DATA_FORMAT.md) 与 [PROJECT_MAP.md](../PROJECT_MAP.md)。
- 内容版本：spell 实体修改 `version` 自增；`contentHash` 仍只含 `id@version` + ruleset + schema/AST 版本；`presentation`/资产不进哈希。
- 状态哈希：`spellcasting.slots`（含 `used`）与专注引用（实现时）进入权威状态；`remaining`/`LegalActions`/事件不进哈希。调度/骰子全部走 `rng`，VSM 检测不取 RNG。

---

## 10. 完整示例

> 示例使用已实现的 spell damage `resolution`（attack / save half）；Fireball 的 DEX 豁免与半伤、Fire Bolt 的法术攻击均已落地。

### 10.1 Fireball（3 环，区域 + 升环）

```json
{
  "kind": "spell",
  "schemaVersion": 7,
  "id": "dnd_5e.spell.fireball",
  "version": 1,
  "ruleset": "2024",
  "name": "Fireball",
  "description": "A bright streak flashes to a point within range and blossoms into a 20-foot-radius sphere of fire.",
  "level": 3,
  "school": "evocation",
  "castingTime": { "kind": "action", "count": 1 },
  "components": {
    "verbal": true,
    "somatic": true,
    "material": {
      "text": "a ball of bat guano and sulfur",
      "costGp": 0,
      "consumed": false
    }
  },
  "targeting": {
    "kind": "area",
    "area": {
      "shape": "sphere",
      "origin": {
        "kind": "selected",
        "selected": { "ref": "$args.point" }
      },
      "affects": "all",
      "rangeFt": 150,
      "radiusFt": 20,
      "metric": "euclidean"
    }
  },
  "duration": { "kind": "instant" },
  "concentration": false,
  "ritual": false,
  "effects": [
    {
      "id": "damage",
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
              "parts": [
                {
                  "damageType": "fire",
                  "amount": {
                    "base": "8d6",
                    "scaling": { "metric": "slotLevel", "perStep": "1d6" }
                  }
                }
              ],
              "resolution": { "kind": "save", "ability": "dex", "onSuccess": "half" }
            }
          ]
        }
      ]
    }
  ],
  "presentation": { "icon": "dnd_5e:spell.fireball" }
}
```

- 3 环：`8d6`；4 环：`9d6`；… 9 环：`14d6`（`steps = slotLevel - 3`）。
- 真实火球使用 spell damage 的 `resolution: { kind: "save", ability: "dex", onSuccess: "half" }`（已实现）。

### 10.2 Cure Wounds（1 环，治疗 + 施法属性 + 升环）

```json
{
  "kind": "spell",
  "schemaVersion": 7,
  "id": "dnd_5e.spell.cure_wounds",
  "version": 1,
  "ruleset": "2024",
  "name": "Cure Wounds",
  "description": "A creature you touch regains hit points.",
  "level": 1,
  "school": "abjuration",
  "castingTime": { "kind": "action", "count": 1 },
  "components": {
    "verbal": true,
    "somatic": true,
    "material": null
  },
  "targeting": { "kind": "unit", "rangeFt": 5 },
  "duration": { "kind": "instant" },
  "concentration": false,
  "ritual": false,
  "effects": [
    {
      "id": "heal",
      "actions": [
        {
          "op": "heal",
          "target": { "ref": "$target" },
          "amount": {
            "base": "2d8",
            "bonus": { "ref": "$spell.abilityMod" },
            "scaling": { "metric": "slotLevel", "perStep": "2d8" }
          }
        }
      ]
    }
  ]
}
```

### 10.3 Fire Bolt（戏法，按角色等级缩放）

```json
{
  "kind": "spell",
  "schemaVersion": 7,
  "id": "dnd_5e.spell.fire_bolt",
  "version": 1,
  "ruleset": "2024",
  "name": "Fire Bolt",
  "description": "A mote of fire streaks toward a target within range.",
  "level": 0,
  "school": "evocation",
  "castingTime": { "kind": "action", "count": 1 },
  "components": {
    "verbal": true,
    "somatic": true,
    "material": null
  },
  "targeting": { "kind": "unit", "rangeFt": 120 },
  "duration": { "kind": "instant" },
  "concentration": false,
  "ritual": false,
  "effects": [
    {
      "id": "damage",
      "actions": [
        {
          "op": "damage",
          "target": { "ref": "$target" },
          "parts": [
            {
              "damageType": "fire",
              "amount": {
                "base": "1d10",
                "scaling": {
                  "metric": "characterLevel",
                  "thresholds": [5, 11, 17],
                  "perStep": "1d10"
                }
              }
            }
          ],
          "resolution": { "kind": "attack" }
        }
      ]
    }
  ]
}
```

- 角色 1–4 级：`1d10`；5–10 级：`2d10`；11–16 级：`3d10`；17+ 级：`4d10`。
- 实际火矢使用 spell damage 的 `resolution: { kind: "attack" }`（已实现）。

### 10.4 一次 `CastSpell` 校验与结算

以下使用 §8.2 模板中的 3 环位：

```json
{
  "kind": "CastSpell",
  "unitId": "pc.wizard",
  "spellId": "dnd_5e.spell.fireball",
  "slotPoolId": "class.wizard",
  "slotLevel": 3,
  "areaAim": { "origin": { "x": 7, "y": 5, "z": 1 } }
}
```

流程：

1. 校验 `pc.wizard` 为 active、已知/已准备 `fireball`、动作可用、`class.wizard` 的 3 环 `used < max`。
2. VSM：`verbal` 可发音；`somatic` 至少一只可用手；`material` 普通材料，由法器/材料包替代（若持有）。
3. 校验 `areaAim.origin` 与 `rangeFt: 150`；`resolveAreaCells` 解析 20 尺球；目标单位按 `affects: "all"` 收集（[EFFECT_FORMAT.md](EFFECT_FORMAT.md) §5.9）。
4. 提交：扣 Action、`class.wizard` 的 level 3 `used += 1`；写施法上下文；产生 `SpellCast`。
5. 执行 `effects[0]` 的 `forEach`：每个 `$unit` 结算 `damage`；`ScaledAmount` 用 `slotLevel - 3 = 0` 步，即 `8d6`；所有骰子按 `rng` 顺序消耗。
6. 返回快照：`slots` 中的 `used` 已更新；UI 以快照为准并播放事件。

若改送 `slotLevel: 4` 且角色只有 1–3 环池，返回 `NO_SLOT`；若送 `slotLevel: 2`（低于基础环），返回 `SLOT_LEVEL_INVALID`；若目标不在 150 尺内，返回 `OUT_OF_RANGE`/`CAST_TARGET_INVALID`，不扣环位。

---

## 11. 推迟项

| 项 | 状态 | 说明 |
|---|---|---|
| 施法攻击/豁免动作 op | 推迟 | 火球半伤、火矢攻击检定等依赖 Effect 动作目录（`rollSave`/攻击分支）冻结 |
| 反应法术与反应触发条件 | 推迟 | Shield/Counterspell 的触发窗口、`reaction` 触发字段、Respond 参数；见 [GAME_LOOP.md](GAME_LOOP.md) §7 |
| 专注完整状态/CON 豁免 | 推迟 | 本文只定义 `concentration: true` 的钩子与结束规则；状态字段与伤害触发随 GAME_LOOP 专注实现冻结 |
| 仪式与分钟/小时施法 | 推迟 | `minute`/`hour` castingTime 与长休/短休命令 |
| 材料消耗与库存事务 | 推迟 | 消耗的物品移除/数量扣减、背包嵌套查找、货币价值换算；本轮只定义检测与结果 |
| 多职业施法者等级表 | 推迟 | 池的合并/派生由未来 class 内容/规则实现；模板先直接写 `max` |
| 先天/物品施法来源 | 推迟 | `InnateSpellcasting`、法术卷轴、法杖充能等非环位来源；可复用同一 VSM 检查与 spell 结构，`CastSpell` 增加来源枚举/物品来源 |
| 法术卷轴/物品引用 spell | 推迟 | item 的 `spellId` 字段与消耗规则；见 [OBJECT_FORMAT.md](OBJECT_FORMAT.md) |
| 学习/准备法术变更 | 推迟 | 升级、准备列表替换、法术书；当前 `known/prepared` 为内容模板静态值 |
| 升环影响目标数/投射物数等非金额字段 | 推迟 | 当前仅 `ScaledAmount` 支持升环/戏法缩放；其他缩放字段后续扩展 |
| 法术位恢复特性/短休长休命令 | 推迟 | 只定义池的 `recharge` 语义，不定义休息流程 |
| 法术图标/粒子资源 | 推迟 | `presentation.icon` 仅键约定；音效/动画由主题层后续处理 |

---

## 12. 与其他文档的关系

- 包结构、manifest、信封、ID、AST、哈希：[DATA_FORMAT.md](DATA_FORMAT.md) §3–§8。
- Effect 结构、触发器、持续时间、目标/区域、`EffectInstance`：[EFFECT_FORMAT.md](EFFECT_FORMAT.md)。
- Trigger/Probe 与 VSM 的边界：[TRIGGER_PROBE.md](TRIGGER_PROBE.md) §3.3。
- 物品/装备、法器/材料包与 spell 引用：[OBJECT_FORMAT.md](OBJECT_FORMAT.md)。
- 动作经济、`CastSpell`、Prompt/反应、专注、同步：[GAME_LOOP.md](GAME_LOOP.md) §2.3–§2.6、§6、§7。
- 资源包 `spells/` 布局、资产键、作者流程：[RESOURCE_PACK.md](RESOURCE_PACK.md) §2–§4。
- 文档索引与落地顺序：[INDEX.md](INDEX.md)。
