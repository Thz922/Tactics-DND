# OBJECT_FORMAT.md — 物品与装备数据格式

| 项 | 值 |
|---|---|
| 状态 | **部分实现**：`shared/item.ts`、`engine/content/item-loader.ts`、2024 装备实例化与已装备物品 `effectId` 自动挂载已落地；内联 actions、同调/充能/背包运行期仍为设计稿 |
| 范围 | 背包/装备物品：武器、护甲、盾牌、消耗品、饰品、工具、弹药、容器、宝石 |
| 不在本文件 | Effect（见 [EFFECT_FORMAT.md](EFFECT_FORMAT.md)）；生物属性（见 [DATA_FORMAT.md](DATA_FORMAT.md) §6.1）；放置物件（门/墙/宝箱，见 [MAP_FORMAT.md](MAP_FORMAT.md)） |
| 内容 schema | `schemaVersion: 7`；`packFormat: 1`；严格 JSON |
| 运行时现状 | `EquippedItem` / `WeaponProfile` / `ArmorProfile` / `ShieldProfile` / `Modifier` 已存在；`item-loader` 读取并校验 `items/*.json`，角色/怪物实例化按装备生成 profile 与武器 ActionRef；`EffectInstance` 见 EFFECT_FORMAT §9；触发器、持续时间、区域目标为**计划字段** |

本文件定义**一件物品由什么构成**，以及物品侧如何挂载 Effect。它只补充 `DATA_FORMAT.md` 的实体信封、ID、AST 与哈希规则；Effect 的完整规范以 [EFFECT_FORMAT.md](EFFECT_FORMAT.md) 为准。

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
| **Effect（效果）** | 「在什么时机发生什么」 | `effects[]`（schema 见 [EFFECT_FORMAT.md](EFFECT_FORMAT.md)） | 由触发器与持续时间管理 | 命中 +1d6 火焰、使用后治疗、3 回合后消失 |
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
  "schemaVersion": 7,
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
| `schemaVersion` | 整数 | 是 | 当前 4 |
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

容器内容物由 [MAP_FORMAT.md](MAP_FORMAT.md) §4.4 的共享 `Backpack` 定义：`character` 与 `object` 使用同一结构（`capacity` + `entries`，entry 可嵌套容器，深度 ≤ 4）。本文件只定义容器的静态容量；运行时内容物/拾取/放入属于后续实现。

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

## 10. 物品效果（Effect）挂载

物品的 `effects[]` 使用 [EFFECT_FORMAT.md](EFFECT_FORMAT.md) 定义的宿主无关 Effect；本节只保留物品侧挂载与消耗。

### 10.1 `effects[]` 挂载

- **内联**：`item.effects[]` 直接写完整 Effect 定义，适合物品专属行为。
- **引用**：写 `{ "effectId": "core.effect...." }`，引用 `DATA_FORMAT.md` 的 `effect` 内容实体；可附带少量 `overrides`（如 `duration`、`uses`）。
- 每个条目必须有 `effectId` 或 `actions` 之一；引用必须解析到 `kind: "effect"`。
- Effect 的字段/触发/持续/目标/区域/叠加/运行时形态以 [EFFECT_FORMAT.md](EFFECT_FORMAT.md) 为准；物品示例中的 effect 字段只作组合示例。

### 10.2 物品级使用次数与消耗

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

运行时需要记录 `remaining`；当前 `ActionRef.uses` 已有类似结构，但物品级 `charges` 是计划字段。Effect 级 `uses`/`consume` 见 [EFFECT_FORMAT.md](EFFECT_FORMAT.md) §8。

---

## 11. 完整示例

> 示例中的 `effects` 字段只展示物品组合；Effect 结构、触发、持续时间、目标/区域以 [EFFECT_FORMAT.md](EFFECT_FORMAT.md) 为准。

### 11.1 长剑

```json
{
  "kind": "item",
  "schemaVersion": 7,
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
  "schemaVersion": 7,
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
      "trigger": { "event": "AttackRolled", "probe": "engine.probe.isHit" },
      "target": "target",
      "actions": [
        {
          "op": "damage",
          "target": { "ref": "$target" },
          "parts": [
            { "damageType": "fire", "amount": "1d6" }
          ]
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
  "schemaVersion": 7,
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
  "schemaVersion": 7,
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
  "schemaVersion": 7,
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
  "schemaVersion": 7,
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
      "trigger": { "event": "ItemUsed" },
      "target": "self",
      "actions": [
        {
          "op": "heal",
          "target": { "ref": "$self" },
          "amount": "2d4 + 2"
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
  "schemaVersion": 7,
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
  "schemaVersion": 7,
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
      "trigger": { "event": "ItemUsed" },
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
              "parts": [
                { "damageType": "fire", "amount": "8d6" }
              ]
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

`EffectInstance` 是宿主无关的运行时实例；当前只有 `{ id, effectId, sourceId, modifiers }`，计划扩展为 `source`、`duration`、`stackKey`、`area` 等。

完整形态、区域 anchor/spec、瞬时/持久语义见 [EFFECT_FORMAT.md](EFFECT_FORMAT.md) §9；物品只提供 `source`/持有者上下文。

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
6. 触发 `onEquip` effects（Effect 语义见 [EFFECT_FORMAT.md](EFFECT_FORMAT.md) §3）。

### 13.2 卸下

1. 触发 `onUnequip` effects。
2. 移除 `whileEquipped` 的效果实例。
3. 移除 trait/modifier/action。
4. 写回 `equipmentSlots` 与 `equipment`。

### 13.3 使用

1. 检查 `uses.remaining`。
2. 解析 `onUse` 的 `actions`（JSON AST；Effect 见 [EFFECT_FORMAT.md](EFFECT_FORMAT.md)）。
3. 扣减次数/充能；若 `destroyOnUse`，从背包移除。
4. 若效果产生持续时间，创建 `EffectInstance`（见 [EFFECT_FORMAT.md](EFFECT_FORMAT.md) §9）并由 `effectSeq` 分配 id。

### 13.4 持续时间

> duration 语义/到期规则见 [EFFECT_FORMAT.md](EFFECT_FORMAT.md) §4。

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
- `effects[]` 条目必须有 `effectId` 或 `actions` 之一；引用的 `effectId`/`conditionId` 存在且 kind 正确。
- Effect 的 trigger/duration/stacking/target/area/AST 校验见 [EFFECT_FORMAT.md](EFFECT_FORMAT.md) §10；物品侧不重复实现。
- 未知字段拒绝；`version` 变化时更新 `contentHash`（仍是 `id@version`）。

版本：

- 当前内容 `schemaVersion: 7`。
- 本轮**不修改代码、不升 schemaVersion/PROTOCOL_VERSION**；本文件只是格式设计。
- 实现 Effect/区域字段时的版本计划见 [EFFECT_FORMAT.md](EFFECT_FORMAT.md) §10；本轮不改。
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
| 容器内物品管理 | 已设计 | 共享 `Backpack`（[MAP_FORMAT.md](MAP_FORMAT.md) §4.4）；拾取/放入/装备切换后续实现 |

> Effect/区域相关的推迟项（持续时间 tick、`EffectExpired`、line/cylinder/emanation、corner POI、3D/LOS、区域事件等）见 [EFFECT_FORMAT.md](EFFECT_FORMAT.md) §12；本文只保留物品侧推迟项。

---

## 16. 与现有文档的关系

- 实体信封、ID、引用、覆盖、哈希、AST 机制：[DATA_FORMAT.md](DATA_FORMAT.md) §5、§7、§8。
- 运行时分层（`GameObjectCore`/`EntityCore`/`CharacterCore`/`WorldObjectCore`）：[DATA_FORMAT.md](DATA_FORMAT.md) §6.1。
- 派生管线与 `Modifier` 叠加：[engine/core/derive/](../engine/core/derive/)。
- Effect 的完整规范（触发器、持续时间、目标/区域、叠加、EffectInstance）：[EFFECT_FORMAT.md](EFFECT_FORMAT.md)。
- Trigger/Probe：[TRIGGER_PROBE.md](TRIGGER_PROBE.md)。
- 放置物件、地图触发器、Backpack：[MAP_FORMAT.md](MAP_FORMAT.md) §4、§5。
- 文档索引与落地顺序：[INDEX.md](INDEX.md)。
- 资源包文件分布、资产键与示例包：[RESOURCE_PACK.md](RESOURCE_PACK.md)。
- 已装备物品的 `effectId` 挂载已由 `engine/scenarios/campaign-encounter.ts` 调用 `attachEffect` 实现；内联 actions、同调/充能/背包与消耗仍待，事件/回合推进见 EFFECT_FORMAT。
