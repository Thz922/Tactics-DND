# HANDOFF.md — DND 5E 战棋战斗模拟器

| 项 | 值 |
|---|---|
| 项目性质 | 业余独立项目，单人开发 + AI 辅助 |
| 目标平台 | Windows EXE（Tauri 打包），后续可扩到 macOS/Linux |
| 文档状态 | 实现中：§12.1–8 完成，§12.9 完成借机攻击（护盾/反制推迟） |
| 本文档作用 | 给接手的 AI/开发者提供**唯一事实来源**；与代码冲突时以本文档为准并修正代码 |

> 本文档不收录任何未经审核的实现代码。所有接口以"字段与语义"描述，形状在实现期冻结；冻结后修改必须升 `PROTOCOL_VERSION` 并记入 §15。

---

## 0. 接手必读顺序

1. §2 技术决策（**默认不可推翻**）
2. §5 跨端契约
3. §8 不变量（违反即 bug）
4. §12 当前进度

---

## 1. 项目概述

一个以**战棋**形式呈现的 **D&D 5E 战斗模拟器**：

- 回合制、格子制、无物理引擎、无实时性要求。
- 玩家与 AI 对手在网格上移动、攻击、施法、使用物品。
- 内容（怪物/法术/物品/状态）**以数据形式**存在，支持用户自制 MOD 导入。
- 美术后期可整套替换（地砖纹理、法术粒子）。
- 本地可开**两个实例联机测试**；联机与 LLM 生成内容为**预留能力**，短期不实现。

**真正的难点是规则的可复现性，不是画面。** 所有架构选择都服务于：同一命令 + 同一随机源 → 永远同一结果，可回放、可测试、可联机校验。

---

## 2. 已冻结的技术决策（ADR 摘要）

| # | 决策 | 理由 | 改动成本 |
|---|---|---|---|
| D1 | 语言统一 **TypeScript** | AI 语料最厚；类型可共享；同一份代码可跑 Worker/Node/CLI | 高 |
| D2 | 渲染用 **Phaser 4.3** | 2D 格点 + 粒子 + Shader 足够；v4 已稳定（2026-04 发布 4.0）；无需重型引擎 | 中 |
| D3 | 外壳用 **Tauri 2**（非 Electron） | 启动快、内存低、ACL 权限模型更安全。注意：Node sidecar 会占 80–120MB，"EXE 小"的优势只剩一半，剩下的是启动、内存与安全收益 | 中 |
| D4 | 引擎为 **Node sidecar 独立进程** | 必须能 `listen()` 才能联机；崩溃隔离；UI 卡死不影响结算 | 高 |
| D5 | 前后端只通过 **WebSocket + JSON 信封**通信 | 单机/联机同一路径；未来换真服务器零改动 | 高 |
| D6 | 规则以**纯函数**实现，无 I/O、无副作用 | 可测试、可回放、可批量模拟 | 高 |
| D7 | 效果用**声明式 DSL**，禁止生成可执行代码 | 可校验、确定、安全（LLM/MOD 场景必需） | 高 |
| D8 | 内容与协议全部 **zod** 校验，失败即拒绝 | 挡掉绝大多数运行时崩溃 | 中 |
| D9 | 状态必须**确定性可复现**（播种 RNG + 命令日志 + hash） | 回放、复现 bug、联机同步校验 | 高 |
| D10 | 内容包 `builtin → local → user`；同 id **必须显式 `overrides`** 才可替换；**主题独立，不进内容哈希** | 支持默认包与外部附加包；显式覆盖让 MOD 冲突可审计；主题只是表现，联机双方可各用各的皮肤 | 中 |
| D11 | **反应通过"待决提示（Prompt）"表达**，不暂停引擎 | 5E 的借机攻击/护盾术/反制需要中途询问；用数据化的 pending 队列保持纯函数 | 高 |
| D12 | DSL 设**具名处理器注册表**作为逃生舱 | 少数无法数据化的法术由内置代码实现，数据只引用 handler id；不生成代码、仍安全 | 高 |

> **改动任一决策前**：在 §15 记录理由，并评估 §5 契约是否受影响。

### 2.1 已考虑并否决的替代方案

| 替代 | 否决理由 |
|---|---|
| Unity / Godot | 交付体积、启动时间、AI 辅助收益都不如 Web 技术栈 |
| Electron | 启动慢、体积大；Tauri 收益明确 |
| Web Worker 跑引擎 | 无法 `listen()`，联机必须另开会话进程；崩溃不隔离 |
| Rust 重写引擎 | 违背 D1 的 AI 语料/类型共享收益；单人业余项目成本过高 |
| 数据库 / 消息队列 / 状态管理库 | 当前规模完全不需要 |
| 增量 patch 同步 | 一致性校验复杂；快照 + hash 更简单可靠 |

---

## 3. 运行时拓扑

```
Tauri 主进程 (Rust)
  ├─ WebView 渲染进程
  │    UI (React 面板 + Phaser 棋盘) ── WsTransport ──┐
  │                                                  │ ws://127.0.0.1:<随机端口>
  │  ┌───────────────────────────────────────────────▼──────────┐
  │  │ 引擎 sidecar (Node)：core / effects / rng / content / WS  │
  │  └──────────────────────────────────────────────────────────┘
  └─ 原生能力：窗口、CLI 参数、对话框、sidecar 生命周期、数据目录隔离
```

三种运行模式，**共用同一协议、同一代码路径**：

| 模式 | 行为 |
|---|---|
| `solo` | sidecar 监听 127.0.0.1:0，UI 连自己；同一侧既结算又渲染 |
| `host` | sidecar 监听，接受外部 Join，权威结算，向所有座位广播结果 |
| `client` | 不结算，UI 连对端；本地引擎仅用于 preview/simulate 与影子校验 |

**sidecar 生命周期**（D4 补充）：

- 启动后首行 stdout 必须打印 `READY ws://127.0.0.1:<port>`；Shell 解析并传给 UI。
- 解析需带超时（建议 10s）与 stderr 兜底；超时视为启动失败，弹错误对话框。
- Tauri 退出、崩溃、窗口关闭时都必须 kill 子进程；引擎自身监听父进程退出（stdin 关闭或心跳）作为兜底，防孤儿进程。
- 开发态与发布态**走不同启动路径**（见 §10），但协议不变。

---

## 4. 模块清单与职责边界

| 模块 | 路径 | 职责 | 明确不负责 |
|---|---|---|---|
| Shell | `src-tauri/` | 窗口、sidecar 生命周期、CLI 参数、原生对话框、WebView2 数据目录隔离、打包 | 业务逻辑、内容读取 |
| UI | `src/` | 渲染、输入→Command、影子快照、动画队列、错误提示 | 规则计算、状态修改 |
| 传输 | `src/transport/` | 连接/重连/超时/序号/重同步 | 协议语义 |
| 共享契约 | `shared/` | 消息类型、内容类型、哈希与 RNG 的纯实现 | DOM、Node API、业务规则 |
| 引擎 | `engine/` | 校验、结算、事件产出、快照+hash、内容加载、Host 监听 | 渲染、网络 UI |
| 效果解释器 | `engine/effects/` | 解释 Effect DSL，未知原语降级 | 新增原语需同步 schema+测试 |
| 具名处理器 | `engine/handlers/` | 实现少数无法数据化的法术/能力，纯函数、按 id 注册 | 读取内容文件、生成代码 |
| 内容层 | `engine/content/` + `data/` | schema、注册表、覆盖顺序、`contentHash` | 表现层映射 |
| 主题层 | `themes/<id>/` | 地砖/棋子/配色/粒子预设；**不参与 contentHash** | 规则数值、内容定义 |

- `shared/` 被 UI 与引擎共同引用，**方向只能是 `src → shared`、`engine → shared`**，不允许 engine 反向引用 `src/`。
- **文件读写边界**：只有 `engine/` 使用 `fs`。UI 需要文件时经 Tauri 弹框拿**路径**，把路径发给引擎处理。
- **主题边界**：内容条目用 `presentation` 字段引用主题资源 id；主题缺失时用占位图，不影响结算与联机。

---

## 5. 跨端契约

唯一共享文件：`shared/protocol.ts`。UI 与引擎共同编译。**修改必须升 `PROTOCOL_VERSION` 并两侧同步，记入 §15。**

> **当前实现版本：`PROTOCOL_VERSION = 4`（2026-12-12）。** 形状以 `shared/protocol.ts` 的 zod schema 为准；本节只描述语义。
> v3 起 `Welcome` / `Result` / `Snapshot` 均携带 `pendingPrompt` 与 `legal`；`commandLog` 是 Command/Respond 的联合记录。
> v4 起上述消息还携带 `sheets: DerivedSheet[]`：引擎从权威状态纯函数派生的最终值与加成明细，供显示层使用；不进入状态哈希。

### 5.1 信封

每条消息统一为 `{ v, kind, seq, ackSeq, payload }`：

| 字段 | 含义 |
|---|---|
| `v` | `PROTOCOL_VERSION`，握手阶段还要单独比对 |
| `kind` | 消息类型，PascalCase |
| `seq` | 发送方单调递增序号，从 1 开始 |
| `ackSeq` | 已处理的对方最大 seq，用于重连与超时判断 |
| `payload` | 消息体 |

### 5.2 消息全集

| 方向 | 消息 | 语义 |
|---|---|---|
| C→S | `Join` | protocolVersion、clientVersion、contentHash、ruleset、playerName、resumeToken（可选） |
| S→C | `Welcome` | seatId、snapshot、seed、commandLog、contentHash、roomCode、ruleset |
| S→C | `Rejected` | reason（`CONTENT_MISMATCH`/`VERSION_MISMATCH`/`RULESET_MISMATCH`/`ROOM_FULL`/`BAD_TOKEN`）+ **结构化** `mismatches`（内容 id、房主版本、本地版本） |
| C→S | `Command` | commandId（客户端生成，用于幂等与关联）、command |
| S→C | `Result` | commandId、accepted、rejectedReason、snapshot（仅 accepted）、snapshotHash、events、pendingPrompt |
| C→S | `Resync` | 请求全量快照（hash 不一致、重连、客户端怀疑漂移时） |
| S→C | `Snapshot` | 完整快照 + snapshotHash + 当前 pending 队列 |
| C→S | `Respond` | promptId、optionId（本质是 Command 的一种，见 D11） |
| 双向 | `Ping` / `Pong` | 心跳与延迟测量，不进入命令日志 |
| 双向 | `Bye` | 主动断开原因 |

- **`Event` 是 `Result` 内的数组**，不是独立信封消息；Host 把同一条 `Result` 广播给所有座位，发起者用 `commandId` 关联。
- **全量快照**：每个 accepted 命令广播完整快照。20×20 规模约几十 KB，localhost 可接受；接公网前再评估。
- **幂等**：重复的 `commandId` 必须返回缓存结果，不得二次结算。
- **拒绝即回滚**：UI 的乐观表现必须在 `accepted=false` 时回滚；影子状态永远以引擎快照为准。

### 5.3 握手时序

1. UI 连上 sidecar，发 `Join`。
2. 引擎比对 `protocolVersion`、`contentHash`、`ruleset`；任一不符 → `Rejected`，`mismatches` 指明差异条目，连接关闭。
3. 通过 → `Welcome`（含座位、快照、seed、命令日志），随后进入稳态。

### 5.4 待决提示（D11）

- 快照内维护 `pending: Prompt[]`；`Prompt` 含 `promptId`、座位、可选动作（反应、选项、目标）。
- `Result` 的 `pendingPrompt` 为队首提示；没有则为 null。
- 收到 `Respond` 后继续结算，可能产生新的 `pendingPrompt`（形成链）。
- **引擎不得因等待玩家而 suspend/回调/定时器**；等待发生在协议层，引擎始终是纯函数。
- 超时策略由 Host 决定（默认、跳过、由 AI 代答），决定结果仍通过 `Respond` 进入命令流，保证回放一致。

---

## 6. 关键接口（语义层，形状在实现期冻结）

### RulesApi（纯函数）

| 方法 | 语义 |
|---|---|
| `applyCommand(state, cmd, rng)` | 唯一结算入口。返回完整新快照、事件数组、待决提示、hash；非法命令返回 rejected，不改状态 |
| `preview(state, cmd)` | 与 `applyCommand` **同一代码路径**的 dryRun；不提交状态、不消耗引擎 RNG 计数 |
| `simulate(state, cmd, policy, runs, seed)` | 按策略批量模拟；每轮随机源由 `seed + runIndex` 派生；返回命中率、伤害分位数、状态覆盖率、警告、policyId |
| `resolvePrompt(state, promptId, optionId, rng)` | 等价于 `applyCommand` 的 Respond 分支，不另写逻辑 |

**强制**：`preview` / `simulate` 必须复用 `applyCommand` 的代码路径，**不得另写公式**。

### ContentApi（纯函数）

| 方法 | 语义 |
|---|---|
| `validateContent(raw)` | zod 校验 + 引用完整性 + handler 存在性；**一次收集全部错误**，返回逐条报告 |
| `loadLayers(builtin, local, user)` | 按加载顺序合并；同 id 必须由后续包的 `overrides` 声明；注册表按 id 排序后固定顺序 |
| `contentHash(ruleset)` | 当前生效内容的 `id@version` 规范化哈希；不含主题 |

### Transport（UI 唯一出口）

| 方法 | 语义 |
|---|---|
| `send(cmd, opts)` | 发送命令，超时（默认 5s）或 rejected 时明确失败；自动重试仅限幂等命令 |
| `resync()` | 请求全量快照 |
| `close()` | 主动断开 |

**模拟策略**：`simulate` 必须带 `policyId`（目标选择、反应倾向、资源使用），报告回填；否则命中率无法解释。

---

## 7. 内容与效果模型

> **包结构与逻辑格式已定稿；生物属性分层已定（2026-12-12）。** 完整规范见 [docs/DATA_FORMAT.md](docs/DATA_FORMAT.md) §6.1。运行时采用 `GameObjectCore → EntityCore → CharacterCore`，5E 物件为预留旁支；权威状态只存构成，AC/攻击/豁免等由 `engine/core/derive/` 派生，经 `DerivedSheet` 交给显示层。unit/character/item 的内容 schema 与加载器仍待实现。

### 7.1 内容分层与版本

- **内容层**：`builtin → local → user`；同层按 `priority` 升序、再按包 id；同 id **必须由 manifest 的 `overrides` 显式声明**才允许替换，未声明冲突报错。
- **序列化**：严格 JSON；一实体一文件；运行时唯一格式，不引入 YAML/JSON5。
- **内容逻辑**：JSON AST（效果 op + 条件表达式 + 具名 handler）；内容不携带代码。
- **主题层**：独立目录，只含表现资源与预设；通过内容的 `presentation` 引用；**不进入 contentHash**。
- **规则版本**：包带 `ruleset: '2014' | '2024'`；`contentHash` 随 ruleset 变化，握手自然拦截版本不一致的对局。
- **内容包元数据**：`pack.json` 含 `packFormat`、`schemaVersion`、`astVersion`、包 id、版本、优先级、依赖、`overrides`、许可声明。
- **MOD 仅数据**：不接受脚本、URL 加载、可执行内容；文件夹或 `.zip` 导入，先 staging 全量校验，失败整包拒绝、当前注册表不变。
- **哈希**：生效实体 `id@version` + ruleset + schema/AST 版本；不含表现资源与包描述。
- **示例包**：`packs/builtin/dnd_5e/` 已创建（22 实体 + SVG 资产），布局见 [docs/RESOURCE_PACK.md](docs/RESOURCE_PACK.md)；正式 loader 未实现，unit/character 样例字段是 provisional。

### 7.2 效果 DSL 的三层表达力（D7 + D12）

| 层 | 形式 | 覆盖 | 说明 |
|---|---|---|---|
| L1 声明式原语 | 有序 op 列表：damage / heal / move / applyCondition / removeCondition / save / attackRoll / grantTempHp / modifyRoll … | 约 90% 的内容 | 每个原语都有 zod schema、确定性实现、一条单测 |
| L2 条件表达式 AST | 比较、逻辑、距离、拥有状态、剩余资源、处于某区域 | 触发条件与目标筛选 | 只读快照，无副作用 |
| L3 具名处理器 | 数据写 `handler: "spell.counterspell"`，代码在内置注册表中 | 少数无法数据化的例外 | 纯函数、按 id 注册、随程序版本冻结；**不生成代码、不 eval、不从内容加载** |

- AST 使用 `op` 判别；值引用为 `{ "ref": "$self" | "$event.…" | "$args.…" }`，普通字符串不当作引用。
- 边界：单实体 ops ≤ 500、AST 深度 ≤ 8、`forEach.max` ≤ 64；运行期 trigger 链 ≤ 16、单次结算 ops ≤ 1000。
- 运行时遇到未知 `Effect.kind` → 产出 `EffectSkipped`，**不得抛异常**（前向兼容）。
- 但 MOD 加载时遇到未知原语或未知 handler → **整包拒绝**（严格校验，不静默）。
- 新增原语必须同步：schema、解释器分支、单测、文档；不允许"只改解释器"。

### 7.3 MVP 规则子集（必须在开工时写死）

| 项 | MVP 决定 |
|---|---|
| 行动经济 | action / bonus action / reaction / movement 分开记账；回合开始重置 |
| 先攻 | d20 + DEX 调整值；同值时 DEX 高者先，再同则按座位 id 稳定排序 |
| 格子 | 5 尺方格；对角线规则按 ruleset：2014 默认 5-10-5，2024 默认每格 5 尺；做成参数 |
| 地形 | 普通 / 困难（移动力 ×2）/ 阻挡；高程留到后续 |
| 掩体 | 半掩体 +2 AC 与 DEX 豁免，四分之三 +5，全掩体不可选为目标；由格子障碍推导 |
| 视线 | MVP 用简化射线（Bresenham + 墙角规则）；阻挡体挡视线 |
| 反应 | 借机攻击、护盾术、法术反制走 Prompt（D11） |
| 死亡 | 0 HP 倒地、死亡豁免、治疗唤醒；巨量伤害直接死亡 |
| 状态 | MVP 子集：prone / grappled / restrained / incapacitated / frightened / concentration |
| 信息模型 | **MVP 全信息**：双方共享完整快照；隐藏信息留到后续（会改变 hash 校验与快照过滤） |

> **实现状态（2026-12-12）**：已实现 2024 规则下的先攻、行动经济、移动、攻击/暴击/死亡、回合推进，以及借机攻击（见 §7.4）。
> 护盾术、法术反制、掩体、视线、困难地形尚未实现；顺序见 §12。`ruleset` 字段已进状态与握手，但当前只有 2024 演示数据。

### 7.4 借机攻击与待决提示（已实现）

- `Move` 路径若离开敌对单位的近战触及，**移动不立即落地**：引擎写入 `state.pending`（反应者队列），返回 `pendingPrompt`。
- `Respond` 的 `accept` 消耗反应者 reaction 并掷攻击；`decline` 不消耗。移动者死亡则中止移动；队列处理完才扣移动力并产出 `Moved`。
- 有待决提示时，`applyCommand` 一律拒绝 `PENDING_PROMPT`，`legal` 也为空。
- 护盾术/法术反制将复用同一 pending/prompt 机制，待内容层与施法命令定稿。

### 7.5 存档

存档 = `seed` + `commandLog` + 内容清单（`id@version`）+ 包清单（`packId@version`）+ `ruleset` + `protocolVersion` + `contentHash` + 快照 hash。
缺任一版本字段都无法向前兼容；载入时版本或 contentHash 不符必须明确报告，不得尝试兼容。规范见 [docs/DATA_FORMAT.md](docs/DATA_FORMAT.md) §8.4。

---

## 8. 不变量（Invariant，违反即 bug）

1. 状态只有一个所有者：**引擎**。UI 仅持有"快照 + 已播事件"的投影。
2. UI **不得**自行修改任何数值。
3. 所有随机必须来自引擎内 `rng`，且状态含 `seed` 与 `counter`；每次抽取后 counter 写回快照。
4. 每个命令后校验 `hash`，不一致立即报错，不得静默继续。
5. `GameEvent` **不包含**纹理/颜色/时长等美术信息。
6. 未知 `Effect.kind` → 产出 `EffectSkipped`，**不得抛异常**（运行时）；MOD 加载时必须整包拒绝（见 §7.2）。
7. `--data-dir` 必须可覆盖，且 WebView2 的 `data_directory` 随之隔离。
8. Join 时 `contentHash`、`protocolVersion` 或 `ruleset` 不符 → `Rejected`，并**结构化指明**差异条目。
9. 存档 = `seed` + 命令日志 + 内容清单（`id@version`）+ 包清单（`packId@version`）+ ruleset + 协议版本 + `contentHash`。
10. 单机与联机不得有两条代码路径。
11. 反应/选项只能通过 pending Prompt 表达；规则代码不得等待、不得注册回调、不得依赖定时器。
12. 主题与表现资源不参与 `contentHash`；更换主题不得影响结算、hash 或联机兼容性。
13. 规则代码不得依赖挂钟时间、时区、locale、文件系统、网络；`Math.random` 全局禁用。
14. 派生值（AC/攻击/豁免/速度/最大 HP 等）不写入权威 `GameState`；`DerivedSheet` 不参与状态哈希，必须能由状态与派生函数纯重建。

---

## 9. 目录与命名约定

```
Tactics-DND/
├─ src/                    # 前端
│  ├─ transport/ws.ts
│  ├─ state/useSession.ts  # 会话投影、事件队列、输入锁
│  ├─ sequencer/           # 事件 → 动画/日志
│  ├─ render/              # Phaser 场景与动画
│  └─ panels/              # React 面板
├─ shared/                 # ★ 契约与纯工具
│  ├─ protocol.ts
│  ├─ state.ts
│  ├─ ruleset.ts
│  ├─ hash.ts
│  └─ rng.ts
├─ engine/                 # sidecar
│  ├─ main.ts
│  ├─ core/                # 纯规则（apply/grid/combat/turn/opportunity/legal…）
│  ├─ effects/             # 计划中（DSL 解释器）
│  ├─ handlers/            # 计划中（具名处理器）
│  ├─ content/             # 用户主导设计（待定；现有测试可被覆盖）
│  └─ net/                 # hub.ts + ws-server.ts
├─ src-tauri/              # 外壳 + sidecar 生命周期
├─ packs/builtin/dnd_5e/   # 示例 resourcepack（见 docs/RESOURCE_PACK.md）
├─ packs/local/            # 开发期本地包（计划中）
├─ docs/                   # DATA/EFFECT/OBJECT/MAP/TRIGGER/GAME_LOOP/INDEX/RESOURCE_PACK
├─ data/srd/               # 计划中
├─ themes/<theme-id>/      # 计划中
├─ tests/{rules,net,mp,fixtures}/
├─ HANDOFF.md
├─ SETUP.md
├─ PROJECT_MAP.md
├─ CLAUDE.md
└─ package.json
```

- 类型/接口用 `PascalCase`；函数与变量 `camelCase`；事件 `kind` 用 `PascalCase` 字符串；内容 id 用 `namespace.snake_case`。
- 单文件目标 ≤ 300 行；规则函数必须无外部依赖。
- `shared/` 只允许纯逻辑；不得 import DOM 或 Node 内置模块。

---

## 10. 构建与运行

### 10.1 开发闭环（不依赖 Tauri）

| 命令 | 作用 |
|---|---|
| `npm run dev` | Vite 起 UI（默认 5173） |
| `npm run dev:engine` | `node --watch engine/main.ts --mode solo --port 0`，直接跑 TS（Node ≥22.18 原生类型擦除，不用 tsx） |
| `npm run typecheck` | UI 与 engine 两套 tsconfig 分别检查 |
| `npm run test` | Vitest |
| `npm run app` | **一键启动**：Tauri + Vite + 引擎 sidecar，打开可玩窗口 |

### 10.2 Tauri

| 命令 | 作用 |
|---|---|
| `npm run tauri dev` | 开发窗口；Rust 改动才重编 |
| `npm run tauri build` | 出包 `target/release/bundle/` |

- **开发态（已实现）**：Rust 在 `setup` 里 spawn `node engine/main.ts --mode solo --port 0 --headless --parent-stdin --data-dir …`，读取 stdout 的 `READY` 并通过 `engine_status` 命令把 WS 地址交给前端。`TACTICAL5E_SEED`（或 `--seed`）可固定种子。
- **数据目录（已实现）**：`--data-dir` 或 `%APPDATA%/com.tactical5e.dev`；同时设 `WEBVIEW2_USER_DATA_FOLDER`，引擎写入 `engine.json`。
- **生命周期（已实现）**：保留 `ChildStdin`；应用退出或崩溃 → stdin 关闭 → 引擎自行退出；`RunEvent::Exit` 再显式 kill。
- **发布态**：sidecar 单文件可执行程序，命名为 `engine-x86_64-pc-windows-msvc.exe` 放入 `src-tauri/binaries/`，配置 `bundle.externalBin`。SEA 打包仍未完成。
- **打包路线**：esbuild 打包 `engine/main.ts` 为单文件 → Node SEA 注入。`--build-sea` 需要 Node ≥25.5（本项目发布机建议 Node 26 LTS），且**构建机与目标运行时必须同版本**。SEA 仍属 Active development，若受阻，退路是 Bun compile 或随包附带 `node.exe` + 单文件 cjs。
- **cargo 目标目录**：建议 `CARGO_TARGET_DIR` 指到非系统盘，Tauri 编译产物可达数 GB。
- **首次** `tauri dev` 需编译数百个 crate；本机实测 1 分 20 秒，冷缓存可能更久。

### 10.3 CLI 参数（全部必须实现）

`--data-dir` `--mode solo|host|client` `--port`（0=自动）`--bind`（默认 127.0.0.1）`--connect` `--room-code` `--headless` `--ruleset 2014|2024` `--seed` `--parent-stdin`（Tauri 内部使用）

- 启动后 sidecar 首行 stdout 打印 `READY ws://127.0.0.1:<port>`。
- 双开联机测试示例：

```
start "" "Tactical5e.exe" --data-dir A:\prof-host   --mode host --port 0
start "" "Tactical5e.exe" --data-dir B:\prof-client --mode client --connect ws://127.0.0.1:<port>
```

### 10.4 WebView 配置要点

- CSP 必须允许 `connect-src 'self' ws://127.0.0.1:* ws://localhost:*`，否则本地 WS 连不上。
- 开发态 WebView2 的 `data_directory` 与 `--data-dir` 绑定，双开时两边数据完全隔离。

---

## 11. 测试策略

| 层 | 工具 | 要求 |
|---|---|---|
| 规则单测 | Vitest | 每个 `Effect.kind` 至少一条；每个 handler 至少一条 |
| 借机攻击/合法动作 | Vitest | 离开触及触发、接受/拒绝、反应消耗、移动中止、`legal` 投影 |
| 属性测试 | fast-check | 任意合法命令序列下 `0 ≤ hp ≤ maxHp`、快照可 JSON 往返 |
| 确定性测试 | Vitest | 同 seed + 同命令序列 → 同 hash；重复执行结果逐字节一致 |
| 回放测试 | golden replays | 改规则后旧 replay 必须仍产出同 hash；规则变更需显式更新金标并记 §15 |
| 契约测试 | zod + 往返 | 每条消息编码/解码往返一致；`Rejected.mismatches` 结构正确 |
| 架构测试 | 自定义 Vitest + ESLint | `engine/core` 不得 import `node:fs`/`node:net`/DOM；禁 `Math.random`/`Date.now`/`performance.now` |
| 联机逻辑 | `InMemoryTransport` 双引擎 | 零 socket，跑进 CI；双方 hash 必须一致 |
| 连通性 | 手工双 exe | 只验"能连上"，不自动化 |

**原则：逻辑联机用内存传输测，socket 只做一次人工冒烟。**

当前实现：16 个测试文件、87 条用例全绿；另有 `scripts/ui-play-smoke.mjs` 通过 WebView2 CDP 驱动真实 UI 完成"移动 → 结束回合 → 借机攻击 → 放弃"。

---

## 12. 当前进度与下一步

**已完成（2026-12-12）**：§12.1–8，§12.9 的借机攻击。

- 协议 v3：消息全集、GameState 快照、`pendingPrompt`、`legal` 动作投影、Command/Respond 联合日志
- 2024 规则内核：先攻、行动经济、8 向移动、攻击/暴击/自然 1、死亡、回合推进
- 借机攻击：移动落地前的 Prompt 队列、接受/放弃、反应消耗、移动者死亡中止移动
- 4 条金标回放（含 `opportunity-decline`）、87 条测试、双客户端 socket 冒烟
- 可玩 UI：12×12 棋盘、token/血条、可达/攻击高亮、事件动画队列、先攻/单位/日志面板、借机攻击弹窗
- Tauri 一键启动：Rust 自动拉起引擎、解析 `READY`、关闭即退出、`--data-dir` 与 WebView2 数据目录隔离

**下一步**：
- **包结构与逻辑格式已定稿**：严格 JSON + JSON AST + 显式覆盖；八类实体字段待设计。规范见 [docs/DATA_FORMAT.md](docs/DATA_FORMAT.md)
- **示例 resourcepack 已创建**：`packs/builtin/dnd_5e/` + `npm run validate:pack`；布局见 [docs/RESOURCE_PACK.md](docs/RESOURCE_PACK.md)。这是样例，不是正式 loader；Stage 0 以它为回归 fixture。
- **核心数据存储与逻辑由用户主导（即将开始）**：当前测试、金标与 `scenario.ts` 是临时实现，用户主导的改动可整体覆盖；覆盖时在 §15 记录范围与原因
- §12.9 剩余：护盾术、法术反制（依赖内容层定稿与施法命令）
- §12.10 主题包与粒子
- 本地双开联机实测（用户稍后自行验证）；Host 模式 UI 尚未按座位禁用输入，误操作会被 Hub 拒绝

**建议顺序（每步可独立验收）**

1. ✅ 环境就绪：Rust + MSVC + Tauri 脚手架 + 最小 Ping/Pong 闭环（见 `SETUP.md`）
2. ✅ `shared/protocol.ts` + zod schema + 信封/序号
3. ✅ `engine/core` 最小 `applyCommand`：移动 → 攻击 → 死亡；RNG + hash + 确定性测试
4. ✅ 金标回放 + 属性测试 + 架构测试
5. ✅ 内存双端 hash 一致性测试
6. ✅ `engine/net` WS Server + `Join/Welcome` + `Resync`
7. ✅ `src/` Phaser 棋盘 + 动画队列 + React 面板
8. ✅ Tauri 外壳 + sidecar 生命周期 + `--data-dir` 隔离（双开实测留给用户）
9. ⚠️ Prompt/Respond：借机攻击 ✅；护盾术、反制 ⏸（内容层定稿后）
10. ⏭ 主题包 + 粒子预设
11. （后续）LLM 内容生成、互联网联机

---

## 13. 禁止事项（反模式）

- ❌ 让 LLM 或 MOD 生成**可执行代码**；数据里不出现函数体、表达式字符串、eval。
- ❌ 在 UI 里写规则或改状态。
- ❌ `preview` / `simulate` 另写一套公式。
- ❌ 用增量 patch 替代快照（必须返回完整 `snapshot`）。
- ❌ 硬编码端口或路径。
- ❌ 前后端各维护一份内容数据。
- ❌ 引入未在 §2 记录的重型依赖（Unity/Electron/游戏服务器框架）。
- ❌ 为"以后可能要"提前抽象多层接口（当前每个接口只允许一个实现）。
- ❌ 规则层使用 `Math.random`、挂钟时间、locale、Map/Set 遍历顺序。
- ❌ 让主题/表现资源进入内容哈希或握手校验。

---

## 14. 术语

| 术语 | 含义 |
|---|---|
| Command | 玩家意图（前端唯一能发的东西） |
| Event | 引擎结算后的事实描述，驱动动画；嵌在 Result 内 |
| Snapshot | 权威完整状态 |
| Prompt | 引擎发出的待决提示（需要某座位选择） |
| Respond | 对 Prompt 的回答，作为命令流的一部分 |
| hash | 状态哈希，用于一致性校验 |
| contentHash | 生效内容 `id@version` 的哈希，用于握手；不含主题 |
| Effect DSL | 声明式效果原语 + 条件 AST + 具名 handler 引用 |
| handler | 用内置代码实现的具名效果，数据只引用 id |
| sidecar | 随主程序启动的独立引擎进程 |
| seat | 一个玩家席位 |
| ruleset | `2014` 或 `2024`，决定规则变体与内容过滤 |

---

## 15. 决策变更记录

| 日期 | 变更 | 理由 | 影响范围 |
|---|---|---|---|
| 2026-12-12 | D2：Phaser 3 → **Phaser 4.3** | v4 于 2026-04 稳定；新项目无遗留；标准对象迁移成本低 | 渲染层；AI 生成的 v3 代码需核对 API 差异 |
| 2026-12-12 | D10：内容改两层，主题独立且不进 contentHash | 原文档 §4 与 D10 矛盾；主题进哈希会导致联机必须统一皮肤 | 内容层、握手、联机 |
| 2026-12-12 | 新增 D11：Prompt/Respond 机制 | 原"Command→Result"一次性模型无法表达反应/反制 | 契约、快照、引擎、UI |
| 2026-12-12 | 新增 D12：具名 handler 注册表 | 纯声明式 DSL 会被 5E 例外撑成编程语言 | 效果层、内容校验 |
| 2026-12-12 | 契约扩为完整消息集；`Rejected.detail` 改结构化 `mismatches` | 原文档只定义握手，且"指明差异"与 string 字段矛盾 | `shared/protocol.ts` |
| 2026-12-12 | 内容加 `ruleset` 双版本；对角线规则参数化 | 规则版本暂不定，但数据层要能容纳 | 内容 schema、注册表、哈希 |
| 2026-12-12 | 明确 MVP 全信息、存档版本字段、模拟策略、sidecar 生命周期 | 补齐开工所需的边界 | 规则、存档、测试、Shell |
| 2026-12-12 | 协议升至 v2：完整稳态消息集、GameState 快照、结构化 Rejected、ruleset 校验 | §12.2 实现；v1 骨架不再兼容 | `shared/protocol.ts`、UI 传输、测试 |
| 2026-12-12 | 规则内核落地：2024 先攻、行动经济、8 向移动、攻击/暴击/死亡、回合推进 | §12.3–4 | `engine/core`、金标回放 |
| 2026-12-12 | 新增 `GameHub` + WebSocket 服务器 + 双客户端冒烟 | §12.5–6 | `engine/net`、`engine/main.ts`、`scripts/` |
| 2026-12-12 | 协议 v3、状态 schemaVersion 2：`pendingPrompt`、`legal`、Command/Respond 日志 | 借机攻击需要在移动中途询问玩家；UI 不得自行推导合法动作 | `shared/state.ts`、`shared/protocol.ts`、Hub、测试、金标 |
| 2026-12-12 | 借机攻击实现（Prompt/Respond） | §12.9 选定的本轮范围；护盾/反制按用户决定推迟 | `engine/core/opportunity.ts`、`apply.ts`、`legal.ts` |
| 2026-12-12 | 可玩 UI + Tauri sidecar 一键启动 | §12.7–8；目标是 `npm run app` 直接开玩 | `src/`、`src-tauri/src/lib.rs`、`engine/main.ts` |
| 2026-12-12 | 文档纪律：文件新增/删除/职责变化必须同步 `PROJECT_MAP.md`；核心数据存储与逻辑转由用户主导，现有测试/金标标记为可覆盖 | 用户将自行制定数据与逻辑，避免旧测试被误当作契约 | `CLAUDE.md`、`PROJECT_MAP.md`、`HANDOFF.md` |
| 2026-12-12 | 内容格式定稿：严格 JSON、JSON AST、八类实体、显式 `overrides`、folder/zip 导入；D10 同步改为显式覆盖 | 先定格式再实现加载器；默认包与外部附加包需要可校验、可复现 | 新增 `DATA_FORMAT.md`；HANDOFF §7 精简为架构约束；D10 覆盖策略变更 |
| 2026-12-12 | 删除规范中的实体属性字段与示例（unit/character/item/spell/condition/map 内部属性） | 用户尚未准备设计角色等内容的属性格式；只保留包结构、信封、ID、AST 机制 | `DATA_FORMAT.md`、HANDOFF §7、PROJECT_MAP、CLAUDE |
| 2026-12-12 | 生物属性分层落地：`GameObjectCore → EntityCore → CharacterCore`（物件预留）；状态 schemaVersion 3；协议 v4 附 `DerivedSheet`；新增 derive/views；金标重生 | 用户确定以三级 class 注册运行时生物属性；「存构成、按需派生」；玩家控制与角色表解耦 | `shared/state.ts`、`shared/protocol.ts`、`engine/core/{derive,views,scenario,combat,apply,opportunity,turn,grid,legal,identity}.ts`、`engine/net/hub.ts`、UI 面板、测试、金标、文档 |
| 2026-12-12 | 新增 `OBJECT_FORMAT.md`：物品 traits + modifiers + effects 三层；定义武器/护甲/盾牌/效果/持续时间；放置物件与镶嵌推迟 | 物品属性需要与触发行为分开；宝石本轮仅价值物；门/墙/宝箱留给地图格式 | 新增 `OBJECT_FORMAT.md`；`DATA_FORMAT.md`、`PROJECT_MAP.md`、`CLAUDE.md` 交叉引用；**未改代码/版本** |
| 2026-12-12 | 新增 `TRIGGER_PROBE.md`：Trigger 树（AND/OR 自由组合）、条件语法、Probe（query/computed/accumulator）、事件调用接口、事件载荷缺口 | Effect 触发需要可组合逻辑与跨事件观察；Probe 只读、内置 + 受限声明式；本轮只写文档 | 新增 `TRIGGER_PROBE.md`；`DATA_FORMAT.md` §7.4、`OBJECT_FORMAT.md` §10.2、`PROJECT_MAP.md`、`CLAUDE.md` 交叉引用；**未改代码/版本** |
| 2026-12-12 | 三个数据格式文档移入 `docs/`：`docs/DATA_FORMAT.md`、`docs/OBJECT_FORMAT.md`、`docs/TRIGGER_PROBE.md` | 便于查阅；根目录保留项目入口与导航文档 | `CLAUDE.md`、`PROJECT_MAP.md`、`HANDOFF.md` 链接更新；文档内部相对链接加 `../`；**未改代码/版本** |
| 2026-12-13 | 新增 `docs/MAP_FORMAT.md`：垂直分层地图、JSON+RLE tile、边墙+门、`object` 内容 kind、触发器/出生点、portal 跨层寻路；`Position.z`/`MapState` 为计划 | 地图字段此前待定；确定层=垂直楼层、JSON+RLE、边墙+阻挡地面、object 独立 kind、portals | 新增 `docs/MAP_FORMAT.md`；DATA_FORMAT/OBJECT_FORMAT/TRIGGER_PROBE/PROJECT_MAP/CLAUDE 交叉引用；**未改代码/版本** |
| 2026-12-13 | 更新 `docs/MAP_FORMAT.md`：共享嵌套 Backpack、矩形/圆形区域触发器（单点=1×1）、层高/`wallTypes` 墙高、混合 JSON + 可选 `.tiles` 二进制网格 | 容器内容物与 entity 共用结构；区域触发器需要形状；跨层几何需要层高/墙高；大图需要可选二进制 | `docs/MAP_FORMAT.md`、`docs/DATA_FORMAT.md`（`.tiles` 白名单）、`docs/OBJECT_FORMAT.md`、`docs/TRIGGER_PROBE.md`、`PROJECT_MAP.md`、`CLAUDE.md`；**未改代码/版本** |
| 2026-12-13 | 更新 `docs/OBJECT_FORMAT.md` §10.4：Effect `area` 目标（POI；point/sphere/cube/cone；cone 任意角度轴线 1° 步长 + 可调散射角；`$area`/`forEach`；持久区域 `EffectInstance.area`） | 区域此前只有枚举；需要 5E 的 POI/球/立方/锥与确定性网格判定；锥体改为欧氏距离 + 夹角约束 | `docs/OBJECT_FORMAT.md`、`docs/DATA_FORMAT.md`、`docs/TRIGGER_PROBE.md`、`docs/MAP_FORMAT.md`、`PROJECT_MAP.md`、`CLAUDE.md`；**未改代码/版本** |
| 2026-12-13 | 新增 `docs/GAME_LOOP.md`：投先攻→轮/回合循环、计数行动经济、完整核心动作、Extra Attack/Action Surge/Haste、反应/Readied/通用 Prompt、`viewFor` 边界、命令/事件/快照同步表、UI 渐进展示 | 现有循环只有 Move/Attack/EndTurn 与借机攻击；需要完整 5E 流程与跨端数据契约 | `docs/GAME_LOOP.md`；`PROJECT_MAP.md`、`CLAUDE.md` 索引/状态；`DATA_FORMAT.md`/`OBJECT_FORMAT.md`/`TRIGGER_PROBE.md`/`MAP_FORMAT.md` 交叉链接；**未改代码/版本** |
| 2026-12-13 | 拆分 `docs/EFFECT_FORMAT.md`（Effect 从 `OBJECT_FORMAT.md` §10 移出）并新增 `docs/INDEX.md`（文档索引、Stage 0 DATA_FORMAT → Probe → Effect → Object → Map、物品兼容契约、阶段门禁）；`OBJECT_FORMAT.md` 只保留物品与 effects 挂载 | Effect 需要独立于物品的宿主语义；工程落地需要单一入口、依赖顺序与“物品/物件/地图共用 Effect/Backpack”的兼容约束 | `docs/EFFECT_FORMAT.md`、`docs/INDEX.md`、`docs/OBJECT_FORMAT.md`、`docs/DATA_FORMAT.md`、`docs/TRIGGER_PROBE.md`、`docs/MAP_FORMAT.md`、`docs/GAME_LOOP.md`、`PROJECT_MAP.md`、`CLAUDE.md`、`README.md`；历史 §15 中的 `OBJECT_FORMAT §10` 引用现由 EFFECT_FORMAT 承载；**未改代码/版本** |
| 2026-12-13 | 新增 `docs/RESOURCE_PACK.md` 与示例 resourcepack `packs/builtin/dnd_5e/`（2 units / 2 characters / 12 items / 2 objects / 3 effects / 1 map + 15 SVG 资产）；新增 `scripts/validate-pack.mjs` + `npm run validate:pack` | 用户确定所有外部内容以 resourcepack 形式加入；需要可执行的目录/资产/引用示例，为 Stage 0 loader 提供回归 fixture | 新增 `docs/RESOURCE_PACK.md`、`packs/builtin/dnd_5e/`、`scripts/validate-pack.mjs`；`docs/DATA_FORMAT.md`、`docs/INDEX.md`、`docs/OBJECT_FORMAT.md`、`docs/EFFECT_FORMAT.md`、`docs/MAP_FORMAT.md`、`docs/TRIGGER_PROBE.md`、`PROJECT_MAP.md`、`CLAUDE.md`、`README.md`、`package.json`；样例 unit/character 字段为 provisional；**未改运行时/协议/版本/金标** |

---

## 16. 内容来源与授权

| 来源 | 用途 | 授权 |
|---|---|---|
| SRD 5.2.1（2024 规则） | 规则文本与数据依据 | CC-BY-4.0，需署名 WotC |
| SRD 5.1（2014 规则） | 旧版规则数据 | CC-BY-4.0，需署名 WotC |
| Open5e API（`srd-2024` / `srd-2014`） | 结构化怪物/法术数据源 | CC-BY-4.0，使用前核对字段与标注 |
| Kenney 等 CC0 素材、OFL 字体 | 地砖、图标、字体 | 按各自许可，保留声明 |

- CC-BY 只授权**文本**，不授权 "Dungeons & Dragons" 商标；产品名、图标、宣传应明确"非官方"，关于页附署名。
- 不收录 SRD 之外的产品内容（如被保留的 IP 怪物）；MOD 由用户自行承担内容责任。

---

**给接手 AI 的一句话**：这个项目的全部复杂度在**规则的可复现性**上，不在画面上。改动前先问自己五件事——它会不会让同一命令产生不同结果？会不会让前端有机会改状态？会不会破坏 `shared/protocol.ts` 的唯一性？会不会让等待/回调/时间进入规则层？会不会让主题影响结算？全部通过，再动手。
