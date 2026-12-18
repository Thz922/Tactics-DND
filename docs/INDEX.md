# INDEX.md — 文档索引与工程落地顺序

| 项 | 值 |
|---|---|
| 状态 | **导航/落地指南**；随文档职责与实现顺序变化更新 |
| 入口 | 先读 [HANDOFF.md](../HANDOFF.md)；本文件用于找文档、排实现顺序 |
| 顺序 | **Stage 0 DATA_FORMAT → Stage 1 Probe → Stage 2 Effect → Stage 3 Object → Stage 4 Map**；GAME_LOOP 横切 |
| 单一口径 | 冲突以 [HANDOFF.md](../HANDOFF.md) 为准；每类 schema 只在一个文档定义 |

本文是 `docs/` 的入口。它不定义规则，只回答三件事：

1. 每份文档负责什么、该在什么时候读。
2. **Probe → Effect → Object → Map** 的落地顺序、依赖与阶段门禁。
3. 物品、放置物件、地图如何共用 Effect/Trigger/Backpack，保证物品完好兼容。

---

## 1. 这份文档怎么用

- **新读者**：按 §3 的阅读顺序读；先读 HANDOFF 的契约，再读具体格式。
- **引擎实现者**：按 §4 的 Stage 0–4 推进；每阶段先读源文档，再写 schema/loader/解释器，并用 TUI 观察行为。
- **内容作者（物品）**：先读 [EFFECT_FORMAT.md](EFFECT_FORMAT.md)，再读 [OBJECT_FORMAT.md](OBJECT_FORMAT.md)，最后看 [MAP_FORMAT.md](MAP_FORMAT.md) §4.1/§4.4。
- **法术作者**：先读 [EFFECT_FORMAT.md](EFFECT_FORMAT.md) 与 [SPELL_FORMAT.md](SPELL_FORMAT.md)，再核对 [GAME_LOOP.md](GAME_LOOP.md) §2.5 的施法约束。
- **战役作者**：先读 [CAMPAIGN_FORMAT.md](CAMPAIGN_FORMAT.md)，再读 [DATA_FORMAT.md](DATA_FORMAT.md)、[MAP_FORMAT.md](MAP_FORMAT.md) 与角色/怪物内容格式。
- **地图作者**：先读 [DATA_FORMAT.md](DATA_FORMAT.md) 与 [EFFECT_FORMAT.md](EFFECT_FORMAT.md) §5，再读 [OBJECT_FORMAT.md](OBJECT_FORMAT.md) 与 [MAP_FORMAT.md](MAP_FORMAT.md)。
- **UI**：读 [GAME_LOOP.md](GAME_LOOP.md) §9/§10 与 `shared/protocol.ts`；UI 不推导规则。

规则：

- **schema 只在一处定义**；其他文档链接，不复制。Effect 只在 [EFFECT_FORMAT.md](EFFECT_FORMAT.md)；Backpack 只在 [MAP_FORMAT.md](MAP_FORMAT.md) §4.4；区域几何只在 [EFFECT_FORMAT.md](EFFECT_FORMAT.md) §5。
- 文档冲突时以 [HANDOFF.md](../HANDOFF.md) 为准；修改文档时同步 [PROJECT_MAP.md](../PROJECT_MAP.md)、本索引与 HANDOFF §15。

---

## 2. 文档地图

| 文档 | 角色 | 状态 | 关键章节 / 什么时候读 |
|---|---|---|---|
| [INDEX.md](INDEX.md) | 本文件：入口、顺序、门禁 | 导航 | 先读；实现前查阶段 |
| [HANDOFF.md](../HANDOFF.md) | 架构决策、跨端契约、不变量 | 唯一事实来源 | §5 协议、§7 内容/规则、§8 不变量；任何实现前 |
| [DATA_FORMAT.md](DATA_FORMAT.md) | 包结构、实体种类、ID/信封、JSON AST、loader/hash | 部分定稿；effect/spell/map/object loader 已落地 | §4–§8、§11；Stage 0 |
| [RESOURCE_PACK.md](RESOURCE_PACK.md) | 资源包文件分布、元素组织、资产命名、示例包、作者流程 | 布局指南；示例包已创建 | §2–§7；包作者/Stage 0 |
| [TRIGGER_PROBE.md](TRIGGER_PROBE.md) | Trigger 树、条件语法、Probe、事件接口 | 部分实现（Probe 运行时已落地） | §2–§11；Stage 1 |
| [EFFECT_FORMAT.md](EFFECT_FORMAT.md) | Effect、触发、持续、目标/区域、叠加、EffectInstance | 部分实现（trigger 树/damage 分段/基础动作） | §1–§10；Stage 2 |
| [OBJECT_FORMAT.md](OBJECT_FORMAT.md) | 物品、装备槽、traits、modifiers、物品侧 effects 挂载；放置物件见 MAP_FORMAT | 设计稿；profiles 与 object loader 已存在 | §1–§10；Stage 3 |
| [MAP_FORMAT.md](MAP_FORMAT.md) | base+overlays 地图、边界墙、放置物件、RLE `.tiles`、Backpack/触发器/portal | 部分实现（地图/物件/阻挡/二进制已落地） | §1–§7；Stage 3/4 |
| [SPELL_FORMAT.md](SPELL_FORMAT.md) | spell 内容、VSM、targeting、effects、ScaledAmount、环位池、CastSpell | 已实现子集（CastSpell/环位/攻击/豁免/区域；专注与反应未实现） | §1–§10；Stage 2/3 |
| [CAMPAIGN_FORMAT.md](CAMPAIGN_FORMAT.md) | campaign 清单：玩家/敌人/地图/requirements/下载项与开局映射 | 已实现子集（loader/registry/开局） | §1–§9；Stage 4/开局 |
| [GAME_LOOP.md](GAME_LOOP.md) | 核心循环、动作经济、反应/Prompt、同步契约 | 设计稿；通用循环/生命周期已实现 | §3–§10；横切 |
| [RULESETS.md](RULESETS.md) | 规则集边界、通用战斗进程契约、新增规则集 | 已落地最小子集 | 实现规则/接入 Probe/Effect 前 |
| [PROJECT_MAP.md](../PROJECT_MAP.md) | 目录、数据流、观测与脚本 | 维护中 | 找代码/观测落点 |
| [CLAUDE.md](../CLAUDE.md) | Claude Code 项目摘要与硬规则 | 维护中 | 每次会话 |
| [SETUP.md](../SETUP.md) | 环境、镜像、验证清单、常见坑 | 可用 | 首次搭环境 |
| [README.md](../README.md) | 项目门面/快速开始 | 可用 | 对外介绍 |

---

## 3. 推荐阅读顺序

### 3.1 从零到能实现

1. [INDEX.md](INDEX.md)（本文件）
2. [HANDOFF.md](../HANDOFF.md) §5、§7、§8
3. [DATA_FORMAT.md](DATA_FORMAT.md) §4–§8
4. [RESOURCE_PACK.md](RESOURCE_PACK.md) §2–§6（包布局与示例）
5. [TRIGGER_PROBE.md](TRIGGER_PROBE.md) §2–§7
6. [EFFECT_FORMAT.md](EFFECT_FORMAT.md) §1–§10
7. [SPELL_FORMAT.md](SPELL_FORMAT.md) §1–§8
8. [OBJECT_FORMAT.md](OBJECT_FORMAT.md) §1–§10
9. [MAP_FORMAT.md](MAP_FORMAT.md) §1–§7
10. [GAME_LOOP.md](GAME_LOOP.md) §3–§10
11. [RULESETS.md](RULESETS.md)

### 3.2 按角色

| 角色 | 读什么 | 重点 |
|---|---|---|
| 资源包作者 | RESOURCE_PACK → DATA_FORMAT §4–§5 → 各 kind 文档 | 目录/资产键/manifest/ID/覆盖；先看示例包 |
| 法术作者 | EFFECT_FORMAT → SPELL_FORMAT → GAME_LOOP §2.5 | VSM 组件、targeting、effects[] 组合、升环缩放、环位 |
| 物品作者 | EFFECT_FORMAT → OBJECT_FORMAT → MAP_FORMAT §7.1/§7.3 | effects[] 挂载、traits/modifiers、容器/Backpack |
| 物件/地图作者 | DATA_FORMAT → EFFECT_FORMAT §5 → OBJECT_FORMAT → MAP_FORMAT | object kind、placement、区域触发器、Backpack |
| 引擎 | HANDOFF §5/§7/§8 → DATA_FORMAT → Stage 1–4 文档 → GAME_LOOP | 纯函数、schema/loader、状态/协议、确定性 |
| UI | GAME_LOOP §9/§10 → `shared/protocol.ts` | 只渲染 snapshot/legal/sheets/prompt；不写规则 |
| 内容校验 | DATA_FORMAT §8 → 各 kind 文档 §校验 | zod、引用完整性、版本/哈希 |

---

## 4. 落地顺序

用户指定的顺序：**Probe → Effect → Object → Map**。本索引把它展开为 Stage 0–4；**DATA_FORMAT 是 Stage 0 基底**，**GAME_LOOP 是横切运行时主干**。

### 4.1 为什么是这个顺序

- **Probe 先**：所有 Effect/物件/地图都需要“事件 + 条件 + 数值观察”的共享判定层；没有 Probe，Effect 只能写死条件。
- **Effect 第二**：Effect 必须宿主无关；先冻结 Effect 结构/持续时间/目标/区域，物品才不会长出一套专属效果引擎。
- **Object 第三**：物品与放置物件共用 Effect/Backpack/ID；Object 阶段先统一这些契约，Map 只负责放置。
- **Map 最后**：地图 placement 依赖 object 内容与 Effect 区域；先做 Map 会迫使 object/Backpack/触发器反复返工。
- **DATA_FORMAT 是 Stage 0**：没有包/信封/ID/AST/loader/hash，任何内容都无法可靠加载。
- **GAME_LOOP 横切**：现有最小循环已存在；随 Stage 1–4 扩展 Command/legal/Prompt/动作/反应，不排到最后一次性重写。

### 4.2 Stage 0–4

| Stage | 名称 | 源文档 | 目标 | 出口标准 |
|---|---|---|---|---|
| 0 | 内容基底 | [DATA_FORMAT.md](DATA_FORMAT.md) §4–§8、§11；[RESOURCE_PACK.md](RESOURCE_PACK.md) §2–§6 | manifest/信封/ID/AST/loader/registry/hash；以 `packs/builtin/dnd_5e/` 为 fixture | 内容可加载、校验、哈希；无玩法 |
| 1 | Probe | [TRIGGER_PROBE.md](TRIGGER_PROBE.md) §2–§11；DATA_FORMAT §7.4 | Probe（query/computed/accumulator）运行时/Bus、内置 Probe、事件载荷 | ProbeBus 已落地；`npm run smoke:probe` 验证；TriggerGroup/Effect 仍待 Stage 2 |
| 2 | Effect | [EFFECT_FORMAT.md](EFFECT_FORMAT.md)；DATA_FORMAT §7.3；TRIGGER_PROBE | Effect schema、持续时间、叠加、目标/区域、`EffectInstance`、AST 解释器 | onHit/onUse 效果可结算；区域可用；单测 |
| 3 | Object | [OBJECT_FORMAT.md](OBJECT_FORMAT.md)；[MAP_FORMAT.md](MAP_FORMAT.md) §4.1/§4.4 | 物品 traits/modifiers/装备/容器/Backpack + 放置物件内容（object kind/Backpack） | 物品兼容 gate；item/object 共享 Effect/Backpack |
| 4 | Map | [MAP_FORMAT.md](MAP_FORMAT.md) §1–§7 | 层/地面/墙/placement/区域触发器/MapState/portal/寻路 | 地图加载并放置 object；区域可用 |
| 横切 | GAME_LOOP | [GAME_LOOP.md](GAME_LOOP.md)；HANDOFF §5/§7 | 先攻/回合/Command/legal/Prompt/动作/反应 | 回合/动作/反应可在 TUI 观察到；类型检查通过 |

### 4.3 并行/后置

以下不在物品兼容的关键路径上，可并行或后置：

- `unit`/`character` 内容 schema（运行时分层已实现；内容加载器后续）。
- `condition` 内部属性（内容 schema 后续）；`spell` 内容与施法子集已实现（见 [SPELL_FORMAT.md](SPELL_FORMAT.md)）。
- 主题/资源、隐藏信息/战争迷雾、AI、网络延迟补偿、`.tiles` 编解码、地图编辑器。
- 掩体/LOS、困难地形、飞行/骑乘等复杂规则。

---

## 5. 依赖图

```text
HANDOFF（契约）
  └─ DATA_FORMAT（Stage 0）
       ├─ TRIGGER_PROBE（Stage 1）
       │    └─ EFFECT_FORMAT（Stage 2）
       │         ├─ OBJECT_FORMAT + MAP_FORMAT §7.1/§7.3（Stage 3：item/object/Backpack）
       │         └─ MAP_FORMAT §7.2/§8（Stage 4：placement/区域/触发器）
       └─ MAP_FORMAT（Stage 4）
GAME_LOOP（横切）← 所有运行时
INDEX（入口）
```

共享 schema（只定义一次）：

| schema | 定义处 | 谁消费 |
|---|---|---|
| 内容信封/ID/AST | [DATA_FORMAT.md](DATA_FORMAT.md) §5、§7 | 所有 kind |
| Trigger/Probe | [TRIGGER_PROBE.md](TRIGGER_PROBE.md) | Effect/Object/Map |
| Effect/AreaSpec/EffectInstance | [EFFECT_FORMAT.md](EFFECT_FORMAT.md) | Item/Object/Map/Spell/GAME_LOOP |
| Spell/VSM/ScaledAmount/SpellSlotPool | [SPELL_FORMAT.md](SPELL_FORMAT.md) | Character 内容 / Spell loader / GAME_LOOP / UI |
| Backpack/BackpackEntry | [MAP_FORMAT.md](MAP_FORMAT.md) §4.4 | Item 容器 / Object |
| `DerivedSheet` | DATA_FORMAT/HANDOFF | UI/协议 |
| 地图 placement/区域触发器 | [MAP_FORMAT.md](MAP_FORMAT.md) §4.2/§8 | Map/UI |

> `Backpack` 的规范位置在 MAP_FORMAT §7.3，但它属于 **Stage 3 Object** 的前置 schema：Object 阶段先实现/消费，Map 阶段只负责 placement。不要另写一份物品 Backpack。

---

## 6. 物品兼容契约（重点）

目标：物品实现完成后，能直接放进放置物件/地图，而不需要第二套 Effect、Backpack 或区域逻辑。

| 兼容点 | 物品（item） | 放置物件（object） | 地图（map） | 共享机制 |
|---|---|---|---|---|
| 信封/ID | `<packId>.item.*` | `<packId>.object.*` | `<packId>.map.*` | DATA_FORMAT §5 |
| Effect | `item.effects[]` inline/`effectId` | `object.interactions[].effectId` | 区域触发器/`triggerId` | EFFECT_FORMAT |
| Trigger/Probe | trigger 标签 | `interactions` 触发 | 区域/事件触发 | TRIGGER_PROBE |
| 容器 | `container` trait + `BackpackEntry.container` | `object.backpack` | 物件在 map placement | MAP_FORMAT §7.3 |
| 目标/区域 | `target: "area"` + `AreaSpec` | 物件效果目标 | `rect`/`circle` placement | EFFECT_FORMAT §5；MAP_FORMAT §8 |
| 运行时 | `EquippedItem` / `EffectInstance` | `WorldObjectCore` | `MapState` | 共享 `EffectInstance`/`Modifier` |
| 版本 | `item.version` | `object.version` | `map.version` | contentHash/schemaVersion |

规则：

1. **Effect/Trigger/Probe 宿主无关**：item/object/map 引用同一套定义；不做物品专属效果引擎。
2. **引用同一条 effect/trigger**：item 可 inline，也可 `{ effectId }`；object/map 用同一 `effectId`/`triggerId`。
3. **Backpack 只有一份**：item 的 `container` trait + `BackpackEntry.container` 与 object 的 `backpack` 使用同一个 `Backpack`/`BackpackEntry`；嵌套深度 ≤4。
4. **区域几何只有一份**：Effect 的 `point/sphere/cube/cone` 与地图 `rect/circle` 共用 `resolveAreaCells`/`inArea`；MAP_FORMAT §8 只做 placement 映射。
5. **ID/版本**：`<packId>.<kind>.<snake_case>`；覆盖必须显式 `overrides`；`version` 自增；不静默兼容。
6. **运行时**：`EquippedItem`/`WorldObjectCore`/`MapState` 共享 `EffectInstance`、`Modifier`、`DerivedSheet`；不复制数值。

### 6.1 物品兼容验收 fixtures

| fixture | 验证 |
|---|---|
| `dnd_5e.item.flaming_longsword` | 物品引用 onHit effect；装备/攻击触发 Effect（示例包） |
| `dnd_5e.item.necklace_of_fireballs` | 物品引用区域 effect；使用后 `$area`/`forEach` 结算（示例包） |
| `dnd_5e.item.bag_of_holding` + Backpack | item container trait 与 `BackpackEntry.container`；深度 ≤4（示例包） |
| `dnd_5e.object.chest` + Backpack | object kind + backpack；物品条目共享同一 schema（示例包） |
| `dnd_5e.map.goblin_warren` | placement（chest/door）+ spawns；object/character/unit 引用（示例包） |
| 同一 effect 被 item 与 object/map 使用 | 不出现第二套 Effect/Probe；输出一致（示例包可扩展 fixture） |

---

## 7. 阶段门禁与 DoD

| Stage | 建议代码落点（现有/计划） | 交付物 | 通过标准 | 版本门槛 |
|---|---|---|---|---|
| 0 基底 | `shared/content/{manifest,envelope,ast}.ts`；`engine/content/{loader,registry,hash}.ts` | manifest/信封/ID/AST/loader/hash | 内容加载/校验/哈希；错误报告；无玩法 | 内容 `schemaVersion`/`astVersion` 基线 |
| 1 Probe | `shared/probe.ts`；`engine/core/probes/`；`engine/rulesets/dnd2024/probes/` | Probe 三型（query/computed/accumulator）、ProbeBus、内置 Probe、事件载荷 | accumulator 确定性；`npm run smoke:probe`；TUI 观察 | state（probes/probeSeq）；protocol |
| 2 Effect | `shared/content/kinds/effect.ts`；`engine/effects/interpreter.ts`；`shared/state.ts` `EffectInstance` | Effect schema、持续、叠加、目标/区域、解释器 | onHit/onUse/区域；`EffectInstance`；Prompt；单测 | content/ast；state；protocol |
| 3 Object | `shared/content/kinds/{item,object}.ts`；`shared/state.ts` Backpack/`WorldObjectCore`；`engine/core/equipment.ts` | item/object 内容、装备、容器/Backpack | 物品兼容 gate；item/object 共享 Effect/Backpack | content；state；protocol |
| 4 Map | `shared/content/kinds/map.ts`；`engine/content/map-loader.ts`；`engine/core/{map,grid}.ts`；`MapState` | 层/tile/墙/placement/区域/portal | 地图加载；object 放置；区域触发；单测 | content；state（MapState/Position.z）；protocol；`.tiles` |
| 横切 GAME_LOOP | `engine/core/loop/`、`engine/rulesets/dnd2024/`；`shared/state.ts`；`shared/protocol.ts`；UI/TUI | Command/legal/Prompt/动作/反应 | TUI 观察回合/动作/反应；UI 输入锁 | state；protocol |

DoD（每阶段）：

- 文档已更新（本 INDEX、PROJECT_MAP、HANDOFF §15）。
- zod schema + 加载期校验 + 引用完整性。
- `npm run typecheck`；用 `npm run tui`（或 `--plain`）实际观察该阶段的事件、快照与合法动作（测试集已按用户要求移除）。
- **无重复 schema/引擎**：Effect 只在 EFFECT_FORMAT；Backpack 只在 MAP_FORMAT §7.3；区域几何只在 EFFECT_FORMAT §5。
- 版本按阶段统一升；不跨阶段顺手改 `PROTOCOL_VERSION`/`schemaVersion`。

---

## 8. 当前状态与下一步

**已实现**

- 运行时属性分层：`GameObjectCore → EntityCore → CharacterCore`（WorldObject 预留）、`engine/core/derive/`、`DerivedSheet`。
- 战斗循环：先攻、布尔行动经济、Move/Attack/EndTurn/CastSpell、借机攻击与施法子集；协议 v9、状态 schemaVersion 7、RULES_VERSION 7。
- 事件监听 Probe 运行时：`shared/probe.ts`、`engine/core/probes/`、2024 内置 query/computed/accumulator 定义。
- Effect trigger 组合树与 damage 分数组、loader（`engine/content/effect-loader.ts`）与 2024 执行器（`engine/rulesets/dnd2024/effects/`）；`npm run smoke:effect`。
- 地图 base+overlays 作者格式、边界墙平面、object loader/实例、规则集地图读取与寻路阻挡、RLE `.tiles` 二进制编解码与 `scripts/map-tiles.mjs`；`npm run smoke:map`。
- 法术 schema/loader/registry、`CastSpell`、环位/VSM/legal spellOptions、法术攻击/豁免、区域/升环；通用 `engine/core/dice/` 与 `engine/core/area/`；`npm run smoke:spell`、`npm run smoke:spellcast`。
- item/unit/character 内容 loader 与 2024 角色实例化（玩家=character、敌人=unit）；`campaigns/*.json` campaign loader、requirements 读取与 campaign 开局（本地房间默认），`npm run smoke:campaign`。
- 通用战斗进程与 2024 规则集隔离：`engine/core/loop` + `engine/rulesets/dnd2024`（见 RULESETS.md）。
- 可玩 UI/Tauri/联机冒烟。
- **示例 resourcepack**：`packs/builtin/dnd_5e/`（28 实体 + 15 资产引用，schemaVersion 7 / astVersion 4）+ `npm run validate:pack`；含示例法师、4 个法术、3 个哥布林、火焰长剑 Effect；布局见 [RESOURCE_PACK.md](RESOURCE_PACK.md)。

**未实现**

- 法术专注/持续时间、Counterspell/Shield 反应窗口、材料库存与先天施法（[SPELL_FORMAT.md](SPELL_FORMAT.md)）。
- 完整内容包加载器/物品与角色内容 loader、Trigger 触发式内容、Effect 区域/持续时间。
- 多层地图移动/portal、区域触发器、门/宝箱交互与 Backpack 运行期、对象受击破坏。
- 完整 GAME_LOOP（计数经济、附赠/额外动作、施法、反应/Ready、通用 Prompt）。
- 隐藏信息、AI、主题、发布版 SEA 打包。

**建议下一步**

1. **Stage 0**：正式 pack/registry/overrides 加载器；unit/character/item 内容 loader 接入现有战斗。
2. **Stage 2 余项**：Effect 区域/持续时间、完整动作目录；装备物品 Effect 自动挂载已实现。
3. **Stage 3 余项**：门/宝箱交互命令、对象受击破坏、Backpack 运行期。
4. **Stage 4 余项**：多层移动/portal、区域触发器、完整 GAME_LOOP 与 UI 按地图投影渲染。

---

## 9. 文档纪律

- **单一来源**：Effect 只在 [EFFECT_FORMAT.md](EFFECT_FORMAT.md)；Spell 与环位只在 [SPELL_FORMAT.md](SPELL_FORMAT.md)；物品 traits 只在 [OBJECT_FORMAT.md](OBJECT_FORMAT.md)；Backpack 只在 [MAP_FORMAT.md](MAP_FORMAT.md) §4.4；区域几何只在 [EFFECT_FORMAT.md](EFFECT_FORMAT.md) §5。
- **链接不复制**：其他文档用链接与短摘要，不复制长表格/schema。
- **变更同步**：文档新增/移动/职责变化 → 同一次更新本 INDEX、[PROJECT_MAP.md](../PROJECT_MAP.md)、交叉链接、HANDOFF §15。
- **历史记录**：HANDOFF §15 的旧 `OBJECT_FORMAT §10` 行保留为历史；当前 Effect 规范以 EFFECT_FORMAT 为准。
- **版本**：内容 `schemaVersion`/`astVersion`、状态 `schemaVersion`、`PROTOCOL_VERSION` 按阶段统一升；不静默兼容旧存档/旧内容。

---

## 10. 交叉链接

- 契约/不变量：[HANDOFF.md](../HANDOFF.md) §5、§7、§8。
- 资源包布局/示例：[RESOURCE_PACK.md](RESOURCE_PACK.md)。
- Spell 与环位：[SPELL_FORMAT.md](SPELL_FORMAT.md)。
- 目录/状态：[PROJECT_MAP.md](../PROJECT_MAP.md)。
- 项目门面：[README.md](../README.md)。
- 环境：[SETUP.md](../SETUP.md)。
- 工作规则：[CLAUDE.md](../CLAUDE.md)。
