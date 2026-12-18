# RESOURCE_PACK.md — 资源包文件分布与作者指南

| 项 | 值 |
|---|---|
| 状态 | **布局/资产指南**；示例包已创建，effect/item/actor/spell/object/map/campaign loader 已实现（trigger/condition 仍待） |
| 规范来源 | manifest、信封、ID、AST、哈希以 [DATA_FORMAT.md](DATA_FORMAT.md) 为准；本文只补充**布局、元素组织、资产命名** |
| 示例 | [packs/builtin/dnd_5e/](../packs/builtin/dnd_5e/README.md)（D&D 5E 2024 小子集） |
| 校验 | `npm run validate:pack`（示例包 sanity check，不是正式 loader） |
| 关联 | [INDEX.md](INDEX.md)、[OBJECT_FORMAT.md](OBJECT_FORMAT.md)、[EFFECT_FORMAT.md](EFFECT_FORMAT.md)、[SPELL_FORMAT.md](SPELL_FORMAT.md)、[MAP_FORMAT.md](MAP_FORMAT.md)、[TRIGGER_PROBE.md](TRIGGER_PROBE.md) |

本文回答四个问题：

1. 一个 resourcepack 在磁盘上长什么样。
2. 角色模板、物品模板、地图、图像资源分别放在哪里。
3. 内容如何引用资产，资产如何不影响 `contentHash`。
4. 如何复制示例包、扩展并校验。

---

## 1. 什么是 resourcepack

一个 **resourcepack** = **内容包** + **表现资源**：

| 部分 | 内容 | 是否进入 `contentHash` |
|---|---|---|
| 内容 | `pack.json`、`units/`、`characters/`、`items/`、`objects/`、`spells/`、`conditions/`、`maps/`、`effects/`、`triggers/` | 是（按 `id@version` + ruleset + schema/AST 版本） |
| 资产 | `assets/` 下的 token、地砖、背景、图标、缩略图、音效 | 否 |
| 说明 | 包根 `README.md`、`assets/README.md` | 否 |

层级：

```text
packs/builtin/<packId>/     # 随程序分发，只读
packs/local/<packId>/       # 开发期本地包
<data-dir>/packs/<packId>/  # 用户导入，默认 %APPDATA%/com.tactical5e.dev/packs
```

分发形式：

- **目录**：包根含 `pack.json`。
- **`.zip`**：解压后同上；`pack.json` 可在 zip 根，或 zip 内恰好一个含 `pack.json` 的顶层目录。
- 运行期只读目录；导入期解压/校验/原子安装，规则见 [DATA_FORMAT.md](DATA_FORMAT.md) §9。

> 资产缺失只会影响显示，不应导致内容加载失败；正式加载器可给出 warning。

---

## 2. 文件分布

```text
<packId>/
├─ pack.json                 # 必需；manifest（见 DATA_FORMAT §4）
├─ README.md                 # 可选；包说明/许可
├─ units/                    # unit：怪物/NPC/基础身体模板
├─ characters/               # character：可玩角色模板
├─ items/                    # item：武器/护甲/消耗品/容器/宝石
├─ objects/                  # object：门/宝箱/杠杆等放置物件
├─ spells/                   # spell：法术定义与效果（见 SPELL_FORMAT.md）；可缺省
├─ conditions/               # condition：待设计；可缺省
├─ maps/                     # map：层、tile、placement、spawns、portal
│  └─ *.tiles                # 可选二进制网格负载（仅 maps/）
├─ effects/                  # effect：宿主无关的可复用效果
├─ triggers/                 # trigger：待 Stage 1 冻结；可缺省
├─ campaigns/                # campaign：一局遭遇清单（见 CAMPAIGN_FORMAT.md）；可缺省
└─ assets/                   # 表现资源；不进 contentHash
   ├─ tokens/
   ├─ tiles/
   ├─ walls/
   ├─ backgrounds/
   ├─ items/
   ├─ objects/
   ├─ spells/
   ├─ maps/
   └─ ui/
```

硬规则：

- **一文件一实体**；实体必须放在与 `kind` 对应的目录。
- 严格 JSON（UTF-8、无注释、无尾逗号）；未知字段由正式 loader 拒绝。
- 普通实体 id：`<packId>.<kind>.<snake_case>`；文件推荐名与最后一段一致，但不强制。
- 缺省目录 = 该 kind 为空；不需要为了“完整”创建空目录。
- `.tiles` 只允许出现在 `maps/`；`assets/` 只放白名单媒体扩展名。
- 包内 `README.md` 不参与加载；正式 loader 只读已知目录与 `.json`。

---

## 3. 元素组织

| 目录 | kind | 回答的问题 | 典型内容 |
|---|---|---|---|
| `units/` | `unit` | 这个生物/怪物/基础身体是什么 | goblin、guard、human base body |
| `characters/` | `character` | 这个可玩角色模板由什么组成 | fighter 1、rogue 1 |
| `items/` | `item` | 这件物品是什么、装备后改变什么 | longsword、chain mail、potion |
| `objects/` | `object` | 地图上的门/宝箱/杠杆是什么 | wooden door、chest |
| `maps/` | `map` | 这一场战斗发生在哪里 | goblin warren |
| `effects/` | `effect` | 在什么时机发生什么（可复用） | flaming on hit、fireball bead |
| `spells/` | `spell` | 法术定义：VSM、目标、环位缩放与效果（见 [SPELL_FORMAT.md](SPELL_FORMAT.md)） | fire_bolt、chromatic_orb、cure_wounds、fireball |
| `conditions/` | `condition` | 状态定义（待设计） | — |
| `triggers/` | `trigger` | 可复用触发片段（Stage 1 冻结） | — |
| `campaigns/` | `campaign` | 一局遭遇的玩家/敌人/地图/依赖 | goblin warren |

### 3.1 角色模板与生物模板

- **`unit`** 是完整生物模板：abilities、baseMaxHp、defenses、speed、senses、languages、proficiencies、equipment 引用、actions、spellcasting。
- **`character`** 是可玩角色模板：引用一个 `unit` 作为基础身体，再叠加 `speciesId`、`backgroundId`、`classes`、`feats`、装备、背包、资源。
- `speciesId`/`backgroundId`/`classId` 目前是**自由字符串**，因为还没有 species/background/class 内容 kind；将来若引入，再改为完整内容引用。
- 怪物/NPC 可直接用 `unit`；玩家角色用 `character`。两者都可以被地图出生点引用。

### 3.2 物品、物件、效果

- `item` 是**背包/装备物品**；`object` 是**地图放置物件**，两者不混用。
- `item.effects[]` 可内联 Effect，也可写 `{ "effectId": "..." }` 引用 `effects/`。
- `object.interactions[]` 用同一个 `effectId`；地图区域触发器用同一个 `triggerId`/`effectId`。
- Effect/Trigger/Probe 是宿主无关的；不要为物品写一套专属效果引擎。定义见 [EFFECT_FORMAT.md](EFFECT_FORMAT.md) 与 [TRIGGER_PROBE.md](TRIGGER_PROBE.md)。
- `spells/` 的 spell 用 `effects[]` 组合 Effect payload，施法入口是 VSM 状态检测而不是事件 trigger；定义见 [SPELL_FORMAT.md](SPELL_FORMAT.md)。

### 3.3 地图

- `map` 引用 `object`（placement）、`trigger`（区域触发器）、`character`/`unit`（spawns），以及自己的 tilesets。
- 地图结构、base+overlays、边界墙、placement、RLE `.tiles`、portal 见 [MAP_FORMAT.md](MAP_FORMAT.md)。
- 示例包只放单层、无区域触发器的地图，避免冻结 Stage 1/2 未定 schema。
- **`campaigns/`**：一局遭遇的 `.campaign` 清单，引用 character/unit/map，并声明 resources packs 与下载项；字段见 [CAMPAIGN_FORMAT.md](CAMPAIGN_FORMAT.md)。

---

## 4. 资产约定

### 4.1 命名键

内容用**命名空间键**引用资产：

```text
<packId>:<prefix>.<name>
```

示例：

```json
{
  "presentation": { "token": "dnd_5e:token.goblin" }
}
```

### 4.2 前缀 → 目录

| 前缀 | 目录 | 用途 |
|---|---|---|
| `token.` | `assets/tokens/` | 生物/角色 token |
| `tile.` | `assets/tiles/` | 地面 tile |
| `wall.` | `assets/walls/` | 边墙贴图 |
| `bg.` | `assets/backgrounds/` | 层 0 背景 |
| `item.` | `assets/items/` | 物品图标 |
| `object.` | `assets/objects/` | 放置物件贴图 |
| `spell.` | `assets/spells/` | 法术图标 |
| `map.` | `assets/maps/` | 地图缩略图 |
| `ui.` | `assets/ui/` | UI 图标/装饰 |

- 文件扩展名允许 `.svg`、`.png`、`.webp`（静态资源）；音效按 DATA_FORMAT 白名单。
- `name` 使用 `snake_case`。
- 资产键只影响显示；**不进入 `contentHash`**，不参与联机兼容判断。
- 主题（`themes/<themeId>/`）可用同名键覆盖资产，不改内容、不改 hash。

### 4.3 可选性

- `presentation` 是可选字段；没有图标的物品仍可正常使用。
- 示例包只给代表性 token/tile/物品配图，不要求每个实体都有资产。
- 缺失资产在正式加载器里应只 warning，不拒绝整包。

---

## 5. 示例包清单

位置：[packs/builtin/dnd_5e/](../packs/builtin/dnd_5e/README.md)

| 目录 | 文件 | 说明 |
|---|---|---|
| 根 | `pack.json` | `packFormat 1`、`schemaVersion 7`、`astVersion 4`、`id dnd_5e`、`ruleset 2024` |
| `units/` | `human.json` | 人类基础身体；character 的 `unitId` 目标 |
| `units/` | `goblin.json` | 小体型地精；AC15/HP7；scimitar |
| `characters/` | `fighter.json` | 1 级战士；链甲+火焰长剑(+1)+盾；药水×2、蓝石英×1；装备附带 flaming_on_hit |
| `characters/` | `mage.json` | 5 级法师；防护戒指；4 个示例法术与 1/2/3 环位池 |
| `characters/` | `rogue.json` | 1 级游荡者；镶钉皮甲+短剑；药水×1 |
| `spells/` | 4 个 | fire_bolt（戏法/攻击）、chromatic_orb（1 环/攻击/升环）、cure_wounds（1 环/治疗/升环）、fireball（3 环/区域/敏捷豁免半伤/升环） |
| `items/` | 12 个 | longsword、shortsword、scimitar、chain_mail、studded_leather、shield、potion_of_healing、flaming_longsword、ring_of_protection、necklace_of_fireballs、bag_of_holding、blue_quartz |
| `effects/` | 3 个 | flaming_on_hit、potion_of_healing、fireball_bead |
| `objects/` | 2 个 | wooden_door、chest（含初始背包） |
| `maps/` | `goblin_warren.json` | 12×12 单层；base+overlays（stone/rubble/wall，边界墙 stone_full）；宝箱(4,4)、门(6,5,N)；spawns fighter(2,2)/rogue(2,3)/mage(2,4)/goblin(5,5) |
| `campaigns/` | `goblin_warren.json` | 玩家 pc.hero→fighter、pc.mage→mage；敌人 3 个 goblin（npc.goblin 用 spawnRef，另两个显式 (9,2)/(9,3)）；地图 goblin_warren；requirements packs/downloads 为空 |
| `assets/` | 15 个 SVG | tokens、tiles、wall、background、items、objects、map thumbnail |

关系链：

```text
map.goblin_warren
├─ spawns → character.fighter / character.rogue / character.mage / unit.goblin
├─ objects → object.chest (backpack → item.potion_of_healing / item.blue_quartz / item.bag_of_holding)
│            object.wooden_door
└─ tilesets/presentation → assets/tiles, assets/walls, assets/backgrounds, assets/maps

character.fighter → unit.human
├─ equipment → item.chain_mail / item.flaming_longsword / item.shield
└─ backpack → item.potion_of_healing / item.blue_quartz

item.flaming_longsword → effect.flaming_on_hit
item.potion_of_healing → effect.potion_of_healing
item.necklace_of_fireballs → effect.fireball_bead
```

---

## 6. 样例内容约定（provisional）

> 这些字段是**示例约定**，不是冻结 schema。正式 loader 在 Stage 0–3 会定义 zod schema、校验与迁移；届时示例包随批升级。

### 6.1 `unit`

- 沿用运行时 `EntityCore` 的字段名，去掉运行时字段：`hp`、`position`、`control`、`economy`、`status`、`faction`。
- 用 `baseMaxHp` 表示模板生命上限；运行时实例化时写入 `baseMaxHp` 并从 0 开始记录 `hp`。
- `defenses.naturalAc` 是模板天生 AC；护甲/盾牌来自装备。
- `equipment[]` 只写 `{ "slot": "...", "itemId": "..." }`，由运行时解析成 `EquippedItem` 与 `ActionRef`；**不要在内容里重复写武器 profile**。
- `actions` 可留空；装备生成的攻击动作由引擎派生。
- `presentation.token` 可选。

### 6.2 `character`

- `unitId` 必须引用同包（或依赖包）的 `unit`。
- `abilities`、`baseMaxHp`、`speed`、装备/熟练等可覆盖 `unit` 的默认值；未写则继承。
- `speciesId`/`backgroundId`/`classId` 暂为自由字符串。
- `equipment[]` 与 `unit` 相同：只写槽位 + item id。
- `backpack` 使用 MAP_FORMAT §7.3 的共享结构；内容 entry 只写 `itemId`/`quantity`，运行时补 `id`/`charges`/`attuned`。
- `spellcasting` 为 `sources` + `slots` 环位池模板（见 [SPELL_FORMAT.md](SPELL_FORMAT.md) §8）；运行时补 `used: 0`。示例 fighter/rogue 为 `null`，`mage.json` 带 4 个准备法术与 1/2/3 环池。

### 6.3 `effect`

- 内容 `effect` 的**信封 `id`/`name`/`description` 就是 Effect 的身份**；不要在内部再写第二个 `id`。
- 字段、触发标签、持续时间、目标/区域、叠加见 [EFFECT_FORMAT.md](EFFECT_FORMAT.md)。
- 物品/物件引用 Effect 时写 `{ "effectId": "..." }`；需要覆盖时加 `overrides`。

### 6.4 地图

- `ground`/`walls` 使用 `{ base, overlays }`：矩形 `from/to` 闭区间 + 单点 `at`，顺序后者覆盖前者；墙按边界平面（horizontal/vertical），坐标语义见 MAP_FORMAT §3。
- 作者层的 `base`/覆盖值写 `tilesets` 中的 `id` 字符串；加载器再映射为内部索引（`tilesets.walls[0]` 约定 `none`）。
- cell placement 对应 `occupiesCell: true` 的 object；edge placement（门）对应 `blocksEdge: true`。
- spawn 格必须 walkable，且不能被 `occupiesCell` 物件占据。
- 示例地图不放区域触发器/portal；这些能力在 MAP_FORMAT 已定义，但运行时未实现。

---

## 7. 作者流程

1. **复制**示例包到 `packs/local/<new_pack_id>/`。
2. **改 id**：`pack.json.id` 与所有实体 id 前缀一起改；实体 id 必须是 `<new_pack_id>.<kind>.<snake_case>`。
3. **设版本**：`pack.version` 用语义化字符串；每个实体 `version` 从 1 开始，内容修改必须自增。
4. **加实体**：一文件一实体，放进对应目录；跨实体引用写完整 id。
5. **加资产**：按 §4 的前缀/目录放置；内容用 `<packId>:<prefix>.<name>` 引用。
6. **校验**：`npm run validate:pack -- packs/local/<new_pack_id>`（最后一个参数是包目录）。
7. **覆盖**：要替换已有包实体，必须在 `pack.json.overrides` 列出完整 id；覆盖版本必须大于被覆盖版本。
8. **许可**：在 `pack.json.license` 写 `id` + `attribution`；第三方素材在 `assets/README.md` 记录来源与许可。

> 开发期可放在 `packs/local/`；正式分发放 `packs/builtin/` 或打包成 zip 交给用户导入。

---

## 8. 校验

`scripts/validate-pack.mjs` 是**示例包 sanity check**，不是正式 loader。检查：

1. `pack.json` 必填字段、版本常量、id 规则、未知字段。
2. 十类目录：JSON 解析、`kind` 与目录一致、`schemaVersion` 与 manifest 一致、id 前缀/格式、`version`、重复 id。
3. 引用完整性：character→unit/item/spell、unit/character equipment→item、backpack→item、item/object→effect、object→item、map→object/character/unit/trigger、campaign→map/character/unit。
4. 地图：覆盖坐标范围与闭区间方向、tile/wall id、边界平面尺寸、object/spawn 越界、spawn walkable、cell/edge placement 与 object 类型匹配；可选 `.tiles` 头/RLE/hash 校验。
5. 资产：收集 `<packId>:` 键，按前缀映射检查文件；缺失只 warning。
6. 输出 JSON：`ok`、`counts`、`totalEntities`、`assetRefs`、`errors`、`warnings`；有 error 时 exit 1。

示例包的预期结果：

```text
ok: true
2 units + 3 characters + 12 items + 4 spells + 2 objects + 3 effects + 1 map + 1 campaign = 28 entities
15 asset refs, 0 errors, 0 warnings
```

正式 loader 还会做：完整 zod schema、AST 边界、引用 kind、覆盖版本、contentHash、导入安全。见 [DATA_FORMAT.md](DATA_FORMAT.md) §8–§9。

---

## 9. 版本、哈希、许可

- 内容 `schemaVersion`/`astVersion` 与 `packFormat` 在 `pack.json` 声明；实体 `schemaVersion` 必须与 manifest 一致。
- 内容变化 → 实体 `version` 自增；`contentHash` 只含生效实体 `id@version` + ruleset + schema/AST 版本，不含资产/描述/许可。
- 示例包当前使用 `schemaVersion: 7`；后续 schema 变化需同批迁移 pack、文档与 loader，不静默兼容。
- 示例内容依据 SRD 5.2.1（CC-BY-4.0，署名 Wizards of the Coast LLC）；示例 SVG 为 CC0。
- 不收录 SRD 之外的产品内容；MOD 内容责任由作者承担。

---

## 10. 与其他文档的关系

- 包结构、manifest、信封、ID、覆盖、导入、哈希：[DATA_FORMAT.md](DATA_FORMAT.md) §3–§9。
- 生物属性分层（运行时）：[DATA_FORMAT.md](DATA_FORMAT.md) §6.1。
- 物品 traits/modifiers/装备/容器：[OBJECT_FORMAT.md](OBJECT_FORMAT.md)。
- Effect、触发、持续、目标/区域、EffectInstance：[EFFECT_FORMAT.md](EFFECT_FORMAT.md)。
- Spell 内容、VSM 施法门槛与环位：[SPELL_FORMAT.md](SPELL_FORMAT.md)。
- Trigger/Probe：[TRIGGER_PROBE.md](TRIGGER_PROBE.md)。
- 地图、base+overlays、边界墙、object placement、Backpack、区域触发器、portal、`.tiles`：[MAP_FORMAT.md](MAP_FORMAT.md)。
- 战斗循环与运行时同步：[GAME_LOOP.md](GAME_LOOP.md)。
- 文档索引与落地顺序：[INDEX.md](INDEX.md)。
