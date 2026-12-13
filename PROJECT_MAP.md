# PROJECT_MAP.md — 文件目录与职能

| 项 | 值 |
|---|---|
| 更新日期 | 2026-12-13 |
| 对应进度 | §12.1–8 完成；§12.9 完成借机攻击；生物属性分层与派生管线落地；示例 resourcepack 已创建 |
| 用途 | 快速定位"某功能在哪个文件、改动会牵动什么" |

事实来源优先级：**HANDOFF.md（架构） > 本文（导航） > 代码**。三者冲突时先改文档再改代码。

> **维护规则**：任何文件的新增、删除或职责变化，必须在同一次改动中更新本文件；未更新视为改动未完成。
>
> **临时性提示（2026-12-12）**：用户将自行制定核心数据存储与逻辑；现有测试、金标与硬编码演示数据是临时实现，可能被用户主导的改动整体覆盖。

---

## 1. 先看这里

| 你想做的事 | 去这里 |
|---|---|
| 启动游戏 | `npm run app`（Tauri 自动拉起引擎） |
| 改规则数值/流程 | `engine/core/`（纯函数，禁 I/O、时钟、Math.random） |
| 改借机攻击/反应 | `engine/core/opportunity.ts` + `apply.ts` |
| 改协议/消息 | `shared/protocol.ts`，必须升 `PROTOCOL_VERSION` |
| 改状态/命令/事件结构 | `shared/state.ts`（zod schema 是唯一定义） |
| 改联机行为 | `engine/net/hub.ts`（传输无关）→ `engine/net/ws-server.ts` |
| 改界面/交互 | `src/state/useSession.ts` + `src/render/BoardScene.ts` + `src/panels/` |
| 改 sidecar/窗口 | `src-tauri/src/lib.rs` |
| 查数据/MOD 格式 | [docs/DATA_FORMAT.md](docs/DATA_FORMAT.md) |
| 查物品/装备格式 | [docs/OBJECT_FORMAT.md](docs/OBJECT_FORMAT.md) |
| 查 Effect 格式 | [docs/EFFECT_FORMAT.md](docs/EFFECT_FORMAT.md) |
| 查触发/探针格式 | [docs/TRIGGER_PROBE.md](docs/TRIGGER_PROBE.md) |
| 查地图/图层格式 | [docs/MAP_FORMAT.md](docs/MAP_FORMAT.md) |
| 查文档索引/落地顺序 | [docs/INDEX.md](docs/INDEX.md) |
| 查资源包布局/示例包 | [docs/RESOURCE_PACK.md](docs/RESOURCE_PACK.md) + [packs/builtin/dnd_5e/](packs/builtin/dnd_5e/README.md) |
| 校验示例包 | `npm run validate:pack`（`scripts/validate-pack.mjs`） |
| 搭环境 | [SETUP.md](SETUP.md) |
| 查架构决策 | [HANDOFF.md](HANDOFF.md) |
| Claude Code 入口 | [CLAUDE.md](CLAUDE.md) |

---

## 2. 目录树

```
Tactics-DND/
├─ README.md                  项目门面：简介、期望功能/路线图、快速开始、授权（中文）
├─ HANDOFF.md                 架构唯一事实来源（决策、契约、不变量）
├─ SETUP.md                   环境搭建与验收清单
├─ PROJECT_MAP.md             本文件：目录与职能
├─ CLAUDE.md                  Claude Code 自动加载的项目摘要与硬规则
├─ docs/
│  ├─ INDEX.md                文档索引与工程落地顺序（Probe → Effect → Object → Map）
│  ├─ RESOURCE_PACK.md        资源包文件分布/元素组织/资产键/示例包/作者流程
│  ├─ DATA_FORMAT.md          包结构/实体种类/AST 机制（实体字段部分定稿）
│  ├─ TRIGGER_PROBE.md        Trigger/Probe 事件驱动触发系统（设计稿）
│  ├─ EFFECT_FORMAT.md        Effect/触发/持续/目标区域/EffectInstance（设计稿）
│  ├─ OBJECT_FORMAT.md        物品/装备属性/被动修正（设计稿；Effect 见 EFFECT_FORMAT）
│  ├─ MAP_FORMAT.md           分层地图/Tile/放置物件/Backpack/区域触发器/二进制（设计稿）
│  └─ GAME_LOOP.md            核心战斗循环/动作经济/反应 Prompt/同步契约（设计稿）
├─ package.json               npm 脚本与依赖（app / dev / test / smoke）
├─ index.html                 Vite 入口
├─ vite.config.ts             UI 构建（5173）
├─ vitest.config.ts           测试配置（node 环境）
├─ tsconfig.json / ui / engine
│
├─ shared/                    ★ UI 与引擎共用，只允许纯逻辑
│  ├─ protocol.ts             消息信封与全集（PROTOCOL_VERSION = 4，含 sheets）
│  ├─ state.ts                分层状态 schema：GameObject/Entity/Character/WorldObject、DerivedSheet、命令/事件/Prompt
│  ├─ ruleset.ts              RULESET='2024'、RULES_VERSION、contentHash()
│  ├─ rng.ts                  counter-based splitmix32
│  └─ hash.ts                 canonicalJson + FNV-1a 32 位状态哈希
│
├─ engine/                    Node sidecar（无 DOM）
│  ├─ main.ts                 CLI、data-dir、parent-stdin、Hub + WS、READY
│  ├─ core/                   ★ 规则内核，全部纯函数
│  │  ├─ scenario.ts          硬编码演示遭遇 + createEncounter(seed)
│  │  ├─ grid.ts              12×12（地图格式已设计，代码未接入）、8 向邻居、Chebyshev、Dijkstra、可达格
│  │  ├─ initiative.ts        d20+DEX 先攻与稳定排序
│  │  ├─ turn.ts              行动经济重置、下一个存活单位、回合开始
│  │  ├─ combat.ts            攻击检定、自然 1/20、暴击、伤害、死亡（读派生值）
│  │  ├─ derive/              ★ 纯函数派生：abilities/armor/attack/hp/speed/modifiers + DerivedSheet
│  │  ├─ views/               ★ 无状态视图：GameObjectView → CreatureView → CharacterView、WorldObjectView
│  │  ├─ identity.ts          isHostile（faction）/ isActive（status）
│  │  ├─ opportunity.ts       借机攻击检测、pending 队列、Prompt、Respond
│  │  ├─ legal.ts             合法动作投影（moveCells / attackTargets / canEndTurn）
│  │  ├─ apply.ts             唯一结算入口 applyCommand / respondCommand / preview
│  │  └─ state.ts             从 shared/state.ts re-export 类型
│  └─ net/
│     ├─ hub.ts               GameHub：座位、结算、幂等、广播、Resync、Respond
│     └─ ws-server.ts         WebSocket 适配：JSON/zod、seq/ack、连接生命周期
│
├─ src/                       UI（React 19 + Phaser 4）
│  ├─ main.tsx                挂载 React（不用 StrictMode，避免 Phaser 双挂载）
│  ├─ App.tsx                 布局、状态、面板组合、Prompt 弹窗
│  ├─ styles.css              暗色主题
│  ├─ transport/ws.ts         WsTransport：Join/Command/Respond/Resync 与消息分发
│  ├─ state/useSession.ts     会话状态、Tauri 引擎地址、事件队列、输入锁
│  ├─ sequencer/eventText.ts  事件→中文日志
│  ├─ render/
│  │  ├─ BoardScene.ts        12×12 棋盘、token/血条、高亮、移动/攻击/伤害动画
│  │  └─ createGame.ts        BoardController（applyFrame / playEvent / destroy）
│  └─ panels/
│     ├─ InitiativePanel.tsx  先攻顺序与轮次
│     ├─ UnitPanel.tsx        HP/AC/速度/移动力/动作经济
│     ├─ ActionBar.tsx        结束回合、重新同步
│     ├─ PromptModal.tsx      借机攻击接受/放弃
│     └─ LogPanel.tsx         战斗记录
│
├─ src-tauri/                 Tauri 2 外壳（已接 sidecar）
│  ├─ src/lib.rs              拉起引擎、READY、engine_status、退出清理、WebView2 数据目录
│  ├─ tauri.conf.json         1180×800、CSP 放行本地 WS
│  ├─ Cargo.toml / build.rs
│  ├─ capabilities/           默认权限
│  └─ icons/
│
├─ tests/
│  ├─ rules/grid.test.ts      距离、占位、寻路确定性
│  ├─ rules/combat.test.ts    攻击加值、自然 1/20、完整交战
│  ├─ rules/turn.test.ts      先攻、行动经济、轮次、跳过死亡
│  ├─ rules/opportunity.test.ts 借机攻击触发/接受/拒绝/死亡中止
│  ├─ rules/legal.test.ts     可达格、攻击目标、pending 锁
│  ├─ rules/derive.test.ts    能力调整值、熟练、AC、叠加、攻击/豁免/HP/速度
│  ├─ rules/tiers.test.ts     GameState/WorldObject schema、视图多态、非法分层
│  ├─ determinism.test.ts     同 seed 同命令 → 同 hash（含 Respond）
│  ├─ golden.test.ts          4 条金标回放
│  ├─ property.test.ts        fast-check：hp 边界、确定性、schema
│  ├─ architecture.test.ts    engine/core 禁止 I/O/时钟/Math.random
│  ├─ protocol.test.ts        消息往返、Prompt/Legal、CommandLog 联合
│  ├─ net/hub.test.ts         座位、广播、幂等、Prompt 路由、重连 Welcome
│  ├─ mp/in-memory.test.ts    双引擎同步、双 peer 同快照
│  └─ fixtures/replays/       4 条金标（含 opportunity-decline）
│
├─ scripts/
│  ├─ smoke-ws.mjs            Join → Ping → Pong
│  ├─ smoke-game.mjs          双客户端：命令广播、同 hash、Resync
│  ├─ tauri-smoke.mjs         Tauri 窗口状态读取 + 截图（CDP 9223）
│  ├─ ui-play-smoke.mjs       真实 UI 全链路（移动/回合/借机攻击）
│  ├─ gen-golden.mjs          生成/写入金标回放
│  └─ validate-pack.mjs       示例 resourcepack sanity check（manifest/引用/RLE/资产）
│
├─ packs/
│  └─ builtin/dnd_5e/         ★ 示例 resourcepack（22 实体 + 15 SVG 资产）
│     ├─ units/ characters/ items/ effects/ objects/ maps/
│     ├─ assets/              tokens/tiles/walls/backgrounds/items/objects/maps
│     └─ README.md            示例包说明/扩展/许可
├─ data/ themes/              未创建（内容与主题层待定）
├─ dist/                      Vite 构建产物（忽略）
└─ src-tauri/target/          Rust 编译产物（忽略）
```

---

## 3. 数据流

### 3.1 一次操作

```
点击棋盘 / 按钮
  └─ useSession 检查 busy / prompt / legal（legal 来自引擎）
       └─ WsTransport.sendCommand → JSON 信封 {v:3, seq, ackSeq, ...}
            └─ ws-server：zod 校验、seq/ack、连接管理
                 └─ GameHub：座位校验、commandId 幂等
                      └─ applyCommand(state, cmd, rng)          ← 纯函数
                           ├─ 新 GameState（含 pending）
                           ├─ events[]
                           ├─ pendingPrompt
                           └─ hash
                                └─ Result 广播（含 snapshot + legal + prompt）
                                     └─ useSession 事件队列
                                          ├─ BoardScene.playEvent（tween/飘字/闪光）
                                          ├─ 提交 snapshot/legal/prompt
                                          └─ 若 pendingPrompt → PromptModal
```

### 3.2 借机攻击

```
Move 被接受
  └─ 路径离开敌对近战触及
       ├─ 不移动，state.pending = { mover, path, queue, index }
       └─ Result.pendingPrompt → 前端弹窗
            └─ Respond accept/decline
                 ├─ accept：消耗 reaction + 攻击；移动者死亡则中止
                 ├─ 队列未完 → 下一张 prompt
                 └─ 队列完成 → 应用移动 + Moved 事件
```

### 3.3 启动

```
npm run app
  └─ Tauri (Rust)
       ├─ 解析 --data-dir / TACTICAL5E_SEED
       ├─ 设置 WEBVIEW2_USER_DATA_FOLDER
       ├─ spawn node engine/main.ts --parent-stdin
       ├─ 读 stdout READY → engine_status
       └─ WebView 前端轮询 engine_status → 连接 WS
```

---

## 4. 契约速查（v4）

### 消息

`Join / Welcome / Command / Result / Resync / Snapshot / Respond / Ping / Pong / Bye / Rejected`

- `Welcome`：seatId、快照、seed、commandLog、contentHash、roomCode、ruleset、pendingPrompt、legal、sheets。
- `Result`：commandId、accepted、reason、快照、hash、events、pendingPrompt、legal、sheets。
- `Snapshot`：快照、hash、pendingPrompt、legal、sheets。
- `sheets`：`DerivedSheet[]`，引擎派生的最终值与加成明细；不进状态哈希。
- `commandLog` 元素：`{kind:'Command', commandId, seatId, command}` 或 `{kind:'Respond', promptId, optionId, seatId}`。

### 规则命令

| kind | 字段 | 校验 |
|---|---|---|
| `Move` | unitId, to{x,y} | 行动单位；目的地空闲；路径在移动力内；可能触发借机攻击 |
| `Attack` | unitId, targetId | 有 action；目标存活；距离 ≤ 武器射程 |
| `EndTurn` | unitId | 行动单位 |

### 待决提示

- `Prompt`：`id`、`kind:'OpportunityAttack'`、`seat`、`reactorId`、`targetId`、`options:['accept','decline']`。
- 有 pending 时 `legal` 为空、`canEndTurn=false`；普通命令返回 `PENDING_PROMPT`。

### 事件

`TurnStarted`、`Moved`、`AttackRolled`、`DamageDealt`、`UnitDied`、`TurnEnded`、`RoundStarted`。

### 拒绝原因（节选）

`NOT_ACTIVE`、`PENDING_PROMPT`、`NO_ACTION`、`NO_MOVEMENT`、`OUT_OF_RANGE`、`OCCUPIED`、`UNREACHABLE`、`INVALID_TARGET`、`INVALID_DESTINATION`、`OUT_OF_BOUNDS`、`NOT_YOUR_UNIT`、`NOT_YOUR_PROMPT`、`INVALID_PROMPT`、`INVALID_OPTION`、`PROMPT_NONE`。

---

## 5. 规则与 UI 速查

| 主题 | 位置 | 要点 |
|---|---|---|
| 演示数据 | `engine/core/scenario.ts` | 英雄 CharacterCore（链甲 AC16/HP12/长剑 +5）vs 哥布林 EntityCore（天生 AC15/HP7/弯刀 +4）；seed 20261212 英雄先手 |
| 示例资源包 | `packs/builtin/dnd_5e/` | 2 units / 2 characters / 12 items / 2 objects / 3 effects / 1 map + SVG 资产；字段组合 provisional，未接运行时 |
| 属性派生 | `engine/core/derive/` | 状态只存构成；AC/攻击/豁免/速度/HP 由纯函数派生 |
| 视图层级 | `engine/core/views/` | GameObjectView → CreatureView → CharacterView；WorldObjectView 预留 |
| 借机攻击 | `engine/core/opportunity.ts` | 移动落地前队列；接受才消耗反应；死亡中止移动 |
| 合法动作 | `engine/core/legal.ts` | 引擎算好再给 UI，UI 不推导规则 |
| 动画 | `src/render/BoardScene.ts` | Moved 逐格 tween；攻击线/骰值；伤害飘字；死亡淡化 |
| 输入锁 | `src/state/useSession.ts` | `busy`（等待/动画）或 `prompt` 时禁用 |
| 面板文案 | `src/sequencer/eventText.ts` | 事件 → 中文；不含美术信息 |

---

## 6. 测试地图

当前：**16 个测试文件、87 条用例全绿**。

> 这些测试验证的是当前演示规则与协议；用户主导的核心数据/逻辑改动可能会替换它们。覆盖时请在 HANDOFF §15 记录范围与原因。

| 层 | 文件 | 覆盖 |
|---|---|---|
| 规则 | `tests/rules/*` | 网格、战斗、回合、借机攻击、合法动作 |
| 确定性 | `tests/determinism.test.ts` | 同 seed/命令 → 同 hash；含 Respond |
| 回放 | `tests/golden.test.ts` + fixtures | 4 条金标逐 hash |
| 属性 | `tests/property.test.ts` | hp 边界、确定性、schema |
| 架构 | `tests/architecture.test.ts` | `engine/core` 无 I/O/时钟/Math.random |
| 契约 | `tests/protocol.test.ts` | 消息、Prompt/Legal、CommandLog |
| 联机逻辑 | `tests/net/hub.test.ts` | 座位、广播、幂等、Prompt 路由、重连 |
| 双端一致 | `tests/mp/in-memory.test.ts` | 双引擎同 hash、双 peer 同快照 |

### 更新金标（改规则后必做）

1. `node scripts/gen-golden.mjs write 20261212`
2. 检查 `tests/fixtures/replays/*.json` 的 hash 变化
3. 在 HANDOFF §15 记"规则变更 + 金标更新"
4. `npm run test` 复验

---

## 7. 脚本

| 脚本 | 前提 | 作用 |
|---|---|---|
| `npm run smoke:ws` | 引擎已启动 | Join → Ping → Pong |
| `npm run smoke:game` | host 引擎、seed 20261212 | 双客户端同 hash、Resync |
| `node scripts/tauri-smoke.mjs` | Tauri CDP 9223 | 读取状态、先攻，截图 |
| `node scripts/ui-play-smoke.mjs` | Tauri + `TACTICAL5E_SEED=20261212` | 移动 → 回合 → 借机攻击 → 放弃 |
| `node scripts/gen-golden.mjs run 20261212` | — | 打印候选回放 hash |
| `npm run validate:pack` | — | 校验 `packs/builtin/dnd_5e/`：manifest、信封、引用、地图 RLE、资产键 |

---

## 8. 运行

```bash
npm run app                 # 一键：Tauri + Vite + 引擎 + 窗口
npm run app:build           # 发布构建（sidecar 打包尚未完成）
npm run dev:engine          # 仅引擎，127.0.0.1:5174
npm run dev                 # 仅 UI，127.0.0.1:5173
npm run typecheck
npm run test
npm run build
```

固定种子：`TACTICAL5E_SEED=20261212 npm run app`。

---

## 9. 实现状态

| 能力 | 状态 |
|---|---|
| §12.1–6 环境、协议、规则、测试、联机 | ✅ |
| §12.7 可玩 UI（棋盘/动画/面板） | ✅ |
| §12.8 Tauri sidecar + 数据目录 + 生命周期 | ✅（双开实测留给用户） |
| §12.9 借机攻击 | ✅ |
| §12.9 护盾术 / 法术反制 | ⏸ 推迟（内容层/施法命令） |
| 热座（一人控双方） | ✅ |
| AI 对手 | 未实现 |
| 内容包结构 / 逻辑格式 | 已定稿：[docs/DATA_FORMAT.md](docs/DATA_FORMAT.md)（严格 JSON + JSON AST + 显式覆盖） |
| 实体内部属性（角色等） | 运行时分层**已实现**（GameObject→Entity→Character，WorldObject 预留）；规范见 docs/DATA_FORMAT.md §6.1 |
| 地图/图层/tile 格式 | **已设计**：[docs/MAP_FORMAT.md](docs/MAP_FORMAT.md)（垂直层、JSON+RLE、wallTypes/层高、object kind、Backpack、区域触发器、portal、可选 `.tiles`）；代码仍硬编码 12×12 |
| Effect 区域目标 | **已设计**：[docs/EFFECT_FORMAT.md](docs/EFFECT_FORMAT.md) §5（POI、point/sphere/cube/cone、cone 任意角度轴线+散射角、`$area`/`forEach`）；代码未实现 |
| 核心战斗循环 | **已设计**：[docs/GAME_LOOP.md](docs/GAME_LOOP.md)（先攻/回合、计数经济、完整动作目录、反应/Ready、命令/事件/同步表）；代码未实现 |
| 文档索引/落地顺序 | **已建立**：[docs/INDEX.md](docs/INDEX.md)（Stage 0 DATA_FORMAT → Probe → Effect → Object → Map；GAME_LOOP 横切） |
| 放置物件（门/宝箱/杠杆） | **已设计**：`object` 内容 kind + 地图 placement；运行时 `WorldObjectCore` 未实例化 |
| 内容层实现 | 运行时模型已落地；内容 schema/加载器仍待实现，当前 `scenario.ts` 直接构造分层状态 |
| 示例 resourcepack | **已创建**：`packs/builtin/dnd_5e/`（22 实体 + SVG 资产）+ `npm run validate:pack`；未接游戏加载 |
| 主题 | 未实现；独立于 contentHash |
| 现有测试 / 金标 | 临时实现，可能被用户主导的数据与逻辑改动覆盖 |
| 发布版 SEA 打包 | 未实现 |
| 掩体 / 视线 / 困难地形 | 未实现 |
| 互联网联机、LLM 生成 | 未实现 |

已知限制：Host 模式下 UI 尚未按座位禁用输入；误操作会由 Hub 返回 `NOT_YOUR_UNIT` / `NOT_YOUR_PROMPT`，不会改状态。热座（solo）不受影响。

---

## 10. 文档索引

| 文档 | 内容 |
|---|---|
| [README.md](README.md) | 项目门面：简介、技术栈、期望功能/路线图、快速开始、授权 |
| [HANDOFF.md](HANDOFF.md) | 架构决策、契约、不变量、进度 |
| [SETUP.md](SETUP.md) | 从零搭环境、镜像、验证清单、常见坑 |
| [CLAUDE.md](CLAUDE.md) | Claude Code 自动加载：状态、命令、硬规则 |
| [docs/INDEX.md](docs/INDEX.md) | 文档索引、阅读顺序、Probe → Effect → Object → Map 落地顺序、阶段门禁、物品兼容契约 |
| [docs/RESOURCE_PACK.md](docs/RESOURCE_PACK.md) | 资源包文件分布、元素组织、资产键、示例包清单、作者流程、校验 |
| [docs/DATA_FORMAT.md](docs/DATA_FORMAT.md) | 包结构、实体种类、JSON AST 机制、导入/校验/哈希（实体字段待定） |
| [docs/TRIGGER_PROBE.md](docs/TRIGGER_PROBE.md) | Trigger 树（AND/OR）、条件语法、Probe（query/computed/accumulator）、事件调用接口、确定性 |
| [docs/EFFECT_FORMAT.md](docs/EFFECT_FORMAT.md) | Effect、触发器、持续时间、目标/区域（POI/sphere/cube/cone）、叠加、EffectInstance |
| [docs/OBJECT_FORMAT.md](docs/OBJECT_FORMAT.md) | 物品分类、装备槽、武器/护甲 traits、被动 modifiers、物品侧 effects 挂载与消耗 |
| [docs/MAP_FORMAT.md](docs/MAP_FORMAT.md) | 分层地图、JSON+RLE tile、wallTypes/层高、`object` kind、共享 Backpack、矩形/圆形区域触发器、portal、可选 `.tiles` 二进制网格 |
| [docs/GAME_LOOP.md](docs/GAME_LOOP.md) | 核心战斗循环、动作经济、完整动作目录、反应/Readied/Prompt、命令/事件/快照同步契约、UI 渐进展示 |
| PROJECT_MAP.md | 本文件：目录、数据流、测试与脚本速查 |
