# CLAUDE.md

D&D 5E 战棋战斗模拟器。单人业余项目，TypeScript 全栈：
React 19 + Phaser 4（UI）、Node sidecar（引擎）、Tauri 2（外壳）、WebSocket + JSON（协议）。

## 当前状态（2026-12-19）

- §12.1–8 完成；§12.9 仅完成**借机攻击**；通用战斗生命周期/轮转/挂起恢复已落地，完整动作目录与计数经济仍未实现。
- 可玩热座：`npm run app` 一键打开窗口，Tauri 自动拉起引擎；`npm run tui` 提供不依赖 Tauri/Vite 的终端 TUI（协议客户端，可观察输出与原始 JSON）；`npm run smoke:probe` 为 Probe 观测冒烟。
- 自动化测试集（`tests/`、Vitest、金标）已按用户要求移除；验证方式为 `npm run typecheck` + `npm run validate:pack` + `npm run smoke:probe` + `npm run smoke:effect` + `npm run smoke:map` + `npm run smoke:spell` + `npm run smoke:campaign` + `npm run smoke:spellcast` + TUI 观察。
- **通用战斗进程与 2024 规则集隔离已落地**：`engine/core/loop`（规则集无关）+ `engine/rulesets/dnd2024`（整份 2024 规则）；见 `docs/RULESETS.md`。
- **事件监听 Probe 已落地**：`shared/probe.ts`、`engine/core/probes/{contract,bus}.ts`（通用 ProbeBus/注册/求值/上限）、`engine/rulesets/dnd2024/probes/`（query/computed/accumulator 内置定义）；事件管线先 ProbeBus 后 `ruleset.onEvent`；见 `docs/TRIGGER_PROBE.md`。
- **Effect 子集已落地**：trigger 为多 trigger probe 的 `all/any/not` 组合树；`damage.parts` 为 `{damageType, amount}` 分段数组（`"1d6 + 2"`）；`engine/core/effects/`、`engine/content/effect-loader.ts`、`engine/rulesets/dnd2024/effects/{attach,apply}.ts` 已实现；`npm run smoke:effect` 验证。
- **地图与放置物件已落地子集**：地图 base + 有序矩形/单点覆盖（`(x,y)` 闭区间坐标）与边界墙平面；`shared/{map,object}.ts`、`engine/core/map/contract.ts`、`engine/content/{map-codec,map-loader,object-loader,pack-content}.ts`；`GameState.map` 存地图引用与物件实例；2024 `grid.ts`/`legal`/`Move` 读取地面/墙/门/宝箱/困难地形；RLE `.tiles`（可选 gzip）与 `scripts/map-tiles.mjs`；`npm run smoke:map` 验证。
- **主战斗施法已落地子集**：`shared/{area,spell}.ts`、`engine/core/{dice,area}/`、`engine/content/spell-loader.ts`、`engine/rulesets/dnd2024/{spells/{targeting,access,vsm,options,execute},commands/cast-spell,derive/spell,area}.ts`；支持 `CastSpell`、环位池、VSM 结构检测、攻击/豁免（half）、区域、升环与 `legal.spellOptions`，事件 `SpellCast`/`SpellAttackRolled`/`SavingThrowRolled`；`npm run smoke:spell`、`npm run smoke:spellcast` 验证。专注、持续实例、Counterspell/Shield、材料库存仍待。
- **角色内容与 Campaign 已落地子集**：`shared/{item,actor,campaign}.ts`、`engine/content/{item-loader,actor-loader,campaign-loader}.ts`、`engine/rulesets/dnd2024/actors.ts`、`engine/core/campaigns/{contract,spawn}.ts`、`engine/scenarios/campaign-encounter.ts`；玩家=character/敌人=unit；本地房间由内置 `campaigns/goblin_warren.json` 驱动（2 玩家、3 哥布林）；装备物品 effects 自动挂载；`docs/CAMPAIGN_FORMAT.md`；`npm run smoke:campaign` 验证。真实下载、座位映射、战役进度、Backpack 运行期仍待。
- 多层地图移动/portal、区域触发器、门/宝箱交互、Backpack 运行期、对象受击与完整 Effect 动作目录/区域/持续时间仍未实现。
- 护盾术、法术反制、AI、发布版 SEA 打包、内容层/MOD 均未实现。
- **生物属性分层已落地**：运行时 `GameObjectCore → EntityCore → CharacterCore`（WorldObject 预留）；权威状态只存构成，AC/攻击/豁免等由 `engine/rulesets/dnd2024/derive/` 派生，经 `DerivedSheet` 下发给显示层。
- **内容 schema/加载器部分实现**：严格 JSON + JSON AST + 显式覆盖已定稿；effect/spell/map/object/actor/item/campaign 已接入 `engine/content/pack-content.ts`；trigger/condition 等加载仍待实现。格式见 `docs/DATA_FORMAT.md` §6.1、`docs/OBJECT_FORMAT.md`、`docs/EFFECT_FORMAT.md`、`docs/MAP_FORMAT.md`。
- **Effect 区域目标已设计**：`docs/EFFECT_FORMAT.md` §5 定义 POI、point/sphere/cube/cone、cone 任意角度轴线（1° 步长）+ 可调散射角、`$area`/`forEach`；代码未实现。
- **Spell 与环位**：`docs/SPELL_FORMAT.md` 定义 spell 内容（VSM、`targeting`、`effects[]`、`ScaledAmount`、攻击/豁免 resolution）与环位池；内容/loader、VSM、环位、`CastSpell`、攻击/豁免/区域结算已实现，示例包含 4 个法术与示例法师；专注/反应/持续实例仍待。
- **核心战斗循环已设计**：`docs/GAME_LOOP.md` 定义投先攻→轮/回合、计数行动经济、完整动作目录、Extra Attack/Action Surge/Haste、反应/Readied/通用 Prompt、`viewFor` 与同步表；代码未实现。
- **文档索引/落地顺序**：`docs/INDEX.md` 定义 Stage 0 DATA_FORMAT → Probe → Effect → Object → Map，GAME_LOOP 横切；物品兼容契约与阶段门禁见该文件。
- **示例 resourcepack 已创建并接入运行时**：`packs/builtin/dnd_5e/`（2 units / 3 characters / 12 items / 4 spells / 2 objects / 3 effects / 1 map / 1 campaign + SVG 资产；schemaVersion 7 / astVersion 4）；布局见 `docs/RESOURCE_PACK.md`，校验 `npm run validate:pack`。含示例法师、火焰长剑 Effect、3 哥布林 campaign 与 4 个法术。

## 读什么

1. `HANDOFF.md` — 架构决策、契约、不变量（**唯一事实来源**）
2. `docs/DATA_FORMAT.md` — 包结构、实体种类、生物属性分层（§6.1）、JSON AST、导入/校验/哈希
3. `docs/RESOURCE_PACK.md` — 资源包文件分布、元素组织、资产键、示例包与作者流程
4. `docs/TRIGGER_PROBE.md` — Trigger 树、条件语法、Probe、事件调用接口（设计稿）
5. `docs/EFFECT_FORMAT.md` — Effect（trigger 组合树/damage 分段数组已实现子集）、持续时间、目标/区域、叠加、EffectInstance
6. `docs/SPELL_FORMAT.md` — Spell 内容、VSM 施法门槛、`effects[]`、`ScaledAmount`、环位池与 `CastSpell` 契约（部分实现）
7. `docs/CAMPAIGN_FORMAT.md` — Campaign 清单：玩家/敌人/地图/requirements/下载项与开局映射
8. `docs/OBJECT_FORMAT.md` — 物品分类、装备槽、武器/护甲 traits、被动 modifiers、物品侧 effects 挂载（设计稿）
9. `docs/MAP_FORMAT.md` — base+overlays 地图、边界墙、`object` kind/实例、RLE `.tiles`、Backpack/区域触发器/portal（部分实现）
10. `docs/GAME_LOOP.md` — 核心战斗循环、动作经济、完整动作目录、反应/Readied/通用 Prompt、命令/事件/快照同步、UI 渐进展示（设计稿）
11. `docs/INDEX.md` — 文档索引、阅读顺序、Probe → Effect → Object → Map 落地顺序、阶段门禁、物品兼容契约
12. `docs/RULESETS.md` — 规则集边界、通用战斗循环契约、新增规则集
13. `PROJECT_MAP.md` — 目录、数据流、测试与脚本速查
14. `SETUP.md` — 环境搭建、镜像、验证清单、常见坑

不要在本文件复制上述文档的长表格；只维护状态与硬规则。

## 文档纪律

- **任何文件的新增、删除或职责变化，必须在同一次改动中更新 `PROJECT_MAP.md`**；未更新视为改动未完成。
- 协议、状态或规则变化还要在 `HANDOFF.md` §15 记一笔；内容 schema/AST 变化还要更新 `docs/DATA_FORMAT.md` 并升 `schemaVersion`/`astVersion`。
- 若覆盖或删除现有测试/金标，先记录被替换的范围与原因（CLAUDE.md 状态、PROJECT_MAP、HANDOFF §15）。

## 常用命令

```bash
npm run app          # 一键启动（Tauri + Vite + 引擎）
npm run app:build    # 发布构建（sidecar 尚未打包）
npm run dev:engine   # 仅引擎（Node 直接跑 TS）
npm run dev          # 仅 UI
npm run typecheck    # UI + engine 两套 tsconfig
npm run tui          # 终端 TUI（本地房间或 --ws 连接引擎）
npm run smoke:probe  # Probe 注册/派发/求值/重置/跳过冒烟
npm run smoke:effect # Effect loader + trigger/伤害分段/heal/skip 冒烟
npm run smoke:map    # 地图覆盖/RLE .tiles/物件/寻路阻挡冒烟
npm run smoke:spell  # 法术 loader + 通用骰子/区域 + targeting 冒烟
npm run smoke:campaign # 角色内容/campaign 开局/requirements 冒烟
npm run smoke:spellcast # 主战斗 CastSpell/环位/攻击豁免/武器 Effect 冒烟
npm run map:tiles -- encode|decode|verify ...  # 地图 .tiles 工具
npm run smoke:game   # 双客户端 socket 冒烟（需 host 引擎）
```

固定种子：`TACTICAL5E_SEED=20261212 npm run app`。
Tauri CDP（调试）：`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9223 npm run app`。

## 硬规则（违反即 bug）

- `engine/core/` 与 `engine/rulesets/` 必须是纯函数：无 `node:fs`/`node:net`、无 `Date.now`/`Math.random`、无 DOM；`engine/core/loop` 不得 import `engine/rulesets/*`（无自动化测试后需人工/评审守住；TUI 等客户端只走协议）。
- UI 不写规则、不改状态；合法动作只消费引擎给的 `legal`，状态只以快照为准。
- 协议或状态形状改变 → 升 `PROTOCOL_VERSION`（当前 9）/ `schemaVersion`（当前 7）/ `RULES_VERSION`（当前 7），并记 HANDOFF §15；内容 schema/AST 当前 `schemaVersion` 7 / `astVersion` 4。
- 内容存储与核心数据逻辑**由用户主导**：运行时分层已定（`shared/state.ts` + `engine/rulesets/dnd2024/{derive,views}`），effect/item/spell/unit/character/object/map/campaign 已由 `engine/content/pack-content.ts` 加载。`packs/builtin/dnd_5e/` 是用户要求的示例包，字段是 provisional，不得当作冻结 schema；不要新增其他内容包或预设数值。改动运行时分层必须先更新 `docs/DATA_FORMAT.md` §6.1。
- 内容格式硬约束：严格 JSON、一实体一文件、`<packId>.<kind>.<snake_case>`；内容逻辑只用 JSON AST + 具名 handler，禁止脚本、表达式字符串、`eval`；同 id 覆盖必须在 manifest 的 `overrides` 中显式声明。
- 规则版本为 **2024**（对角 5 尺、自然 1 必失、自然 20 暴击）。
- 禁重型依赖（Unity/Electron/游戏服务器框架/状态管理库/数据库）。
- 联机逻辑以双客户端冒烟与 TUI/UI 实际观察为主（测试集已移除）。

## 改动流程

1. 改规则/协议前先看 HANDOFF §5、§8；改内容/包格式前先看 DATA_FORMAT 与 MAP_FORMAT。
2. 实现；改规则/协议后运行 `npm run typecheck`、`npm run smoke:probe`、`npm run smoke:effect`、`npm run smoke:map`、`npm run smoke:spell`、`npm run smoke:campaign`、`npm run smoke:spellcast`，并用 `npm run tui -- --plain` 或交互 TUI 观察事件/快照/hash。
3. 更新 `HANDOFF.md`（§12 进度、§15 变更）与 `PROJECT_MAP.md` 的目录/职责/状态；**文件变动未记入 PROJECT_MAP 视为未完成**。
4. 里程碑结束时更新本文件顶部的“当前状态”。

## 明确推迟

- §12.9 剩余：护盾术、法术反制（依赖内容层与施法命令）。
- AI 对手、本地双开实测、发布版 sidecar 打包、互联网联机、LLM 生成。
