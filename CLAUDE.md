# CLAUDE.md

D&D 5E 战棋战斗模拟器。单人业余项目，TypeScript 全栈：
React 19 + Phaser 4（UI）、Node sidecar（引擎）、Tauri 2（外壳）、WebSocket + JSON（协议）。

## 当前状态（2026-12-13）

- §12.1–8 完成；§12.9 仅完成**借机攻击**。
- 可玩热座：`npm run app` 一键打开窗口，Tauri 自动拉起引擎。
- 16 个测试文件 / 87 条用例；4 条金标回放（按新状态形状重生）。
- 护盾术、法术反制、AI、发布版 SEA 打包、内容层/MOD 均未实现。
- **生物属性分层已落地**：运行时 `GameObjectCore → EntityCore → CharacterCore`（WorldObject 预留）；权威状态只存构成，AC/攻击/豁免等由 `engine/core/derive/` 派生，经 `DerivedSheet` 下发给显示层。协议 v4、状态 schemaVersion 3。
- **内容 schema/加载器仍待实现**：严格 JSON + JSON AST + 显式覆盖已定稿；unit/character 见 `docs/DATA_FORMAT.md` §6.1，item 见 `docs/OBJECT_FORMAT.md`，effect 见 `docs/EFFECT_FORMAT.md`，map/object 见 `docs/MAP_FORMAT.md`。地图/物件格式已设计，代码仍硬编码 12×12。
- **Effect 区域目标已设计**：`docs/EFFECT_FORMAT.md` §5 定义 POI、point/sphere/cube/cone、cone 任意角度轴线（1° 步长）+ 可调散射角、`$area`/`forEach`；代码未实现。
- **核心战斗循环已设计**：`docs/GAME_LOOP.md` 定义投先攻→轮/回合、计数行动经济、完整动作目录、Extra Attack/Action Surge/Haste、反应/Readied/通用 Prompt、`viewFor` 与同步表；代码未实现。
- **文档索引/落地顺序**：`docs/INDEX.md` 定义 Stage 0 DATA_FORMAT → Probe → Effect → Object → Map，GAME_LOOP 横切；物品兼容契约与阶段门禁见该文件。
- **示例 resourcepack 已创建**：`packs/builtin/dnd_5e/`（2 units / 2 characters / 12 items / 2 objects / 3 effects / 1 map + SVG 资产）；布局见 `docs/RESOURCE_PACK.md`，校验 `npm run validate:pack`（`scripts/validate-pack.mjs`，非正式 loader）。样例 unit/character 字段组合是 provisional，未接运行时。

## 读什么

1. `HANDOFF.md` — 架构决策、契约、不变量（**唯一事实来源**）
2. `docs/DATA_FORMAT.md` — 包结构、实体种类、生物属性分层（§6.1）、JSON AST、导入/校验/哈希
3. `docs/RESOURCE_PACK.md` — 资源包文件分布、元素组织、资产键、示例包与作者流程
4. `docs/TRIGGER_PROBE.md` — Trigger 树、条件语法、Probe、事件调用接口（设计稿）
5. `docs/EFFECT_FORMAT.md` — Effect、触发器、持续时间、目标/区域（POI/sphere/cube/cone）、叠加、EffectInstance（设计稿）
6. `docs/OBJECT_FORMAT.md` — 物品分类、装备槽、武器/护甲 traits、被动 modifiers、物品侧 effects 挂载（设计稿）
7. `docs/MAP_FORMAT.md` — 分层地图、JSON+RLE tile、wallTypes/层高、`object` kind、共享 Backpack、区域触发器、portal、可选 `.tiles`（设计稿）
8. `docs/GAME_LOOP.md` — 核心战斗循环、动作经济、完整动作目录、反应/Readied/通用 Prompt、命令/事件/快照同步、UI 渐进展示（设计稿）
9. `docs/INDEX.md` — 文档索引、阅读顺序、Probe → Effect → Object → Map 落地顺序、阶段门禁、物品兼容契约
10. `PROJECT_MAP.md` — 目录、数据流、测试与脚本速查
11. `SETUP.md` — 环境搭建、镜像、验证清单、常见坑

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
npm run test         # Vitest
npm run smoke:game   # 双客户端 socket 冒烟（需 host 引擎）
```

固定种子：`TACTICAL5E_SEED=20261212 npm run app`。
Tauri CDP（调试）：`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9223 npm run app`。

## 硬规则（违反即 bug）

- `engine/core/` 必须是纯函数：无 `node:fs`/`node:net`、无 `Date.now`/`Math.random`、无 DOM。架构测试会拦截。
- UI 不写规则、不改状态；合法动作只消费引擎给的 `legal`，状态只以快照为准。
- 协议或状态形状改变 → 升 `PROTOCOL_VERSION`（当前 4）/ `schemaVersion`（当前 3），并记 HANDOFF §15。
- 内容存储与核心数据逻辑**由用户主导**：运行时分层已定（`shared/state.ts` + `engine/core/{derive,views}`），内容 schema/加载器仍待实现。`packs/builtin/dnd_5e/` 是用户要求的示例包，字段是 provisional，不得当作冻结 schema；不要新增其他内容包或预设数值。改动运行时分层必须先更新 `docs/DATA_FORMAT.md` §6.1。
- 内容格式硬约束：严格 JSON、一实体一文件、`<packId>.<kind>.<snake_case>`；内容逻辑只用 JSON AST + 具名 handler，禁止脚本、表达式字符串、`eval`；同 id 覆盖必须在 manifest 的 `overrides` 中显式声明。
- 规则版本为 **2024**（对角 5 尺、自然 1 必失、自然 20 暴击）。
- 禁重型依赖（Unity/Electron/游戏服务器框架/状态管理库/数据库）。
- 联机逻辑测试用内存 peer；socket 只做人工冒烟。

## 改动流程

1. 改规则/协议前先看 HANDOFF §5、§8；改内容/包格式前先看 DATA_FORMAT。
2. 实现 + 单测；改规则后跑 `node scripts/gen-golden.mjs write 20261212` 更新金标。
3. `npm run typecheck && npm run test`。
4. 更新 `HANDOFF.md`（§12 进度、§15 变更）与 `PROJECT_MAP.md` 的目录/职责/状态；**文件变动未记入 PROJECT_MAP 视为未完成**。
5. 里程碑结束时更新本文件顶部的“当前状态”。

## 明确推迟

- §12.9 剩余：护盾术、法术反制（依赖内容层与施法命令）。
- AI 对手、本地双开实测、发布版 sidecar 打包、互联网联机、LLM 生成。
