# GAME_LOOP.md — 战斗循环与同步契约

本文件定义通用战斗循环的阶段、命令/合法动作/Prompt/事件与同步字段。事件完整契约见 `godot/scripts/Models/StateModels.cs` 与 `godot/engine/TacticsDND.Core/`；法术命令细节见 [SPELL_FORMAT.md](../data_format/SPELL_FORMAT.md)；Effect/Trigger 见 [EFFECT_FORMAT.md](EFFECT_FORMAT.md) 与 [TRIGGER_PROBE.md](TRIGGER_PROBE.md)。战斗状态 `schemaVersion = 13`。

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
| `promptSeq` / `probeSeq` / `effectSeq` / `conditionSeq` / `areaSeq` | 非负整数 | 提示/Probe/效果/状态/区域云实例 id 计数 |
| `map.areas` | AreaEffectState[] | 动态区域效果云实例（id、areaId、来源、连续原点、cells、tags、时限） |
| `units[].conditions` | ConditionInstance[] | 单位状态：id、conditionId、sourceId、level、modifiers、duration |
| `probes` | ProbeRuntime[] | Probe 运行时状态 |
| `map` | `{ id, version, objects }` | 地图引用与动态物件（物件带 z；Position 为 `{x,y,z}`；物件可带运行期 `backpack`） |
| `units` | UnitState[]（Entity/Character/WorldObject） | 世界实例；角色/带背包定义单位可带运行期 `backpack`（容量、条目数量/`usesRemaining`/`durability`/`maxDurability`、嵌套容器） |
| `rng` / `seed` | RngState / 整数 | 确定性随机源 |
| `ruleset` | `"2014" \| "2024"` | 规则集 |
| `fog` | FogMemory | 共享队伍迷雾记忆：最新视野帧、已探索格、最后目击单位/物件、先攻揭示；随状态进入哈希 |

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

## 瞄准结果（AimResult）

武器攻击与法术按固定管线结算：**目标点确定 → 路径碰撞判断 → 落点更正 → 影响范围计算 → 效果结算**；命令接受小数连续请求点，UI 仍以格心请求并显示连续落点/区域。`legal` 预览与命令结算使用同一解析器。命中判定取连续 `impact` 空间内的存活生物（优先 `blockedBy.unitId`；否则按半开整格空间；武器排除攻击者自身，法术允许自身；不区分敌我，允许误伤）；活动生物按整格实体阻挡射线/弧线。请求落点/区域原点所在层格须有地面 tile（存在且 `opaque !== false`）或有任意单位；空洞且无单位的位置不可选择、不进入 `legal`，命令以 `OUT_OF_RANGE` 拒绝。

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `method` | `melee \| ranged \| thrown \| ray \| path \| simultaneous` | 轨迹解析方式：武器近战/远程/投掷，法术传播方式 |
| `requested` / `impact` | `AimPoint { x, y, z }`（x/y/z 可小数） | x/y 以格为单位（整数=格中心，±0.5=格边）；z 为连续层号（整数对齐层号，小数按层 `elevationFt` 插值/顶层高度延伸） |
| `parameters` | `{ arcHeightRatio, path: { style, curveTension, sampleStepFt } }` | 轨迹参数（默认/覆盖自武器 `weapon.parameters` 或法术 `propagation.parameters`） |
| `collision` | `{ point: AimPoint, blocker: AimBlocker } \| null` | 路径碰撞阶段首次撞击点/阻挡者；直线/弧线 `impact` 即该精确接触点 |
| `requested` | `{ x, y, z }` | 玩家选择的理想请求落点格 |
| `impact` | `{ x, y, z }` | 修正后的最终落点格；边界阻挡取来源侧最后一格，格阻挡取阻挡格 |
| `impactEdge` | `{ axis: "horizontal"\|"vertical", x, y } \| null` | 边阻挡时的边坐标（物理边：horizontal 在 `y=yEdge-0.5`，vertical 在 `x=xEdge-0.5`） |
| `blockedBy` | `{ kind: "wall"\|"terrain"\|"object"\|"unit"\|"boundary"\|"path", cell, edge, unitId?, point? } \| null` | 首次阻挡来源；`unit` 记录阻挡单位 id，`point` 为精确撞击点 |
| `trajectory` | `AimPoint[]` | 连续轨迹采样点（来源→impact）；直线为来源/落点，弧线按弧高采样，寻路/曲线为平滑采样；`simultaneous` 为空数组 |
| `AimOption` | `AimResult & { targetIds: string[] }` | `legal` 预览项（UI 仍以格心请求点枚举）；`targetIds` 为连续 `impact` 空间内可命中的存活生物（法术可含自身） |
| 可落点判定 | 同层格 `tile` 存在且 `opaque !== false`，或该格有任意单位 | 空洞（`opaque:false`/无 tile）且无单位的位置不可作为请求落点/区域原点；连续请求按归属格判定 |

各方式规则：

| 方式 | 理想范围 | 轨迹/可达性与修正 |
|---|---|---|
| `melee` / `ranged` | 3D Chebyshev `rangeFt`（连续坐标；武器排除来源格） | 来源→请求点 3D 直线；撞到墙/阻挡地形/关闭物件/边界/活动单位（整格方形×层带，含友方，不含射手；死亡不挡）时在接触点生成 `impact`（不吸附格心/边中点） |
| `thrown` | 3D Chebyshev 投掷 normal 射程 | 3D 抛物线 `alt(t)=lerp(源高程,目标高程,t)+4*peak*t*(1-t)`，`peak=水平距离(尺)*arcHeightRatio`（默认 0.4）；沿弧连续追踪首个障碍/单位，精确交点即 `impact` |
| `ray`（法术） | 3D Chebyshev `rangeFt`（忽略 LOS 预过滤） | 同直线连续追踪，使用 `ignoreWallsBelowFt`；首个障碍/单位接触点即 `impact` |
| `path`（法术） | 3D Chebyshev `rangeFt` | 格拓扑寻路为骨架 + 连续 shortcut/曲线（`parameters.path.style='line'|'curve'`、`curveTension`、`sampleStepFt`），其他活动单位格为障碍（起点/终点目标单位格除外），预算按连续路径长度（`ceil(rangeFt/tileFt)*tileFt`）；可达则 `impact=requested`；不可达/超预算时在可达连续区域取离目标最近落点（可能为小数，3D Euclidean 最小，再成本/z/y/x），`blockedBy.kind="path"` |
| `simultaneous`（法术） | 现有 xyz L2 距离（连续） | 立刻生效，不追踪障碍；`impact = requested`，`trajectory=[]` |

## 战争迷雾与观察视图

迷雾记忆由规则集提交后钩子按权威状态计算；视图与事件投影下发给客户端，客户端不自行计算规则。`RULESETS.md` 记录采样与感官常量。

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `FogMemory` | `{ visibleCells, visibleUnitIds, visibleObjectIds, explored, lastSeenUnits, lastSeenObjects, revealedInitiative }` | 规范化排序、确定性、进哈希；隐藏期间不更新最后目击信息 |
| `FogCellObservation` | `{ x, y, z, coverage: 0..1 }` | 最新视野帧中覆盖率大于 0 的格 |
| `FogUnitProfile` | `{ unitId, name, faction, tier, size, contentId, status, position, equipment: [{ slot, name }] }` | 公开外观；不含 HP、属性、AC、效果、武器/法术数值 |
| `FogObjectSnapshot` | `{ id, objectId, contentVersion, x, y, z, edge, status, open, locked }` | 动态物件的当前或最后目击状态 |
| `FogView.objectBackpacks` | `{ objectId, entries: [{ itemId, name, description, category, icon, quantity, depth, usesRemaining?, durability?, maxDurability?, broken }] }[]` | 地图物件运行期背包只读投影（按物件实例 id 查找，供地块检查器展示） |
| `FogCellView` | `{ x, y, z, state: "unseen"\|"remembered"\|"visible", coverage }` | 客户端迷雾格状态；仅 `visible` 的 coverage 可大于 0 |
| `FogUnitView` | `{ unitId, knowledge: "visible"\|"remembered", profile }` | 实时可见单位或最后目击幽灵；隐藏且从未目击的单位不出现 |
| `FogView` | `{ cells, units, objects, knownInitiative, revealedInitiative }` | 引擎投影；`knownInitiative` 为队伍单位 + 已揭示敌人 |
| 视野并集 | 所有存活 `party` 生物 | 队伍单位自身格恒可见；多观察者取并集 |
| 格点覆盖 | 中心眼点 → 目标格 5 个地面采样点 | 未被挡比例即 coverage；目标格内阻挡地形/物件算该格已看见 |
| 单位暴露 | 观察者 5 个眼点 → 目标身体 3×3×3 采样点 | 任一条三维射线无遮挡且在有效视距内即 `visible`；不依赖格点 coverage |
| 光照与视距 | 目标采样点所在格 `lighting` | `bright`/`dim` 不限距；`dark` 限 `max(senses[].rangeFt)`（无感官仅自身格）；3D Euclidean 英尺 |
| 阻挡 | 墙、阻挡视线地形、关闭物件、边界 | 与瞄准共用三维追踪与阻挡判定；生物不挡视线 |
| 记忆 | 成功提交后（含开局）更新 | 可见时覆盖最后目击；离开视野保留幽灵/记忆；动态物件隐藏期间保持旧状态 |
| 先攻揭示 | 非队伍单位回合行动且当时位于实时视野 | Move 路径/行动前后位置或可见行动命中实时视野即记入 `revealedInitiative`，永久保留；隐藏行动不揭示 |
| `fogEvents` | `GameEvent[]` | Result 附带的观察者事件投影：隐藏单位行为移除；可见来源指向隐藏目标时去除目标、修正落点、轨迹、阻挡、骰值与伤害，并置 `AttackAimed.resultHidden=true` |
| 协议载荷 | `Welcome`/`Snapshot` 带 `fog`，`Result` 带 `fog` 与 `fogEvents` | 完整 `events`/快照仍下发用于全图视野与回放；全图/全先攻开关是本地规则选项 |
| `afterCommit` | `Ruleset` 可选钩子 | 通用循环在结算、自动推进回合与结局判定后调用一次；2024 规则据此更新 `fog` |

查询规则：`fogView(state)` 生成 `FogView`；`fogEvents(previousState, state, events)` 生成观察者事件流。迷雾不取 RNG；相同种子与命令序列必须产生相同迷雾记忆与哈希。

## 命令

`Command` 联合（全部带 `kind` 与 `unitId`；`unitId` 必须等于当前 active actor 且 `status = "active"`）：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `Move` | `{ kind:"Move", unitId, to: { x, y, z } }` | 按剩余移动力跨层寻路移动（经单向传送点）；可触发借机攻击 |
| `Attack` | `{ kind:"Attack", unitId, target: { x, y, z }, actionId? }` | 以理想范围内请求落点格发动武器/攻击动作；`actionId` 缺省回退默认武器动作；结果见 `AttackAimed` |
| `CastSpell` | `{ kind:"CastSpell", unitId, spellId, slotLevel?, slotPoolId?, sourceId?, aims?, areaAim? }` | 施法：unit/units 传请求目标点 `aims`，area 传 `areaAim.origin` 请求落点；字段见 [SPELL_FORMAT.md](../data_format/SPELL_FORMAT.md) |
| `UseItem` | `{ kind:"UseItem", unitId, itemId, entryPath?, aims?, areaAim? }` | 使用当前行动者运行期背包条目（`entryPath` 为容器嵌套索引路径；缺省取首个同名条目）：先校验物品能否以该目标/坐标形式使用，通过后原子扣行动经济、扣数量/次数/耐久或销毁并执行 `use.effects`；字段见 [ITEM_OBJECT_FORMAT.md](../data_format/ITEM_OBJECT_FORMAT.md) |
| `EndTurn` | `{ kind:"EndTurn", unitId }` | 结束当前回合 |

`Respond` 为独立协议消息，不是 `Command`：`{ promptId, optionId, seatId }`，解析当前 `pending` 的首个 Prompt。

拒绝顺序：信封/版本/座位 → `pending` 门禁（`PENDING_PROMPT`）→ active actor（`NOT_ACTIVE`）→ 动作/环位/资源 → 目标/路径/区域 → 条件/限制 → 未知命令/动作。校验失败不改状态、不取 RNG、不产生 accepted 事件；`commandId` 幂等。

## 合法动作与投影

`LegalActions`（引擎只读投影，UI 不得自行推导）：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `actorId` | unit id 或 `null` | 当前行动者 |
| `moveCells` | `Position[]` | 可达移动格 |
| `attackTargets` | unit id[] | 默认武器可命中敌对单位快捷字段（兼容） |
| `attackOptions` | `AttackOption[]` | 攻击动作选项：`actionId`/`method`/`rangeFt` 等展示投影、`available`、`disabledReason`、`rangeCells`（理想请求格）、`targets`（敌对可命中单位）、`aims`（每格解析预览） |
| `spellOptions` | `SpellOption[]` | 法术选项（按法术×来源，含 `slotOptions`、`rangeCells`/`areaOrigins` 理想请求点、`targets` 可命中单位、`areaCandidates`、`aims` 解析预览） |
| `itemOptions` | `ItemOption[]` | 当前行动者背包全部条目（含嵌套容器）：`itemId`/名称/描述/图标/类别、`entryPath`、数量、剩余次数/耐久、`economy`、`available`/`disabledReason`、`targeting`/`area` 与 `rangeCells`/`areaOrigins`/`targets`/`areaCandidates`/`aims`；不可用条目仍输出供灰色展示 |
| `canEndTurn` | 布尔 | 是否允许结束回合 |

`AttackOption`/`SpellOption` 字段详见 `godot/scripts/Models/LegalModels.cs` 与 [SPELL_FORMAT.md](../data_format/SPELL_FORMAT.md)；非法/不可用选项可带 `available: false` 与 `disabledReason`。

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

`GameEvent` 联合（`godot/scripts/Models/StateModels.cs` 与 `godot/engine/TacticsDND.Core/`）：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `EncounterStarted` | 无额外字段 | 遭遇开始 |
| `InitiativeRolled` | `{ rolls: [{ unitId, d20, modifier, total }] }` | 先攻投掷结果 |
| `TurnStarted` | `{ unitId, round }` | 回合开始 |
| `TurnEnded` | `{ unitId }` | 回合结束 |
| `RoundStarted` / `RoundEnded` | `{ round }` | 轮开始/结束 |
| `EncounterEnded` | `{ outcome }` | 遭遇结束 |
| `Moved` | `{ unitId, from, path, costFt, distanceFt, portals?, forced? }` | 移动完成；path/from 带 z；portals 记录传送段落；`distanceFt` 为平面路径尺数+跨层高程差；`forced:true` 表示推移等非自愿位移（不耗移动力/不触发借机） |
| `AttackAimed` | `{ attackerId, actionId, aim: AimResult, targetId: string\|null, resultHidden? }` | 每次接受的 Attack 先发；`targetId` 非空后跟 `AttackRolled`，否则仅此事件；`resultHidden` 仅由 `fogEvents` 遮蔽目标时置为 `true` |
| `AttackRolled` | `{ attackerId, targetId, d20, total, ac, hit, critical, bonusBreakdown? }` | 武器攻击检定（仅存在落点目标时）；`bonusBreakdown` 为 `[{ sourceId, label, value }]`，条目和等于 `total - d20`；d20=1 必定大失败（`hit=false`、`critical=false`，无视加值） |
| `DamageDealt` | `{ sourceId, targetId, amount, hpAfter, critical, damageType }` | 伤害结果，`damageType` 必填；对 active 目标实际结算后即使 `amount=0` 也发出 |
| `HealingDone` | `{ sourceId, targetId, amount, hpAfter }` | 治疗结果；对 active 目标实际结算后即使 `amount=0`（满血/零骰）也发出 |
| `UnitDied` | `{ unitId }` | 单位倒下 |
| `ProbeSkipped` | `{ probeId, definitionId, reason }` | Probe 求值跳过 |
| `EffectSkipped` | `{ effectId, ownerId, reason }` | Effect 执行跳过 |
| `EffectTriggered` | `{ effectId, effectName, ownerId, sourceId, targetId }` | Effect 实际生效前发出 |
| `SpellCast` | `{ casterId, spellId, spellName, baseLevel, slotLevel, slotPoolId, sourceId, targets, aims, area, areaOrigin, areaCells }` | 施法提交、每请求点 `aims` 与修正后区域原点/覆盖格；unit/units 无目标时 `targets=[]` |
| `ItemUsed` | `{ unitId, itemId, itemName, entryPath, targets, aims, area, areaOrigin, areaCells, quantityAfter, usesRemaining, durabilityAfter, consumed, broken }` | 物品使用提交与运行期条目结果；随后复用 `SavingThrowRolled`/`SpellAttackRolled`（带可选 `itemId`/`itemName`）、`DamageDealt`/`HealingDone` 等结算事件 |
| `SpellAttackRolled` | `{ casterId, spellId, targetId, d20, total, ac, hit, critical, bonusBreakdown? }` | 法术攻击检定；`bonusBreakdown` 同 `AttackRolled`；d20=1 必定大失败（`hit=false`、`critical=false`） |
| `SavingThrowRolled` | `{ casterId, spellId, targetId, ability, d20, total, dc, success, bonusBreakdown? }` | 法术豁免检定；`bonusBreakdown` 同 `AttackRolled`；d20=1 必定大失败（`success=false`，无视加值与 DC） |
| `ConditionApplied` | `{ unitId, instanceId, conditionId, conditionName, level, maxLevel, levelName, sourceId, duration }` | 状态施加/刷新 |
| `ConditionLevelChanged` | `{ unitId, instanceId, conditionId, conditionName, fromLevel, toLevel, maxLevel, levelName, sourceId }` | 状态改级 |
| `ConditionRemoved` | `{ unitId, instanceId, conditionId, conditionName, reason }` | 状态移除（`removed\|expired\|replaced\|level_zero`） |
| `AreaEffectCreated` / `AreaEffectMoved` / `AreaEffectRemoved` | `{ instanceId, areaId, areaName, origin?, cells, duration?, tags?, sourceId?, reason? }` | 区域云创建/移动/移除 |
| `AreaEntered` / `AreaLeft` | `{ areaInstanceId, areaId, areaName, unitId, objectId, material, cell, forced, initial? }` | 单位/物件进入/离开云 |
| `AreaOverlapped` | `{ areaInstanceId, areaId, areaName, otherAreaInstanceId, otherAreaId, otherAreaName }` | 云间重叠（有向成对） |
| `ObjectDamaged` / `ObjectDestroyed` | `{ objectId, sourceId, amount?, hpAfter?, damageType? }` | 地图物件受伤/摧毁；抗性/免疫/阈值导致 `amount=0` 时仍发 `ObjectDamaged` |

## 回合推进与确定性

- 回合流程：`TurnStarted` → 命令/响应 → `TurnEnded`；若先攻顺序回绕则 `RoundEnded` → `RoundStarted`（`round + 1`）→ 下一 `TurnStarted`；无人存活/剧本结束发 `EncounterEnded`。
- 死亡/失能单位在回合推进时跳过，`order` 保留用于展示；不得让 `activeIndex` 指向无法行动的单位造成死锁。
- `legal` 与 `applyCommand` 共用同一套理想范围与瞄准解析器；请求点不在理想范围（含位于无 tile 且无单位的层格）时拒绝且不改状态/不取 RNG；在范围内但被阻挡或落点无生物时接受、消耗动作/环位、仅发 `AttackAimed`/`SpellCast`（无攻击骰/伤害）。
- 借机攻击同样经瞄准解析器先发 `AttackAimed`；攻击/法术事件携带的 `AimResult` 是动画轨迹与修正落点的权威参数。
- 事件后置顺序：已挂载 Effect → 条件规则 → 区域云规则 → `Moved` 跨界生成 `AreaEntered/Left` → 回合/轮边界时限递减（规则先于到期）；追加事件进入 FIFO 队列，受深度 16 / 单次 256 事件上限保护。
- 事件不进入状态哈希；`GameState`、`GameState.probes`、`units[].conditions`、`map.areas` 等权威状态进入哈希；相同 seed + 命令序列产生相同事件与状态哈希。
- `Respond`、移动与借机攻击按固定先攻/排序顺序逐个结算；挂起帧的 `resume` 由规则集解释并保持可 JSON 序列化。
- 权威状态始终按真实队伍视野累积 `fog` 记忆；全图视野只是客户端展示开关。观察者投影（`fog`/`fogEvents`）不改变权威状态，当前未按座位裁剪网络快照。
