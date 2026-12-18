# PROJECT_MAP.md — 文件目录与职能

| 项 | 值 |
|---|---|
| 更新日期 | 2026-12-19 |
| 对应进度 | §12.1–8 完成；§12.9 完成借机攻击；通用战斗循环 + 2024 规则集 + Probe + Effect + 地图/物件 + 角色/campaign + 主战斗施法（CastSpell/环位/攻击豁免/区域/升环）已落地；协议 v9 / 状态 schemaVersion 7 / RULES_VERSION 7 / 内容 schemaVersion 7 / astVersion 4 |
| 用途 | 快速定位"某功能在哪个文件、改动会牵动什么" |

事实来源优先级：**HANDOFF.md（架构） > 本文（导航） > 代码**。三者冲突时先改文档再改代码。

> **维护规则**：任何文件的新增、删除或职责变化，必须在同一次改动中更新本文件；未更新视为改动未完成。
>
> **临时性提示（2026-12-18）**：用户将自行制定核心数据存储与逻辑；自动化测试集（原 `tests/`、Vitest、金标）已按用户要求移除，`engine/scenarios/demo-duel.ts` 等演示数据仍是临时实现。

---

## 1. 先看这里

| 你想做的事 | 去这里 |
|---|---|
| 启动游戏 | `npm run app`（Tauri 自动拉起引擎） |
| 终端运行/观测 | `npm run tui`（本地房间；`--ws` 连接已有引擎；`--plain` 逐行 JSON） |
| 改 TUI | `tui/render.ts`（渲染）、`tui/input.ts`（按键/模式）、`tui/session.ts`（视图模型） |
| 改规则数值/流程 | `engine/rulesets/dnd2024/`（纯函数，禁 I/O、时钟、Math.random） |
| 改通用战斗循环 | `engine/core/loop/`（不得引用 rulesets） |
| 改 Probe 运行时 | `engine/core/probes/`（通用 bus/contract）；定义在 `engine/rulesets/dnd2024/probes/` |
| 观察 Probe | `npm run smoke:probe`；TUI 详情面板/原始 JSON 中的 `snapshot.probes` |
| 改/查询 Effect 格式 | `shared/effect.ts`、`engine/content/effect-loader.ts`、`docs/EFFECT_FORMAT.md` |
| 改/查询法术格式 | `shared/spell.ts`、`engine/content/spell-loader.ts`、`docs/SPELL_FORMAT.md` |
| 改/查询角色/物品/campaign | `shared/{actor,item,campaign}.ts`、`engine/content/{actor-loader,item-loader,campaign-loader}.ts`、`docs/CAMPAIGN_FORMAT.md` |
| 观察角色/campaign | `npm run smoke:campaign` |
| 改通用骰子/区域 | `engine/core/dice/`、`engine/core/area/`、`shared/area.ts`、`dnd2024/area.ts` |
| 观察法术/骰子/区域 | `npm run smoke:spell`；主战斗施法 `npm run smoke:spellcast` |
| 观察 Effect | `npm run smoke:effect`；TUI 事件日志（DamageDealt/HealingDone/EffectSkipped） |
| 新增/替换规则集 | `engine/rulesets/` + `docs/RULESETS.md` |
| 改借机攻击/反应 | `engine/rulesets/dnd2024/reactions/opportunity.ts` + `commands/move.ts` |
| 改协议/消息 | `shared/protocol.ts`，必须升 `PROTOCOL_VERSION` |
| 改状态/命令/事件结构 | `shared/state.ts`（zod schema 是唯一定义；当前协议 v9、schemaVersion 7） |
| 改地图/物件/寻路 | `shared/{map,object}.ts`、`engine/content/{map-loader,object-loader,map-codec,pack-content}.ts`、`engine/core/map/contract.ts`、`engine/rulesets/dnd2024/grid.ts` |
| 观察地图/二进制 | `npm run smoke:map`；`npm run map:tiles -- encode/decode/verify` |
| 改联机行为 | `engine/net/hub.ts`（传输无关）→ `engine/net/ws-server.ts` |
| 改界面/交互 | `src/state/useSession.ts` + `src/render/BoardScene.ts` + `src/panels/` |
| 改 sidecar/窗口 | `src-tauri/src/lib.rs` |
| 查数据/MOD 格式 | [docs/DATA_FORMAT.md](docs/DATA_FORMAT.md) |
| 查物品/装备格式 | [docs/OBJECT_FORMAT.md](docs/OBJECT_FORMAT.md) |
| 查 Effect 格式 | [docs/EFFECT_FORMAT.md](docs/EFFECT_FORMAT.md) |
| 查 Spell/环位格式 | [docs/SPELL_FORMAT.md](docs/SPELL_FORMAT.md) |
| 查触发/探针格式 | [docs/TRIGGER_PROBE.md](docs/TRIGGER_PROBE.md) |
| 查地图/图层格式 | [docs/MAP_FORMAT.md](docs/MAP_FORMAT.md) |
| 查文档索引/落地顺序 | [docs/INDEX.md](docs/INDEX.md) |
| 查规则集边界/接入 | [docs/RULESETS.md](docs/RULESETS.md) |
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
│  ├─ TRIGGER_PROBE.md        Trigger/Probe 事件驱动触发系统（Probe 运行时已实现，Trigger/Effect 待）
│  ├─ EFFECT_FORMAT.md        Effect/触发/持续/目标区域/EffectInstance（部分实现）
│  ├─ SPELL_FORMAT.md         Spell 内容/VSM/施法门槛/效果组合/升环/环位（部分实现）
│  ├─ CAMPAIGN_FORMAT.md      战役清单/玩家敌人/地图/requirements/开局（已实现子集）
│  ├─ OBJECT_FORMAT.md        物品/装备属性/被动修正（设计稿；Effect 见 EFFECT_FORMAT）
│  ├─ MAP_FORMAT.md           base+overlays 地图/边界墙/放置物件/RLE `.tiles`（部分实现）
│  ├─ GAME_LOOP.md            核心战斗循环/动作经济/反应 Prompt/同步契约（设计稿）
│  └─ RULESETS.md             规则集边界、通用战斗进程契约、新增规则集
├─ package.json               npm 脚本与依赖（app / tui / dev / smoke）
├─ index.html                 Vite 入口
├─ vite.config.ts             UI 构建（5173）
├─ tsconfig.json / ui / engine
│
├─ shared/                    ★ UI 与引擎共用，只允许纯逻辑
│  ├─ protocol.ts             消息信封与全集（PROTOCOL_VERSION = 9，含 sheets/map 投影）
│  ├─ state.ts                状态 schema（v7）：分层单位、环位/装备 hands、DerivedSheet、CastSpell 命令、法术事件、probes、map
│  ├─ probe.ts                ProbeRuntime/ExpiresAt/JsonValue 纯数据 schema
│  ├─ effect.ts               Effect/TriggerNode/ValueExpr/AmountExpr/Action zod schema
│  ├─ map.ts                  地图定义/平面覆盖/边界墙/MapState/MapView zod schema
│  ├─ area.ts                 AreaSpec/AreaContext/AreaSnapshot/PlacementArea zod schema
│  ├─ spell.ts                Spell 内容、ScaledAmount、SpellAction、damage resolution zod schema
│  ├─ item.ts                 Item 内容（weapon/armor/shield/equip/effects）schema
│  ├─ actor.ts                unit / character 内容模板 schema（含 character spellcasting 模板）
│  ├─ campaign.ts             campaign/玩家敌人/spawn/requirements schema
│  ├─ object.ts               object 内容定义/Backpack/MapObjectState zod schema
│  ├─ ruleset.ts              RULESET='2024'、RULES_VERSION、contentHash()
│  ├─ rng.ts                  counter-based splitmix32
│  └─ hash.ts                 canonicalJson + FNV-1a 32 位状态哈希
│
├─ engine/                    Node sidecar（无 DOM）
│  ├─ main.ts                 CLI、data-dir、parent-stdin；组合根选择规则集并启动本地房间
│  ├─ local-room.ts           本地房间启动器：GameHub + WS（main 与 TUI 共用）
│  ├─ core/                    ★ 规则集无关，纯函数
│  │  ├─ probes/              Probe 通用运行时
│  │  │  ├─ contract.ts       ProbeDefinition/Context/Registry/Skip
│  │  │  └─ bus.ts            注册/注销/事件派发/求值/上限/过期
│  │  ├─ effects/             Effect 通用求值
│  │  │  ├─ contract.ts       EffectRegistry/求值上下文
│  │  │  ├─ value.ts          ValueExpr/ProbeRef/$ref 解析
│  │  │  └─ trigger.ts        TriggerNode 组合树求值/事件收集
│  │  ├─ dice/                规则无关骰子
│  │  │  ├─ expression.ts     受控骰子表达式解析
│  │  │  ├─ roll.ts           骰池/暴击/表达式求值
│  │  │  └─ scaled.ts         ScaledAmount 步数与投点
│  │  ├─ area/                规则无关区域几何
│  │  │  ├─ contract.ts       AreaGrid/ResolvedShape/AreaUnit/TargetOptions
│  │  │  ├─ geometry.ts       形状→格子
│  │  │  └─ targets.ts        格子→目标 id
│  │  ├─ spells/
│  │  │  └─ contract.ts       SpellRegistry
│  │  ├─ actors/contract.ts   Item/Unit/Character Registry 纯类型
│  │  └─ campaigns/           CampaignRegistry + spawn 解析（contract/spawn）
│  │  ├─ map/
│  │  │  └─ contract.ts        CompiledMap/MapRegistry/buildMapView/instantiateObject
│  │  └─ loop/
│  │     ├─ contract.ts       BattleState 最小结构、Ruleset 契约、Step/PendingFrame
│  │     ├─ engine.ts         createBattleEngine：start/applyCommand/respond/preview
│  │     ├─ lifecycle.ts      遭遇开始、轮/回合推进、跳过不可行动者
│  │     ├─ pending.ts        当前 Prompt/栈顶帧查询
│  │     └─ events.ts         有界 FIFO 事件管线（Probe/Effect 入口）
│  ├─ rulesets/               ★ 规则集实现（编译期模块，纯函数）
│  │  ├─ index.ts             显式映射：'2024' → 引擎 + 初始遭遇工厂（注入 PackContent）
│  │  └─ dnd2024/             整份 2024 规则
│  │     ├─ index.ts          createDnd2024Ruleset({maps})：实现 Ruleset；结局/EndTurn 组装
│  │     ├─ api.ts            createDnd2024Engine(maps) 工厂
│  │     ├─ probes/           2024 内置 Probe 定义与注册表
│  │     │  ├─ index.ts       dnd2024Probes + eventRefs
│  │     │  ├─ query.ts       hp/hpPercent/isHit/isCritical/hasCondition/hasTag/isHostile/isActiveTurn/distance
│  │     │  ├─ computed.ts    abilityMod/attackBonus（复用 derive）
│  │     │  └─ accumulator.ts damageTakenSince/movedSince/timesAttackedThisRound
│  │     ├─ effects/          2024 Effect 挂载与事件执行
│  │     │  ├─ attach.ts      attachEffect（unit.effects/effectSeq）
│  │     │  ├─ apply.ts       trigger 求值 + damage/heal/forEach + EffectSkipped
│  │     │  └─ mutations.ts   dealDamageToUnit/healUnit 公共 HP/事件落点
│  │     ├─ initiative.ts     先攻掷骰与稳定排序
│  │     ├─ turn.ts           经济重置、isEligible、回合钩子
│  │     ├─ commands/         move.ts / attack.ts / cast-spell.ts（来源/环位/VSM/目标/提交）
│  │     ├─ reactions/        opportunity.ts（检测、挂起数据、恢复）
│  │     ├─ combat.ts         攻击/伤害/死亡
│  │     ├─ grid.ts           地图维度/地面/墙/物件阻挡、2024 对角 5 尺、Dijkstra、可达格
│  │     ├─ area.ts           2024 AreaSpec 适配器：origin/aim/range→通用几何+阵营目标
│  │     ├─ actors.ts         character/unit 内容→CharacterCore/EntityCore 与装备动作
│  │     ├─ spells/           targeting.ts / access.ts / vsm.ts / options.ts / execute.ts
│  │     ├─ legal.ts          2024 合法动作投影（含 spellOptions）
│  │     ├─ identity.ts       faction 敌对判定
│  │     ├─ derive/           AC/攻击/豁免/HP/速度/修正派生；spell.ts 法术攻击加值/DC
│  │     └─ views/            GameObjectView → CreatureView → CharacterView
│  ├─ scenarios/
│  │  ├─ campaign-encounter.ts 从 campaign 构造 GameState（actors/spawns/objects/start）
│  │  └─ demo-duel.ts         兼容入口：内置 campaign 包装 + HERO_ID/GOBLIN_ID
│  ├─ content/
│  │  ├─ effect-loader.ts     读取并校验 packs/.../effects/*.json → EffectRegistry
│  │  ├─ item-loader.ts       读取并校验 items/*.json → ItemRegistry
│  │  ├─ actor-loader.ts      读取/校验 units+characters → Unit/CharacterRegistry
│  │  ├─ campaign-loader.ts   读取/校验 campaigns/*.json、spawn、pack 版本/requirements
│  │  ├─ object-loader.ts     读取并校验 objects/*.json → ObjectRegistry
│  │  ├─ map-loader.ts        展开/校验 maps/*.json 与 `.tiles` → CompiledMap
│  │  ├─ map-codec.ts         RLE `.tiles` 头/段/哈希/gzip 回调（纯字节）
│  │  ├─ spell-loader.ts      读取/校验 spells/*.json、ScaledAmount、作用域与引用
│  │  ├─ value-scope.ts       内容层 ValueExpr 根 token 作用域检查
│  │  └─ pack-content.ts      effect/spell/object/item/ref 交叉校验并装配 PackContent
│  └─ net/
│     ├─ hub.ts               GameHub：座位、幂等、广播、Resync；注入 engine/createEncounter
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
├─ tui/                      终端 TUI（协议客户端，不写规则）
│  ├─ main.ts                 CLI：--ws/--seed/--ruleset/--plain；本地房间或连接；终端恢复
│  ├─ client.ts               ws 客户端：Join/Command/Respond/Resync、信封 seq/ack、zod 校验
│  ├─ session.ts              视图模型：snapshot/legal/sheets/prompt/log/raw/map；不推导规则
│  ├─ render.ts               ANSI 渲染：header/先攻/地图（地形/物件）/单位内容/施法/日志/原始 JSON
│  ├─ input.ts                按键解析与模式：normal/move/attack/respond/spell/spellTarget/spellArea/help；只消费 legal
│  ├─ plain.ts                --plain：逐行 JSON 输出 + stdin JSON 输入队列
│  ├─ format.ts               事件→中文日志；未知事件 JSON fallback
│  ├─ width.ts                CJK 显示宽度/截断/换行
│  └─ constants.ts            BOARD_SIZE、LOG_LIMIT
│
├─ scripts/
│  ├─ smoke-ws.mjs            Join → Ping → Pong
│  ├─ smoke-game.mjs          双客户端：命令广播、同 hash、Resync
│  ├─ probe-smoke.mjs         Probe 注册/派发/求值/重置/跳过/确定性冒烟
│  ├─ effect-smoke.mjs        Effect loader/trigger/分段伤害/heal/skip/确定性冒烟
│  ├─ map-smoke.mjs           地图覆盖/二进制往返/物件/寻路/确定性冒烟
│  ├─ map-tiles.mjs           `.tiles` encode/decode/verify 工具
│  ├─ spell-smoke.mjs         法术 loader + 通用骰子/区域 + targeting 冒烟
│  ├─ spellcast-smoke.mjs     主战斗 CastSpell/环位/VSM/攻击豁免/武器 Effect 冒烟
│  ├─ campaign-smoke.mjs      角色实例化 + campaign loader/开局/requirements 冒烟
│  ├─ tauri-smoke.mjs         Tauri 窗口状态读取 + 截图（CDP 9223）
│  ├─ ui-play-smoke.mjs       真实 UI 全链路（移动/回合/借机攻击）
│  └─ validate-pack.mjs       示例 resourcepack sanity check（manifest/引用/base+overlays/`.tiles`/资产）
│
├─ packs/
│  └─ builtin/dnd_5e/         ★ 示例 resourcepack（28 实体 + 15 SVG 资产）
│     ├─ units/ characters/ items/ spells/ effects/ objects/ maps/ campaigns/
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
       └─ WsTransport.sendCommand → JSON 信封 {v:5, seq, ackSeq, ...}
            └─ ws-server：zod 校验、seq/ack、连接管理
                 └─ GameHub：座位校验、commandId 幂等
                      └─ engine.applyCommand(state, cmd)        ← 通用循环 + 注入规则集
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

## 4. 契约速查（v9）

### 消息

`Join / Welcome / Command / Result / Resync / Snapshot / Respond / Ping / Pong / Bye / Rejected`

- `Welcome`：seatId、快照、seed、commandLog、contentHash、roomCode、ruleset、map、pendingPrompt、legal、sheets。
- `Result`：commandId、accepted、reason、快照、hash、map、events、pendingPrompt、legal、sheets。
- `Snapshot`：快照、hash、map、pendingPrompt、legal、sheets。
- `sheets`：`DerivedSheet[]`，引擎派生的最终值与加成明细；不进状态哈希。
- `commandLog` 元素：`{kind:'Command', commandId, seatId, command}` 或 `{kind:'Respond', promptId, optionId, seatId}`。

### 规则命令

| kind | 字段 | 校验 |
|---|---|---|
| `Move` | unitId, to{x,y} | 行动单位；目的地空闲；路径在移动力内；可能触发借机攻击 |
| `Attack` | unitId, targetId | 有 action；目标存活；距离 ≤ 武器射程 |
| `EndTurn` | unitId | 行动单位 |

### 待决提示

- `Prompt`：`id`（通用层分配 `prompt:<seq>`）、`kind:'OpportunityAttack'`、`seat`、`reactorId`、`targetId`、`options:['accept','decline']`。
- 有 pending 时 `legal` 为空、`canEndTurn=false`；普通命令返回 `PENDING_PROMPT`。

### 事件

`TurnStarted`、`Moved`、`AttackRolled`、`DamageDealt`、`UnitDied`、`TurnEnded`、`RoundStarted`。

### 拒绝原因（节选）

`NOT_ACTIVE`、`PENDING_PROMPT`、`NO_ACTION`、`NO_MOVEMENT`、`OUT_OF_RANGE`、`OCCUPIED`、`UNREACHABLE`、`INVALID_TARGET`、`INVALID_DESTINATION`、`OUT_OF_BOUNDS`、`NOT_YOUR_UNIT`、`NOT_YOUR_PROMPT`、`INVALID_PROMPT`、`INVALID_OPTION`、`PROMPT_NONE`。

---

## 5. 规则与 UI 速查

| 主题 | 位置 | 要点 |
|---|---|---|
| 演示数据 | `engine/scenarios/demo-duel.ts` | 英雄 CharacterCore（链甲 AC16/HP12/长剑 +5）vs 哥布林 EntityCore（天生 AC15/HP7/弯刀 +4）；seed 20261212 英雄先手 |
| 示例资源包 | `packs/builtin/dnd_5e/` | 2 units / 2 characters / 12 items / 2 objects / 3 effects / 1 map + SVG 资产；字段组合 provisional，未接运行时 |
| 规则集边界 | `engine/core/loop/` + `engine/rulesets/dnd2024/` | 通用循环不引用 2024；组合根显式注入（见 docs/RULESETS.md） |
| 属性派生 | `engine/rulesets/dnd2024/derive/` | 状态只存构成；AC/攻击/豁免/速度/HP 由纯函数派生 |
| 视图层级 | `engine/rulesets/dnd2024/views/` | GameObjectView → CreatureView → CharacterView；WorldObjectView 预留 |
| 借机攻击 | `engine/rulesets/dnd2024/reactions/opportunity.ts` | 移动落地前队列；接受才消耗反应；死亡中止移动 |
| 合法动作 | `engine/rulesets/dnd2024/legal.ts` | 引擎算好再给 UI，UI 不推导规则 |
| 动画 | `src/render/BoardScene.ts` | Moved 逐格 tween；攻击线/骰值；伤害飘字；死亡淡化 |
| 输入锁 | `src/state/useSession.ts` | `busy`（等待/动画）或 `prompt` 时禁用 |
| 面板文案 | `src/sequencer/eventText.ts` | 事件 → 中文；不含美术信息 |

---

## 6. 观测与验证

自动化测试集已按用户要求移除（原 `tests/`、Vitest、fast-check、金标回放、`vitest.config.ts`、`scripts/gen-golden.mjs` 均已删除）。

当前验证/观测方式：

| 方式 | 说明 |
|---|---|
| `npm run typecheck` | UI + engine/shared/tui 两套 tsconfig |
| `npm run tui` | 交互式终端界面：棋盘/先攻/单位/legal/Prompt/事件日志/DerivedSheet/原始协议 JSON；本地房间或 `--ws` |
| `npm run --silent tui -- --plain --seed 20261212` | 逐行 JSON 输出；stdin 接受 Command/Respond/Resync，可管道观测 |
| `npm run validate:pack` | 示例 resourcepack 结构与引用校验 |
| `npm run smoke:probe` | 真实事件管线的 Probe 注册/派发/求值/重置/跳过/确定性（`scripts/probe-smoke.mjs`） |
| `npm run smoke:effect` | 读取 pack Effect、挂载单位、trigger 组合/分段伤害/heal/EffectSkipped/确定性（`scripts/effect-smoke.mjs`） |
| `npm run smoke:game` | 独立 host 引擎的双客户端 socket 冒烟 |

TUI 只展示并提交引擎给出的 snapshot/legal/sheets/prompt/events；未知事件在日志中以 JSON fallback 显示，便于未来 Probe/Effect 接入时观察。

---

## 7. 脚本

| 脚本 | 前提 | 作用 |
|---|---|---|
| `npm run smoke:ws` | 引擎已启动 | Join → Ping → Pong |
| `npm run smoke:game` | host 引擎、seed 20261212 | 双客户端同 hash、Resync |
| `node scripts/tauri-smoke.mjs` | Tauri CDP 9223 | 读取状态、先攻，截图 |
| `node scripts/ui-play-smoke.mjs` | Tauri + `TACTICAL5E_SEED=20261212` | 移动 → 回合 → 借机攻击 → 放弃 |
| `npm run validate:pack` | — | 校验 `packs/builtin/dnd_5e/`：manifest、信封、引用、地图 RLE、资产键 |

---

## 8. 运行

```bash
npm run app                 # 一键：Tauri + Vite + 引擎 + 窗口
npm run app:build           # 发布构建（sidecar 打包尚未完成）
npm run dev:engine          # 仅引擎，127.0.0.1:5174
npm run dev                 # 仅 UI，127.0.0.1:5173
npm run tui                 # 终端 TUI（本地房间 / 交互）
npm run typecheck
npm run build
```

固定种子：`TACTICAL5E_SEED=20261212 npm run app`。

---

## 9. 实现状态

| 能力 | 状态 |
|---|---|
| §12.1–6 环境、协议、规则、联机 | ✅（原自动化测试集已移除） |
| 终端 TUI（`npm run tui`） | ✅ 本地房间/--ws、交互 TUI、--plain 流模式 |
| 事件监听 Probe | ✅ `GameState.probes`、ProbeBus、2024 query/computed/accumulator |
| Effect 定义/执行 | ✅ trigger 组合树、damage 分段数组、loader、damage/heal/forEach（子集）；区域/持续时间/完整动作目录仍待 |
| §12.7 可玩 UI（棋盘/动画/面板） | ✅ |
| §12.8 Tauri sidecar + 数据目录 + 生命周期 | ✅（双开实测留给用户） |
| §12.9 借机攻击 | ✅ |
| §12.9 护盾术 / 法术反制 | ⏸ 推迟（施法命令已存在；反应 Prompt 窗口未实现） |
| 热座（一人控双方） | ✅ |
| AI 对手 | 未实现 |
| 内容包结构 / 逻辑格式 | 已定稿：[docs/DATA_FORMAT.md](docs/DATA_FORMAT.md)（严格 JSON + JSON AST + 显式覆盖） |
| 实体内部属性（角色等） | 运行时分层**已实现**（GameObject→Entity→Character，WorldObject 预留）；规范见 docs/DATA_FORMAT.md §6.1 |
| 通用战斗循环 | **已落地最小子集**：`engine/core/loop`（生命周期/轮转/通用 Prompt/结局/事件管线）；见 docs/RULESETS.md |
| 规则集隔离 | **已落地**：2024 行为全部在 `engine/rulesets/dnd2024/`；通用循环不引用规则集；地图/法术/effect 注册表通过工厂注入；协议 v9 / schemaVersion 7 |
| 法术与施法 | **已实现子集**：`shared/spell.ts`、`spell-loader`、`CastSpell`、环位池、VSM 结构检测、legal spellOptions、攻击/豁免（half）、区域、升环与事件；专注/反应/持续实例待 |
| 通用骰子/区域模块 | **已落地**：`engine/core/dice/`、`engine/core/area/`；Effect/武器伤害/法术共用 |
| 角色/物品内容与 Campaign | **已落地子集**：item/unit/character loader + 2024 实例化；装备物品 effects 自动挂载；campaigns loader/requirements/开局；本地房间默认 campaign；下载执行/进度/座位映射待 |
| 地图/图层/tile 格式 | **部分实现**：[docs/MAP_FORMAT.md](docs/MAP_FORMAT.md)（base+overlays、边界墙、object 实例、RLE `.tiles`、规则集寻路读取）；多层/portal/区域触发器仍待 |
| Effect 区域目标 | **已设计**：[docs/EFFECT_FORMAT.md](docs/EFFECT_FORMAT.md) §5（POI、point/sphere/cube/cone、cone 任意角度轴线+散射角、`$area`/`forEach`）；代码未实现 |
| Spell / 环位 | **已实现子集**：schema/loader、VSM、环位池、`CastSpell`、攻击/豁免、区域/升环、事件与 TUI 施法：[docs/SPELL_FORMAT.md](docs/SPELL_FORMAT.md) |
| 核心战斗循环 | **部分实现**：通用循环、生命周期与 `Move/Attack/EndTurn/CastSpell` 已落地；计数经济、完整动作目录、Ready、专注/反应仍待：[docs/GAME_LOOP.md](docs/GAME_LOOP.md) |
| 文档索引/落地顺序 | **已建立**：[docs/INDEX.md](docs/INDEX.md)（Stage 0 DATA_FORMAT → Probe → Effect → Object → Map；GAME_LOOP 横切） |
| 放置物件（门/宝箱/杠杆） | **部分实现**：object loader、地图 placement、`GameState.map.objects` 实例与占格/挡边；交互/破坏/Backpack 仍待 |
| 内容层实现 | effect/item/spell/unit/character/object/map/campaign 均由 `engine/content/pack-content.ts` 读取并接入；trigger/condition 仍待 |
| 示例 resourcepack | **已创建并接入**：`packs/builtin/dnd_5e/`（schemaVersion 7 / astVersion 4，28 实体 + SVG 资产）+ `validate:pack`；含 3 角色、4 法术、3 个哥布林 campaign 与火焰长剑 Effect |
| 主题 | 未实现；独立于 contentHash |
| 自动化测试 / 金标 | 已按用户要求移除；验证改为 typecheck + validate:pack + TUI 观察 |
| 发布版 SEA 打包 | 未实现 |
| 掩体 / 视线 / 困难地形 | 困难地形计费已实现；掩体/视线未实现 |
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
| [docs/SPELL_FORMAT.md](docs/SPELL_FORMAT.md) | Spell 顶层字段、VSM 状态检测、targeting、`effects[]`、`ScaledAmount`、环位池与 `CastSpell`（已实现子集） |
| [docs/CAMPAIGN_FORMAT.md](docs/CAMPAIGN_FORMAT.md) | Campaign 清单、玩家/敌人/spawn、requirements（pack 版本/下载项）、加载校验与运行时映射 |
| [docs/OBJECT_FORMAT.md](docs/OBJECT_FORMAT.md) | 物品分类、装备槽、武器/护甲 traits、被动 modifiers、物品侧 effects 挂载与消耗 |
| [docs/MAP_FORMAT.md](docs/MAP_FORMAT.md) | base+overlays 地图、边界墙平面、`object` kind/实例、RLE `.tiles` 二进制、Backpack/区域触发器/portal |
| [docs/RULESETS.md](docs/RULESETS.md) | 规则集边界、通用战斗进程契约、目录职责、新增规则集 |
| [docs/GAME_LOOP.md](docs/GAME_LOOP.md) | 核心战斗循环、动作经济、完整动作目录、反应/Readied/Prompt、命令/事件/快照同步契约、UI 渐进展示 |
| PROJECT_MAP.md | 本文件：目录、数据流、测试与脚本速查 |
