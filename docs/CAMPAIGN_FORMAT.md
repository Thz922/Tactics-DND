# CAMPAIGN_FORMAT.md — 战役（Campaign）清单与开局

| 项 | 值 |
|---|---|
| 状态 | **已实现子集**：`campaigns/*.json` schema/loader/registry、资源包版本与下载需求读取、由 campaign 创建 GameState 并接入本地房间默认开局；外部下载执行/会话座位映射/战役进度未实现 |
| 内容版本 | `schemaVersion: 7`（与 pack 一致） |
| 范围 | 一局遭遇的描述、玩家角色、敌人、地图、依赖资源包与要求下载项；内容引用与 spawn 解析、运行时映射 |
| 不在本文件 | 角色/怪物/物品 JSON 字段（见 [DATA_FORMAT.md](DATA_FORMAT.md)、[OBJECT_FORMAT.md](OBJECT_FORMAT.md)）；地图格式（[MAP_FORMAT.md](MAP_FORMAT.md)）；法术（[SPELL_FORMAT.md](SPELL_FORMAT.md)）；Effect/Trigger（[EFFECT_FORMAT.md](EFFECT_FORMAT.md)、[TRIGGER_PROBE.md](TRIGGER_PROBE.md)）；战斗循环（[GAME_LOOP.md](GAME_LOOP.md)） |
| 代码 | `shared/campaign.ts`、`engine/core/campaigns/{contract,spawn}.ts`、`engine/content/campaign-loader.ts`、`engine/rulesets/dnd2024/actors.ts`、`engine/scenarios/campaign-encounter.ts` |

---

## 1. 定位与决策

Campaign 是一个**资源包内的内容实体**，位于 `campaigns/*.json`，描述如何把已有内容组成一局可开始的遭遇。

| 决策 | 结论 |
|---|---|
| 玩家/敌人模型 | 玩家用 `character`（`CharacterCore`），敌人/NPC 用 `unit`（`EntityCore`）；**不新增 player/enemy 机制类**，它们是战役阵营与控制权 |
| 存储位置 | 资源包 `campaigns/`，`kind: "campaign"`，id `<packId>.campaign.<snake_case>`；一文件一实体 |
| 地图 | 引用 `mapId` + `layerZ`；actor 位置由地图 spawn 或显式格解析 |
| 依赖 | `requirements.packs` 声明其他资源包精确版本；`requirements.downloads` 声明需要下载的文件/资产包 |
| 下载行为 | 本轮只**校验并暴露**下载需求，不联网、不缓存、不解压；由 UI/后续下载器执行 |
| 运行时 | 从 campaign 实例化 player/enemy 与地图物件，创建初始 `GameState` 并执行正常遭遇启动（先攻/生命周期） |
| 座位 | campaign 不存 `seatId`；运行时按玩家数组顺序分配 `seat-1..N`，敌人为 AI |
| 故事/进度 | 本轮 campaign 是单场遭遇清单；多章节、进度、存档不在此格式 |

---

## 2. 文件、信封与 ID

- 路径：`packs/<layer>/<packId>/campaigns/<name>.json`。
- id：`<packId>.campaign.<snake_case>`。
- 信封字段：`kind: "campaign"`、`schemaVersion: 7`、`id`、`version`、`ruleset?`、`name`、`description?`、`tags?`、`presentation?`。
- 一个 pack 可含多个 campaign；加载失败（schema/引用/spawn/依赖版本）整批聚合报错。
- campaign 引用的所有角色/怪物/地图/物品必须能从已加载的资源包解析；跨包引用使用完整内容 id。

---

## 3. 顶层字段

```json
{
  "kind": "campaign",
  "schemaVersion": 7,
  "id": "dnd_5e.campaign.goblin_warren",
  "version": 1,
  "ruleset": "2024",
  "name": "Goblin Warren",
  "description": "A sample one-shot campaign.",
  "map": { "mapId": "dnd_5e.map.goblin_warren", "layerZ": 1 },
  "players": [
    {
      "id": "pc.hero",
      "characterId": "dnd_5e.character.fighter",
      "spawn": { "spawnRef": "dnd_5e.character.fighter" },
      "faction": "party"
    }
  ],
  "enemies": [
    {
      "id": "npc.goblin",
      "unitId": "dnd_5e.unit.goblin",
      "spawn": { "spawnRef": "dnd_5e.unit.goblin" },
      "faction": "enemy"
    }
  ],
  "requirements": {
    "packs": [],
    "downloads": []
  },
  "tags": ["sample"]
}
```

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `kind` | `"campaign"` | 是 | 与目录一致 |
| `schemaVersion` | 整数 | 是 | 当前 7（与 pack 一致） |
| `id` / `version` | 字符串 / 正整数 | 是 | 内容 id 与修改版本 |
| `ruleset` | `"2014" \| "2024"` | 否 | 存在时必须与 pack 及运行时一致 |
| `name` / `description` | 字符串 | 是 / 否 | 展示信息 |
| `map` | `{ mapId, layerZ }` | 是 | 目标地图与活动层；`layerZ` 默认 1 |
| `players` | 数组 | 是 | 1..8 名玩家角色 |
| `enemies` | 数组 | 是 | 1..64 个敌人/NPC |
| `requirements` | 对象 | 是 | 资源包版本与下载需求；可为空数组 |
| `tags` | 字符串数组 | 否 | 展示/筛选 |
| `presentation` | 对象 | 否 | 封面/缩略图等；不进 `contentHash` |

---

## 4. 玩家与敌人条目

```json
{
  "id": "pc.hero",
  "characterId": "dnd_5e.character.fighter",
  "spawn": { "spawnRef": "dnd_5e.character.fighter" },
  "faction": "party"
}
```

```json
{
  "id": "npc.goblin",
  "unitId": "dnd_5e.unit.goblin",
  "spawn": { "x": 5, "y": 5 },
  "faction": "enemy"
}
```

- `id`：战役内唯一，`^[a-z][A-Za-z0-9_.-]*$`；成为运行时单位 id。
- 玩家用 `characterId`（引用 `character`）；敌人用 `unitId`（引用 `unit`）。
- `faction`：可选，非空字符串；玩家默认 `"party"`，敌人默认 `"enemy"`。规则集用阵营是否相同判断敌友。
- 不写 `seatId` / `controller`：运行时玩家按数组顺序 `seat-1..N`、`controller: "player"`；敌人 `seatId: null`、`controller: "ai"`。

### 4.1 `spawn`

二选一：

```json
{ "spawnRef": "dnd_5e.character.fighter" }
```

```json
{ "x": 2, "y": 2 }
```

- `spawnRef`：在 `map.layerZ` 的层 `spawns[].ref` 中必须**恰好匹配一个**；缺失 `SPAWN_REF_NOT_FOUND`，多个 `SPAWN_REF_AMBIGUOUS`。
- 显式 `x/y`：非负整数，加载时校验范围。
- 最终格统一校验：图内、该层地面 `walkable`、不被 `occupiesCell` 物件占据；所有 player/enemy 的最终格互不重复。
- 运行时 `zone` 目前单层；`layerZ` 必须是地图存在的层，当前示例使用 `1`。

---

## 5. `requirements`：资源包与下载项

```json
{
  "packs": [{ "id": "core", "version": "0.1.0" }],
  "downloads": [
    {
      "id": "goblin_warren_hd",
      "kind": "asset-pack",
      "version": "1.0.0",
      "url": "https://example.com/goblin_warren_hd.zip",
      "sha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      "sizeBytes": 12345678,
      "required": true,
      "description": "High-resolution tiles and tokens"
    }
  ]
}
```

### 5.1 `packs`

- `[{ id, version }]`；`version` 为精确字符串（与 pack.json 一致）。
- 加载时对照已安装 pack 表（当前 pack 的 `pack.json` + 调用方传入的已安装包映射）；缺失或版本不符直接报错。
- 当前资源包自身可以不列出；跨包引用时列出依赖包。

### 5.2 `downloads`

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `id` | 字符串 | 是 | campaign 内唯一 |
| `kind` | `resource-pack` / `asset-pack` / `archive` / `file` | 是 | 下载项类别（仅标记用途） |
| `version` | 字符串 | 是 | 期望版本 |
| `url` | 字符串 | 是 | `http://` 或 `https://` |
| `sha256` | 64 位 hex 字符串 | 是 | 完整性校验值 |
| `sizeBytes` | 正整数 | 否 | 期望大小 |
| `required` | 布尔 | 否 | 默认 `true` |
| `description` | 字符串 | 否 | 展示说明 |

- **本轮不执行下载**；`campaign-loader` 只校验格式并把这些条目保存在定义中，`engine/core/campaigns/contract.ts` 的 `downloadRequirements(campaign)` 提供只读列表供 UI/后续下载器消费。
- `required: false` 可作为可选高清素材等，不阻断核心内容读取（前提是角色/地图引用不依赖它）。

---

## 6. 加载校验

`engine/content/campaign-loader.ts` 在读取 `campaigns/*.json` 时聚合检查：

- schema 严格校验；`ruleset` 合法；重复 campaign id。
- `map.mapId` 存在、`map.layerZ` 存在。
- player 的 `characterId`、enemy 的 `unitId` 存在。
- actor id 战役内唯一；spawn 可解析、位置合法且互不重复。
- `requirements.packs` 精确版本匹配；下载项 `url/sha256` 合法、`id` 唯一。
- 目录不存在返回空 registry（当前 pack 兼容无 campaign）。

运行时 `createEncounterFromCampaign` 再次解析 spawn 并用 `dnd2024/actors.ts` 实例化单位；加载器已经保证引用与位置合法性。

---

## 7. 运行时映射

| Campaign | `GameState` / 运行时 |
|---|---|
| player actor | `CharacterCore`：`id`=actor.id，`contentId/version`=character 定义，`position`=解析后的 spawn，`faction`=actor.faction 或 `party`，`control={seat:'seat-N',controller:'player'}`，`hp=baseMaxHp`，empty effects/conditions，满行动经济 |
| enemy actor | `EntityCore`：`id`=actor.id，`contentId/version`=unit 定义，位置/faction 同规则，`control={seatId:null,controller:'ai'}` |
| `map` | `GameState.map = { id, version, layerZ, objects }`；物件由地图 placement 实例化并按 id 排序 |
| 遭遇启动 | 用 `createBattleEngine(createDnd2024Ruleset({maps}), {effects})` 执行 `start`，产出先攻/回合开始状态 |

角色/怪物内容的实例化（`engine/rulesets/dnd2024/actors.ts`）：

- `character` 继承 `unitId` 的基础身体；角色显式字段覆盖 unit（abilities/baseMaxHp/speed/tags/熟练/equipment/backpack 等）。
- `equipment` 按 item 内容生成 `EquippedItem` 与 `ArmorProfile`/`ShieldProfile`/`WeaponProfile`/`Modifier[]`，并为每件武器生成稳定 id `action.<itemId>` 的 `ActionRef`。
- 武器熟练按 `weaponProficiencies` 是否含 `simple/martial` 判定；`ability: "finesse"` 在实例化时按 Str/Dex 调整值较高者落地；伤害骰字符串由 `engine/core/dice` 解析。
- 装备物品的 `effects` 在 `createEncounterFromCampaign` 创建单位后通过 `attachEffect` 自动挂载（仅已装备物品；不做同调/背包查找）。
- `character.spellcasting` 模板实例化为 `{ sources, slots }`，槽位 `used=0` 进入权威状态；装备 `hands` 与 `economy.spellSlotUsed` 供施法检测。
- 仍延后：同调/背包运行期、显式内容 `actions`、怪物先天施法。

本地房间默认开局读取内置 campaign `dnd_5e.campaign.goblin_warren`；`createEncounter` 保留为兼容入口，内部委托 `createEncounterFromCampaign`。

---

## 8. 版本与校验

- 内容版本随 pack 统一：`schemaVersion: 7`、`astVersion: 4`。
- 当前版本：`PROTOCOL_VERSION = 9`、`GameState.schemaVersion = 7`、`RULES_VERSION = 7`；`SCENARIO_VERSION = 4`（示例遭遇含 2 名玩家、3 个哥布林与示例施法者）。
- `npm run validate:pack` 校验 campaign schema、引用、spawn、要求下载项格式与重复 id；运行时 loader 额外校验 pack 版本与完整地图几何。
- `npm run smoke:campaign` 覆盖角色实例化、campaign 开局、requirements 正反例与 loader 负例；`npm run smoke:spellcast` 覆盖主战斗施法与武器 Effect。

---

## 9. 推迟项

| 项 | 说明 |
|---|---|
| 下载管理器 | 实际下载、缓存、hash 校验、解压/导入；本轮只暴露 requirements |
| 多客户端座位映射 | campaign 只按玩家顺序分配默认 `seat-1..N`；真实座位/重连由会话层负责 |
| 战役进度/存档 | 章节、场景切换、任务状态、持久化 |
| 同调/背包运行期 | 装备物品 effects 已自动挂载；同调、充能/数量与背包运行期仍未实现 |
| 显式内容 actions/先天施法 | 武器动作由装备生成；character 环位施法已实现，unit 先天施法未实现 |
| 地图区域触发器/portal | 沿用 MAP_FORMAT 推迟项 |
