# GAME_LOOP.md — 战斗循环与同步契约

本文件定义通用战斗循环的阶段、命令/合法动作/Prompt/事件与同步字段。事件完整 zod schema 见 `shared/state.ts`；法术命令细节见 [SPELL_FORMAT.md](../data_format/SPELL_FORMAT.md)；Effect/Trigger 见 [EFFECT_FORMAT.md](EFFECT_FORMAT.md) 与 [TRIGGER_PROBE.md](TRIGGER_PROBE.md)。战斗状态 `schemaVersion = 8`。

结构概览：

```text
EncounterStarted → InitiativeRolled → RoundStarted → TurnStarted
  → Command / Respond 循环（pending 存在时仅 Respond）
  → TurnEnded → [RoundEnded → RoundStarted] → 下一 TurnStarted
  → EncounterEnded（phase = ended, outcome）
```

## 阶段与状态

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `phase` | `initiative \| turn \| ended` | 战斗阶段 |
| `outcome` | `victory \| defeat \| retreat \| null` | 结束结果 |
| `round` | 正整数 | 当前轮数 |
| `order` | unit id 数组 | 先攻顺序 |
| `activeIndex` | 非负整数 | 当前行动者在 `order` 的索引 |
| `pending` | PendingFrame[] | 待响应队列；存在时仅接受对应 `Respond` |
| `promptSeq` / `probeSeq` / `effectSeq` | 非负整数 | 提示/Probe/效果实例 id 计数 |
| `probes` | ProbeRuntime[] | Probe 运行时状态 |
| `map` | `{ id, version, layerZ, objects }` | 地图引用与动态物件 |
| `units` | UnitState[]（Entity/Character/WorldObject） | 世界实例 |
| `rng` / `seed` | RngState / 整数 | 确定性随机源 |
| `ruleset` | `"2014" \| "2024"` | 规则集 |

阶段语义：`initiative` 为建立顺序；`turn` 且 `pending` 为空时接受普通 `Command`；`pending` 非空时只接受对应 prompt 的 `Respond`；`ended` 拒绝其余命令。

## 行动经济

`CreatureCore.economy`：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `action` | 布尔 | 本回合动作是否可用 |
| `bonusAction` | 布尔 | 本回合附赠动作是否可用 |
| `reaction` | 布尔 | 本回合反应是否可用 |
| `movementFt` | 非负整数 | 剩余移动力（尺） |
| `spellSlotUsed` | 布尔 | 2024 规则本回合是否已消耗法术位 |

回合开始重置为可用/满移动力；结束回合未用资源不保留。移动消耗按路径 `costFt`；法术/攻击/借机攻击按各自规则消耗动作或反应。

## 命令

`Command` 联合（全部带 `kind` 与 `unitId`；`unitId` 必须等于当前 active actor 且 `status = "active"`）：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `Move` | `{ kind:"Move", unitId, to: { x, y } }` | 按剩余移动力寻路移动；可触发借机攻击 |
| `Attack` | `{ kind:"Attack", unitId, targetId, actionId? }` | 使用武器/攻击动作；`actionId` 缺省回退默认武器动作 |
| `CastSpell` | `{ kind:"CastSpell", unitId, spellId, slotLevel?, slotPoolId?, sourceId?, targets?, areaAim? }` | 施法；字段见 [SPELL_FORMAT.md](../data_format/SPELL_FORMAT.md) |
| `EndTurn` | `{ kind:"EndTurn", unitId }` | 结束当前回合 |

`Respond` 为独立协议消息，不是 `Command`：`{ promptId, optionId, seatId }`，解析当前 `pending` 的首个 Prompt。

拒绝顺序：信封/版本/座位 → `pending` 门禁（`PENDING_PROMPT`）→ active actor（`NOT_ACTIVE`）→ 动作/环位/资源 → 目标/路径/区域 → 条件/限制 → 未知命令/动作。校验失败不改状态、不取 RNG、不产生 accepted 事件；`commandId` 幂等。

## 合法动作与投影

`LegalActions`（引擎只读投影，UI 不得自行推导）：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `actorId` | unit id 或 `null` | 当前行动者 |
| `moveCells` | `Position[]` | 可达移动格 |
| `attackTargets` | unit id[] | 默认武器合法目标快捷字段 |
| `attackOptions` | `AttackOption[]` | 攻击动作选项：`id`/`name`/`kind`/`attack`/`uses`、`available`、`disabledReason`、`rangeCells`、`targets` |
| `spellOptions` | `SpellOption[]` | 法术选项（按法术×来源，含 `slotOptions`、`rangeCells`、`targets`、`areaOrigins`、`areaCandidates` 等） |
| `canEndTurn` | 布尔 | 是否允许结束回合 |

`AttackOption`/`SpellOption` 字段详见 `shared/state.ts` 与 [SPELL_FORMAT.md](../data_format/SPELL_FORMAT.md)；非法/不可用选项可带 `available: false` 与 `disabledReason`。

## Prompt 与挂起解析

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `Prompt` | `{ id, kind:"OpportunityAttack", seat, reactorId, targetId, options: ["accept"\|"decline"] }` | 等待指定座位响应 |
| `PendingFrame` | `{ id, kind, prompt, resume: Record<string, unknown> }` | 挂起帧：Prompt + 规则集恢复数据 |
| `respond` 流程 | 校验 `promptId`/座位；`accept` 消耗 reaction 并执行挂起动作；`decline` 不消耗 | 恢复原命令结算 |
| 借机攻击触发 | 移动路径离开敌对近战触及 | 打开 `OpportunityAttack` Prompt |
| 借机攻击恢复 | 队列逐帧结算；移动者死亡/失能则中止移动 | 队列完成后落地移动 |
| 拒绝路由 | 仅 `prompt.seat` 可响应，其他座位 `NOT_YOUR_PROMPT` | 控制响应权限 |

## 事件

`GameEvent` 联合（`shared/state.ts`）：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `EncounterStarted` | 无额外字段 | 遭遇开始 |
| `InitiativeRolled` | `{ rolls: [{ unitId, d20, modifier, total }] }` | 先攻投掷结果 |
| `TurnStarted` | `{ unitId, round }` | 回合开始 |
| `TurnEnded` | `{ unitId }` | 回合结束 |
| `RoundStarted` / `RoundEnded` | `{ round }` | 轮开始/结束 |
| `EncounterEnded` | `{ outcome }` | 遭遇结束 |
| `Moved` | `{ unitId, from, path, costFt, distanceFt }` | 移动完成；`distanceFt` 为路径实际尺数（不受困难地形加倍影响） |
| `AttackRolled` | `{ attackerId, targetId, d20, total, ac, hit, critical }` | 武器攻击检定 |
| `DamageDealt` | `{ sourceId, targetId, amount, hpAfter, critical, damageType }` | 伤害结果，`damageType` 必填 |
| `HealingDone` | `{ sourceId, targetId, amount, hpAfter }` | 治疗结果 |
| `UnitDied` | `{ unitId }` | 单位倒下 |
| `ProbeSkipped` | `{ probeId, definitionId, reason }` | Probe 求值跳过 |
| `EffectSkipped` | `{ effectId, ownerId, reason }` | Effect 执行跳过 |
| `EffectTriggered` | `{ effectId, effectName, ownerId, sourceId, targetId }` | Effect 实际生效前发出 |
| `SpellCast` | `{ casterId, spellId, spellName, baseLevel, slotLevel, slotPoolId, sourceId, targets, area, areaOrigin, areaCells }` | 施法提交与区域几何 |
| `SpellAttackRolled` | `{ casterId, spellId, targetId, d20, total, ac, hit, critical }` | 法术攻击检定 |
| `SavingThrowRolled` | `{ casterId, spellId, targetId, ability, d20, total, dc, success }` | 法术豁免检定 |

## 回合推进与确定性

- 回合流程：`TurnStarted` → 命令/响应 → `TurnEnded`；若先攻顺序回绕则 `RoundEnded` → `RoundStarted`（`round + 1`）→ 下一 `TurnStarted`；无人存活/剧本结束发 `EncounterEnded`。
- 死亡/失能单位在回合推进时跳过，`order` 保留用于展示；不得让 `activeIndex` 指向无法行动的单位造成死锁。
- `legal` 与 `applyCommand` 使用同一套目标/射程/敌对/阻挡判断；不得出现 UI 可点而引擎拒绝的合法项。
- 事件不进入状态哈希；`GameState`、`GameState.probes` 等权威状态进入哈希；相同 seed + 命令序列产生相同事件与状态哈希。
- `Respond`、移动与借机攻击按固定先攻/排序顺序逐个结算；挂起帧的 `resume` 由规则集解释并保持可 JSON 序列化。
- 快照为全信息视图；`viewFor` 不改变权威状态。
