# REPLAY_FORMAT.md — 回放文件

本文件定义引擎侧回放 `ReplayFile`（`shared/replay.ts`）。`formatVersion = 1`，严格对象校验。`events = initial.events + steps.flatMap(step.events)`。

结构概览：

```text
ReplayFile
├─ formatVersion, meta
├─ initial { snapshot, events[] }
├─ steps[] { index, commandId, seatId, entry, events[], snapshotHash }
├─ finalSnapshot
└─ events[]
```

## 根字段

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `formatVersion` | 整数 `1` | 回放格式版本 |
| `meta` | ReplayMeta | 对局元数据 |
| `initial` | `{ snapshot: GameState, events: GameEvent[] }` | 遭遇初始快照与初始事件 |
| `steps` | ReplayStep[] | 每个 accepted 步骤的记录 |
| `finalSnapshot` | GameState | 读取回放时的当前快照 |
| `events` | GameEvent[] | 全部事件扁平汇总 |

## meta

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `seed` | 整数 | 随机种子 |
| `ruleset` | `"2014" \| "2024"` | 规则集 |
| `campaignId` | 非空字符串 | 战役内容 id |
| `roomCode` | 非空字符串 | 房间码 |
| `contentHash` | 非空字符串 | 内容哈希 |
| `rulesVersion` | 正整数 | 规则版本 |
| `scenarioVersion` | 正整数 | 场景版本 |

## steps 与 entry

`ReplayStep`：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `index` | 非负整数 | 步骤序号 |
| `commandId` | 非空字符串 | 对应命令/响应 id |
| `seatId` | 非空字符串 | 提交座位 |
| `entry` | CommandLogEntry | 命令或响应记录 |
| `events` | GameEvent[] | 该步骤产生的完整事件序列 |
| `snapshotHash` | 非空字符串 | 结算后状态哈希 |

`CommandLogEntry`：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `kind: "Command"` | `{ commandId, seatId, command: Command }` | 已接受的命令 |
| `kind: "Respond"` | `{ promptId, optionId, seatId }` | 已接受的 Prompt 响应 |

只有 accepted 的 `Command`/`Respond` 进入 `steps`；被拒绝命令、幂等重放、`Resync`、握手与心跳不记录。

## 协议、导出与校验

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `GetReplay` | 客户端 → 服务端，`payload: {}`；需已 Join | 请求完整回放 |
| `Replay` | 服务端 → 请求者，`payload: { replay: ReplayFile }` | 返回回放；不广播 |
| 协议版本 | `PROTOCOL_VERSION` 当前 `19`；`GetReplay`/`Replay` 自 v10 引入 | 消息版本 |
| 导出命令 | Tauri `save_replay(fileName, contents)` | 保存回放 JSON |
| 文件名 | 仅保留 `[A-Za-z0-9._-]`，自动补 `.json`；保存到 `<data-dir>/exports/replays/` | 导出路径 |
| 浏览器回退 | 无 Tauri 时 Blob 下载 | 开发模式导出 |
| 校验 | `npm run smoke:replay` 验证 schema、初始事件、步骤、扁平事件、最终快照 hash 与 `Replay` 消息 | 冒烟验证 |
