# OBJECT_FORMAT.md — 物品与效果数据格式

| 项 | 值 |
|---|---|
| 状态 | **设计稿**：物品、装备属性、被动修正、效果与 Effect 区域目标（POI + sphere/cube/cone）；运行时代码尚未实现 |
| 范围 | 背包/装备物品：武器、护甲、盾牌、消耗品、饰品、工具、弹药、容器、宝石 |
| 不在本文件 | 生物属性（见 [DATA_FORMAT.md](DATA_FORMAT.md) §6.1）；放置物件（门/墙/宝箱，见 [MAP_FORMAT.md](MAP_FORMAT.md)） |
| 内容 schema | `schemaVersion: 2`；`packFormat: 1`；严格 JSON |
| 运行时现状 | `EquippedItem` / `WeaponProfile` / `ArmorProfile` / `ShieldProfile` / `Modifier` 已存在；`EffectInstance` 仅有 `id/effectId/sourceId/modifiers`；触发器、持续时间、区域目标为**计划字段**；区域几何见 §10.4 |

本文件定义**一件物品由什么构成**，以及物品效果（Effect）的表达方式。它只补充 `DATA_FORMAT.md` 的实体信封、ID、AST 与哈希规则，不重复定义这些机制。

---

## 1. 范围与三层模型

### 1.1 什么算 object

本文件的 object 指**背包/装备物品**：

- 武器、护甲、盾牌；
- 消耗品（药水、卷轴、弹药）；
- 饰品（戒指、护身符、斗篷）；
- 工具、容器；
- 宝石（本轮仅作为价值物）。

**放置物件**（门、墙、宝箱、陷阱）不在此列：它们由 [MAP_FORMAT.md](MAP_FORMAT.md) 定义，使用独立的 `object` 内容 kind（`objects/*.json`）与地图 placement，对应运行时 `WorldObjectCore`。`item` 只负责背包/装备物品。

### 1.2 三层模型

| 层 | 回答的问题 | 字段 | 生命周期 | 例子 |
|---|---|---|---|---|
| **Trait（装备属性）** | 这件东西「是什么」 | `weapon` / `armor` / `shield` / `container` | 装备时激活，卸下时失效 | 长剑 1d8、链甲 AC16、盾牌 +2 |
| **Modifier（被动修正）** | 装备后「恒定改变哪个数值」 | `modifiers[]` | 装备/卸下时增减 | 防护戒指 +1 AC、链甲隐匿劣势标记 |
| **Effect（效果）** | 「在什么时机发生什么」 | `effects[]` | 由触发器与持续时间管理 | 命中 +1d6 火焰、使用后治疗、3 回合后消失 |
| **Uses（资源）** | 「还能用几次」 | `uses` | 使用/充能时变化 | 药水 1 次、法杖 3 充能 |

判定规则：

1. **静态、始终为真、随槽位生效的数值** → Trait。武器伤害、护甲 AC、盾牌加值属于这一层。
2. **恒定数值增减、没有触发时机** → Modifier。+1 AC 的戒指、技能的恒定加值属于这一层。
3. **有触发时机、有条件、有持续时间、有目标** → Effect。命中时附加伤害、使用时治疗、持续 3 回合的灼烧属于这一层。
4. **资源/充能** → `uses`。使用后消失的消耗品用 `destroyOnUse`。
5. **另一件物品的挂载（镶嵌）** → 本轮不定义；宝石只作为价值物。

> 「若干回合后自行消失」是 **Effect 的 `duration`**，不是物品消耗。物品被用掉是 `destroyOnUse` 或 `uses` 归零。

---

## 2. 为什么武器/护甲不放进 effects

这是本文件最重要的设计选择。把 weapon/armor 也写成 Effect 的「统一模型」看起来更简洁，但会付出以下代价：

1. **派生必须解释效果列表**。现有 `engine/core/derive/armor.ts` 直接读 `equipment[].armor`，`derive/attack.ts` 读 `actions[].attack`；若全部走 effects，每次算 AC/攻击都要扫描并解释效果，破坏「状态只存构成、派生是纯函数」的简单性。
2. **校验变弱**。Trait 可以要求「武器必须有伤害/射程」「护甲必须有 base AC/DEX cap」；统一 effects 后，需要跨 effect 的复杂校验才能发现「两个 armorTrait」「缺伤害」「槽位冲突」。
3. **UI 需要解释器**。物品卡要显示 AC、伤害、射程；Trait 可以直接读，统一 effects 则需要引擎额外投影一份摘要，或者让 UI 也懂效果 AST。
4. **定义与执行混淆**。`damage` op 是动作结果；武器的 1d8 是静态概况。把两者塞进同一层，会让「这件武器能做什么」和「这次攻击发生了什么」难以区分。
5. **生命周期不同**。Trait/Modifier 跟随装备状态；Effect 还有触发、持续时间、叠加。混在一起会让装备/卸下与效果到期互相纠缠。

### 2.1 方案对比

| 维度 | A. traits + modifiers + effects（推荐） | B. 全部作为 Effect | C. traits + effects（无 modifiers） |
|---|---|---|---|
| 派生复杂度 | 低：直接读 trait | 高：每次解释 effects | 中：passive effect 仍需解释 |
| 校验强度 | 强：类型化字段 + 槽位 | 弱：需跨 effect 校验 | 中 |
| UI 渲染 | 直接读 trait | 需解释器或摘要投影 | 中 |
| 混合物品 | 自然（trait + effects） | 自然 | 自然 |
| 被动加值 | 独立 modifiers，位置明确 | passive effect，容易膨胀 | passive effect，位置模糊 |
| 装备/卸下生命周期 | 清晰 | 与 effect 生命周期混合 | 中 |
| 内容扩展 | 新 trait 字段 | 新 effect 类型 | 新 trait 字段 |
| 作者认知负担 | 需理解三层边界 | 单一列表但语义杂 | 两层但被动加值位置模糊 |

**结论：采用 A。** 边界清晰、派生简单、校验强，并且与现有运行时 `EquippedItem` 完全对齐。

---

## 3. 物品分类

| `category` | 说明 | 典型 traits | 典型 effects |
|---|---|---|---|
| `weapon` | 近战/远程武器 | `weapon` | onHit、onCrit |
| `armor` | 轻/中/重甲 | `armor` | onHitBy、passive |
| `shield` | 盾牌 | `shield`（可兼 `weapon`） | onHitBy |
| `consumable` | 药水、卷轴、弹药 | 无 | onUse、duration |
| `trinket` | 戒指、护身符、斗篷 | 无 | modifiers、passive/onTurnStart |
| `tool` | 工具、乐器、盗贼工具 | 无 | onUse、check 修正 |
| `ammunition` | 箭、矢、弹丸 | 无 | onHit（作为弹药时） |
| `container` | 背包、次元袋 | `container` | passive |
| `gem` | 宝石/珠宝，**仅价值物** | 无 | 无（本轮） |
| `other` | 其他 | 视情况 | 视情况 |

`gem` 本轮只有 `rarity`/`cost`/`weight`/`description`，不定义 traits、modifiers 或 effects，也不定义镶嵌。不可装备物品的 `equip` 写 `null`（或省略）。

---

## 4. 内容信封与身份字段

物品复用 `DATA_FORMAT.md` §5.1 的实体信封：

```json
{
  "kind": "item",
  "schemaVersion": 2,
  "id": "core.item.longsword",
  "version": 1,
  "ruleset": "2024",
  "name": "Longsword",
  "description": "A martial melee weapon.",
  "presentation": {
    "token": "core:longsword"
  }
}
```

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `kind` | `"item"` | 是 | 与所在目录 `items/` 一致 |
| `schemaVersion` | 整数 | 是 | 当前 2 |
| `id` | 字符串 | 是 | `<packId>.item.<snake_case>` |
| `version` | 正整数 | 是 | 内容修改必须自增 |
| `ruleset` | `"2014"` \| `"2024"` | 否 | 若存在必须等于 manifest |
| `name` | 字符串 | 是 | 展示名 |
| `description` | 字符串 | 否 | 代替注释 |
| `presentation` | 对象 | 否 | 只含主题/资源引用；不进 `contentHash` |

身份与展示字段：

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `category` | 枚举 | 是 | 见 §3 |
| `rarity` | 枚举 | 否 | `common` / `uncommon` / `rare` / `very_rare` / `legendary` / `artifact` |
| `cost` | `{ amount, unit }` | 否 | `unit`：`cp` / `sp` / `ep` / `gp` / `pp` |
| `weight` | 数字 | 否 | 磅 |
| `tags` | 字符串数组 | 否 | 供 AST `hasTag` 使用 |

---

## 5. 装备槽与装备条件

```json
{
  "equip": {
    "slots": ["mainHand"],
    "hands": 1,
    "attunement": { "required": false }
  }
}
```

| 字段 | 类型 | 说明 |
|---|---|---|
| `equip` | 对象 \| null | `null` 表示不可装备（消耗品、宝石等） |
| `equip.slots` | 枚举数组 | 允许的槽位：`armor`、`shield`、`mainHand`、`offHand`、`ring1`、`ring2`、`amulet`、`other` |
| `equip.hands` | 0 / 1 / 2 | 2 表示占 mainHand + offHand；0 表示不占手 |
| `equip.attunement` | 对象 | `{ required: boolean, by?: string }`；同调要求 |

规则：

- 装备时必须检查 `slots` 是否包含目标槽位。
- 双手武器占两个手部槽；装备时若另一只手已有物品，必须拒绝或先卸下。
- 需要同调的物品可以装备但**不生效**，直到完成同调；`whileAttuned` 的效果只在同调后激活。
- `equip` 为 `null` 的物品不能被放进装备槽；它们使用 `onUse` 或作为背包物品存在。

---

## 6. Trait：武器

```json
{
  "weapon": {
    "kind": "melee",
    "category": "martial",
    "ability": "str",
    "damage": { "dice": "1d8", "type": "slashing" },
    "versatile": { "dice": "1d10" },
    "rangeFt": 5,
    "magicBonus": 0,
    "properties": ["versatile"],
    "mastery": "sap"
  }
}
```

| 字段 | 类型 | 必填 | 说明 | 运行时映射 |
|---|---|---|---|---|
| `kind` | `melee` \| `ranged` | 是 | 近战/远程 | `WeaponProfile.kind` |
| `category` | `simple` \| `martial` | 是 | 熟练类别 | 用于装备时判断 `proficient` |
| `ability` | `str` \| `dex` \| `finesse` | 是 | `finesse` 表示取 Str/Dex 较高者 | `WeaponProfile.ability`（当前只支持 str/dex） |
| `damage` | `{ dice, type }` | 是 | 骰子字符串 `XdY` + 伤害类型 | `WeaponProfile.damageDice`（类型为扩展字段） |
| `versatile` | `{ dice }` | 否 | 双手持握时的伤害骰 | 扩展字段 |
| `rangeFt` | 正整数 | 是 | 近战触及 / 远程常规射程 | `WeaponProfile.rangeFt` |
| `longRangeFt` | 正整数 | 否 | 远程最大射程 | 扩展字段 |
| `thrown` | `{ normalFt, longFt }` | 否 | 投掷射程 | 扩展字段 |
| `properties` | 字符串数组 | 否 | `finesse`、`light`、`heavy`、`two_handed`、`versatile`、`thrown`、`reach`、`ammunition`、`loading`、`special` | 扩展字段 |
| `mastery` | 字符串 | 否 | 2024 武器精通 | 扩展字段 |
| `magicBonus` | 整数 | 否 | 攻击与伤害的魔法加值 | `WeaponProfile.magicBonus` |
| `extraDamage` | 数组 | 否 | 每次命中都附加的固定伤害，如 `[{ "dice": "1d6", "type": "fire" }]` | 扩展字段；条件性附加伤害用 Effect |

**`proficient` 不是物品属性。** 它取决于持有者的武器熟练；运行时在装备时把「持有者是否熟练」烘焙进 `WeaponProfile.proficient`。内容只描述武器的类别与属性。

**双手/versatile：** `equip.hands: 2` 表示必须双手持握；`versatile` 武器可在单/双手间切换，运行时需要记录当前持握方式，并据此选择 `damage` 或 `versatile.dice`。

**灵巧（finesse）：** 攻击加值与伤害加值取 Str/Dex 调整值较高者。当前运行时 `WeaponProfile.ability` 只接受单个能力键；`finesse` 是内容层的扩展，运行时实现时需要派生函数取优。

**字段一致性：** `ability: "finesse"` 应与 `properties` 中的 `finesse` 一致；`equip.hands: 2` 应与 `properties` 中的 `two_handed` 一致。两者同时存在是为了分别满足「运行时攻击规则」与「5E 关键字/专长判定」；加载期应校验一致性，避免同一件事写两遍且互相矛盾。

---

## 7. Trait：护甲与盾牌

### 7.1 护甲

```json
{
  "armor": {
    "category": "heavy",
    "baseAc": 16,
    "dexCap": 0,
    "strengthRequirement": 13,
    "stealthDisadvantage": true
  }
}
```

| 字段 | 类型 | 必填 | 说明 | 运行时映射 |
|---|---|---|---|---|
| `category` | `light` \| `medium` \| `heavy` | 是 | 护甲类别 | `ArmorProfile.category` |
| `baseAc` | 正整数 | 是 | 无魔法的基础 AC | `ArmorProfile.baseAc` |
| `dexCap` | 整数 \| null | 是 | 0 表示不加 DEX；null 表示完整 DEX；其他值为上限 | `ArmorProfile.dexCap` |
| `strengthRequirement` | 正整数 | 否 | 力量不足的惩罚（2014 速度 -10；2024 护甲训练） | 扩展字段 |
| `stealthDisadvantage` | 布尔 | 否 | 隐匿检定劣势 | 扩展字段；需要 roll-context 模型 |
| `donDoff` | 对象 | 否 | 穿脱时间 | 扩展字段，不影响战斗 |

**魔法 AC 加值不要写进 `baseAc`。** 用 `modifiers` 表达（`target: "ac"`），否则基础 AC 与魔法加值会变成两个来源，派生与显示都容易重复。

### 7.2 盾牌

```json
{
  "shield": {
    "bonus": 2
  }
}
```

| 字段 | 类型 | 必填 | 说明 | 运行时映射 |
|---|---|---|---|---|
| `bonus` | 正整数 | 是 | AC 加值，通常 +2 | `ShieldProfile.bonus` |

盾牌可同时拥有 `weapon` trait（盾击）与 `armor`/`modifiers`。装备槽通常是 `offHand`，由 `equip.slots` 声明。

---

## 8. Trait：容器

```json
{
  "container": {
    "capacityLb": 500,
    "extradimensional": true
  }
}
```

| 字段 | 类型 | 说明 |
|---|---|---|
| `capacityLb` | 数字 | 可容纳重量 |
| `capacityCuFt` | 数字 | 可容纳体积（可选） |
| `extradimensional` | 布尔 | 次元袋类效果 |
| `preserves` | 布尔 | 是否保鲜（可选） |

容器内容物由 [MAP_FORMAT.md](MAP_FORMAT.md) §7.3 的共享 `Backpack` 定义：`character` 与 `object` 使用同一结构（`capacity` + `entries`，entry 可嵌套容器，深度 ≤ 4）。本文件只定义容器的静态容量；运行时内容物/拾取/放入属于后续实现。

---

## 9. Modifier：被动修正

Modifier 是**恒定数值修正**，没有触发时机、没有持续时间。它与运行时 `ModifierSchema` 完全一致，可直接复用。

```json
{
  "id": "ring-protection-ac",
  "target": "ac",
  "value": 1,
  "op": "add",
  "bonusType": "untyped",
  "appliesTo": null
}
```

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | 字符串 | 稳定来源 id；同一单位内同 id 只生效一次 |
| `target` | 枚举 | `ac`、`attack`、`damage`、`save`、`check`、`speed`、`maxHp`、`initiative`、`spellSaveDc` |
| `value` | 整数 | 修正值 |
| `op` | 枚举 | `add`、`set`、`min`、`max`、`multiply` |
| `bonusType` | 枚举 | `untyped`、`armor`、`shield`、`natural`、`deflection`、`circumstance`、`morale` |
| `appliesTo` | 字符串 \| null | `null`/`all` 或具体 action id、ability key、skill key、speed mode |

叠加规则（与 `engine/core/derive/modifiers.ts` 一致）：

- 同 `bonusType` 不叠加（取最高加值与最差减值）；`untyped` 可叠加。
- `set` 是替换语义；存在 `set` 时忽略 `add`。
- 结算顺序：`set` → `min`/`max` → `add`。
- 优势/劣势**不是** Modifier；它是 roll-context 标记（如护甲的隐匿劣势），本轮只作为 trait 字段记录。

**哪些放 Modifier：** 防护戒指的 +1 AC/豁免、斗篷的 +1 豁免、鞋子的 +5 速度、武器的条件性攻击加值（若有明确 `appliesTo`）。**哪些不放：** 需要触发时机的加值（如「命中后下一次攻击 +2」）→ Effect。

---

## 10. Effect：物品效果

Effect 描述**在某个时机发生什么**。物品可以有若干并列的 Effect；每个 Effect 独立解析、独立计时。

### 10.1 结构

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
| `id` | 字符串 | 是 | 物品内唯一；或引用可复用 Effect 时写完整 id |
| `name` | 字符串 | 否 | 展示名 |
| `trigger` | 枚举 | 是 | 见 §10.2 |
| `target` | 枚举 | 是 | 见 §10.4 |
| `area` | 对象 \| null | `target: "area"` 时必填 | 区域目标；见 §10.4 |
| `priority` | 整数 | 否 | 同事件内排序；默认 0，降序 |
| `condition` | AST 条件 \| null | 否 | 复用 `DATA_FORMAT.md` §7.2；为 null 表示总是触发 |
| `actions` | AST op 数组 | 是 | 复用 `DATA_FORMAT.md` §7.3 |
| `duration` | 对象 | 是 | 见 §10.3；`instant` 表示立即结算、不建实例 |
| `stacking` | 对象 | 否 | 见 §10.5 |
| `uses` | 对象 \| null | 否 | `{ max, recharge }`；引用可复用 Effect 时可覆盖 |
| `consume` | 对象 | 否 | `{ resource: "reaction" }` 等，走 `prompt` 的 consume 语义 |

### 10.2 触发器

> 本节的 `trigger` 枚举是**物品侧的语义标签**；真正的触发条件、AND/OR 组合、变量与事件监听（Probe）见 [TRIGGER_PROBE.md](TRIGGER_PROBE.md)。标签到事件 kind 的映射见 TRIGGER_PROBE §6.1。

| `trigger` | 时机 | 典型用途 |
|---|---|---|
| `passive` | 装备/同调期间持续 | 非数值的持续行为；**数值加值优先用 Modifier** |
| `onEquip` | 装备完成后 | 绑定、唤醒、获得临时资源 |
| `onUnequip` | 卸下前 | 解除绑定、移除持续效果 |
| `onUse` | 主动使用物品 | 药水、卷轴、法杖 |
| `onHit` | 物品命中目标后 | 火焰剑、毒刃 |
| `onHitBy` | 持有者被命中后 | 护甲反伤、护盾格挡 |
| `onTurnStart` | 持有者回合开始 | 持续治疗、资源回复 |
| `onTurnEnd` | 持有者回合结束 | 持续伤害、倒计时 |
| `onRoundStart` | 新一轮开始 | 全局光环 |
| `onRoundEnd` | 本轮结束 | 回合数计时 |
| `onDamageTaken` | 持有者受到伤害后 | 减伤、反击 |

触发顺序（与 `DATA_FORMAT.md` §7.6 一致）：`priority` 降序 → trigger id 字典序 → effects 数组顺序。所有随机走引擎 `rng`。

### 10.3 持续时间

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

- 用户提到的「若干回合后自行消失」= `{ "kind": "rounds", "value": N }`。
- `instant` 效果不产生 `EffectInstance`；其他持续时间产生实例，实例 id 由 `GameState.effectSeq` 分配（计划中）。
- 到期应产出 `EffectExpired` 事件（计划中）；当前事件集没有该事件。

### 10.4 目标

| `target` | 含义 |
|---|---|
| `self` / `wearer` | 物品的持有者 |
| `target` | 触发动作的目标（攻击目标、被治疗者等） |
| `attacker` | 触发 `onHitBy`/`onDamageTaken` 的攻击者 |
| `source` | 效果来源 |
| `area` | 区域目标；**必须提供 `area` 字段**；见 §10.4.1–§10.4.15 |
| `allies` | 持有者阵营的友方 |
| `enemies` | 持有者阵营的敌方 |

AST 内的 `{ "ref": "$self" }` / `$target` / `$source` 与上表配合；物品的 `$self` 指持有者（见 `DATA_FORMAT.md` §7.1）。`target: "area"` 时 `$target` 不再表示“区域内的单位”；区域动作使用 `$area` / `$unit`（见 §10.4.9–§10.4.10）。

---

#### 10.4.1 两种区域与挂载规则

- **放置区域**：`MAP_FORMAT.md` §8.1 的 `rect` / `circle`，使用绝对地图坐标；地图触发器与持久地形使用。
- **效果区域**：本节 `point` / `sphere` / `cube` / `cone`，相对 POI；由 Effect 在运行时解析。
- 二者共享“格中心 POI + 格足迹”约定；`point` ≡ 1×1 `rect`。
- `Effect.target === "area"` ⇔ `Effect.area` 必须存在；其他 target 时 `area` 禁止出现；action 级不允许 `area`。
- `Effect.condition` 在区域解析前求值，**不得引用 `$area`**；条件里可用 `inArea` Probe（见 `TRIGGER_PROBE.md` §4、§5.5）。
- 区域只属于 Effect；`spell` / `trigger` 需要区域时，通过其 Effect 表达。

#### 10.4.2 `AreaSpec`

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
| `origin` | 是 | 全部 | POI 来源；见 §10.4.3 |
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

#### 10.4.3 坐标模型与 POI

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

#### 10.4.4 方向：cube `direction` 与 cone `axisDeg`/`spreadDeg`

- `point` / `sphere` 禁止方向字段。
- `cube` 必须有 `direction`，取值为 `N/E/S/W` 或 `aimed`；`aimed` 时施放命令必须给出四正向之一。
- `cone` 必须有 `axisDeg`（0–359 整数，1° 步长）与 `spreadDeg`（1–180 整数）；`axisDeg` 也可写 `aimed`/`towardTarget`。
- 角度约定：**0° = 北（-y），90° = 东（+x），180° = 南（+y），270° = 西（-x），顺时针**；单位轴向量 `a = (sin θ, -cos θ)`（格坐标 x 向东、y 向南）。
- `towardTarget`：由 POI 格中心指向触发目标格中心求方位角 `atan2(dx, -dy)`，归一到 0–359 并四舍五入到 1°；无触发目标或与 POI 同格 → `EffectSkipped`。不要求八向对齐。
- `aimed`：施放命令必须提供 `axisDeg`（cone）或 `direction`（cube）；若 `origin.kind === "selected"`，还必须提供 origin。
- `spreadDeg` 是**总散射角**；足迹判定用半角 `spreadDeg/2`；`180` 表示半平面。
- `spreadDeg` 以 1° 为粒度；5E 的 53.13° 取 53°。

#### 10.4.5 `point`

- 足迹 = `{ (ox,oy) }`，1 格。
- 等价于 1×1 `rect`；与 `MAP_FORMAT.md` 的单点触发器语义一致。
- origin 格固定包含；`includeOrigin` 不可写。

#### 10.4.6 `sphere`

- `r = radiusFt / 5`；包围盒 `[ox-r, ox+r] × [oy-r, oy+r]`。
- 对每格中心：
  - `euclidean`：`(dx*5)² + (dy*5)² <= radiusFt²`（等价于 `dx²+dy² <= r²`）
  - `chebyshev`：`max(|dx|,|dy|)*5 <= radiusFt`
- 中心格包含；默认 `euclidean`。
- 参考格数：20 尺半径 = 49 格；15 尺半径 = 29 格。
- `rangeFt` 只限制 POI，不裁剪球体；球可以超出射程。

#### 10.4.7 `cube`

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

#### 10.4.8 `cone`（任意角度轴线 + 可调散射角）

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

#### 10.4.9 单位选择与 `$area`

1. 候选：`state.units` 中 `status === "active"` 且 `tier !== "worldObject"` 的单位（本轮区域只作用于生物）。
2. 占据格：本轮用 `position` 单格；大体型多格足迹推迟。
3. 任一占据格 ∈ 足迹 → 命中；按 unit id 去重。
4. `affects`：
   - `all`：所有 active 生物；
   - `allies` / `enemies`：与来源单位 `$self` 的 `faction` 比较（与 `engine/core/identity.ts` 的 `isHostile` 语义一致：不同 faction 即敌对）；来源 = 效果来源单位（物品为穿戴者，法术为施法者）。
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
- `$area` 的字段在 `DATA_FORMAT.md` §7.1 登记；`inArea` Probe 见 §10.4.12。

#### 10.4.10 `forEach`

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

#### 10.4.11 持久区域与 `EffectInstance.area`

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

#### 10.4.12 与地图触发器、`inArea`、`AreaEntered/Left` 的关系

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

#### 10.4.13 校验、上限与错误码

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

#### 10.4.14 示例

> 示例中的 `damage` 是简化结算；真实火球/燃烧之手需要 `rollSave` 与半伤分支，`rollSave` 的完整字段随 `DATA_FORMAT.md` §7.3 后续冻结。示例只验证 `area` 结构。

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

#### 10.4.15 推迟项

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

### 10.5 叠加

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

`key` 默认等于 effect id；不同物品的相同效果可以用同一个 key 合并。

### 10.6 内联与引用

- **内联**：`item.effects[]` 直接写完整定义，适合物品专属行为。
- **引用**：`item.effects[]` 写 `{ "effectId": "core.effect.flask_of_fire" }`，引用 `DATA_FORMAT.md` 的 `effect` 内容实体；可附带少量 `overrides`（如 `duration`、`uses`）。
- 校验：每个 effect 条目必须有 `effectId` 或 `actions` 之一，不能两者都为空；引用必须解析到 `kind: "effect"`。

### 10.7 使用次数与消耗

```json
{
  "uses": { "max": 3, "recharge": "dawn" },
  "destroyOnUse": false
}
```

| 字段 | 类型 | 说明 |
|---|---|---|
| `uses.max` | 正整数 | 最大次数/充能 |
| `uses.recharge` | 枚举 | `never`、`dawn`、`shortRest`、`longRest`、`turn`、`round` |
| `destroyOnUse` | 布尔 | 使用后物品消失（药水、卷轴） |

运行时需要记录 `remaining`；当前 `ActionRef.uses` 已有类似结构，但物品级 `charges` 是计划字段。

---

## 11. 完整示例

### 11.1 长剑

```json
{
  "kind": "item",
  "schemaVersion": 2,
  "id": "core.item.longsword",
  "version": 1,
  "ruleset": "2024",
  "name": "Longsword",
  "category": "weapon",
  "rarity": "common",
  "cost": { "amount": 15, "unit": "gp" },
  "weight": 3,
  "equip": { "slots": ["mainHand"], "hands": 1 },
  "weapon": {
    "kind": "melee",
    "category": "martial",
    "ability": "str",
    "damage": { "dice": "1d8", "type": "slashing" },
    "versatile": { "dice": "1d10" },
    "rangeFt": 5,
    "magicBonus": 0,
    "properties": ["versatile"]
  },
  "armor": null,
  "shield": null,
  "modifiers": [],
  "effects": [],
  "uses": null
}
```

### 11.2 +1 火焰长剑

```json
{
  "kind": "item",
  "schemaVersion": 2,
  "id": "core.item.flaming_longsword",
  "version": 1,
  "ruleset": "2024",
  "name": "Flaming Longsword",
  "category": "weapon",
  "rarity": "rare",
  "equip": {
    "slots": ["mainHand"],
    "hands": 1,
    "attunement": { "required": true }
  },
  "weapon": {
    "kind": "melee",
    "category": "martial",
    "ability": "str",
    "damage": { "dice": "1d8", "type": "slashing" },
    "rangeFt": 5,
    "magicBonus": 1,
    "properties": ["versatile"]
  },
  "armor": null,
  "shield": null,
  "modifiers": [],
  "effects": [
    {
      "id": "flaming-on-hit",
      "name": "Flaming",
      "trigger": "onHit",
      "target": "target",
      "actions": [
        {
          "op": "damage",
          "target": { "ref": "$target" },
          "dice": "1d6",
          "damageType": "fire"
        }
      ],
      "duration": { "kind": "instant" }
    }
  ],
  "uses": null
}
```

> 这里没有把 `1d6 火焰` 写进 `weapon.extraDamage`，因为它是「命中时触发」的行为；如果一件武器每次命中都固定附加同类伤害，也可以放在 `extraDamage`，但同一效果不要两处都写。

### 11.3 链甲

```json
{
  "kind": "item",
  "schemaVersion": 2,
  "id": "core.item.chain_mail",
  "version": 1,
  "ruleset": "2024",
  "name": "Chain Mail",
  "category": "armor",
  "rarity": "common",
  "cost": { "amount": 75, "unit": "gp" },
  "weight": 55,
  "equip": { "slots": ["armor"], "hands": 0 },
  "armor": {
    "category": "heavy",
    "baseAc": 16,
    "dexCap": 0,
    "strengthRequirement": 13,
    "stealthDisadvantage": true
  },
  "weapon": null,
  "shield": null,
  "modifiers": [],
  "effects": [],
  "uses": null
}
```

### 11.4 盾牌

```json
{
  "kind": "item",
  "schemaVersion": 2,
  "id": "core.item.shield",
  "version": 1,
  "ruleset": "2024",
  "name": "Shield",
  "category": "shield",
  "rarity": "common",
  "cost": { "amount": 10, "unit": "gp" },
  "weight": 6,
  "equip": { "slots": ["offHand"], "hands": 1 },
  "shield": { "bonus": 2 },
  "weapon": null,
  "armor": null,
  "modifiers": [],
  "effects": [],
  "uses": null
}
```

### 11.5 防护戒指

```json
{
  "kind": "item",
  "schemaVersion": 2,
  "id": "core.item.ring_of_protection",
  "version": 1,
  "ruleset": "2024",
  "name": "Ring of Protection",
  "category": "trinket",
  "rarity": "rare",
  "equip": {
    "slots": ["ring1", "ring2"],
    "hands": 0,
    "attunement": { "required": true }
  },
  "modifiers": [
    {
      "id": "ring-protection-ac",
      "target": "ac",
      "value": 1,
      "op": "add",
      "bonusType": "untyped",
      "appliesTo": null
    },
    {
      "id": "ring-protection-save",
      "target": "save",
      "value": 1,
      "op": "add",
      "bonusType": "untyped",
      "appliesTo": null
    }
  ],
  "effects": [],
  "uses": null
}
```

### 11.6 治疗药水

```json
{
  "kind": "item",
  "schemaVersion": 2,
  "id": "core.item.potion_of_healing",
  "version": 1,
  "ruleset": "2024",
  "name": "Potion of Healing",
  "category": "consumable",
  "rarity": "common",
  "cost": { "amount": 50, "unit": "gp" },
  "weight": 0.5,
  "equip": null,
  "effects": [
    {
      "id": "heal",
      "name": "Heal",
      "trigger": "onUse",
      "target": "self",
      "actions": [
        {
          "op": "heal",
          "target": { "ref": "$self" },
          "dice": "2d4",
          "bonus": 2
        }
      ],
      "duration": { "kind": "instant" }
    }
  ],
  "uses": { "max": 1, "recharge": "never" },
  "destroyOnUse": true
}
```

### 11.7 宝石（仅价值物）

```json
{
  "kind": "item",
  "schemaVersion": 2,
  "id": "core.item.blue_quartz",
  "version": 1,
  "ruleset": "2024",
  "name": "Blue Quartz",
  "category": "gem",
  "rarity": "uncommon",
  "equip": null,
  "cost": { "amount": 100, "unit": "gp" },
  "weight": 0.1,
  "description": "A polished blue quartz."
}
```

宝石没有 `equip`、traits、`modifiers` 或 `effects`；它只是背包中的价值物。

### 11.8 火球项链（Effect 区域示例）

```json
{
  "kind": "item",
  "schemaVersion": 2,
  "id": "core.item.necklace_of_fireballs",
  "version": 1,
  "ruleset": "2024",
  "name": "Necklace of Fireballs",
  "category": "trinket",
  "rarity": "rare",
  "cost": { "amount": 5000, "unit": "gp" },
  "weight": 1,
  "equip": { "slots": ["amulet"], "hands": 0 },
  "modifiers": [],
  "effects": [
    {
      "id": "fireball-bead",
      "name": "Fireball Bead",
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
  ],
  "uses": { "max": 6, "recharge": "never" },
  "destroyOnUse": false
}
```

`uses.max: 6` 表示 6 颗珠子；每使用一次扣 1 次，项链本身不销毁。真实结算应使用 `rollSave`（DC 15 DEX，失败 8d6、成功半伤），此处简化为 `damage` 以聚焦区域结构；`rollSave` 的完整字段随 `DATA_FORMAT.md` §7.3 后续冻结。

---

## 12. 运行时映射与现状

### 12.1 内容 → 运行时

| 内容 | 运行时 | 状态 |
|---|---|---|
| `item.armor` | `EquippedItem.armor`（`ArmorProfile`） | 已实现（scenario 直接构造） |
| `item.shield` | `EquippedItem.shield`（`ShieldProfile`） | 已实现 |
| `item.weapon` | `EquippedItem.weapon`（`WeaponProfile`） | 已实现 |
| `item.modifiers` | `EquippedItem.modifiers`（`Modifier[]`） | 已实现 |
| `item.weapon` | `ActionRef.attack` | 已实现（但当前 `weaponAction()` 读 `actions`，不读 `equipment`） |
| `item.effects` | `EffectInstance` | **计划中**；当前只有 `id/effectId/sourceId/modifiers` |
| `item.uses` | 物品 `charges` | **计划中**；`ActionRef.uses` 只覆盖动作 |
| `item.equip.attunement` | `EquippedItem.attuned` | **计划中** |
| `item.category` | `EquippedItem.category` | **计划中** |

### 12.2 武器双写问题

当前运行时同时存在：

- `EntityCore.equipment[]` 里的 `weapon: WeaponProfile`；
- `EntityCore.actions[]` 里的 `attack: WeaponProfile`。

`engine/core/derive/attack.ts` 的 `weaponAction()` 读 **actions**，`derive/armor.ts` 读 **equipment**。因此武器的攻击概况实际上有两份。

建议（后续实现）：内容只定义 `item.weapon`；装备时由引擎生成/刷新 `ActionRef`，卸下时移除；不要在内容或存档里手写两份。文档在此记录该约束，避免实现时数值漂移。

### 12.3 EffectInstance 的目标形态

当前：

```ts
{ id, effectId, sourceId, modifiers }
```

计划扩展为：

```ts
{
  id: "effect:12",
  effectId: "core.effect.spirit_guardians",
  sourceItemId: null,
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

`area` 仅在 `target: "area"` 的持久效果中出现；瞬时区域不创建实例。`anchor`/`spec` 形态见 §10.4.11；cells/units 是派生值，不进状态哈希。这些是**计划字段**，本轮不实现。`GameState.effectSeq` 已存在但尚未使用，可作为实例 id 来源。

### 12.4 放置物件

门/墙/宝箱等放置物件由 [MAP_FORMAT.md](MAP_FORMAT.md) 定义：

- `object` 内容 kind（`objects/*.json`）描述类型、AC/HP、材质、开启/锁定状态与交互；
- 地图 `layers[].objects[]` 负责 placement（cell 或 edge）与当前状态；
- 运行时映射到已预留的 `WorldObjectCore`。

本文件不覆盖它们的字段；`item` 只负责背包/装备物品。

---

## 13. 生命周期

### 13.1 装备

1. 检查 `equip.slots` 是否包含目标槽位。
2. 检查双手：`hands: 2` 需要两个手部槽都空；盾牌/副手物品与双手武器冲突。
3. 检查同调：`attunement.required` 的物品可以装备，但 traits/modifiers/effects 在完成同调前不生效。
4. 写入 `EquippedItem` 的 `armor`/`shield`/`weapon`/`modifiers`。
5. 生成/刷新对应的 `ActionRef`（武器）。
6. 触发 `onEquip` effects。

### 13.2 卸下

1. 触发 `onUnequip` effects。
2. 移除 `whileEquipped` 的效果实例。
3. 移除 trait/modifier/action。
4. 写回 `equipmentSlots` 与 `equipment`。

### 13.3 使用

1. 检查 `uses.remaining`。
2. 解析 `onUse` 的 `actions`（JSON AST）。
3. 扣减次数/充能；若 `destroyOnUse`，从背包移除。
4. 若效果产生持续时间，创建 `EffectInstance` 并由 `effectSeq` 分配 id。

### 13.4 持续时间

- `rounds`：每轮结束递减；`roundEnd` 是 `DATA_FORMAT.md` §7.4 已列出的事件。
- `turns`：对应单位回合结束递减；`turnEnd` 已列出。
- `untilRest`：短休/长休时移除。
- 归零时移除实例，并产出 `EffectExpired`（**计划事件**，当前事件集没有）。
- 所有时间推进由引擎的回合/轮次驱动，不使用 `Date.now`/定时器/回调（HANDOFF §8 不变量 11、13）。

---

## 14. 校验与版本

加载期应检查：

- `category` 与 traits 的一致性：`weapon` 必须有 `weapon`；`armor` 必须有 `armor`；`shield` 必须有 `shield`。
- `equip.slots` 非空（可装备物品）；槽位枚举合法。
- `weapon.damage.dice` 是合法 `XdY`；`rangeFt` 为正整数。
- `armor.dexCap` 为非负整数或 null；`baseAc` 为正整数。
- `modifiers[].id` 在物品内唯一；`target`/`op`/`bonusType` 合法。
- `effects[]` 的 `trigger`/`duration`/`stacking` 合法；`actions` 通过 AST 校验（`DATA_FORMAT.md` §7.6 的深度/数量限制）。
- 引用的 `effectId`/`conditionId` 存在且 kind 正确。
- `target: "area"` ⇔ `area` 存在；其他 target 时 `area` 必须缺省；action 级禁止 `area`。
- `area` 的 shape 与字段互斥、方向/轴角/散射角、`rangeFt`、`includeOrigin`、`metric`、`movesWith` 按 §10.4.13 校验；未知字段拒绝。
- 区域格数 ≤ 4096；受影响单位 ≤ 64；POI 必须在图层内。
- `$area` 只在 `target: "area"` 的 Effect 中可用；`forEach.over` 本轮只接受 `$area.units`。
- 区域错误码：`AREA_INVALID`、`AREA_OUT_OF_BOUNDS`、`UNKNOWN_AREA_SHAPE`、`AREA_SCOPE_INVALID`、`AREA_FIELD_CONFLICT`、`AREA_ORIGIN_INVALID`、`AREA_DIRECTION_INVALID`、`AREA_RANGE_INVALID`、`AREA_TOO_LARGE`、`AREA_UNIT_LIMIT`、`AREA_EMPTY`。
- 未知字段拒绝；`version` 变化时更新 `contentHash`（仍是 `id@version`）。

版本：

- 当前内容 `schemaVersion: 2`。
- 本轮**不修改代码、不升 schemaVersion/PROTOCOL_VERSION**；本文件只是格式设计。
- 实现 §10.4 的区域字段时，内容 `schemaVersion` 2→3、`astVersion` 1→2；本轮不改。
- 后续实现若新增必填字段或改变语义，必须升 `schemaVersion` 并更新本文件。

---

## 15. 开放问题与推迟项

| 项 | 状态 | 说明 |
|---|---|---|
| 镶嵌（socket）与宝石效果 | 推迟 | 5E 没有通用 socket；宝石本轮仅价值物 |
| 放置物件（门/墙/宝箱） | 已设计 | 见 [MAP_FORMAT.md](MAP_FORMAT.md)：独立 `object` kind + 地图 placement |
| 2024 武器精通（mastery） | 字段预留 | `weapon.mastery` 已列出，运行时未实现 |
| 弹药/装填（ammunition/loading） | 推迟 | 需要攻击序列与弹药消耗模型 |
| 双手/versatile 切换 | 字段预留 | 运行时需记录当前持握方式 |
| 灵巧取优（finesse） | 字段预留 | 运行时派生需取 Str/Dex 较高者 |
| 同调（attunement）运行时 | 推迟 | `EquippedItem.attuned` 计划字段 |
| 物品充能（charges）运行时 | 推迟 | 当前只有 `ActionRef.uses` |
| 效果持续时间 tick | 推迟 | `EffectInstance` 的 `duration/remaining` 计划字段 |
| 效果触发事件 | 推迟 | `EffectExpired` 等事件尚未加入 `GameEvent` |
| 容器内物品管理 | 已设计 | 共享 `Backpack`（[MAP_FORMAT.md](MAP_FORMAT.md) §7.3）；拾取/放入/装备切换后续实现 |
| Effect 区域 `line`/`cylinder`/`emanation` | 推迟 | 本轮只做 point/sphere/cube/cone；`shape` 判别字段可扩展 |
| 网格交点（corner）POI | 推迟 | 本轮 POI 只落在格中心 |
| Effect 区域 3D 高度/跨层柱 | 推迟 | 本轮单层投影；层高/墙高已在地图格式中定义 |
| 区域 LOS/掩护/line of effect | 推迟 | 当前不建模；所有区域视为有 line of effect |
| 大型生物多格覆盖 | 推迟 | 本轮按 `position` 单格判定 |
| 物件（`WorldObjectCore`）区域伤害 | 推迟 | `affects` 本轮只作用于生物 |
| 效果区域 `AreaEntered`/`AreaLeft` | 推迟 | 本轮地图触发器先用；未来载荷含 `effectInstanceId`/`sourceUnitId` |
| 区域移动命令 | 推迟 | 持久区域可重算，但移动/重新瞄准命令未定义 |
| 区域预览 UI | 推迟 | 引擎先实现 `resolveAreaCells`，UI 只读投影 |

---

## 16. 与现有文档的关系

- 实体信封、ID、引用、覆盖、哈希、AST 机制：[DATA_FORMAT.md](DATA_FORMAT.md) §5、§7、§8。
- 运行时分层（`GameObjectCore`/`EntityCore`/`CharacterCore`/`WorldObjectCore`）：[DATA_FORMAT.md](DATA_FORMAT.md) §6.1。
- 派生管线与 `Modifier` 叠加：[engine/core/derive/](../engine/core/derive/)。
- 区域上下文 `$area`、`forEach`、Cell 值类型：[DATA_FORMAT.md](DATA_FORMAT.md) §7.1、§7.3。
- 地图放置区域（`rect`/`circle`）与 Effect 区域的关系：[MAP_FORMAT.md](MAP_FORMAT.md) §8.1；`inArea` Probe：[TRIGGER_PROBE.md](TRIGGER_PROBE.md) §4、§5.5。
- 效果触发器、持续时间与区域目标都是**本文件的设计**；实现时还需要扩展 `EffectInstance`、事件集与回合推进逻辑。
