# RESOURCE_PACK_GUIDE.md — 资源包制作者指南（快速上手）

| 项 | 值 |
|---|---|
| 定位 | 面向新制作者的简洁入门；详细目录/资产规范见 [RESOURCE_PACK.md](RESOURCE_PACK.md) |
| 当前版本 | `packFormat: 1`、内容 `schemaVersion: 9`、`astVersion: 5`；当前规则集 `2024` |
| 示例包 | [packs/builtin/dnd_5e/](../../packs/builtin/dnd_5e/README.md) |
| 校验命令 | `dotnet run --project godot/engine/TacticsDND.Tools -c Release -- validate-pack packs/builtin/dnd_5e`（示例包）；`... -- validate-pack packs/local/<id>`（自定义包） |
| 实际加载器 | `godot/engine/TacticsDND.Content/`（`PackLoader`/`PackValidator`/`MapLoader`/`TileCodec`） |

本文只覆盖**当前已经能加载的内容**。完整字段和设计边界请按文末链接查阅。

---

## 1. 资源包是什么

一个 **resourcepack** 由两部分组成：

| 部分 | 位置 | 是否影响 `contentHash` / 联机兼容 |
|---|---|---|
| 内容（实体 JSON） | `pack.json` + 各内容目录 | 是（按生效实体 `id@version` + ruleset + schema/AST 版本） |
| 表现资源 | `assets/` 下的图片/图标/缩略图 | 否；缺失只影响显示 |

包的存储层级：

```text
packs/builtin/<packId>/      # 随程序分发的内置包（只读；当前为 dnd_5e）
packs/local/<packId>/        # 开发期本地包
<data-dir>/packs/<packId>/   # 用户导入的包
```

分发时直接给**目录**（根目录含 `pack.json`）或压缩为 `.zip`（解压后根目录含 `pack.json`，或只有一个含 `pack.json` 的顶层目录）。

---

## 2. 存储位置与格式总览

下表是当前工程实际使用的格式与文件位置（内容契约/模型位于 `godot/scripts/Models/` 与 `godot/engine/TacticsDND.Core/`，读取在 `godot/engine/TacticsDND.Content/`）：

| 内容 | 包内目录 | `kind` | Schema 源文件 | Loader | 说明 |
|---|---|---|---|---|---|
| Manifest | `pack.json` | — | 见 [DATA_FORMAT.md](../data_format/DATA_FORMAT.md) | `PackLoader` / `PackValidator` | 包身份、版本、依赖、覆盖、许可 |
| 单位（怪物/NPC/基础身体） | `units/*.json` | `unit` | `godot/scripts/Models/StateModels.cs` / `godot/engine/TacticsDND.Content/PackValidator.cs` | `PackLoader` / `PackValidator` | 可被 character、map spawn、campaign 敌人引用 |
| 角色（玩家模板） | `characters/*.json` | `character` | `godot/scripts/Models/StateModels.cs` / `godot/engine/TacticsDND.Core/` | `PackLoader` / `PackValidator` | 引用 `unitId`、装备 item、背包、法术与环位 |
| 物品（背包/装备） | `items/*.json` | `item` | `godot/engine/TacticsDND.Core/` / `godot/engine/TacticsDND.Content/PackValidator.cs` | `PackLoader` / `PackValidator` | 武器/护甲/盾牌/消耗品/容器等；引用 effect |
| 放置物件（地图上） | `objects/*.json` | `object` | `godot/engine/TacticsDND.Core/` / `godot/engine/TacticsDND.Content/MapLoader.cs` | `PackLoader` / `MapLoader` | 门/宝箱/杠杆等；给地图 placement 引用 |
| 地图 | `maps/*.json`（+ 可选 `maps/*.tiles`） | `map` | `godot/engine/TacticsDND.Content/{MapLoader,TileCodec}.cs` | `PackLoader` / `MapLoader` / `TileCodec` | 层、地面、边界墙、tilesets、objects、spawns |
| 法术 | `spells/*.json` | `spell` | `godot/engine/TacticsDND.Content/PackValidator.cs` / `rulesets/dnd2024/Spells*.cs` | `PackLoader` / `PackValidator` | VSM、targeting、ScaledAmount、effects；细节见 [SPELL_FORMAT.md](../data_format/SPELL_FORMAT.md) |
| 效果 | `effects/*.json` | `effect` | `godot/engine/TacticsDND.Core/{EffectEval,ProbeSystem}.cs` / `PackValidator.cs` | `PackLoader` / `PackValidator` | 事件驱动的 TriggerNode + actions；item/object/spell 共用 |
| 战役（开局清单） | `campaigns/*.json` | `campaign` | `godot/engine/TacticsDND.Content/PackLoader.cs` / `PackValidator.cs` | `PackLoader` / `CampaignEncounters` | 引用 map/character/unit；见 [CAMPAIGN_FORMAT.md](../data_format/CAMPAIGN_FORMAT.md) |
| 状态/触发器 | `conditions/`、`triggers/` | `condition`/`trigger` | 见对应格式文档 | `PackLoader` / `PackValidator` | 目录可缺省 |
| 资源 | `assets/{tokens,tiles,walls,backgrounds,items,objects,spells,maps,ui,animations,areas,conditions}/` | — | 图片无 schema；动画 JSON 用 `formatVersion: 1`（见 `docs/frontend/ANIMATION_FORMAT.md`） | `TacticsDND.Tools validate-pack` 检查 | 不进 `contentHash` |

要点：

- 一文件一实体；实体必须放在与 `kind` 对应的目录。
- 当前加载器只支持 `ruleset: "2024"`（实体 `ruleset` 可省略；若写必须为 `2024`）。
- 每个实体的 `schemaVersion` 必须与 `pack.json` 一致（当前 `9`）。
- 目录缺省视为空；不需要创建空目录。

---

## 3. 五分钟新建一个包

1. 复制示例包到本地包目录：
   ```bash
   cp -r packs/builtin/dnd_5e packs/local/mypack
   ```
2. 修改 `pack.json` 的 `id`（例如 `mypack`）、`name`、`version` 等；把实体 id 前缀统一从 `dnd_5e` 改成 `mypack`。
3. 按需增删实体文件；修改已有实体后自增它的 `version`；跨实体引用写**完整 id**。
4. 运行校验：
   ```bash
   dotnet run --project godot/engine/TacticsDND.Tools -c Release -- validate-pack packs/local/mypack
   ```
5. 通过后可在本地开发/调试；正式分发时打包目录或 `.zip`。

> 覆盖其他包的实体时，必须在 `pack.json.overrides` 列出完整 id，且覆盖版本严格大于被覆盖版本；未声明会报 `UNDECLARED_OVERRIDE`。

---

## 4. 最小 `pack.json`

```json
{
  "packFormat": 1,
  "schemaVersion": 9,
  "astVersion": 4,
  "id": "mypack",
  "version": "0.1.0",
  "name": "My Pack",
  "ruleset": "2024",
  "priority": 100,
  "dependencies": [],
  "overrides": [],
  "license": {
    "id": "CC-BY-4.0",
    "attribution": "My attribution"
  },
  "authors": ["Your Name"],
  "description": "A short description."
}
```

- `id` 必须匹配 `[a-z][a-z0-9_]*`，也是所有普通实体 id 的前缀。
- `dependencies` 为 `[{ "id": "包id", "version": "精确版本" }]`。
- 字段说明和未知字段规则见 [DATA_FORMAT.md](../data_format/DATA_FORMAT.md)。

---

## 5. 实体通用规则

每个实体都是严格 JSON 对象：

```json
{
  "kind": "item",
  "schemaVersion": 9,
  "id": "mypack.item.longsword",
  "version": 1,
  "ruleset": "2024",
  "name": "Longsword",
  "description": "A martial melee weapon.",
  "presentation": { "icon": "mypack:item.longsword" }
}
```

- `kind` 与所在目录一致；`id` 为 `<packId>.<kind>.<snake_case>`。
- `version` 为正整数；内容修改必须自增。
- 严格 JSON：UTF-8、无注释、无尾逗号、无未知字段（正式 loader 拒绝未知字段）。
- 所有跨实体引用使用完整 id；缺失/错误 kind 会导致加载失败。
- `presentation` 是表现字段（如 `icon`/`texture`/`token`），不参与规则与 `contentHash`。

---

## 6. 各类内容速查

以下只列"写什么"的最小要点；完整字段和示例见对应文档。

### 6.1 `unit` 与 `character`

- `unit` 是怪物/NPC/基础身体模板：`size`、`creatureType`、`abilities`、`baseMaxHp`、`defenses`、`speed`、`senses`、`languages`、熟练项、`equipment[]`、`spellcasting: null`；`equipment` 写 `{ "slot", "itemId" }`，不要写武器 profile。
- `character` 引用 `unitId`，可覆盖身体/属性/装备等，并带 `classes`、`feats`、`expertise`、`backpack`、`spellcasting`（`sources` + `slots` 环位池）。
- `character` 每项装备的槽位必须被对应 item 的 `equip.slots` 允许，且同槽位不能重复。
- 示例：`packs/builtin/dnd_5e/units/`、`characters/`；字段见 [DATA_FORMAT.md](../data_format/DATA_FORMAT.md) 与 [SPELL_FORMAT.md](../data_format/SPELL_FORMAT.md)。

### 6.2 `item` 与 `object`

- `item` 是背包/装备物品（`items/`）：`category` 决定可用的 trait 字段；`weapon` 需要 `category: "weapon"`，`armor`/`shield` 同理；可装备需要 `equip`。
- `item.effects[]` 推荐写 `{ "effectId": "包.effect.xxx" }`；已装备物品的 `effectId` 会在开局自动挂载；内联 `{ "actions": [...] }` 使用同一 Action AST。
- `object` 是地图上的门/宝箱等（`objects/`）：`occupiesCell` 与 `blocksEdge` 恰一为真；`door` 必须 `blocksEdge: true`。
- 地图 `layers[].objects[]` 引用 object：cell 物件不带 `edge`，edge 物件（门）带 `edge: "N" | "E" | "S" | "W"`。
- `Backpack` 是 character 与 object 共用的结构（深度 ≤4）。
- **完整字段与示例见 [ITEM_OBJECT_FORMAT.md](../data_format/ITEM_OBJECT_FORMAT.md)。**

### 6.3 `map`

- `grid` 声明 `width`/`height`（1..256）、`tileFt`、`diagonal`、`diagonalCorners`。
- 地面/墙用 `base + overlays`：覆盖写 `{ "from": [x1,y1], "to": [x2,y2], "tile": "..." }`（闭区间）或 `{ "at": [x,y], "tile": "..." }`；墙平面是 `horizontal`/`vertical`，使用 `wall` 字段。
- `tilesets.ground[]`/`walls[]` 定义可引用 id 与属性（`walkable`、`costFt`、`heightFt`、`blocksSight`、`blocksMovement` 等）。
- `layers[].spawns[]` 写 `{ "x", "y", "ref": "包.character.xxx" 或 "包.unit.xxx" }`；spawn 必须在可通行且未被 cell 物件占据的格。
- 大图可选外部 RLE `.tiles` 文件（`tiles` manifest + 同目录文件）；细节见 [MAP_FORMAT.md](../data_format/MAP_FORMAT.md)。

### 6.4 `spell` 与 `effect`

- `effect` 是事件触发的效果定义：`trigger` 为 TriggerNode（`all`/`any`/`not` + `event` 叶子），`actions` 为有序 AST 操作；可被 item/object/spell 引用。见 [EFFECT_FORMAT.md](../backend_logic/EFFECT_FORMAT.md)、[TRIGGER_PROBE.md](../backend_logic/TRIGGER_PROBE.md)。
- `spell` 由施法门槛（`components` VSM）、`targeting`（self/unit/units/area）、`effects[]`（内联或 `effectId`）、`ScaledAmount` 升环/戏法缩放组成；见 [SPELL_FORMAT.md](../data_format/SPELL_FORMAT.md)。
- 示例：`packs/builtin/dnd_5e/effects/`、`spells/`。

### 6.5 `campaign`

- 描述一局遭遇：`map { mapId, layerZ }`、`players[]`（引用 character，带 id/spawn/faction）、`enemies[]`（引用 unit，带 id/spawn/faction）、`requirements { packs, downloads }`。
- `spawn` 写 `{ "spawnRef": "..." }` 使用地图 spawn，或写 `{ "x": ..., "y": ... }` 指定格。
- 字段和校验见 [CAMPAIGN_FORMAT.md](../data_format/CAMPAIGN_FORMAT.md)；示例见 `packs/builtin/dnd_5e/campaigns/goblin_warren.json`。

---

## 7. 资产约定

内容用命名空间键引用资产：

```text
<packId>:<prefix>.<name>    →    assets/<目录>/<name>.{svg,png,webp}
```

| 前缀 | 目录 | 用途 |
|---|---|---|
| `token.` | `assets/tokens/` | 生物/角色 token |
| `tile.` | `assets/tiles/` | 地面 tile |
| `wall.` | `assets/walls/` | 边墙贴图 |
| `bg.` | `assets/backgrounds/` | 背景 |
| `item.` | `assets/items/` | 物品图标 |
| `object.` | `assets/objects/` | 放置物件贴图 |
| `spell.` | `assets/spells/` | 法术图标 |
| `map.` | `assets/maps/` | 地图缩略图 |
| `ui.` | `assets/ui/` | UI 图标/装饰 |
| `animation.` | `assets/animations/` | 声明式战斗动画 JSON（`.json`） |
| `area.` | `assets/areas/` | 区域云纹理/图标 |
| `condition.` | `assets/conditions/` | 状态图标 |

- 文件名 `name` 使用 `snake_case`；静态图片白名单 `.svg`、`.png`、`.webp`。
- 资产缺失只应产生 warning，不应阻止内容加载（`TacticsDND.Tools validate-pack` 会报告资产键问题）。
- 主题可覆盖同名资产；资产**不进入 `contentHash`**，不影响联机兼容。

---

## 8. 校验与常见错误排查

```bash
dotnet run --project godot/engine/TacticsDND.Tools -c Release -- validate-pack packs/builtin/dnd_5e   # 校验内置示例包
dotnet run --project godot/engine/TacticsDND.Tools -c Release -- validate-pack packs/local/mypack      # 校验自定义包
```

`validate-pack` 是 sanity checker，检查 manifest/信封、ID、引用、地图坐标/placement、`.tiles` 与资产键；运行期加载由 C# `PackLoader`/`MapLoader` 完成基础结构与引用校验。

| 现象 / 错误 | 常见原因 |
|---|---|
| `INVALID_ID` / 未知引用 | 实体 id 没带 `packId.kind.` 前缀，或引用写成了短名；必须写完整 id |
| `INVALID_SCHEMA` / `schemaVersion` 不匹配 | 实体 `schemaVersion` 不是 9，或与 `pack.json` 不一致 |
| 重复 id | 同一包内两个文件用了同一个 id |
| `unknown item` / `unknown effect` | 引用了未加载的 item/effect，或拼写/kind 错误 |
| `unknown unit` / `unknown character` / `unknown map` | campaign/map/spawn 引用了不存在的实体 |
| placement 错误 | cell 物件带了 `edge`、edge 物件未带 `edge`、同格/同边重复、越界、door 未满足 `blocksEdge` |
| `spell` 校验错误 | `effects` 为空、clause 同时有/都无 `actions`/`effectId`、`ScaledAmount` 非法、`area` 字段冲突 |
| 资产 warning | `presentation` 键指向不存在的文件或前缀目录不匹配 |
| `unsupported ruleset` | 实体显式写了非 `2024` 的 `ruleset` |

---

## 9. 发布、许可与延伸阅读

- 开发期放 `packs/local/`；分发给其他用户时提供包目录或 `.zip`，并保留 `pack.json` 的 `license`/`authors`/`version`。
- 许可写法与示例包说明见 [RESOURCE_PACK.md](RESOURCE_PACK.md)。
- 示例包是 SRD 5.2.1 子集（CC-BY-4.0，署名 Wizards of the Coast LLC）；占位与原创塔楼 SVG 为 CC0；不收录 SRD 之外的产品内容。

延伸阅读：

- 包布局、资产与示例完整说明：[RESOURCE_PACK.md](RESOURCE_PACK.md)
- 包结构、信封、ID、overrides、hash、导入：[DATA_FORMAT.md](../data_format/DATA_FORMAT.md)
- 物品/放置物件/Backpack：[ITEM_OBJECT_FORMAT.md](../data_format/ITEM_OBJECT_FORMAT.md)
- 地图层/墙/tiles/placement：[MAP_FORMAT.md](../data_format/MAP_FORMAT.md)
- 法术/环位：[SPELL_FORMAT.md](../data_format/SPELL_FORMAT.md)
- Effect/Trigger：[EFFECT_FORMAT.md](../backend_logic/EFFECT_FORMAT.md)、[TRIGGER_PROBE.md](../backend_logic/TRIGGER_PROBE.md)
- 战役：[CAMPAIGN_FORMAT.md](../data_format/CAMPAIGN_FORMAT.md)
- 文档总索引：[INDEX.md](../INDEX.md)
