# DATA_FORMAT.md — 内容包结构、实体种类与逻辑格式

| 项 | 值 |
|---|---|
| 状态 | **部分定稿**：包结构、ID/信封、覆盖、导入、哈希、JSON AST 机制已定；运行时属性分层已定（§6.1）；item 见 OBJECT_FORMAT，effect 见 EFFECT_FORMAT，spell 见 SPELL_FORMAT，map/object 见 MAP_FORMAT，campaign 见 CAMPAIGN_FORMAT；示例 resourcepack 见 [RESOURCE_PACK.md](RESOURCE_PACK.md) 与 `packs/builtin/dnd_5e/` |
| 未定内容 | condition 的内部属性；item/unit/character/effect/spell/object/map/campaign 已由 `engine/content/` 读取（见各自文档），trigger 见 [TRIGGER_PROBE.md](TRIGGER_PROBE.md) |
| 运行时版本 | `packFormat = 1`；内容 `schemaVersion = 7`；`astVersion = 4` |
| 关联 | [HANDOFF.md](../HANDOFF.md) §7、[PROJECT_MAP.md](../PROJECT_MAP.md) |

本文定义**包与逻辑的骨架**，并在 §6.1 给出生物属性分层的字段规范。运行时状态只存构成；AC、攻击、豁免等由引擎派生，通过 `DerivedSheet` 交给显示层，不写入内容包。

---

## 1. 决策摘要

| 决策 | 结论 |
|---|---|
| 序列化 | **严格 JSON**（UTF-8、无注释、无尾逗号）；运行时唯一格式 |
| 内容逻辑 | **JSON AST**：op 列表 + 条件表达式 + 具名 handler；不生成、不执行代码 |
| 实体种类 | unit、character、item、object、spell、condition、map、effect、trigger、campaign（十类；map/object 见 MAP_FORMAT，campaign 见 CAMPAIGN_FORMAT） |
| 包合并 | 默认包 → 本地包 → 用户包；同 id **必须显式 `overrides`** 才允许替换 |
| 包分发 | 一个目录 = 一个包；支持文件夹或 `.zip` 导入，导入期解压与校验 |
| 哈希 | 只覆盖生效实体 `id@version` + ruleset + schema/AST 版本；不含表现资源 |
| 运行时逻辑语言 | TypeScript；内容只描述"做什么"，由引擎解释 |

---

## 2. 静态内容与运行时状态

原则：

- **内容是只读定义**：单位、角色、物品、法术、状态、地图、效果、触发条件。
- **运行时状态只存引用和变量**：实例 id、内容 id、hp、位置、行动经济、资源、状态、pending 等。
- 引擎结算只读内容注册表；规则代码不读取文件。
- 生成实例时把必要数值（如 maxHp）写入状态，快照自足，回放不依赖当前内容文件。
- 命令、事件、存档只使用运行时实例 id；内容之间使用完整内容 id。

具体字段（包括 `UnitState` 与各内容实的内部属性）**不在本版定义**。实现时再确定，并保证：内容不可变、状态可 JSON 往返、hash 稳定。

---

## 3. 目录与包布局

```
<项目根>/
├─ packs/
│  ├─ builtin/<packId>/      # 随程序分发的默认包，只读
│  ├─ local/<packId>/        # 开发期本地包（可选）
│  └─ ...
├─ themes/<themeId>/         # 主题/表现资源，独立于 contentHash
└─ ...

<data-dir>/packs/<packId>/   # 用户导入的包（默认 %APPDATA%/com.tactical5e.dev/packs）
```

一个包：

```
<packId>/
├─ pack.json                 # 必需，位于包根
├─ units/*.json
├─ characters/*.json
├─ items/*.json
├─ objects/*.json
├─ spells/*.json
├─ conditions/*.json
├─ maps/*.json
├─ maps/*.tiles             # 可选二进制网格负载（仅 maps/）
├─ effects/*.json
├─ triggers/*.json
└─ assets/                   # 可选：token、立绘、音效；不参与 contentHash
```

> 实际作者指南（目录、资产子目录、命名键、示例包）见 [RESOURCE_PACK.md](RESOURCE_PACK.md)；示例包为 [packs/builtin/dnd_5e/](../packs/builtin/dnd_5e/README.md)。

规则：

- 一文件一实体；实体必须放在与其 `kind` 对应的目录。
- 只读取上述目录下的 `.json`；`assets/` 允许白名单媒体扩展名。
- 加载顺序：`builtin` → `local` → `user`；同层按 `priority` 升序，再按 `packId` 字典序。
- `themes/` 与 `assets/` 只影响表现，不进内容哈希，也不影响联机兼容。

---

## 4. `pack.json`

```json
{
  "packFormat": 1,
  "schemaVersion": 7,
  "astVersion": 4,
  "id": "core",
  "version": "0.1.0",
  "name": "Core Pack",
  "ruleset": "2024",
  "priority": 0,
  "dependencies": [],
  "overrides": [],
  "license": {
    "id": "CC-BY-4.0",
    "attribution": "System Reference Document 5.2 by Wizards of the Coast LLC"
  },
  "authors": ["Tactical 5e"],
  "description": "Default 2024 demo content."
}
```

| 字段 | 类型 | 说明 |
|---|---|---|
| `packFormat` | 整数 | 包结构版本；当前仅支持 1 |
| `schemaVersion` | 整数 | 实体 schema 版本；当前为 7（7 引入 character 施法模板与 spell damage `resolution`；地图 base+overlays 与边界墙在 4 引入；§6.1 属性分层自 2 起） |
| `astVersion` | 整数 | AST 原语集版本；当前 4（spell damage `resolution`） |
| `id` | 字符串 | 包 id，同时是实体命名空间；`[a-z][a-z0-9_]*` |
| `version` | 字符串 | 包版本；依赖精确匹配 |
| `name` | 字符串 | 展示名 |
| `ruleset` | `"2014"` \| `"2024"` | 包所属规则集 |
| `priority` | 整数 | 越大越晚加载；默认 0，用户包建议 ≥100 |
| `dependencies` | 数组 | `{ "id": string, "version": string }`，精确匹配 |
| `overrides` | 字符串数组 | 本包打算替换的完整实体 id |
| `license` | 对象 | `id` + `attribution` |
| `authors` | 字符串数组 | 可选 |
| `description` | 字符串 | 可选 |

未知顶层字段：**拒绝**（避免拼写错误被忽略）。

---

## 5. 实体信封、id、引用、版本

### 5.1 通用信封（仅结构字段）

```json
{
  "kind": "unit",
  "schemaVersion": 7,
  "id": "core.unit.goblin",
  "version": 1,
  "ruleset": "2024",
  "name": "Goblin",
  "description": "Small humanoid.",
  "presentation": {
    "token": "core:goblin"
  }
}
```

| 字段 | 类型 | 规则 |
|---|---|---|
| `kind` | 枚举 | 九类之一，且与所在目录一致 |
| `schemaVersion` | 整数 | 与 manifest 一致 |
| `id` | 字符串 | `<packId>.<kind>.<snake_case>`；覆盖实体例外见 §5.4 |
| `version` | 正整数 | 内容修改必须自增；哈希使用 `id@version` |
| `ruleset` | 可选 | 若存在必须等于 manifest 的 `ruleset` |
| `name` | 字符串 | 展示名 |
| `description` | 可选字符串 | 代替注释 |
| `presentation` | 可选对象 | 只含主题/资源引用；**不进 contentHash** |

**`kind` 专属字段**：`unit`/`character` 的生物属性分层见 §6.1；`item` 见 [OBJECT_FORMAT.md](OBJECT_FORMAT.md)；`effect` 见 [EFFECT_FORMAT.md](EFFECT_FORMAT.md)；`spell` 见 [SPELL_FORMAT.md](SPELL_FORMAT.md)；`trigger` 见 [TRIGGER_PROBE.md](TRIGGER_PROBE.md)；`map`/`object` 见 [MAP_FORMAT.md](MAP_FORMAT.md)；`condition` 的内部属性仍待设计。

### 5.2 id

- 普通实体：`<packId>.<kind>.<snake_case>`。
- `kind` 段使用单数：`unit`、`character`、`item`、`spell`、`condition`、`map`、`effect`、`trigger`。
- 推荐文件名与最后一段一致（`units/goblin.json`），但不强制。
- 同一包内重复 id → 错误。

### 5.3 引用

- 跨实体引用一律写完整 id。
- 加载完成后做引用完整性校验；缺失、类型不符、指向错误 kind → 整包拒绝。
- 不解析相对引用、不解析简写、不做隐式命名空间补全。
- 具体引用字段名（`unitId`、`itemId`、`spellId`…）随各实体 schema 设计。

### 5.4 覆盖（显式声明）

MOD 若要替换默认包实体：

1. 在 manifest 的 `overrides` 中列出完整 id。
2. 覆盖文件使用**被覆盖实体的原 id**（这是唯一允许 id 前缀不等于包 id 的情况），且 `kind` 必须一致。
3. 覆盖目标 `version` 必须**严格大于**被覆盖版本，否则 `OVERRIDE_VERSION_NOT_NEWER`。
4. 未在 `overrides` 声明却出现同 id → `UNDECLARED_OVERRIDE`。
5. `overrides` 列了但更早的包中不存在该 id → `MISSING_OVERRIDE_TARGET`。
6. 同一包内不允许自我覆盖或重复 id。

示例 manifest：

```json
{
  "packFormat": 1,
  "schemaVersion": 7,
  "astVersion": 4,
  "id": "mymod",
  "version": "0.1.0",
  "name": "My Mod",
  "ruleset": "2024",
  "priority": 100,
  "dependencies": [{ "id": "core", "version": "0.1.0" }],
  "overrides": ["core.unit.goblin"],
  "license": { "id": "CC-BY-4.0", "attribution": "..." }
}
```

覆盖实体的内部字段沿用被覆盖 kind 的 schema（待设计）；这里不预设属性。

---

## 6. 实体种类（职责层）

| kind | 目录 | 职责 | 已知的跨实体关系 |
|---|---|---|---|
| `unit` | `units/` | 战斗模板/怪物数值 | 可被 character、map 出生点引用 |
| `character` | `characters/` | 具名角色；引用 unit，附加可玩信息 | 引用 unit；可被 map 出生点引用 |
| `item` | `items/` | 武器、护甲、消耗品 | 可被 character 装备 |
| `object` | `objects/` | 门、宝箱、杠杆、可破坏墙等放置物件 | 被 map placement 引用；对应运行时 `WorldObjectCore` |
| `spell` | `spells/` | 施法定义与效果 | 引用 effect/condition；可被 character 学习 |
| `condition` | `conditions/` | 状态定义 | 可被 spell/effect/trigger 引用 |
| `map` | `maps/` | 分层网格、地面、边墙、object/trigger 放置、出生点、portal | 引用 object/trigger/character/unit |
| `effect` | `effects/` | 可复用效果包 | 引用 condition/effect |
| `trigger` | `triggers/` | 事件 + 条件 + 效果 | 引用 effect/condition；挂载到单位/物品/法术/地图 |
| `campaign` | `campaigns/` | 一局遭遇：玩家/敌人/地图/依赖 | 引用 character/unit/map/pack；见 [CAMPAIGN_FORMAT.md](CAMPAIGN_FORMAT.md) |

每类的具体字段、必填项、默认值与校验规则：`unit`/`character` 见 §6.1，`item` 见 OBJECT_FORMAT，`effect` 见 EFFECT_FORMAT，`spell` 见 SPELL_FORMAT，`trigger` 见 TRIGGER_PROBE，`map`/`object` 见 MAP_FORMAT；`condition` 仍待设计。

物品、装备属性与被动修正见 **[OBJECT_FORMAT.md](OBJECT_FORMAT.md)**；Effect 的完整规范见 **[EFFECT_FORMAT.md](EFFECT_FORMAT.md)**；Trigger/Probe 见 **[TRIGGER_PROBE.md](TRIGGER_PROBE.md)**。地图分层、地面/边墙、门/宝箱等放置物件与跨层 portal 见 **[MAP_FORMAT.md](MAP_FORMAT.md)**；`object` 是独立内容 kind，不与 `item` 混用。

### 6.1 生物属性分层（schemaVersion 2）

运行时三层（对应 `shared/state.ts` 的 zod schema 与 `engine/core/views/` 的无状态视图）：

```
GameObjectCore                  // 所有运行时世界实例
├─ EntityCore                   // 怪物、NPC、召唤物
│  └─ CharacterCore             // 玩家角色表
└─ WorldObjectCore              // 5E 物件（本版只预留类型）
```

| 层 | 字段 | 说明 |
|---|---|---|
| `GameObjectCore` | `id`、`contentId`、`contentVersion`、`name`、`faction`、`control{seatId,controller}`、`position`、`size`、`status`、`hp`、`baseMaxHp`、`tempHp`、`defenses`、`effects`、`tags` | 所有世界实例共有；「玩家控制」是 `control`，不是类型层级 |
| `EntityCore` | + `creatureType`、`abilities`、`challenge`、`proficiencyOverride`、`speed`、`senses`、`languages`、`saveProficiencies`、`skillProficiencies`、`armorProficiencies`、`weaponProficiencies`、`equipment`、`backpack`、`actions`、`spellcasting`（先天）、`conditions`、`economy` | 生物 |
| `CharacterCore` | + `speciesId`、`backgroundId`、`classes`、`feats`、`expertise`、`equipmentSlots`、`resources`、`xp`、`spellcasting`（职业） | 玩家角色表；等级与熟练由 `classes` 派生；`backpack` 继承自 `EntityCore`；`spellcasting.sources/slots` 环位结构见 [SPELL_FORMAT.md](SPELL_FORMAT.md) §8 |
| `WorldObjectCore` | + `objectType`、`material`、`heightFt`、`itemId`、`objectState`、`backpack` | 物件；无能力值、速度、行动经济 |

内容 kind 映射：

- `unit` → `EntityCore` 模板。
- `EntityCore.backpack`（`CharacterCore` 继承）与 `WorldObjectCore.backpack` 共用同一 `Backpack` 结构；`WorldObjectCore.heightFt`/墙高字段见 [MAP_FORMAT.md](MAP_FORMAT.md) §3–§4。
- `character` → `CharacterCore`；引用一个 `unit` 作为基础身体，叠加职业/种族/背景/装备/法术。`engine/content/actor-loader.ts` 与 `engine/rulesets/dnd2024/actors.ts` 已实现模板读取与运行时实例化（玩家）；`unit` 实例化为敌人 `EntityCore`。
- `item` → 穿戴时解析为 `EquippedItem` 的 `armor`/`shield`/`weapon` 概况；放置物件后续实例化为 `WorldObjectCore`。
- `spell`/`condition`/`effect`/`trigger`/`map` 不是运行时层级。

内容与运行时的分界：

- **内容只读**：unit 的 `abilities`、`defenses` 模板、`speed`、`senses`、`languages`、抗性、CR、`actions`、装备定义；character 的 `classes`、`speciesId`、`backgroundId`、`feats`、初始熟练/装备、法术列表、资源定义；item 的护甲/武器数值。
- **运行时可变**：`hp`、`baseMaxHp`、`tempHp`、`position`、`control`、`status`、`economy`、`conditions`、动作/资源已用、法术位已用。
- `baseMaxHp` 在创建、升级/ASI、长期变形等显式命令时写入；`maxHp = baseMaxHp + 修正` 派生。升级/ASI 等显式覆盖是必要操作，不属于「内容被修改」。

派生值：

- 派生函数在 `engine/core/derive/`；无状态视图在 `engine/core/views/`。
- 状态只存构成；核心生成 `DerivedSheet`（最终值 + 加成明细），随协议快照/存档交给显示层。
- `DerivedSheet` 不进入 `GameState` 哈希；载入存档时重算并与存档值比对，不一致只告警并重建。
- AC 取唯一最高设定值（无甲/护甲/天生护甲/物件），再叠加盾牌与修正；攻击 = 能力调整值 + 熟练 + 武器魔法 + 修正；豁免/技能同理；熟练加值角色按总等级、怪物按 CR（可显式覆盖）。

内容变体：MVP 用完整文件 + 运行时组合；`base` 模板继承与 `contentHash` 的扩展留到内容加载器阶段。

---

## 7. JSON AST（逻辑格式）

AST 的**格式规则**已定；具体 op/条件/事件清单是初始草案，可随实现调整（调整时升 `astVersion`）。

> 战斗循环（投先攻、轮/回合、动作经济、反应 Prompt、命令/事件/快照同步）见 [GAME_LOOP.md](GAME_LOOP.md)。

### 7.1 值引用

字面量直接写 `number`/`boolean`/`string`。引用对象：

```json
[
  { "ref": "$self" },
  { "ref": "$event.mover" },
  { "ref": "$args.target" },
  { "ref": "$source" },
  { "ref": "$target" }
]
```

- `ref` 以 `$` 开头，支持点路径（`$event.mover.hp`）。
- 普通字符串**不会**被当作引用；不允许函数调用、下标表达式、模板字符串。

作用域：

| token | 含义 |
|---|---|
| `$self` | trigger/effect 的挂载者：unit → 该单位；item → 持有者；spell → 施法者；map 级 trigger → `null` |
| `$event` | 当前事件载荷 |
| `$args` | 调用可复用 effect 时传入的参数 |
| `$source` | 效果来源（施法者/攻击者），若上下文提供 |
| `$target` | 当前效果的主要目标，若上下文提供 |
| `$targets` | spell 多目标列表；仅在 spell 作用域可见；见 [SPELL_FORMAT.md](SPELL_FORMAT.md) §5.2 |
| `$spell` | 本次施法信息（`id/level/slotLevel/upcast/casterLevel/sourceId/abilityMod`）；仅在 spell 作用域可见；见 [SPELL_FORMAT.md](SPELL_FORMAT.md) §5.2 |
| `$area` | 当前 `target: "area"` Effect 的区域上下文；仅在该 Effect 的 actions 内可见；见 [EFFECT_FORMAT.md](EFFECT_FORMAT.md) §5.9 |
| `$<name>` | `forEach` 绑定的循环变量；仅在该 `forEach` 的 actions 内可见；`name` 为裸名 |

`$area` 的字段：`origin/cells/units/shape/count/effectInstanceId/direction/axisDeg/spreadDeg`。`$args.point` 约定为 Cell `{x,y,z}`。`$area` 不得出现在 `Effect.condition` 中（condition 在区域解析前求值）。

### 7.2 条件表达式

逻辑与比较（示例）：

```json
{
  "op": "all",
  "args": [
    {
      "op": "hasCondition",
      "unit": { "ref": "$self" },
      "conditionId": "core.condition.prone"
    },
    {
      "op": "not",
      "arg": {
        "op": "isAlive",
        "unit": { "ref": "$event.target" }
      }
    }
  ]
}
```

```json
{
  "op": "lt",
  "left": { "ref": "$event.amount" },
  "right": 10
}
```

初始草案的谓词：`all/any/not`、`eq/neq/lt/lte/gt/gte`、`hasCondition`、`distance`、`isAlive`、`isHostile`、`hasTag`、`hasResource`、`canSee`、`inArea`、`isActiveTurn`、`hpAtMost`。

- `isHostile`：`faction` 不同即敌对；相同即友方；中立关系后续扩展。
- 未知条件 op：加载期整包拒绝；运行期不应出现（版本不符应在握手期拦下）。
- Effect 的 `trigger` 使用同一套 ValueExpr/Probe 求值，但包装为 TriggerNode 树：叶子为 `{ event, probe }` 或 `{ event, left, cmp, right }`，由 `all/any/not` 组合（详见 [TRIGGER_PROBE.md](TRIGGER_PROBE.md) §3）；条件求值不取 RNG。

### 7.3 效果 op

所有 op 都是对象，`op` 为判别字段；执行顺序 = 数组顺序。

初始草案：

| op | 用途 |
|---|---|
| `damage` / `heal` / `tempHp` | 伤害、治疗、临时生命；`damage.parts` 为分段数组 `{ damageType, amount }`，`amount` 支持 `"1d6 + 2"` 等受控骰子表达式或 ValueExpr；`heal.amount` 同样使用 AmountExpr |
| `applyCondition` / `removeCondition` | 施加/移除状态 |
| `move` | 移动/传送 |
| `attack` | 发起攻击 |
| `rollSave` / `rollCheck` | 豁免/检定 |
| `modifyResource` | 增减资源 |
| `spawnUnit` / `removeUnit` | 生成/移除实例 |
| `useEffect` | 调用可复用效果 |
| `branch` / `forEach` | 条件分支 / 有上限循环 |
| `prompt` | 产生待决提示（反应/选择） |
| `handler` | 调用内置具名处理器 |
| `emitEvent` | 触发新事件 |

- 每个 op 的具体字段随实体字段一起设计；当前不冻结。
- `forEach` 的结构（区域结算的规范写法，见 [EFFECT_FORMAT.md](EFFECT_FORMAT.md) §5.10）：

```json
{
  "op": "forEach",
  "over": { "ref": "$area.units" },
  "as": "unit",
  "max": 64,
  "actions": [
    { "op": "damage", "target": { "ref": "$unit" }, "parts": [{ "damageType": "fire", "amount": "8d6" }] }
  ]
}
```

  `over` 本轮只接受 `$area.units`；`as` 为裸名，循环内用 `$<name>` 引用；`max` 为 1..64 且必填；按 `over` 顺序执行，循环深度计入 AST 深度。
- `spell` 作用域对动作为 `amount` 提供受限的 `ScaledAmount`（升环/戏法缩放），并允许 `forEach.over` 遍历 `$targets`；完整规则见 [SPELL_FORMAT.md](SPELL_FORMAT.md) §6，普通 Effect 仍使用原 `AmountExpr` 与 `$area.units`。
- `prompt` 的 `consume` 在接受的选项执行前结算（例如消耗 reaction），拒绝不消耗。
- 未知 op：加载期整包拒绝；运行期（前向兼容）产出 `EffectSkipped`，不抛异常。
- 具名 handler：数据只写 `{ "op": "handler", "handlerId": "...", "args": {...} }`；实现必须在 `engine/handlers/` 内置，不从内容加载。

### 7.4 事件

初始草案：`encounterStart`、`roundStart`、`turnStart`、`turnEnd`、`roundEnd`、`attemptMove`、`moveCompleted`、`leavesReach`、`beforeAttack`、`afterAttack`、`damageTaken`、`damageDealt`、`conditionApplied`、`conditionRemoved`、`spellCast`、`spellCountered`、`unitDied`、`promptResolved`。

事件载荷字段随运行时事件 schema 设计；内容只能读取已声明的字段。

> **Trigger / Probe 执行模型**：Effect 何时触发、条件如何用 AND/OR 组合、如何监听变量与事件、事件调用 Probe 的接口，见 [TRIGGER_PROBE.md](TRIGGER_PROBE.md)。本节的 `events` 列表是早期草案，运行时事件 kind 以 `GameEvent.kind` 的 PascalCase 为准（对齐见 TRIGGER_PROBE §6.1）。
>
> **运行时已实现（2026-12-18）**：事件包含生命周期事件（`EncounterStarted`/`InitiativeRolled`/`RoundStarted`/`RoundEnded`/`TurnStarted`/`TurnEnded`/`EncounterEnded`）、`Moved`/`AttackRolled`/`DamageDealt`/`HealingDone`/`UnitDied`、`ProbeSkipped` 与 `EffectSkipped`；`DamageDealt` 已带 `sourceId`、`critical`（可选 `damageType`）。`ProbeSkipped`/`EffectSkipped` 由运行期越界、非法参数或未知定义产出，不抛异常。

### 7.5 骰子与数值

- 骰子字符串：`XdY` 或 `XdY+Z`；受控解析，不使用 `eval`。
- 数值可接受字面量、骰子对象或值引用；具体字段随实体 schema 设计。
- 随机只来自引擎 `rng`；结果取整。

### 7.6 边界与确定性

加载期：单实体 ops ≤ 500；AST 深度 ≤ 8；`forEach.max` ≤ 64；区域格数 ≤ 4096；受影响单位 ≤ 64；未知 op/handler/字段 → 整包拒绝。

运行期：单次事件 trigger 链 ≤ 16；单次结算 ops ≤ 1000；触发顺序 = `priority` 降序 → trigger id 字典序 → effects 数组顺序；所有随机走引擎 rng。

---

## 8. 加载、合并、覆盖、校验、哈希

### 8.1 流程

1. 发现包目录。
2. manifest 兼容检查：`packFormat`/`schemaVersion`/`astVersion`/`ruleset` 与引擎支持一致；依赖精确匹配。
3. 逐文件校验：JSON 解析 → zod schema → 语义约束；收集全部错误。
4. 合并：按加载顺序构造注册表；同 id 必须由 `overrides` 声明；版本必须递增。
5. 引用完整性：所有跨实体引用存在且 kind 正确。
6. 排序：注册表按 id 排序；触发列表按 priority/id 排序。
7. 计算 `contentHash`。
8. 原子激活；失败保留上一版并返回报告。

### 8.2 错误报告

```json
{
  "ok": false,
  "errors": [
    {
      "phase": "reference",
      "packId": "mymod",
      "file": "maps/lair.json",
      "path": "spawns[1].unitId",
      "code": "MISSING_REFERENCE",
      "message": "unknown unit id: mymod.unit.dragon"
    }
  ],
  "warnings": []
}
```

常见错误码：`INVALID_JSON`、`INVALID_MANIFEST`、`UNSUPPORTED_VERSION`、`INVALID_SCHEMA`、`INVALID_ID`、`DUPLICATE_ID`、`KIND_MISMATCH`、`MISSING_REFERENCE`、`UNDECLARED_OVERRIDE`、`MISSING_OVERRIDE_TARGET`、`OVERRIDE_VERSION_NOT_NEWER`、`UNKNOWN_OP`、`UNKNOWN_HANDLER`、`AST_TOO_DEEP`、`INVALID_DICE`、`PATH_TRAVERSAL`、`UNSAFE_ENTRY`、`PAYLOAD_TOO_LARGE`。

区域相关：`AREA_INVALID`、`AREA_OUT_OF_BOUNDS`、`UNKNOWN_AREA_SHAPE`、`AREA_SCOPE_INVALID`、`AREA_FIELD_CONFLICT`、`AREA_ORIGIN_INVALID`、`AREA_DIRECTION_INVALID`、`AREA_RANGE_INVALID`、`AREA_TOO_LARGE`、`AREA_UNIT_LIMIT`、`AREA_EMPTY`。

### 8.3 contentHash

```
contentHash = fnv1a(canonicalJson({
  ruleset,
  schemaVersion,
  astVersion,
  entities: [ { id, kind, version } ]   // 按 id 排序
}))
```

- 使用生效注册表（覆盖后的最终版本）。
- **不包含**：实体内部属性、`presentation`、`assets`、包描述、作者、许可、加载路径、文件格式（实体属性会通过 `version` 自增体现）。
- **不包含**包清单；存档额外记录 `packs: [{id, version}]`，便于排错。
- 联机握手只比较 `contentHash` + `ruleset` + `protocolVersion`。

### 8.4 存档头

```json
{
  "saveFormat": 1,
  "protocolVersion": 4,
  "stateSchemaVersion": 3,
  "ruleset": "2024",
  "contentHash": "1a2b3c4d",
  "packs": [{ "id": "core", "version": "0.1.0" }],
  "entities": [{ "id": "core.unit.goblin", "version": 1 }],
  "seed": 20261212,
  "commandLog": []
}
```

版本或 contentHash 不符：明确报错，不尝试兼容。

存档的显示投影额外包含 `sheets: DerivedSheet[]`（每个实例的 AC/攻击/豁免/速度等最终值与加成明细）。`sheets` 由引擎从状态纯函数生成，不进入状态哈希；载入时重算并与存档值比对，不一致只告警并重建，不作为权威输入。

Spell / Effect 规范见 [SPELL_FORMAT.md](SPELL_FORMAT.md)、[EFFECT_FORMAT.md](EFFECT_FORMAT.md)；当前内容 `schemaVersion` 7、`astVersion` 4。法术的 `resolution`（攻击/豁免）已落地；Effect 自身的区域/持续时间字段仍为后续阶段。

---

## 9. 包导入（文件夹 / `.zip`）

### 9.1 支持形式

- **文件夹**：根目录含 `pack.json`，或恰好包含一个顶层子目录（该子目录含 `pack.json`）。
- **`.zip`**：解压后结构同上；不允许"多个顶层目录"。

### 9.2 导入流程

1. 用户选择文件夹或 zip 路径（Tauri 对话框拿路径，引擎处理）。
2. 复制/解压到 `<data-dir>/packs/.staging/<uuid>/`。
3. 运行完整 manifest + 实体 + 引用校验。
4. 通过后原子移动到 `<data-dir>/packs/<packId>/`；已存在则要求显式替换，旧版本移到 `.backup/`。
5. 失败则删除 staging，当前注册表不变。
6. 开发期可选目标 `packs/local/<packId>/`。

### 9.3 安全规则

- 拒绝绝对路径、`..`、符号链接、加密 zip、设备文件。
- 限制：文件数 ≤ 10000；解压总量 ≤ 256 MiB；单文件 ≤ 64 MiB；压缩比异常视为 zip bomb。
- 允许扩展名：`.json`、`.png`、`.webp`、`.svg`、`.ogg`、`.mp3`、`.wav`、`.ttf`、`.otf`、`.woff2`；`.tiles` 仅允许在 `maps/` 下（可选二进制网格负载，见 [MAP_FORMAT.md](MAP_FORMAT.md) §7）。
- 只读取白名单目录；`.json` 只按 schema 解析，**从不执行**。
- 不访问网络；`pack.json` 里的 URL 字段不加载。
- 推荐 zip 库：`fflate`（纯 JS、无原生依赖）；**导入期解压，运行期只读目录**。

---

## 10. 最小包骨架与示例包

```
packs/builtin/<packId>/
├─ pack.json
├─ units/ characters/ items/ objects/ spells/ conditions/ maps/ effects/ triggers/
└─ assets/
```

- 实体文件只需包含 §5.1 的通用信封；`kind` 专属字段见各格式文档。
- 最小可运行包：`pack.json` + 至少一个 map + 它引用的 character/unit；具体字段随各 kind schema 实现。
- **示例包**：[packs/builtin/dnd_5e/](../packs/builtin/dnd_5e/README.md)（2 units / 3 characters / 12 items / 4 spells / 2 objects / 3 effects / 1 map / 1 campaign + SVG 资产）。
- 示例内容由 `engine/content/` 的 effect/item/spell/actor/object/map/campaign loader 读取并按当前 schemaVersion 7 校验；见 [RESOURCE_PACK.md](RESOURCE_PACK.md) §6。

---

## 11. 实现清单（供后续编码）

| 模块 | 职责 |
|---|---|
| `shared/content/manifest.ts` | manifest zod schema 与版本常量 |
| `shared/content/envelope.ts` | 通用信封、kind 枚举、id 规则 |
| `shared/state.ts` | 运行时分层 schema：GameObject → Entity → Character、WorldObject 预留、`DerivedSheet` |
| `engine/core/derive/` | 纯函数派生：AC、攻击、豁免、技能、HP、速度、熟练、法术 DC |
| `engine/core/views/` | 无状态视图：`GameObjectView → CreatureView → CharacterView`、`WorldObjectView` |
| `shared/content/kinds/*.ts` | 九类实体内容 schema（unit/character 见 §6.1；item 见 OBJECT_FORMAT；effect 见 EFFECT_FORMAT；spell 见 SPELL_FORMAT；trigger 见 TRIGGER_PROBE；map/object 见 MAP_FORMAT；condition **待设计**） |
| `shared/content/ast.ts` | 条件/效果/触发 AST schema 与边界校验 |
| `engine/content/loader.ts` | 发现、解析、逐文件校验、错误收集 |
| `engine/content/spell-loader.ts` | spell 内容读取/校验（已实现；格式见 [SPELL_FORMAT.md](SPELL_FORMAT.md)） |
| `engine/content/registry.ts` | 合并、显式覆盖、排序、引用完整性 |
| `engine/content/hash.ts` | contentHash（复用 `shared/hash.ts`） |
| `engine/content/import-pack.ts` | folder/zip staging、安全校验、原子安装 |
| `engine/effects/interpreter.ts` | AST 解释器、rng、Prompt、EffectSkipped |
| `engine/handlers/` | 具名处理器注册表 |
| UI 包管理 | 包列表、启用/禁用、导入、错误报告 |
| `scripts/validate-pack.mjs` | 示例包 sanity check（manifest/envelope/引用/base+overlays/`.tiles`/资产）；运行时 loader 在 `engine/content/` |

示例包：`packs/builtin/dnd_5e/`；校验命令：`npm run validate:pack`。正式 loader 实现后，示例包应作为 Stage 0 的回归 fixture。

实现顺序建议：manifest + 信封 → loader/registry → 先确定运行时字段，再设计 unit/character schema → 其余实体 → AST 解释器 → 导入器。

**注意**：现有 `engine/core/scenario.ts`、`shared/state.ts` 与测试是临时实现；可整体替换。替换时在 HANDOFF §15 记录范围与原因。
