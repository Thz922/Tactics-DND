# REPLAY_FORMAT.md — 回放文件

本文件定义引擎侧回放 `ReplayFile`（`godot/scripts/Models/ViewModelModels.cs` 与 `godot/engine/TacticsDND.Engine/GameHub.cs`）。`formatVersion = 5`，严格对象校验。`events = initial.events + steps.flatMap(step.events)`。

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
| `formatVersion` | 整数 `5` | 回放格式版本（快照含 `fog`、`map.areas`、条件实例；状态 schemaVersion 12） |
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
| `rulesVersion` | 非负整数 | 规则版本（未发布阶段为 `0`） |
| `scenarioVersion` | 正整数 | 场景版本 |

## steps 与 entry

`ReplayStep`：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `index` | 非负整数 | 步骤序号 |
| `commandId` | 非空字符串 | 对应命令/响应 id |
| `seatId` | 非空字符串 | 提交座位；主机 AI 提交为 `ai` |
| `entry` | CommandLogEntry | 命令或响应记录 |
| `events` | GameEvent[] | 该步骤产生的完整事件序列 |
| `snapshotHash` | 非空字符串 | 结算后状态哈希 |

`CommandLogEntry`（命令/事件形状见 [GAME_LOOP.md](../backend_logic/GAME_LOOP.md)，如 `Attack.target` 点、`CastSpell.aims` 点、`AttackAimed`、`SpellCast.aims`）：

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
| 协议版本 | `PROTOCOL_VERSION` 当前 `25`；`GetReplay`/`Replay` 自 v10 引入 | 消息版本 |
| 迷雾载荷 | Welcome/Result/Snapshot 带 `fog: FogView`；Result 带 `fogEvents: GameEvent[]`；回放保持完整全信息事件 | 参见 [GAME_LOOP.md](../backend_logic/GAME_LOOP.md) |
| 导出命令 | Godot `ReplayStore`（`godot/scripts/Content/ReplayStore.cs`） | 保存回放 JSON |
| 文件名 | 仅保留 `[A-Za-z0-9._-]`，自动补 `.json`；保存到 `<data-dir>/exports/replays/` | 导出路径 |
| 校验 | `TacticsDND.Conformance`（`replay/replay.json`、协议 GetReplay）与 `--phase4-smoke` | 一致性验证 |
