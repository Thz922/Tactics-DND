# GAME_LOOP.md — 核心战斗循环与同步契约

| 项 | 值 |
|---|---|
| 状态 | **设计稿 + 最小实现**：通用循环（生命周期/轮转/Prompt 挂起恢复/结局）已落地；计数经济、完整动作目录与同步表仍为设计 |
| 范围 | 投先攻 → 战斗轮/回合 → 动作/移动/附赠/反应/额外动作 → 战斗结束；命令、事件、快照、提示与 UI 数据 |
| 不在本文件 | 内容 schema（见 [DATA_FORMAT.md](DATA_FORMAT.md)、[OBJECT_FORMAT.md](OBJECT_FORMAT.md)、[EFFECT_FORMAT.md](EFFECT_FORMAT.md)）；地图格式（见 [MAP_FORMAT.md](MAP_FORMAT.md)）；Trigger/Probe 细节（见 [TRIGGER_PROBE.md](TRIGGER_PROBE.md)）；AI 与寻路算法 |
| 运行时现状 | 通用战斗循环、2024 规则集、`Move/Attack/EndTurn/CastSpell`、借机攻击与施法子集（环位/VSM/攻击/豁免/区域/升环）已实现；完整动作目录、Ready、专注、Counterspell/Shield 未实现 |
| 版本 | 当前：内容 `schemaVersion` 7 / `astVersion` 4、状态 `schemaVersion` 7、`PROTOCOL_VERSION` 9、`RULES_VERSION` 7、`SCENARIO_VERSION` 4 |

本文定义**一场战斗从投先攻到结束的流程线**，以及每一步在引擎、协议与 UI 之间传递什么数据。它补充 [HANDOFF.md](../HANDOFF.md) §5/§7/§8 的契约，不重复定义内容格式、地图格式或 Trigger/Probe 语法。

---

## 1. 设计原则

- **引擎唯一权威**：`GameState` 只由引擎修改；UI 只渲染快照、`legal`、`sheets`、`prompt`，不写规则、不改数值。
- **命令进、事件 + 快照出**：客户端发送 `Command`；引擎返回 accepted/rejected、事件数组与完整快照。事件只驱动动画/日志；快照才是事实。
- **全信息 MVP**：当前所有座位收到同一份完整快照；本文定义 `viewFor(seatId)` 投影边界，隐藏信息/战争迷雾后续接入，不改变消息集。
- **确定性**：规则代码无挂钟、无定时器、无 `Math.random`；随机只走引擎 `rng`；权威状态每次命令后计算哈希。
- **反应只通过 Prompt**：引擎不等待、不注册回调；反应/选择写入 `pending`，由协议层的 `Prompt`/`Respond` 推进。
- **单机与联机同一路径**：hotseat、solo、host/client 都走 `applyCommand`；不得为联机另写一套循环。
- **派生值不入状态**：AC、攻击、豁免、速度、最大 HP 由 `engine/core/derive/` 生成 `DerivedSheet`；不进入 `GameState` 哈希。

| 层 | 内容 | 进入状态哈希 | 产生者 |
|---|---|---|---|
| 权威状态 | `GameState`（回合、顺序、单位、经济、pending、rng…） | 是 | 引擎 |
| 派生投影 | `DerivedSheet[]`、`LegalActions`、`Prompt` | 否 | 引擎纯函数 |
| 事件 | `GameEvent[]`（事实描述） | 否 | 引擎 |
| UI 状态 | 悬停、选中、揭示动画、面板展开、日志文本 | 否 | UI |

---

## 2. 5E 2024 战斗模型

### 2.1 遭遇与先攻

战斗开始：

1. 确定参战单位与初始位置。
2. 每个单位投先攻：`d20 + DEX 调整值 + 其他加值`。
3. 按总点数降序；同值先比 DEX 调整值，再按稳定键排序（当前实现为 unit id 字典序；HANDOFF §7.3 的“座位 id”表述需在实现时统一）。
4. 写入 `order`（权威顺序）与 `initiative`（点数，供展示/回放）。
5. `round = 1`，`activeIndex = 0`，进入第一个单位的回合。

规则说明：

- 2024 突袭（surprise）表现为投先攻劣势；不是“跳过回合”。本文标记为后续阶段。
- 先攻顺序在一场战斗中固定；除非内容效果显式改序（本轮不定义）。
- 死亡/失能单位仍保留在 `order` 中用于展示，但回合推进时自动跳过。

当前实现：`order` 只存 unit id，d20 点数在 `scenario.ts` 被丢弃；本文要求新增 `initiative` 点数并保留首个 `TurnStarted` 事件。

### 2.2 轮与回合

- **轮（round）**：所有参战者按先攻各行动一次；顺序回绕时轮数 +1。
- **回合（turn）**：一个单位的行动窗口；开始/结束各有钩子。
- **行动者（active unit）**：`order[activeIndex]`；必须 `status === "active"` 才能接受命令。
- **回合开始**：重置行动经济；处理回合开始效果（死亡豁免、持续伤害、条件到期等）。
- **回合结束**：处理回合结束效果（持续时间递减、专注相关等）；推进到下一个存活单位。
- **Readied 到期**：到该单位下次回合开始失效，不是本回合结束；见 §5.4。
- **轮开始/结束**：轮级资源/效果重置；`RoundStarted`/`RoundEnded` 事件。
- **战斗结束**：一方全灭、撤退或剧本条件满足；`phase = "ended"` + `outcome`。

### 2.3 行动经济

| 资源 | 回合开始重置 | 典型值 | 额外来源 | 备注 |
|---|---|---|---|---|
| Action（动作） | 是 | 1 | Action Surge、Haste（受限） | 可有多个 `actionsRemaining` |
| Bonus Action（附赠动作） | 是 | 1 | 少数特性 | 不因 extra action 增加 |
| Reaction（反应） | 是（自己回合开始） | 1 | — | 每轮一次；可在自己/别人回合由触发使用 |
| Movement（移动） | 是 | 速度 | Dash、Haste、传送 | 可拆分到动作前后 |
| Free Interaction（自由交互） | 是 | 1 | — | 额外交互用 Use an Object |
| Extra Attacks（额外攻击） | Attack 动作开始时 | 1 + 特性 | Extra Attack | 可在攻击之间移动 |
| Readied Action（准备动作） | 声明时 | 1 | — | 触发时消耗 reaction；到下次自己回合开始失效 |

关键时序：

- **反应在自己回合开始恢复**，不是轮开始；在别人回合用掉后，要等自己下次回合开始才恢复。
- **附赠动作**每回合最多一次（除特性明确增加）；可在自己回合任意时点使用，包括移动前后。
- **动作**与**附赠动作**是不同资源；Action Surge 增加的是动作，不是附赠动作。
- **移动**不是“一个动作”；可在动作前、攻击之间、动作后拆分使用。
- **自由交互**每回合一次；第二次交互需要 Use an Object 动作（或特性允许）。
- **Ready** 消耗动作；触发时消耗反应。

### 2.4 回合内顺序

5E 不要求“先移动再攻击”。一个回合内允许：

1. 移动一段 → 攻击 → 再移动；
2. 附赠动作 → 动作 → 移动；
3. 动作 → 附赠动作 → 移动；
4. 只移动/只动作/只附赠，然后结束回合。

约束：

- 攻击动作（Attack）可以拆成多次攻击（Extra Attack）；每次攻击消耗 `attacksRemaining` 一次。
- 攻击之间可以移动；移动不消耗动作。
- 附赠动作不能替代动作；动作不能替代附赠动作（除非特性明确）。
- 反应不是主动作窗口的一部分；由触发事件打开 Prompt，可在自己或别人回合发生。
- 结束回合是显式命令；未使用的动作/附赠/移动不保留。

### 2.5 施法约束

> 法术内容 schema、VSM 施法门槛、升环缩放与环位系统见 [SPELL_FORMAT.md](SPELL_FORMAT.md)；本节只列循环侧约束。

- 施法时间：当前运行期支持 1 动作与 1 附赠动作（`instant` 持续时间）；反应法术与持续法术会返回明确拒绝原因。
- **每回合法术位（2024）**：`economy.spellSlotUsed` 记录本回合是否已消耗法术位；有环法术消耗后本回合不能再施放有环法术，戏法不受影响；回合开始重置。
- 法术位/升环：由 `CastSpell` 命令携带 `slotLevel`/`slotPoolId`；引擎按 [SPELL_FORMAT.md](SPELL_FORMAT.md) §7–§8 选池扣减；0 环不扣；角色共享池与 Pact Magic 独立池见 SPELL_FORMAT §8。
- VSM：施法校验期间对言语/姿势/材料做只读状态检测（[SPELL_FORMAT.md](SPELL_FORMAT.md) §4），不是事件 Trigger。
- 专注：需要专注的法术创建/替换专注；受伤时 CON 豁免；失败或 0 HP 时结束。
- 目标/区域：单体、多个目标、区域（见 [EFFECT_FORMAT.md](EFFECT_FORMAT.md) §5；spell targeting 见 [SPELL_FORMAT.md](SPELL_FORMAT.md) §5）。
- 法术反制（Counterspell）在施法结算前打开反应 Prompt；护盾术（Shield）在命中后、伤害前打开。

### 2.6 状态、死亡与专注

- 条件（prone/grappled/restrained/incapacitated/frightened/charmed 等）影响 `legal`、移动、攻击与豁免；具体规则由规则/内容层实现。
- 0 HP：倒地/失能；回合开始投死亡豁免；3 成功稳定、3 失败死亡；治疗可唤醒；巨量伤害直接死亡。
- 专注：受伤触发 CON 豁免；失败结束专注；0 HP 结束专注；新专注替换旧专注。
- 本轮只定义循环钩子与数据位置；条件/死亡/专注的具体结算在规则实现阶段补齐。

---

## 3. 核心循环状态机

```text
EncounterStart
  ├─ RollInitiative
  ├─ RoundStart (round = 1)
  └─ TurnStart(activeUnit)
       ├─ start-of-turn hooks（经济重置、死亡豁免、持续效果、Readied 到期）
       ├─ ActionPhase
       │    ├─ Command → validate → apply → events
       │    ├─ triggered reaction? → Prompt → Respond → resume
       │    ├─ Prompt? → wait for Respond
       │    └─ continue / EndTurn
       ├─ end-of-turn hooks（持续时间、专注相关）
       └─ TurnEnd
            ├─ next active unit → TurnStart
            └─ order wrapped → RoundEnd → RoundStart → TurnStart

EncounterEnd（phase = ended, outcome = victory/defeat/retreat）
```

### 3.1 阶段与状态

| 阶段 | 权威状态 | UI | 允许输入 |
|---|---|---|---|
| `initiative` | 正在投先攻/建顺序 | 先攻揭示动画 | 无（或开始按钮） |
| `turn` | `activeIndex`、`economy`、`pending = null` | 行动 UI、移动/目标高亮 | 普通 `Command` |
| `reaction` | `pending != null` | Prompt 模态/等待 | 只有 `Respond`（prompt.seat） |
| `ended` | `phase = "ended"`、`outcome` | 结算/摘要 | 无 |

> `reaction` 不是引擎的“暂停”，也不是独立的 `GameState.phase`；它是 `phase = "turn"` 且 `pending != null` 时的 UI/协议状态。引擎仍是纯函数，host 在收到 `Respond` 后继续 `applyCommand`。

### 3.2 事件顺序

一次 `EndTurn` 的固定顺序：

1. `TurnEnded { unitId, round }`
2. 若顺序回绕：`RoundEnded { round }`（计划新增）
3. `RoundStarted { round + 1 }`
4. `TurnStarted { unitId: next, round }`

当前实现没有 `RoundEnded`，`RoundStarted` 在回绕时内联发出；本文要求补齐并固定顺序。

### 3.3 初始回合

`createEncounter` 当前在初始化时调用 `beginTurn`，但丢弃了返回的 `TurnStarted` 事件。本文要求：

- 遭遇开始时发出 `EncounterStarted`、`InitiativeRolled`、`RoundStarted`、`TurnStarted`；
- 客户端在 `Welcome` 快照中能看到 `activeIndex`，事件用于动画/日志；不得依赖“首个动作”推断回合开始。

> 当前只有 `TurnStarted`/`TurnEnded`/`RoundStarted`/`Moved`/`AttackRolled`/`DamageDealt`/`UnitDied` 等事件；`EncounterStarted`/`InitiativeRolled`/`RoundEnded`/`EncounterEnded` 等为计划事件。

### 3.4 死亡/失能行动者

- 若当前行动者在自己的回合中死亡/失能（例如借机攻击击杀），引擎必须：
  - 结束当前回合（`TurnEnded`）；
  - 自动推进到下一个存活单位（`TurnStarted`）；
  - 或先发出 `TurnSkipped`（计划）再推进。
- 不得让 `activeIndex` 指向一个无法接受命令的单位，导致所有命令 `NOT_ACTIVE` 死锁。
- 回合开始/推进时跳过 `status !== "active"` 的单位；`order` 保留用于展示。

### 3.5 战斗结束

- 条件由剧本/遭遇定义：一方全灭、撤退、目标完成、剧情触发。
- 引擎写入 `phase = "ended"`、`outcome`；发出 `EncounterEnded`；后续命令拒绝。
- UI 显示结算（胜/负/撤退），保留日志与快照；不自动关闭连接。

---

## 4. 回合流程与动作目录

### 4.1 TurnStart

1. 设置 `activeIndex`、`activeUnitId`（派生）。
2. 重置行动经济：
   - `actionsRemaining = 1`（加当前生效的 grant）；
   - `bonusActionsRemaining = 1`；
   - `reactionsRemaining = 1`；
   - `movementFt = speedFor(unit, "walk").final`（加 grant）；
   - `freeInteractionsRemaining = 1`；
   - `attacksRemaining = 0`（尚未开始 Attack 动作）。
3. 清空 `usedThisTurn`（保留 `usedThisRound`）。
4. 处理回合开始钩子：死亡豁免、持续伤害/治疗、条件到期、Readied 到期等。
5. 计算 `legal`（若未进入 pending）。
6. 发出 `TurnStarted`；host 广播快照。

### 4.2 ActionPhase

玩家可以任意顺序发送命令；每个命令都必须满足：

- `unitId === activeUnitId` 且单位 `status === "active"`；
- 若 `pending != null`，只接受 `Respond`，其他命令 `PENDING_PROMPT`；
- 命令所需的资源（动作/附赠/反应/移动/攻击次数/法术位）足够；
- 目标/路径/区域合法；
- 命令不违反当前条件/限制（Haste 限制、附赠施法限制等）。

每个 accepted 命令返回：

- 新快照 + `snapshotHash`；
- 事件数组（动画/日志）；
- 新的 `legal`；
- 若触发反应：`pendingPrompt`（此时进入 `reaction` 阶段）。

玩家显式 `EndTurn` 后进入回合结束。

### 4.3 EndTurn

1. 校验 active actor；允许提前结束（未用资源丢失）。
2. 处理回合结束钩子：持续时间递减、专注相关、条件结束等；Readied 不在此处到期，见 §5.4。
3. 发出 `TurnEnded`。
4. 计算下一个存活单位；若回绕则 `RoundEnded` + `RoundStarted` + round++。
5. 进入下一 `TurnStart`；若无人存活/剧本结束 → `EncounterEnded`。

### 4.4 动作目录

| 动作 | 费用 | Command | `legal` 投影 | 主要事件 | 备注 |
|---|---|---|---|---|---|
| Move | Movement | `Move` | `moveCells`/`MoveCell` | `Moved` | 可拆分；可触发借机攻击 |
| Attack | Action | `Attack` | `actions[Attack].targets` | `AttackRolled`、`DamageDealt`、`UnitDied` | Extra Attack；Shove/Grapple 变体 |
| Cast a Spell | Action/Bonus/Reaction | `CastSpell` | `actions/bonusActions/reactions[CastSpell]` | `SpellCast`、`SavingThrowRolled`、`DamageDealt`、`ConditionApplied` | 法术位、专注、区域；反制时机 |
| Dash | Action | `Dash` | `actions[Dash]` | `ActionUsed`、`MovementGranted` | 增加等于速度的移动力 |
| Disengage | Action | `Disengage` | `actions[Disengage]` | `ActionUsed`、`Disengaged` | 本回合移动不触发借机攻击 |
| Dodge | Action | `Dodge` | `actions[Dodge]` | `ActionUsed`、`Dodging` | 到下次自己回合开始；攻击者劣势、DEX 豁免优势 |
| Help | Action | `Help` | `actions[Help]` + 目标 | `ActionUsed`、`Helped` | 给盟友攻击/检定优势 |
| Hide | Action | `Hide` | `actions[Hide]` | `ActionUsed`、`HideRolled` | Stealth 检定；隐藏状态 |
| Ready | Action | `Ready` | `actions[Ready]` + 触发器 | `ActionUsed`、`Readied` | 存 trigger + action；触发时消耗 reaction |
| Search | Action | `Search` | `actions[Search]` | `ActionUsed`、`SearchRolled` | Perception/Investigation |
| Use an Object | Action/Bonus | `UseObject` | `actions[UseObject]` | `ActionUsed`、`ItemUsed` | 物件/物品交互；自由交互走 `Interact` |
| Bonus Action | Bonus | `BonusAction` | `bonusActions` | 视具体动作 | 双武器、Cunning Action、附赠法术 |
| Interact | Free Interaction | `Interact` | `freeInteractionsRemaining` | `ObjectInteracted` | 每回合一次；额外交互用 UseObject |
| End Turn | — | `EndTurn` | `canEndTurn` | `TurnEnded` | 允许提前结束 |
| Reaction | Reaction | `Respond` | `prompt.options` | `ReactionUsed`、视触发 | 由触发打开；借机/Shield/Counterspell/Ready |
| Extra Attack | 属于 Attack | 无独立命令 | `attacksRemaining` | 每次 `AttackRolled` | 每次攻击消耗 1；可移动间插 |
| Extra Action | Grant | 无独立命令 | `actionsRemaining` | `ActionGranted` | Action Surge/Haste；Haste 限制动作 |
| Shove/Grapple | 属于 Attack | `Attack`（variant） | `actions[Attack].variants` | `ContestRolled`、`Shoved/Grappled` | 消耗一次攻击；2024 Unarmed Strike 选项 |

> 表中事件除当前已有者外均为计划事件；新增事件必须同步 `DATA_FORMAT.md` §7.4、zod schema 与协议版本。

### 4.5 动作结算边界

- 本文定义**谁在什么时候能做什么、花什么资源、发什么事件**；具体骰子/伤害/豁免由规则与内容 AST 结算。
- 攻击：`AttackRolled`（d20/total/AC/hit/critical）→ 命中后可能打开反应 Prompt（Shield）→ `DamageDealt` → `UnitDied`。
- 施法：`SpellCast` → 可能 Counterspell Prompt → 目标/区域选择 → 攻击/豁免 → 伤害/条件 → `ConcentrationChanged`。
- 动作的 `ActionRef`/内容描述需提供动作 id、名称、费用、目标形状、射程/区域、描述；当前 `ActionRef` 只有 `id/name/kind/attack/uses`，实现时扩展。
- UI 的动作栏只渲染 `legal.actions/bonusActions/reactions`；未列出的动作不得发送。

---

## 5. 行动经济模型

### 5.1 计划 schema

```ts
type ActionEconomy = {
  actionsRemaining: number;
  bonusActionsRemaining: number;
  reactionsRemaining: number;
  movementFt: number;
  freeInteractionsRemaining: number;
  attacksRemaining: number; // 当前 Attack 动作内剩余攻击；0 = 未开始/已用完
};
```

- 所有计数非负整数。
- 回合开始重置；`reactionsRemaining` 在自己回合开始恢复为 1。
- `attacksRemaining` 只在 Attack 动作内有效；开始 Attack 时设为 `1 + extraAttacks`；切换动作/结束回合清零。
- `actionsRemaining` 可 >1（Action Surge/Haste）；`bonusActionsRemaining` 通常为 1。

### 5.2 通用授予与限制

```ts
type ActionGrant = {
  id: string;                 // 来源 id（特性/法术/物品）
  actions?: number;           // 例：Action Surge +1
  bonusActions?: number;
  attacks?: number;           // 例：Extra Attack +1
  speedFt?: number;           // 例：固定速度加值
  speedMultiplier?: number;   // 例：Haste 速度 ×2
  allowed?: ActionKind[];     // 例：Haste 只允许 Attack/Dash/Disengage/Hide/UseObject
  expires: "turn" | "round" | "encounter";
};

type ActionRestriction = {
  id: string;
  kind: "noAction" | "noBonusAction" | "noReaction" | "noSpell" | "onlyCantrip" | "custom";
  expires: "turn" | "round" | "encounter";
};
```

示例：

| 来源 | 效果 | 实现 |
|---|---|---|
| Extra Attack | Attack 动作可攻击多次 | `attacks += N`（或 `attacksRemaining = 1 + N`） |
| Action Surge | 额外一个动作 | `actions += 1` |
| Haste | 额外动作（受限）+ 速度翻倍 | `actions += 1`、速度 ×2、`allowed = [Attack,Dash,Disengage,Hide,UseObject]`；Attack 只允许一次攻击；+2 AC/DEX 豁免优势由 Modifier/Effect 表达 |
| Cunning Action | 附赠动作 Dash/Disengage/Hide | `bonusActions` 可用于这些动作；不是额外资源 |
| 双武器战斗 | 附赠动作攻击 | `BonusAction(Attack)`；不增加 action |
| 附赠施法限制 | 附赠法术后只能动作戏法 | `ActionRestriction(onlyCantrip)` |

### 5.3 一次性使用记录

```ts
usedThisTurn: string[];  // 排序；once-per-turn 的 effect/feature id
usedThisRound: string[]; // 排序；once-per-round 的 effect/feature id
```

- 回合开始清空 `usedThisTurn`；轮开始清空 `usedThisRound`。
- 数组元素建议写成 `"<unitId>:<sourceId>"`，避免不同单位的同名特性冲突；排序后进入状态哈希。
- 具体“once per turn/round”的判断由 Trigger/Probe 条件读取，不由 UI 推断。

### 5.4 Readied Action

```ts
type ReadiedAction = {
  id: string;
  unitId: string;
  trigger: ReadyTrigger;      // 事件/状态条件
  action: ReadiedPayload;     // Attack/CastSpell/Move/... 的目标与参数
  expiresAt: "startOfNextTurn";
};
```

- `Ready` 消耗动作；写入 `readied`。
- 触发时打开 Prompt（或按内容自动执行）；接受则消耗 reaction。
- 到该单位下次回合开始失效（清除并发出 `ReadiedExpired`）。
- Readied 法术需要专注；专注失败/结束时取消 Readied。

---

## 6. 命令、合法动作与 UI 投影

### 6.1 Command 计划联合

```ts
type Command =
  | { kind: "Move"; unitId: string; to: Position }
  | { kind: "Attack"; unitId: string; targetId: string; actionId?: string }
  | { kind: "CastSpell"; unitId: string; spellId: string; slotLevel?: number;
      slotPoolId?: string; sourceId?: string;
      targets?: string[];
      areaAim?: { origin?: Cell; direction?: "N" | "E" | "S" | "W"; axisDeg?: number } }
  | { kind: "Dash"; unitId: string }
  | { kind: "Disengage"; unitId: string }
  | { kind: "Dodge"; unitId: string }
  | { kind: "Help"; unitId: string; targetId: string; kind: "attack" | "check" }
  | { kind: "Hide"; unitId: string }
  | { kind: "Ready"; unitId: string; trigger: ReadyTrigger; action: ReadiedPayload }
  | { kind: "Search"; unitId: string; ability: "int" | "wis" }
  | { kind: "UseObject"; unitId: string; objectId: string }
  | { kind: "BonusAction"; unitId: string; actionId: string; targets?: string[] }
  | { kind: "Interact"; unitId: string; objectId: string }
  | { kind: "EndTurn"; unitId: string };
```

- 所有命令带 `unitId`；引擎校验 `unitId === activeUnitId` 与 `status === "active"`。
- `Attack` 的 `actionId` 选择武器/动作；当前实现只用第一个武器，实现时补。
- `CastSpell` 的 `slotLevel` 用于升环；0 环/戏法可省略；`slotPoolId`/`sourceId` 及环位选择规则见 [SPELL_FORMAT.md](SPELL_FORMAT.md) §7.1。
- `areaAim` 对应 [EFFECT_FORMAT.md](EFFECT_FORMAT.md) §5 的 `selected`/`aimed`：cube 给 `direction`（四正向），cone 给 `axisDeg`（0–359）。
- `Respond` 是独立协议消息，不是 `Command`；但它和命令一样进入命令日志。
- `Position` 当前是 `{x,y}`；`Cell` 是 `{x,y,z}`（`Position.z` 为计划字段，见 [MAP_FORMAT.md](MAP_FORMAT.md) §10）。

### 6.2 LegalActions 计划

```ts
type LegalActions = {
  actorId: string | null;
  actions: ActionOption[];
  bonusActions: ActionOption[];
  reactions: ActionOption[];
  freeInteraction: ActionOption | null;
  moveCells: MoveCell[];
  canEndTurn: boolean;
};

type ActionOption = {
  id: string;                 // action/spell id
  kind: "attack" | "spell" | "dash" | "disengage" | "dodge"
      | "help" | "hide" | "ready" | "search" | "useObject" | "interact" | "bonus";
  name: string;
  cost: "action" | "bonusAction" | "reaction" | "free";
  targets?: string[];         // 单位目标
  area?: AreaSpec;            // 区域动作的目标形状；AreaSpec 见 EFFECT_FORMAT §5
  available: boolean;
  disabledReason?: string;    // NO_ACTION/NO_SLOT/OUT_OF_RANGE/...
};

type MoveCell = {
  x: number;
  y: number;
  z?: number;
  costFt: number;
  difficultTerrain?: boolean;
  provokes?: string[];        // 预计触发借机攻击的反应者
};
```

- `actorId` 是当前行动者；非行动者看到 `actorId = null` 或只读投影（`viewFor` 后续决定）。
- `actions`/`bonusActions`/`reactions` 只列当前可用/已知动作；不可用动作可带 `available: false` + `disabledReason` 供 UI 灰显。
- `freeInteraction` 是当前可用的自由交互（对象/选项）；没有可用对象时为 `null`。
- `moveCells` 由可达性计算（Dijkstra）；`MoveCell` 版本是计划，当前是 `Position[]`。
- 迁移期保留 `attackTargets` 作为 `actions[Attack].targets` 的快捷字段；P2 统一。
- UI 只能选择 `legal` 中的条目；不得自行推导合法动作。

### 6.3 校验与拒绝

建议顺序：

1. envelope/版本/座位；
2. `pending != null` → `PENDING_PROMPT`（只有 `Respond` 例外）；
3. `unitId !== activeUnitId` 或 `status !== "active"` → `NOT_ACTIVE`；
4. 资源不足 → `NO_ACTION` / `NO_BONUS_ACTION` / `NO_REACTION` / `NO_MOVEMENT` / `NO_ATTACKS` / `NO_SLOT`；
5. 目标/路径/区域非法 → `INVALID_TARGET` / `OUT_OF_RANGE` / `UNREACHABLE` / `OCCUPIED`；
6. 条件/限制 → `RESTRICTED`；
7. 未知命令/动作 → `UNKNOWN_COMMAND`/`UNKNOWN_ACTION`。

- 拒绝不改状态，返回当前 `snapshotHash`、`legal`、`prompt`、`sheets`；UI 回滚乐观表现。
- 命令 `commandId` 幂等；重复命令返回缓存结果。
- `Respond` 计划也带 `commandId`，避免重复响应；当前没有。

### 6.4 Preview

- `preview(state, command)` 复用 `applyCommand` 的 dryRun；不提交状态、不消耗 RNG。
- 用途：移动路径/花费/借机攻击警告、攻击命中率/目标高亮、区域落点预览。
- 当前协议未暴露 `preview`；本文将其列为计划（不另写公式）。

---

## 7. 反应、Readied Action 与 Prompt

### 7.1 触发窗口

| 触发 | 反应 | 时机 | Prompt 需要的数据 |
|---|---|---|---|
| 离开敌对单位触及 | 借机攻击 | 移动落地前 | 移动者、反应者、触发格、攻击加值 |
| 被攻击命中 | Shield | 命中后、伤害前 | 攻击者、目标、d20/total/AC、伤害 |
| 施放法术 | Counterspell | 法术结算前 | 施法者、法术 id/环级、目标 |
| Readied trigger | Readied Action | 触发事件发生时 | 触发器上下文、预置动作/目标 |
| 内容定义 | 通用 Reaction | 事件/条件满足时 | 触发上下文、选项/费用 |

### 7.2 Prompt 计划 schema

```ts
type Prompt = {
  id: string;
  kind: "OpportunityAttack" | "Shield" | "Counterspell" | "ReadiedAction" | "Choice";
  seat: string;
  actorId: string;
  trigger: TriggerContext;
  options: PromptOption[];
  defaultOptionId?: string;
};

type PromptOption = {
  id: string;
  label: string;
  cost?: { reaction?: boolean; spellSlot?: number; resource?: string };
  requires?: { target?: boolean; level?: boolean };
  parameters?: Record<string, string | number>;
};
```

- `trigger` 携带触发上下文（攻击者/目标/法术/移动/攻击骰等）；UI 不自行拼文案。`TriggerContext`/`ReadyTrigger` 的具体字段见 [TRIGGER_PROBE.md](TRIGGER_PROBE.md) 与后续事件 schema。
- `options` 由引擎给出；UI 渲染 `label` + 费用/目标/等级选择。
- `seat` 决定谁能 Respond；其他座位只看到“等待”。
- `defaultOptionId` 用于 host 超时/自动策略（可选）。

### 7.3 Respond 计划

```ts
type Respond = {
  commandId: string;          // 计划：幂等
  promptId: string;
  optionId: string;
  targets?: string[];
  slotLevel?: number;
  choices?: Record<string, string | number>;
};
```

- 当前只有 `promptId/optionId`；Shield/Counterspell/Ready 需要额外参数，本文要求扩展。
- `commandId` 计划；重复 Respond 返回缓存结果或明确 `PROMPT_ALREADY_RESOLVED`。

### 7.4 PendingResolution 计划

```ts
type PendingResolution =
  | OpportunityAttackPending
  | ReactionPending
  | ReadiedActionPending
  | ChoicePending;
```

- 每个 pending 保留：触发者、反应者队列、当前索引、resume 数据（原命令/攻击/法术/移动）。
- 队列顺序确定：先攻顺序/座位 id；一次只问一个反应者。
- 接受消耗 reaction；拒绝不消耗；队列结束恢复原操作。
- 反应可以链式触发（Counterspell 被 Counterspell 反制）；需要栈/队列边界与深度上限（建议 ≤ 4）。

### 7.5 Readied Action 流程

1. 玩家 `Ready { trigger, action }`：消耗动作，写入 `readied`。
2. 触发事件发生时，引擎匹配触发器；若匹配：
   - 打开 `ReadiedAction` Prompt（或按内容自动）；
   - 接受：消耗 reaction，执行预置动作；
   - 拒绝：不消耗 reaction；Readied 仍保留到下次自己回合开始，可等待下一次触发。
3. 到该单位下次回合开始：清除 Readied，发出 `ReadiedExpired`。
4. 专注：Readied 法术需要专注；专注结束则取消 Readied。

### 7.6 超时、AI 与断线

- 引擎没有超时/定时器；host 决定策略：
  - 默认放弃（`decline`）；
  - 自动选择 `defaultOptionId`；
  - AI 代答；
  - 暂停等待。
- 策略结果仍通过 `Respond` 进入命令流，保证回放一致。
- `control.seatId === null` 或 `controller === "ai"` 的反应者必须有自动策略，否则 pending 会永久阻塞。
- 断线：host 可以暂停、自动放弃或代答；文档定义策略入口，不写死。
- Prompt 路由：host 只接受 `prompt.seat` 的 `Respond`；其他座位得到 `NOT_YOUR_PROMPT`。

---

## 8. 移动与位置同步

### 8.1 Move 命令

- 客户端发送 `Move { unitId, to }`；引擎用 Dijkstra 计算路径、检查可达与花费。
- 接受后：
  - 若路径触发借机攻击：写入 `pending`，先发 Prompt；全部反应结算后再落地；
  - 否则直接更新位置、扣移动力、发 `Moved { unitId, from, to, path, costFt }`。
- 移动者的死亡/失能会中止移动，清除 pending，不扣移动力。

### 8.2 拆分移动

- 每个 `Move` 只用当前剩余 `movementFt`；移动后再次发送 `Move` 可继续。
- 动作/附赠动作之间可移动；攻击之间可移动（Extra Attack）。
- `legal.moveCells` 随剩余移动力/位置更新；UI 每次 Result 后刷新。

### 8.3 借机攻击

- 触发条件：敌对、可见、有 reaction、近战触及；移动路径离开触及。
- 按路径分段检测；同一移动中每个反应者最多一次（本轮实现是整条路径一次）。
- `Disengage` 在本回合抑制借机攻击。
- 反应顺序按先攻/稳定键；一次一个；接受消耗 reaction。
- 移动者被击杀则中止移动；否则队列结束后落地。

### 8.4 特殊移动（计划）

- 困难地形：Dijkstra 边权 ×2；`MoveCell.difficultTerrain`。
- 站起：消耗一半移动力；`StandUp` 命令或 `Move` 变体。
- 强制移动/推撞：不触发借机攻击，不消耗移动力；由效果结算。
- 传送/跨层：`Teleport`/portal；见 [MAP_FORMAT.md](MAP_FORMAT.md) §9。
- 飞行/游泳/攀爬：使用对应 speed；本轮只展示，不实现复杂规则。

### 8.5 UI 预览（计划）

- 悬停可达格：显示路径、花费、困难地形、预计借机攻击者。
- 选择攻击/法术：显示射程/区域/目标高亮；区域用 `AreaSpec` 预览。
- 预览必须走 `preview`/引擎投影；UI 不另写路径/命中公式。

---

## 9. UI 流程与渐进展示

### 9.1 布局

| 区域 | 内容 |
|---|---|
| 顶栏 | 轮/回合/阶段、连接状态、房间/座位、内容版本 |
| 先攻面板 | 顺序、先攻点数、HP/状态、active/on-deck；悬停展开 |
| 棋盘 | token、血条、移动/攻击/区域高亮、动画 |
| 单位卡 | 悬停/选中的生物详情；动作/附赠/反应/资源 |
| 动作栏 | Action/Bonus/Reaction/Movement/Free Interaction/End Turn |
| 日志 | 按轮/回合分组的事件文本；可折叠 |
| Prompt | 通用反应/选择模态；只对 prompt.seat 可操作 |

### 9.2 先攻面板与渐进揭示

- 数据：`order`（id 顺序）、`initiative`（点数）、`round`、`activeIndex`、`sheets`、`units`。
- 遭遇开始：host 下发完整顺序；UI 用本地 `revealIndex`/动画逐条揭示。
  - 揭示是**表现层**：不改变规则、不改哈希、不阻塞权威输入；可跳过/减少动画。
  - 全信息 MVP：揭示前数据已在快照中；不要用“隐藏 order”来伪造未知。
- 行内容：名次、名称、先攻点数、HP/最大 HP、状态图标、active/on-deck、死亡/失能样式。
- 悬停行/棋盘 token：展开生物卡；点击：钉住/居中；Esc/点击空白：关闭。
- 若未来做隐藏信息：由 `viewFor(seat)` 过滤 `order`/`units`/`sheets`，UI 不做规则隐藏。

### 9.3 生物卡（悬停/选中）

展示：

- 名称、阵营、体型、CR/等级、状态；
- HP/临时 HP、AC、各速度、先攻、熟练加值；
- 属性/豁免/技能（用 `DerivedSheet`，可展开 breakdown）；
- 动作/附赠动作/反应列表：名称、费用、射程/区域、命中/DC、用途、剩余次数；
- 装备、法术位/资源、专注、Readied、条件/效果。

数据来源：

- 数值：`DerivedSheet`（含 breakdown）。
- 动作/装备/条件/资源：`snapshot.units` 的权威字段。
- 可用性：`legal.actions/bonusActions/reactions` + `control.seatId`；不可用显示 `disabledReason`。
- 描述/图标：内容 `ActionRef`/物品/法术定义；当前 `ActionRef` 缺费用/目标形状/描述，实现时扩展。
- 全信息 MVP：敌方数据同样可见；隐藏信息由 `viewFor` 后续处理。

### 9.4 动作栏

- 分组：Action / Bonus Action / Reaction / Movement / Free Interaction / End Turn。
- 每项显示：名称、费用、剩余次数、禁用原因；当前不可用的动作灰显或折叠。
- 选择动作：
  - 单位目标：棋盘/先攻列表高亮合法目标；
  - 区域：显示 `AreaSpec` 落点/方向/覆盖预览（[EFFECT_FORMAT.md](EFFECT_FORMAT.md) §5）；
  - 法术：法术位/升环选择；
  - Ready：选择触发器 + 预置动作；
  - 确认后发送 Command；等待 Result。
- 移动：点击可达格；显示剩余移动力；移动后可继续动作/附赠/结束。
- End Turn：允许提前结束；提示未用资源将丢失（UI 提示，不阻止）。

### 9.5 Prompt 模态

- 通用渲染：`prompt.kind`、actor、trigger、options（label/费用/目标/等级）、seat。
- 只对 `prompt.seat` 可操作；其他座位显示“等待 X 决定”，不显示可点击按钮。
- 选项可以是 accept/decline、选择法术位、选择目标、选择触发器；不使用写死的“接受/放弃”。
- 超时/自动策略由 host；UI 可显示剩余时间（若 host 提供），但引擎不依赖时间。
- 关闭/断线不能绕过 Prompt；必须 Respond 或 host 策略。

### 9.6 输入锁

| 状态 | 棋盘 | 动作栏 | Prompt | 说明 |
|---|---|---|---|---|
| connecting | 禁用 | 禁用 | 无 | 连接/握手 |
| ready | 可用 | 可用 | 无 | 可发送命令 |
| busy | 禁用 | 禁用 | 无 | 命令在途/动画队列 |
| prompt | 禁用 | 禁用 | 仅 prompt.seat | 等待反应 |
| ended | 只读 | 禁用 | 无 | 战斗结束 |

- 动画期间锁输入；动画结束后应用新快照。
- 8 秒客户端超时只是提醒，不取消命令；若仍无结果，显示“等待 host/重连”并可 Resync。
- UI 不得在 busy/prompt 时乐观修改权威数值。

### 9.7 UI-only 内容

- 揭示动画、悬停/选中、面板展开、相机、日志文本、图标/颜色、动画时长。
- UI 可以格式化/排序展示，但不得推导 `legal`、不得修改快照、不得自行判定命中/伤害。
- 动画/日志以事件为输入；最终状态以快照为准。

---

## 10. 数据契约与同步

### 10.1 权威状态（计划扩展）

```ts
type EncounterPhase = "initiative" | "turn" | "ended";
type EncounterOutcome = "victory" | "defeat" | "retreat" | null;

type GameState = {
  schemaVersion: number;
  ruleset: "2014" | "2024";
  seed: number;
  rng: RngState;
  effectSeq: number;

  phase: EncounterPhase;
  outcome: EncounterOutcome;
  round: number;
  order: string[];
  initiative: Record<string, number>; // 先攻总点数；展示/回放
  activeIndex: number;

  units: UnitState[];
  pending: PendingResolution | null;
  readied: ReadiedAction[];
  usedThisTurn: string[];
  usedThisRound: string[];
};
```

- `phase/outcome` 驱动 UI 与结束判定；`order` 是权威顺序；`initiative` 是展示/回放数据。
- `initiative` 键排序；`usedThisTurn/usedThisRound` 排序；`readied` 按 id 排序；`units` 保持稳定顺序。
- `ActionEconomy` 改为计数（§5）；`pending`/`Prompt` 泛化（§7）。
- 这些是**计划字段**；本轮不实现（当前状态 schemaVersion 7）。

### 10.2 派生/视图层

| 数据 | 内容 | 是否哈希 | 用途 |
|---|---|---|---|
| `DerivedSheet[]` | AC、maxHp、先攻、速度、攻击、豁免、技能、法术 DC + breakdown | 否 | 单位卡/数值显示 |
| `LegalActions` | 动作/附赠/反应/移动/结束回合 | 否 | 动作栏/高亮/输入 |
| `Prompt` | 当前队首提示 + 选项 | 否 | Prompt 模态 |
| `GameEvent[]` | 事实描述 | 否 | 动画/日志 |
| `commandLog` | Command/Respond 记录 | 否 | 回放/审计 |

- 悬停详情不需要新消息：UI 从 `snapshot.units` + `DerivedSheet` + `legal` 组合（全信息 MVP）。
- 未来隐藏信息：`viewFor(seatId)` 过滤 `units/order/sheets/legal/prompt`；权威状态仍完整，客户端只拿视图。

### 10.3 消息与同步表

| 阶段 | Host → 客户端 | 客户端 → Host | 必须包含 |
|---|---|---|---|
| Join/Welcome | 完整快照 + `snapshotHash` + `seed` + `commandLog` + `seatId` + `legal` + `sheets` + `pendingPrompt` | Join | 版本/contentHash/ruleset/座位 |
| 遭遇开始 | `Snapshot`/`Result` + `InitiativeRolled`/`TurnStarted` | — | `phase`、`order`、`initiative`、`round`、`activeIndex`、`economy`、`units`、`sheets`、`legal` |
| 回合开始 | `Result` + `TurnStarted` | — | 同上 + active unit 的 `legal` |
| 移动 | `Result` + `Moved` + 可选 `pendingPrompt` | `Command(Move)` | 路径/花费/最终位置、更新后的 `legal`、prompt |
| 攻击/施法/动作 | `Result` + 事件 + 可选 prompt | `Command(Attack/CastSpell/...)` | 动作 id/目标/骰子/伤害/条件、经济、`legal`、prompt |
| 附赠/额外动作 | `Result` + 事件 | `Command(BonusAction/...)` | 费用类别、剩余次数、`legal` |
| 反应 | `Result.pendingPrompt` | `Respond` | prompt kind、触发上下文、选项/费用、seat |
| 结束回合 | `Result` + `TurnEnded`/`RoundEnded`/`RoundStarted`/`TurnStarted` | `Command(EndTurn)` | 下一 active、round、economy、`legal` |
| 战斗结束 | `Result` + `EncounterEnded` | — | `phase=ended`、`outcome`、最终快照 |
| 重连/漂移 | `Snapshot` | `Resync` | 完整快照 + hash |

规则：

- 每个 accepted Command/Respond 返回完整快照（现状）；事件先播、快照后应用。
- `snapshotHash` 必须校验；不一致 `Resync`；当前客户端尚未校验，实现时补。
- `commandId` 幂等；`Respond` 计划增加 `commandId` 与参数。
- `pendingPrompt` 非空时只接受 `Respond`；其他命令 `PENDING_PROMPT`。
- 全信息 MVP：同一快照/事件广播给所有座位；`legal` 只对 active actor 有意义；`viewFor` 为未来过滤边界。
- `Welcome` 当前缺 `snapshotHash`；计划补上。
- `Resync.sinceSeq` 当前被忽略；本文定义“全量快照”为 MVP，增量协议后续。
- 命令日志只在 `Welcome` 发送；回放 = seed + commandLog + 内容清单。

### 10.4 确定性/哈希

进哈希：

- `schemaVersion`、`ruleset`、`seed`、`rng`、`effectSeq`；
- `phase`、`outcome`、`round`、`order`、`initiative`、`activeIndex`；
- `units`（含位置/HP/经济/条件/effects/readied 相关）；
- `pending`、`readied`、`usedThisTurn`、`usedThisRound`。

不进哈希：

- `DerivedSheet`、`LegalActions`、`Prompt`、`GameEvent`、UI 状态。

排序：

- `order` 按先攻固定；
- `initiative` 键排序；`used*` 排序；`readied` 按 id 排序；
- `units` 数组顺序稳定（生成时固定，不按 Map/Set 遍历）。

禁止：

- `Date.now`、`performance.now`、`Math.random`、locale/时区依赖；
- 在规则层等待/回调/定时器；
- 用增量 patch 替代完整快照。

### 10.5 版本策略

- 本轮：只写文档；不改代码、不升 `schemaVersion`/`PROTOCOL_VERSION`/`astVersion`、不动金标。
- 实现时（建议统一批次）：
  - `GameState.schemaVersion` 3→4：计数经济、`phase/outcome`、`initiative`、`readied`、`usedThis*`、泛化 `pending`。
  - `PROTOCOL_VERSION` 4→5：`Command`/`Prompt`/`Respond`/`LegalActions` 形状变化；`Welcome` 补 `snapshotHash`；`Respond` 加 `commandId`/参数。
  - 内容 `schemaVersion`/`astVersion` 若新增动作/法术字段，按 `DATA_FORMAT.md` 单独升版。
- 版本不一致：握手拒绝；不尝试兼容旧存档/旧内容。

### 10.6 同步序列示例

**一次攻击（无反应）**

1. 客户端 → `Command { commandId, command: Attack(unitId, targetId) }`。
2. Host `applyCommand`：校验资源/目标/射程 → 掷攻击 → 命中/伤害 → 扣动作。
3. Host → `Result { accepted:true, snapshot, snapshotHash, events:[AttackRolled, DamageDealt], pendingPrompt:null, legal, sheets }`。
4. 客户端先播事件，再应用快照；动作栏/先攻面板刷新。

**一次攻击（Shield 反应）**

1. 客户端 → `Command(Attack)`。
2. Host 掷攻击；命中后、伤害前创建 `Shield` pending，**不立即扣伤害**。
3. Host → `Result { accepted:true, snapshot, snapshotHash, events:[AttackRolled], pendingPrompt:{kind:"Shield", seat, trigger:{...}}, legal: empty, sheets }`。
4. 只有 `prompt.seat` → `Respond { commandId, promptId, optionId:"shield", slotLevel:1 }`。
5. Host 消耗 reaction/法术位，计算 AC 加值；若命中变为未命中，则不结算伤害；清 pending。
6. Host → `Result { accepted:true, snapshot, snapshotHash, events:[ReactionUsed, ...], pendingPrompt:null, legal, sheets }`。
7. 若反应者拒绝：`Respond { optionId:"decline" }`，不消耗资源，继续伤害结算。

**一次移动（借机攻击）**

1. 客户端 → `Command(Move { unitId, to })`。
2. Host 计算路径；若离开敌对触及且反应者有 reaction：
   - 不落地、不扣移动力；写入 `pending`；
   - `Result { pendingPrompt: OpportunityAttack, legal: empty, events: [] }`。
3. 反应者 `Respond accept`：消耗 reaction、掷攻击；可能 `DamageDealt`/`UnitDied`；队列继续或结束。
4. 队列结束后：落地、扣移动力、发 `Moved`；`Result { snapshot, events:[Moved], pendingPrompt:null, legal, sheets }`。
5. 若移动者死亡：清除 pending，不落地、不扣移动力；发 `TurnEnded`/下一个 `TurnStarted`（自动跳过）。

> 以上序列中的 `snapshotHash`、`commandId`（Respond）、通用 `Prompt` 为计划字段；当前实现只有基础攻击/借机攻击。

---

## 11. 当前实现 vs 目标

| 能力 | 当前 | 目标 | 阶段 |
|---|---|---|---|
| 先攻顺序 | `order` + `activeIndex`；点数丢弃 | + `initiative` 点数、初始 `TurnStarted`、死亡跳过 | P1 |
| 行动经济 | `action/bonusAction/reaction` 布尔 + 移动 | 计数 + grant/restriction + `usedThis*` | P1 |
| 动作 | Move/Attack/EndTurn | 完整核心动作 + CastSpell | P1–P3 |
| 附赠/额外 | `bonusAction` 未消费；无 Extra Attack | BonusAction、Extra Attack、Action Surge/Haste | P2 |
| 反应 | 借机攻击写死 `Prompt.kind` | 通用 Prompt/Respond、Shield/Counterspell、Readied | P3 |
| 施法 | CastSpell、法术位、VSM、区域、攻击/豁免已实现 | 专注、Counterspell/Shield 反应窗口 | P3 部分 |
| 合法性 | `moveCells/attackTargets/canEndTurn` | `actions/bonusActions/reactions/moveCells` + 禁用原因 | P1 |
| UI | 基础先攻/单位面板、点击 | 先攻揭示、悬停卡、动作栏、通用 Prompt、路径/区域预览 | P1–P4 |
| 协议 | 全量快照、基础 Prompt | `snapshotHash` 校验、通用 Respond、`viewFor` 边界 | P1–P3 |

实现顺序建议：

1. **P1**：计数经济、`Command`/`LegalActions` 扩展、先攻点数、初始事件、核心动作（Dash/Disengage/Dodge/Help/Hide/Search/UseObject）。
2. **P2**：附赠动作、Extra Attack、Action Surge/Haste、Ready + `usedThis*`。
3. **P3**：CastSpell/法术位/区域/攻击与豁免已实现子集；专注、通用 Prompt/Respond、Shield/Counterspell、Readied 仍待。
4. **P4**：UI 先攻揭示/悬停卡/动作栏/路径与区域预览、条件/死亡豁免、无障碍。

每阶段：升版本、补测试/金标、更新 HANDOFF §15 与 PROJECT_MAP。

---

## 12. 边界与不变量

- 死亡/失能行动者必须自动跳过，不得 `NOT_ACTIVE` 死锁。
- `legal` 与 `applyCommand` 使用同一套敌对/目标/射程判断；不得出现 UI 可点但引擎拒绝的“合法目标”。
- 同时反应：确定性队列；一次一个；接受消耗 reaction；拒绝不消耗；链式 Prompt 有深度上限。
- 断线/超时/AI：host 策略；引擎无定时器；策略结果仍走 `Respond`。
- 重复 `Respond`：计划用 `commandId` 幂等；不得二次结算。
- Ready 到期、专注打断、死亡豁免、条件回合钩子必须由引擎在固定时点处理。
- 全信息 MVP：所有座位看到同一快照；`viewFor` 为未来隐藏信息边界，UI 不得自行隐藏规则。
- UI 不推导 `legal`；动画后以快照为准；事件不含美术信息。
- 先攻/揭示是表现层：不得改变顺序、经济或哈希。

---

## 13. 推迟项

| 项 | 状态 | 说明 |
|---|---|---|
| 隐藏信息 / 战争迷雾 | 推迟 | MVP 全信息；`viewFor` 边界预留 |
| 突袭（surprise）细节 | 推迟 | 2024 投先攻劣势；具体流程后续 |
| 掩体 / 视线 / 射程惩罚 | 推迟 | 见 HANDOFF §7.3；当前攻击无 LOS/cover |
| 困难地形 / 站起 / 强制移动 / 传送 | 推迟 | 移动循环预留 `MoveCell`/事件 |
| 飞行 / 游泳 / 攀爬 / 骑乘 | 推迟 | 速度模式已建模，复杂规则后续 |
| 擒抱 / 推撞的完整规则 | 推迟 | Attack 变体预留；具体条件/移动后续 |
| 物件交互细节 | 推迟 | `UseObject`/`Interact` 命令预留；WorldObject 未实例化 |
| 法术成分 / 材料 / 升环 | 已实现子集 | VSM 结构检测、环位、`CastSpell`、攻击/豁免、`ScaledAmount` 见 [SPELL_FORMAT.md](SPELL_FORMAT.md)；专注/材料库存/反应法术仍待 |
| 专长 / 多职业 / 特性授予 | 推迟 | `ActionGrant`/`Restriction` 预留 |
| AI 对手 / 自动反应策略 | 推迟 | host 策略入口；引擎不内置 AI |
| 网络延迟补偿 / 客户端预测 | 推迟 | 当前 host 权威、无预测 |
| 撤销 / 回放 UI | 推迟 | commandLog + seed 已支持重放；UI 后续 |
| 条件/死亡/专注的完整结算 | 推迟 | 循环钩子已定义；规则实现后续 |

---

## 14. 与其他文档的关系

- 命令/事件/AST/版本：[DATA_FORMAT.md](DATA_FORMAT.md) §7、§8。
- 物品：[OBJECT_FORMAT.md](OBJECT_FORMAT.md)。
- Effect/区域：[EFFECT_FORMAT.md](EFFECT_FORMAT.md) §5。
- 地图/放置物件/移动/区域/portal：[MAP_FORMAT.md](MAP_FORMAT.md) §7–§9。
- Trigger/Probe、Ready/反应条件：[TRIGGER_PROBE.md](TRIGGER_PROBE.md)。
- Spell schema、VSM 门槛与环位：[SPELL_FORMAT.md](SPELL_FORMAT.md)。
- 架构契约/不变量/协议：[HANDOFF.md](../HANDOFF.md) §5、§7、§8。
- 目录与状态：[PROJECT_MAP.md](../PROJECT_MAP.md)。
