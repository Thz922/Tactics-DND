# CAMPAIGN_FORMAT.md — 战役清单

本文件定义 `campaign`（`campaigns/*.json`）：玩家角色、敌人、地图、资源依赖与开局映射。`schemaVersion = 10`。

## 顶层字段

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `kind` | `"campaign"` | 实体种类 |
| `schemaVersion` | 整数 `9` | 与 pack 一致 |
| `id` | `<packId>.campaign.<snake_case>` | 内容 id |
| `version` | 正整数 | 内容修改版本 |
| `ruleset` | `"2014" \| "2024"`（可选） | 与 pack 及运行时一致 |
| `name` / `description` | 字符串 / 字符串（可选） | 展示名与说明 |
| `author` | 字符串（可选） | 战役作者；缺省回退为 `pack.json` 的 `authors`（旧 `presentation.author` 兼容） |
| `map` | `{ mapId: 字符串, layerZ?: 正整数 }`；`layerZ` 默认 `1` | 目标地图与活动层 |
| `players` | 1..8 个玩家条目 | 玩家角色 |
| `enemies` | 1..64 个敌人条目 | 敌人/NPC |
| `requirements` | `{ packs: [], downloads: [] }` | 依赖资源包与下载项声明 |
| `tags` | 字符串数组（可选） | 展示/筛选标签 |
| `presentation` | 对象（可选） | 展示字段，不进 `contentHash` |

## presentation

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `hideEnemyCount` | 布尔（可选，默认 `false`） | 目录中敌人数显示为 `?` |
| `objective` | `{ kind: string, text?: string }` | 胜利目标；`text` 非空时优先，缺省按 `kind` 映射（示例 `defeat_all`） |

`CampaignSummary`（目录投影）含 `author`、`hideEnemyCount`、`victoryObjective{kind,text}`、`resources[]`（`id/name/version/requiredVersion/status/source`）与 `allLoaded`。

## 玩家与敌人条目

玩家条目：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `id` | 战役内唯一 `^[a-z][A-Za-z0-9_.-]*$` | 运行时单位 id |
| `characterId` | 已加载 character 完整 id | 玩家角色模板 |
| `spawn` | `{ spawnRef } \| { x, y }` | 起始格 |
| `faction` | 非空字符串（默认 `party`） | 阵营 |

敌人条目：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `id` | 战役内唯一 `^[a-z][A-Za-z0-9_.-]*$` | 运行时单位 id |
| `unitId` | 已加载 unit 完整 id | 敌人模板 |
| `spawn` | `{ spawnRef } \| { x, y }` | 起始格 |
| `faction` | 非空字符串（默认 `enemy`） | 阵营 |

容器不写 `seatId`/`controller`；运行时玩家按数组顺序 `seat-1..N`、`controller: "player"`；敌人 `seatId: null`、`controller: "ai"`。

### spawn

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `spawnRef` | 字符串 | 在地图 `layerZ` 层 `spawns[].ref` 中恰好匹配一个 |
| `x` / `y` | 非负整数 | 显式格坐标 |
| `z` | 正整数（可选） | 目标层号；缺省为 `campaign.map.layerZ`；spawnRef 也在该层匹配 |
| 位置校验 | 目标层存在、图内、地面 `walkable`、未被 cell 物件占据、所有 actor 按 `(x,y,z)` 互不重复 | 开局位置合法性 |

## requirements

`packs[]`：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `id` | 资源包 id | 依赖包标识 |
| `version` | 精确版本字符串 | 已安装包必须精确匹配 |

`downloads[]`：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `id` | campaign 内唯一字符串 | 下载项标识 |
| `kind` | `resource-pack \| asset-pack \| archive \| file` | 下载类别标记 |
| `version` | 字符串 | 期望版本 |
| `url` | `http://` 或 `https://` 字符串 | 来源地址 |
| `sha256` | 64 位 hex | 完整性校验值 |
| `sizeBytes` | 正整数（可选） | 期望大小 |
| `required` | 布尔（默认 `true`） | 是否必需 |
| `description` | 字符串（可选） | 说明 |

## 加载与开局映射

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| 加载校验 | schema、ruleset、id 唯一、map/layer 存在、character/unit 引用存在、actor id 唯一、spawn 合法且互不重复、`requirements.packs` 精确匹配、downloads 字段合法 | 聚合报错 |
| 玩家映射 | `CharacterCore`：`id`=actor.id，`contentId/version`=character，位置=spawn，`faction`，`control{seat:'seat-N',controller:'player'}`，`hp=baseMaxHp`，满行动经济 | 实例化玩家 |
| 敌人映射 | `EntityCore`：`id`=actor.id，`contentId/version`=unit，位置/faction 同规则，`control{seatId:null,controller:'ai'}` | 实例化敌人 |
| 地图映射 | `GameState.map = { id, version, objects }`；实例化全部层的物件并按 id 排序 | 实例化多层地图 |
| 角色继承 | `character` 继承 `unitId` 基础身体，显式角色字段覆盖 unit | 模板组合 |
| 装备实例化 | `equipment[]` 生成 `EquippedItem`、`ArmorProfile`/`ShieldProfile`/`WeaponProfile`/`Modifier[]` 与武器 `ActionRef`（id `action.<itemId>`）；已装备物品 `effects` 挂载到持有者 | 生成战斗数据 |
| 施法模板 | `character.spellcasting` 实例化为 `{ sources, slots }`，槽位 `used = 0` | 初始化环位 |
