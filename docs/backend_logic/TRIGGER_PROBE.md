# TRIGGER_PROBE.md — Trigger、条件与 Probe

本文件定义 Effect 触发树、ValueExpr/条件表达式、Probe 定义与运行时，以及事件到 Probe 的接口。动作 op 见 [EFFECT_FORMAT.md](EFFECT_FORMAT.md)，AST 值引用见 [DATA_FORMAT.md](../data_format/DATA_FORMAT.md)。

## Trigger 树

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `trigger` | TriggerNode | 在匹配事件上下文求值，真则执行 Effect |
| `all` / `any` | `{ op:"all"\|"any", args: TriggerNode[] }`（1–64 项） | 逻辑与/或，固定顺序可短路 |
| `not` | `{ op:"not", arg: TriggerNode }` | 逻辑非（仅用于同一事件条件） |
| 叶子 `event` | 字符串或字符串数组（1–16 项） | 事件 kind 或事件集合；不匹配时叶子为 false |
| 叶子 `probe` | ProbeRef（字符串或 `{ id, args? }`） | 布尔 Probe 为真；与比较条件二选一 |
| 叶子比较 | `left: ValueExpr`、`cmp: eq\|neq\|lt\|lte\|gt\|gte`、`right: ValueExpr` | 值比较；三者必须同时出现 |
| 纯事件叶子 | 仅 `{ event }` | 事件匹配即为真 |
| 触发频率 | `{ once: { per: "event"\|"turn"\|"round"\|"encounter" } }` | 每个/每回合/每轮/每遭遇最多触发一次；缺省 `event` |

求值：Trigger 在**当前事件**上求值，所有叶子共享 `$event`/`$self`/`$target`/`$source`；叶子事件不匹配为 false；`all`/`any` 顺序短路；同一事件同一 Effect 最多执行一次 actions。跨事件条件使用 accumulator Probe 表达。

## 条件与 ValueExpr

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| 逻辑条件 | `{ op:"all"\|"any", args }`、`{ op:"not", arg }` | 组合条件 |
| 比较 | `{ op:"eq"\|"neq"\|"lt"\|"lte"\|"gt"\|"gte", left, right }`，值为 ValueExpr | 值比较 |
| Probe 条件 | `{ op:"probe", probe: ProbeRef }` | 布尔 Probe |
| ValueExpr 字面量 | 整数、布尔、字符串、`null` | 常量 |
| ValueExpr 引用 | `{ ref: string }` | 读取作用域变量（`$self`/`$event`/`$args`/`$source`/`$target` 等） |
| ValueExpr Probe | `{ probe: ProbeRef }` | 只读 Probe 结果 |
| ValueExpr 骰子 | `{ dice: string }` | 受控骰子表达式 |
| ValueExpr 算术 | `{ op:"add"\|"sub"\|"mul"\|"div"\|"min"\|"max", args: ValueExpr[] }`（1–16 项） | 整数算术，除法向下取整 |
| 谓词语法糖 | `hasCondition`、`distance`、`isAlive`、`isHostile`、`hasTag`、`hasResource`、`canSee`、`inArea`、`isActiveTurn`、`hpAtMost` 对应字段 | 常用条件快捷写法 |

约束：Probe 参数只允许字面量与 `ref`，不允许嵌套 Probe/函数/下标/模板字符串；条件求值只读、不取 RNG；未知 op/Probe id/事件 kind 加载期拒绝；同一事件内结果按 `(definitionId, resolvedArgs)` 可缓存。

## Probe 定义与引用

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `kind: query` | 不订阅事件 | 读取当前状态/事件/参数，如 `hp`、`isHit` |
| `kind: computed` | 不订阅事件 | 调用规则集纯函数/派生，如 `abilityMod` |
| `kind: accumulator` | 订阅一组事件 | 维护有界累积状态，如 `damageTakenSince` |
| 返回值类型 | `boolean \| number \| string \| unitId \| unitId[]`；数字为整数 | Probe 结果类型 |
| `ProbeDefinition` | `{ id, kind, listensTo[], params, returns, initial, update?, evaluate }` | 引擎注册的定义 |
| `ProbeRef` | 字符串 id 或 `{ id: string, args?: Record<string, ValueExpr> }` | 内容对 Probe 的引用 |
| 声明式引用 | `{ kind:"statePath", path }` 或 `{ kind:"eventField", path }`（受控路径读取） | 读取状态/事件路径，不做运算 |
| 参数限制 | accumulator 的 args 只允许字面量、`$self`、`$args` | 附着时解析并固定 |
| 事件监听 | `listensTo` 列出 accumulator 关心的事件 kind | 决定 dispatch 更新 |

## 内置 Probe

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `engine.probe.hp` | query；`{ unit }` | 当前 HP |
| `engine.probe.hpPercent` | query；`{ unit }` | 当前 HP 百分比（整数） |
| `engine.probe.isHit` | query；无参数 | 当前事件 `hit` 为真 |
| `engine.probe.isCritical` | query；无参数 | 当前事件 `critical` 为真 |
| `engine.probe.hasCondition` | query；`{ unit, conditionId }` | 单位是否拥有条件 |
| `engine.probe.conditionLevel` | query；`{ unit, conditionId }` | 单位当前条件级别（0=不存在） |
| `engine.probe.unitInAreaEffect` | query；`{ unit, areaInstanceId }` | active 单位所在格是否在指定云内 |
| `engine.probe.objectInAreaEffect` | query；`{ objectId, areaInstanceId }` | active 物件所在格是否在指定云内 |
| `engine.probe.areaEffectTag` | query；`{ areaInstanceId, tag }` | 云是否拥有指定标签 |
| `engine.probe.hasTag` | query；`{ unit/target, tag }` | 是否拥有标签 |
| `engine.probe.isHostile` | query；`{ a, b }` | 两单位是否敌对（faction 不同） |
| `engine.probe.isActiveTurn` | query；`{ unit }` | 是否为当前行动者 |
| `engine.probe.distance` | query；`{ a, b }` | 两单位/格距离（尺） |
| `engine.probe.abilityMod` | computed；`{ unit, ability }` | 能力调整值 |
| `engine.probe.attackBonus` | computed；`{ unit, ... }` | 攻击加值 |
| `engine.probe.damageTakenSince` | accumulator；`{ unit, since, damageType? }` | 窗口内受到伤害总量 |
| `engine.probe.movedSince` | accumulator；`{ unit, since }` | 窗口内移动总尺数 |
| `engine.probe.directionalMovedSince` | accumulator；`{ unit, since }` | 窗口内单方向最大移动尺数（读取 `Moved.from/path/distanceFt`） |
| `engine.probe.timesAttackedThisRound` | accumulator；`{ unit }` | 本轮被攻击次数 |

`since` 窗口：`encounter`（默认）、`roundStart`、`turnStart`。accumulator 状态只存计数/总和/时间戳等 JSON，数值上限与 Probe 数量上限见下。

## 运行时实例与事件接口

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `ProbeRuntime` | `{ id, definitionId, ownerId, args, state, expiresAt }` | accumulator 运行时实例；`expiresAt` 为 `{ kind:"round"\|"turn"\|"owner", value }` 或 `null` |
| `GameState.probes` | ProbeRuntime[]（按 id 排序） | 进入权威状态与哈希 |
| `ProbeContext` | `{ state, event, owner, source, target, round, activeIndex, args }` | Probe 求值上下文；`owner` 为 `$self` 解析结果 |
| `ProbeBus.dispatch` | `(event, state)` | 先按 owner/definition/runtime id 顺序更新 accumulator |
| `ProbeBus.resolve` | `(ref, ctx)` | 求值 query/computed/accumulator |
| 求值顺序 | 条件树从左到右固定短路；动作改状态后清缓存 | 保证确定性 |
| 挂载注册 | `attachEffect` 扫描可静态绑定 `$self` 的 accumulator Probe，按 `(definitionId, ownerId, args)` 去重注册 | 保证运行时实例存在 |
| 跳过事件 | 非法/未知/越界产出 `ProbeSkipped { probeId, definitionId, reason }` | 不抛异常 |

## 事件与载荷

运行时事件 `GameEvent.kind`（PascalCase）：`EncounterStarted`、`InitiativeRolled`、`TurnStarted`、`TurnEnded`、`RoundStarted`、`RoundEnded`、`EncounterEnded`、`Moved`、`AttackAimed`、`AttackRolled`、`DamageDealt`、`HealingDone`、`UnitDied`、`ProbeSkipped`、`EffectSkipped`、`EffectTriggered`、`SpellCast`、`SpellAttackRolled`、`SavingThrowRolled`。

内容 trigger 可声明的事件名还包括：`ItemUsed`、`ItemEquipped`、`ItemUnequipped`、`ConditionApplied`、`ConditionLevelChanged`、`ConditionRemoved`、`AreaEffectCreated`、`AreaEffectMoved`、`AreaEffectRemoved`、`AreaEntered`、`AreaLeft`、`AreaOverlapped`、`ObjectDamaged`、`ObjectDestroyed`、`PromptResolved`。完整载荷字段以 `godot/scripts/Models/StateModels.cs` 与 `godot/engine/TacticsDND.Core/` 契约为准；`$event` 只能读取事件已声明字段；条件规则可用 `$condition`，区域规则可用 `$area`。

## 边界与校验

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| Trigger 树深度 / 节点 | ≤ 8 / ≤ 64 | 加载期限制 |
| 每 Effect 叶子数 | ≤ 32 | 触发条件规模 |
| 每 owner Probe 数 | ≤ 16 | accumulator 上限 |
| accumulator JSON | ≤ 1 KiB | 状态大小上限 |
| 每事件 Probe 求值 | ≤ 256 | 运行期上限 |
| 事件链深度 | ≤ 16 | 触发链上限 |
| 加载期校验 | 未知条件/Probe/事件/枚举拒绝；`events` 非空；叶子事件属于 Effect 事件集；accumulator args 不含 `$event`/`$target`；返回类型与使用位置匹配 | 内容合法性 |
| `$self` 解析 | unit→该单位；item→持有者；spell→施法者；map 级→`null` | 归属来源 |
