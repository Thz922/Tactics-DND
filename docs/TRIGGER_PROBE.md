# TRIGGER_PROBE.md — 事件驱动的效果触发系统

| 项 | 值 |
|---|---|
| 状态 | **部分实现**：Probe 运行时（query/computed/accumulator）、ProbeBus、`GameState.probes`、2024 内置 Probe；Effect 的 trigger 组合树、damage 分段数组、loader 与 damage/heal/forEach 执行已落地；完整 Trigger/Action 目录与区域/持续时间仍为设计稿 |
| 范围 | Effect 的触发条件、逻辑组合、事件/变量观察（Probe）与数值取值 |
| 不在本文件 | 具体 Effect 动作 op（见 [DATA_FORMAT.md](DATA_FORMAT.md) §7.3）；Effect 结构/持续时间/目标/区域（见 [EFFECT_FORMAT.md](EFFECT_FORMAT.md)）；物品 traits/modifiers（见 [OBJECT_FORMAT.md](OBJECT_FORMAT.md)） |
| 运行时现状 | 事件管线已接入 ProbeBus（先 Probe 更新，再 `ruleset.onEvent`）；已有 12 种运行时事件（含 `ProbeSkipped`/`RoundEnded` 等生命周期事件）；触发器求值、效果时钟、Effect 执行尚未实现 |

本文件定义 **Effect 何时触发** 以及 **触发条件如何观察变量与事件**。它补充 `DATA_FORMAT.md` §7 的 AST，不重复定义动作 op、哈希或实体信封。

---

## 1. 术语与命名

| 术语 | 含义 |
|---|---|
| **Event** | 引擎发出的、带载荷的事实（`AttackRolled`、`DamageDealt`…） |
| **Trigger** | 一个带事件订阅的条件组；在匹配事件上求值为真/假 |
| **TriggerGroup** | `all`/`any`/`not` 组成的树，叶子是 Trigger；支持 `(A OR B) AND C` |
| **Condition** | 原子条件（比较、probe、已有谓词）或条件组 |
| **Probe** | 只读观察/取值器：查询状态、事件载荷，或累积事件；返回布尔/数字/字符串/单位 id 列表 |
| **Effect** | 触发后执行的有序动作列表（复用 `DATA_FORMAT.md` §7.3 的 AST op） |

### 1.1 为什么保留 `Probe`

- `Probe`（探针）同时覆盖「监听事件」「查询变量」「参与数值运算」，不暗示回调或 UI。
- `Observer` 更像 push 订阅，但无法自然表达数值查询；`Sensor` 偏物理；`Watcher` 偏监视；`Query` 只有拉取；`Scope` 不直观；`Signal` 是事件载体而非观察器。
- 命名方案：
  - `ProbeDefinition`：引擎注册的定义（id、kind、args、update/evaluate）。
  - `ProbeRef`：内容里的引用（id + args，或受限声明式）。
  - `ProbeRuntime`：有状态 accumulator 的运行时实例。
  - `ProbeContext`：求值上下文。
  - `ProbeHook`：事件调用 Probe 的更新接口。
  - `ProbeBus`：dispatch / resolve 的引擎组件。
- 如果更偏好传统词，可把事件订阅接口叫 `ObserverHook`，但统一术语仍是 `Probe`。

---

## 2. Effect → Trigger → Probe 管线

```
Command
  └─ 基础结算产生 Events（现有 7 种 + 未来事件）
       └─ EventPipeline（未来实现）
            1. ProbeBus.dispatch(event)：更新订阅该事件的 accumulator
            2. 收集 Effect 的 TriggerGroup，按 priority/id 排序
            3. 求值 TriggerGroup（条件可调用 Probe）
            4. 执行命中的 Effect actions → 产生新 Events（有界队列）
            5. 产出 EffectTriggered / EffectExpired（未来事件）
```

- 所有步骤纯函数、确定性；事件链有上限（沿用 `DATA_FORMAT.md` §7.6 的 16 层）。
- 事件不进入 hash；状态（含 Probe accumulator）进入 hash。
- 没有事件日志；回放时重新执行命令即可重建事件与 Probe 状态。

---

## 3. Trigger 模型

### 3.1 结构

Effect 的 `trigger` 是单个组合树（不再有顶层 `events` 门和独立 `condition`）：

```json
{
  "trigger": {
    "op": "all",
    "args": [
      { "event": "AttackRolled", "probe": "engine.probe.isHit" },
      {
        "op": "any",
        "args": [
          { "event": "AttackRolled", "probe": "engine.probe.isCritical" },
          {
            "event": "AttackRolled",
            "left": {
              "probe": {
                "id": "engine.probe.hpPercent",
                "args": { "unit": { "ref": "$target" } }
              }
            },
            "cmp": "lte",
            "right": 50
          }
        ]
      }
    ]
  },
  "priority": 0
}
```

| 字段 | 说明 |
|---|---|
| `trigger` | `TriggerNode` 树：组合节点 `all/any/not`；叶子是 trigger probe |
| 叶子 `event` | 必填：事件 kind 或数组；不匹配的事件 → 叶子为 false |
| 叶子 `probe` | 布尔 ProbeRef（字符串或 `{ id, args }`） |
| 叶子 `left/cmp/right` | ValueExpr 比较（`eq/neq/lt/lte/gt/gte`）；与 `probe` 二选一 |
| 叶子只有 `event` | 事件匹配即真（纯事件触发，如 `ItemUsed`） |
| `priority` | Effect 间排序；默认 0，降序 |

- Effect 订阅的事件集合由所有叶子 `event` 的并集自动推导（loader 计算），无需单独维护 `events` 字段。
- 叶子 `probe` / 比较条件的 `args` 分别是 `ProbeRef` / `ValueExpr`；`ValueExpr` 支持字面量、`{ ref }`、`{ probe }` 与整数算术，不取随机数。
- 旧文档中的 Effect 级 `events`、`trigger.conditions` 写法已合并进上述叶子形式。

### 3.2 求值语义（关键）

- **同一事件求值**：TriggerGroup 每次在**当前事件**的上下文中求值；所有叶子看到同一个 `$event`、`$self`、`$target`、`$source`。
- 叶子匹配：`event.kind ∈ (leaf.events ?? effect.events)`；不匹配 → 叶子为 **false**。
- 匹配 → 求值叶子条件树；然后按 `all`/`any`/`not` 组合。
- 这直接支持 `(A OR B) AND C`。
- **跨事件 AND**（例如「本轮被火焰伤过 AND 半血以下」）不在 Trigger 树里等待多个事件；用 **accumulator Probe** 表达：

  ```json
  {
    "id": "C",
    "conditions": {
      "op": "gt",
      "left": {
        "probe": {
          "id": "engine.probe.damageTakenSince",
          "args": {
            "unit": { "ref": "$self" },
            "since": "roundStart",
            "damageType": "fire"
          }
        }
      },
      "right": 0
    }
  }
  ```

- **`not` 的陷阱**：`not A` 在「A 的事件不匹配」时可能意外为真。规则：
  - 只在同一事件的条件上使用 `not`（例如 `not hasCondition(prone)`）。
  - 不要把 `not` 包在带有不同 `events` 的叶子上。
  - 叶子的事件不匹配一律视为 false；Effect 级 `events` 是硬门。
- **短路**：`all` 遇到 false、`any` 遇到 true 可短路；顺序固定，确定性不受影响。
- **同一 Effect 只触发一次**：同一事件内即使多个叶子为真，也只执行一次 actions；如需多次，拆成多个 Effect 或用 `forEach`。

### 3.3 与内容 kind 的关系

- 内容 `effect`：`{ id, trigger: TriggerNode, actions: Action[] }`，自包含「何时触发 + 做什么」；事件订阅由 trigger 叶子推导。
- 内容 `trigger`：可复用的触发片段 `{ id, events, trigger, priority }`；`TriggerGroup` 的叶子可以写成 `{ "triggerId": "core.trigger.on_hit" }`，由加载器解析成对应子树。
- 物品/单位/地图可以挂载 `trigger` 实体；`trigger` 的动作可以引用 `effect` 实体。地图触发器的放置与 `$self=null` 语义见 [MAP_FORMAT.md](MAP_FORMAT.md) §5。
- 区分：**Trigger 只决定「何时」**；**Effect 只决定「做什么」**。两者不互相嵌套执行，避免循环。
- **Spell 的 VSM 施法门槛不是 TriggerNode/ProbeBus 的一部分**：它是 `CastSpell` 校验期间的同步只读状态检测（言语/姿势/材料），不订阅事件、不写 accumulator；spell 的 `effects[]` 也不声明事件 `trigger`。详见 [SPELL_FORMAT.md](SPELL_FORMAT.md) §4。
- Effect 的订阅事件集合是 trigger 叶子 `event` 的并集（loader 推导）；不再有独立的 Effect 级事件门。
- **一个 Effect 只有一组 actions**；同一 TriggerGroup 内多个叶子为真也只执行一次。不同 Trigger 需要不同动作时，拆成多个 Effect（各自有触发树与 actions），不要在一个 Effect 里按触发分支。`branch` op 可以处理动作内部的局部条件。

### 3.4 `once` / 触发频率

可选字段：

```json
{ "once": { "per": "event" } }
```

| `per` | 含义 |
|---|---|
| `event` | 每个匹配事件最多一次（默认） |
| `turn` | 每个回合最多一次 |
| `round` | 每轮最多一次 |
| `encounter` | 每场遭遇最多一次 |

实现可用一个内部 accumulator Probe 记录「已触发」；本轮只写规范。

---

## 4. 条件语法

在 `DATA_FORMAT.md` §7.2 基础上扩展：

| 形式 | 说明 |
|---|---|
| `all` / `any` / `not` | 逻辑组合；`args`/`arg` |
| `eq/neq/lt/lte/gt/gte` | 比较；`left`/`right` 是 `ValueExpr` |
| `probe` | 布尔 Probe：`{ "op": "probe", "probe": ProbeRef }` |
| 已有谓词 | `hasCondition`、`distance`、`isAlive`、`isHostile`、`hasTag`、`hasResource`、`canSee`、`inArea`、`isActiveTurn`、`hpAtMost` 保留为语法糖；内部可由 Probe 实现。`inArea` 对应 `engine.probe.inArea`；支持 `placement`/`effectInstance`/`inline` 三类区域查询：地图触发器见 [MAP_FORMAT.md](MAP_FORMAT.md) §5，效果区域见 [EFFECT_FORMAT.md](EFFECT_FORMAT.md) §5 |

`ValueExpr`：

```ts
type ValueExpr =
  | number | boolean | string
  | { dice: string }
  | { ref: string }                 // $self / $event / $args / $source / $target
  | { probe: ProbeRef }
  | { op: 'add' | 'sub' | 'mul' | 'div' | 'min' | 'max'; args: ValueExpr[] };
```

- Probe 可以出现在比较的 `left`/`right`，或动作的数值字段中（如 `damage.amount`）。
- 所有数值字段（伤害/治疗量、射程、DC、资源增减等）统一接受 `ValueExpr`；加载期按字段类型校验返回值。
- 算术只做整数运算；除法向下取整；深度/数量有上限。
- **Probe 参数里不允许再嵌套 Probe**（避免递归/环）；只允许字面量与 `ref`。
- 未知条件 op / 未知 Probe id：加载期整包拒绝；运行期不应出现（版本不符在握手期拦截）。
- 条件求值只读；不得修改状态、不得取随机数。
- 已有谓词（`hasCondition`、`distance` 等）保持可用；Probe 是增量能力，不强制迁移。

---

## 5. Probe 模型

### 5.1 三种 Probe

| `kind` | 是否订阅事件 | 用途 | 例子 |
|---|---|---|---|
| `query` | 否 | 读当前状态/事件/参数 | `hp`、`hasCondition`、`distance`、`isActiveTurn` |
| `computed` | 否 | 调用内置纯函数/派生 | `abilityMod`、`attackBonus`、`cover`、`canSee` |
| `accumulator` | 是 | 维护有界累积状态 | `damageTakenSince`、`movedSince`、`timesAttackedThisRound` |

返回值类型：`boolean | number | string | unitId | unitId[]`。数字为整数。

### 5.2 定义与引用

**引擎定义**（`engine/probes/` 注册，内容不可写）：

```ts
interface ProbeDefinition<P = JsonValue, V = ProbeValue> {
  id: string;                            // "engine.probe.damageTakenSince"
  kind: 'query' | 'accumulator' | 'computed';
  listensTo: readonly EventKind[];       // accumulator 专用；其他为空
  params: ZodType<P>;
  returns: 'boolean' | 'number' | 'string' | 'unitId' | 'unitId[]';
  initial: JsonValue;                    // accumulator 初始状态
  update?(state: JsonValue, event: GameEvent, ctx: ProbeContext): JsonValue;
  evaluate(state: JsonValue, ctx: ProbeContext & { args: P }): V;
}
```

**内容引用**：

```ts
type ProbeRef =
  | string                                        // "engine.probe.hp"
  | { id: string; args?: Record<string, ValueExpr> }
  | { kind: 'statePath'; path: string }           // 受限声明式
  | { kind: 'eventField'; path: string };         // 受限声明式
```

- 内置命名 Probe 覆盖大部分规则；声明式只允许路径读取（`$self.hp`、`$event.amount`），不允许函数调用/算术（算术用 `ValueExpr`）。
- 声明式路径只允许根 `$self`/`$event`/`$source`/`$target`/`$args` + 点路径；不允许下标、函数调用、模板字符串。
- 内容包不能注册新 Probe；新增 Probe 需要引擎发布，和 `handler` 一样。
- **Probe ≠ handler**：Probe 只读、返回一个值，供条件/公式使用；handler 执行动作，可能修改状态。两者都由引擎内置、按 id 注册，但接口与权限不同。不要用 Probe 触发副作用，也不要用 handler 做条件查询。

### 5.3 运行时实例（仅 accumulator）

```ts
interface ProbeRuntime {
  id: string;                      // "probe:3"，由 effectSeq 分配（或新 probeSeq）
  definitionId: string;
  ownerId: string;                 // effect/item/unit 实例 id
  args: Record<string, JsonValue>; // 附着时解析；accumulator 不允许依赖 $event
  state: JsonValue;                // 有界累积状态
  expiresAt: { kind: 'round' | 'turn' | 'owner'; value: number } | null;
}
```

- `GameState` 增加 `probes: ProbeRuntime[]`；按 `id` 排序后参与 hash。
- 只读 Probe 不建实例，按需求值。
- accumulator 的 args 在附着时解析；如果需要 `$event`/`$target`，就不能做成 accumulator，应改为 query 或在 Trigger 条件里比较。
- 生命周期跟随 owner（Effect/Item/Unit）；owner 移除时一并移除。

### 5.4 事件 → Probe 接口

```ts
interface ProbeContext {
  readonly state: Readonly<GameState>;
  readonly event: Readonly<GameEvent> | null;
  readonly owner: string | null;    // $self：item → 穿戴者
  readonly source: string | null;
  readonly target: string | null;
  readonly round: number;
  readonly activeIndex: number;
  readonly args: Readonly<Record<string, JsonValue>>;
}

interface ProbeHook {
  readonly listensTo: readonly EventKind[];
  onEvent(state: JsonValue, event: GameEvent, ctx: ProbeContext): JsonValue;
}

interface ProbeBus {
  register(probe: ProbeRuntime): ProbeRuntime[];
  unregister(probeId: string): ProbeRuntime[];
  dispatch(event: GameEvent, state: GameState): GameState;
  resolve(ref: ProbeRef, ctx: ProbeContext): ProbeValue;
}
```

**dispatch 伪代码**：

```ts
function dispatch(state: GameState, event: GameEvent): GameState {
  let next = state;
  for (const probe of [...state.probes].sort(byProbeId)) {
    const def = registry.get(probe.definitionId);
    if (!def || !def.listensTo.includes(event.kind)) continue;
    const updated: ProbeRuntime = {
      ...probe,
      state: def.update(probe.state, event, contextFor(next, event, probe)),
    };
    next = replaceProbe(next, updated);
  }
  return next;
}
```

**resolve 伪代码**：

```ts
function resolve(ref: ProbeRef, ctx: ProbeContext): ProbeValue {
  const { id, args } = normalize(ref);
  const def = registry.get(id);            // 未知 id：加载期已拒绝
  const resolvedArgs = def.params.parse(resolveArgs(args, ctx));
  if (def.kind === 'accumulator') {
    const runtime = findProbeRuntime(ctx.state, ctx.owner, id, resolvedArgs);
    return def.evaluate(runtime?.state ?? def.initial, { ...ctx, args: resolvedArgs });
  }
  return def.evaluate(def.initial, { ...ctx, args: resolvedArgs });
}
```

- **更新顺序**：owner id → definition id → runtime id；保证确定性。
- **求值顺序**：条件树从左到右、固定短路；同一事件内对同一 `(definitionId, resolvedArgs)` 可做局部 memo；有动作改变状态后清空 memo。
- **边界**：每个 owner 最多 16 个 Probe；accumulator JSON ≤ 1 KiB；每事件 Probe 求值 ≤ 256；Trigger 树深度 ≤ 8、节点 ≤ 64；事件链 ≤ 16；不允许多层嵌套 Probe。
- **实现位置（2026-12-18）**：通用运行时在 `engine/core/probes/{contract,bus}.ts`；2024 内置定义在 `engine/rulesets/dnd2024/probes/`；空值/非法/越界产出 `ProbeSkipped` 事件且不抛异常。
- **已实现内置 Probe**：query — `hp`、`hpPercent`、`isHit`、`isCritical`、`hasCondition`、`hasTag`、`isHostile`、`isActiveTurn`、`distance`；computed — `abilityMod`、`attackBonus`；accumulator — `damageTakenSince`、`movedSince`、`timesAttackedThisRound`。`inArea`/`resourceRemaining`/`cover`/`canSee` 与 Trigger/Effect 仍延后。
- **未知/非法**：加载期拒绝未知 Probe id、非法 args、返回类型不匹配；运行期异常产出 `ProbeSkipped`（不抛异常），与 `EffectSkipped` 一致。
- **`$self` 解析**：unit → 该单位；item → 穿戴者；spell → 施法者；map 级 trigger → null（沿用 `DATA_FORMAT.md` §7.1；地图触发器放置见 [MAP_FORMAT.md](MAP_FORMAT.md) §5）。`ProbeContext.owner` 是 `$self` 的解析结果；Probe 的 `ownerId` 是携带它的 Effect/Item/Unit 实例 id，两者可能不同。

### 5.5 内置 Probe 草案

| Probe id | kind | 返回 | 说明 |
|---|---|---|---|
| `engine.probe.hp` | query | number | 当前 HP |
| `engine.probe.hpPercent` | query | number | 0–100 |
| `engine.probe.isHit` | query | boolean | 当前事件是否为命中（读 `$event.hit`） |
| `engine.probe.isCritical` | query | boolean | 当前事件是否为暴击（读 `$event.critical`） |
| `engine.probe.hasCondition` | query | boolean | 是否拥有某状态 |
| `engine.probe.hasTag` | query | boolean | 生物/物品标签 |
| `engine.probe.isHostile` | query | boolean | 基于 faction |
| `engine.probe.isActiveTurn` | query | boolean | 是否当前行动者 |
| `engine.probe.distance` | query | number | 两单位/格距离（尺） |
| `engine.probe.inArea` | query | boolean | 单位是否在区域内；区域来自地图 placement、持久效果实例或 inline 几何（见 [EFFECT_FORMAT.md](EFFECT_FORMAT.md) §5） |
| `engine.probe.resourceRemaining` | query | number | 职业/物品资源剩余 |
| `engine.probe.abilityMod` | computed | number | 复用 `derive/abilities` |
| `engine.probe.attackBonus` | computed | number | 复用 `derive/attack` |
| `engine.probe.damageTakenSince` | accumulator | number | 监听 `DamageDealt`；可按伤害类型/来源过滤 |
| `engine.probe.movedSince` | accumulator | number | 监听 `Moved`；按 `TurnStarted`/`RoundStarted` 重置 |
| `engine.probe.timesAttackedThisRound` | accumulator | number | 监听 `AttackRolled` |

> 这些是**设计清单**，当前代码都不存在。新增 Probe 需要引擎发布；内容只能引用 id 或使用 `statePath`/`eventField`。

### 5.6 累积窗口与重置

`accumulator` 的参数可以声明重置窗口：

- `since: "encounter"`：遭遇开始；
- `since: "roundStart"`：每轮开始重置；
- `since: "turnStart"`：每个回合开始重置；
- 默认 `encounter`。

实现方式：Probe 的 `update` 监听 `RoundStarted`/`TurnStarted`，在状态里记录当前轮/回合并清零；`evaluate` 返回窗口内的聚合值。状态只存计数/总和/时间戳，不存完整事件列表；如确需列表，上限 8 条。

### 5.7 加载期校验清单

- 每个叶子的 `events` ⊆ `Effect.events`；`Effect.events` 非空。
- `not` 不得包裹带不同 `events` 的叶子。
- accumulator 的 args 只允许 `$self`/`$args` 与字面量；出现 `$event`/`$target` 直接拒绝。
- 同一 owner 下 `(definitionId, resolvedArgs)` 必须唯一；重复的 accumulator 在加载期拒绝，避免 `resolve` 歧义。
- Probe args 内不允许嵌套 `ProbeRef`。
- Trigger 树深度 ≤ 8、节点 ≤ 64；每 Effect 的 Trigger 叶子 ≤ 32。
- 未知条件 op、未知 Probe id、未知事件 kind、未知 `duration`/`since` → 整包拒绝。
- 返回值类型必须与使用位置匹配：布尔 Probe 只能用于 `probe` 条件；数字 Probe 只能用于比较/算术/数值字段。

---

## 6. 事件载荷要求（未来变更）

> Ready/反应 Prompt 的回合循环、选项参数与同步契约见 [GAME_LOOP.md](GAME_LOOP.md)。

Trigger/Probe 要工作，事件必须携带足够上下文。下表列出**目标载荷**及当前实现状态（2026-12-18 已补齐 `DamageDealt.sourceId`/`critical` 与可选 `damageType`、`RoundEnded`、`ProbeSkipped`；`AttackRolled` 的 action id、`HealingDone`、`Condition*`、`Effect*`、`Area*`、`PromptResolved` 仍待后续阶段）：

| 事件 | 目标载荷 | 当前缺口 |
|---|---|---|
| `AttackRolled` | attackerId、targetId、d20、total、ac、hit、critical、weaponActionId | 基本齐全；缺 action id |
| `DamageDealt` | sourceId、targetId、amount、damageType、hpAfter、critical、attackId | sourceId/critical 已有；`damageType` 可选（武器数据尚无类型）；attackId 待补 |
| `HealingDone` | sourceId、targetId、amount、hpAfter | 事件不存在 |
| `ConditionApplied` | sourceId、targetId、conditionId、duration | 事件不存在 |
| `ConditionRemoved` | sourceId、targetId、conditionId、reason | 事件不存在 |
| `EffectTriggered` | effectId、sourceId、targetId、triggerId | 事件不存在 |
| `EffectExpired` | effectId、sourceId、targetId、reason | 事件不存在 |
| `TurnStarted` / `TurnEnded` | unitId、round | 已有 |
| `RoundStarted` / `RoundEnded` | round | 已有 |
| `Moved` | unitId、path、costFt | 已有；可加 from/to |
| `AreaEntered` | areaId、triggerId、unitId、z；未来可加 effectInstanceId、sourceUnitId | 事件不存在；本轮地图区域触发器使用；持久效果区域后续扩展 |
| `AreaLeft` | 同上 | 同上 |
| `PromptResolved` | promptId、optionId、seat | 事件不存在 |

> 其余事件载荷仍按后续阶段扩展；没有 `sourceId` 的 `DamageDealt` 无法判断「谁造成的伤害」，现已由 2024 `resolveAttack` 提供。

### 6.1 事件命名与 EFFECT_FORMAT 的 trigger 标签

- **事件 kind 以运行时 `GameEvent.kind` 的 PascalCase 为准**（`AttackRolled`、`DamageDealt`…）。`DATA_FORMAT.md` §7.4 的 camelCase 列表是早期草案，后续需要对齐；避免两套名字。
- `EFFECT_FORMAT.md` §3 的 `trigger` 枚举（`onHit`、`onTurnStart`…）是**Effect 侧的语义标签**，不是事件 kind。实际订阅由 `Trigger.events` 表达。保留标签作为便捷写法，加载期映射到事件 kind：

| 物品标签 | 事件 kind | 备注 |
|---|---|---|
| `onHit` | `AttackRolled`（hit=true）或 `DamageDealt` | 需要来源判定用 `sourceId` |
| `onHitBy` | `DamageDealt`（target = self） | 需要 `sourceId` 区分攻击者 |
| `onUse` | `ItemUsed`（未来） | 事件不存在 |
| `onEquip` / `onUnequip` | `ItemEquipped` / `ItemUnequipped`（未来） | 事件不存在 |
| `onTurnStart` / `onTurnEnd` | `TurnStarted` / `TurnEnded` | 已有 |
| `onRoundStart` / `onRoundEnd` | `RoundStarted` / `RoundEnded`（未来） | `RoundEnded` 不存在 |
| `onDamageTaken` | `DamageDealt`（target = self） | 需要 `sourceId`、`damageType` |
| `passive` | 无事件；只贡献 Modifier 或常驻条件 | 不建议写成 Effect |

- `trigger` 标签是**语法糖**；真正求值的是 `TriggerGroup` + `events`。两者不一致时以 `events` 为准，并在加载期校验。

---

## 7. 状态、确定性与回放

- `GameState.probes: ProbeRuntime[]` 是权威状态的一部分；排序后参与 `hashState`。
- Probe 状态只含 JSON：布尔/整数/字符串/数组；禁止 `undefined`、类实例、`Map`/`Set`、浮点。
- 实例 id 由 `probeSeq` 分配为 `probe:<seq>`；当前与 `effectSeq` 分开，后续若 Effect 与 Probe 共用序列表再统一。
- 回放：命令重放出相同事件序列 → `ProbeBus.dispatch` 得到相同 Probe 状态 → 相同 hash。没有事件日志。
- 禁止：`Date.now`、`Math.random`、回调、定时器、异步；沿用 `HANDOFF.md` §8 不变量。
- 事件链有界；Probe 求值有界；超过上限产出 `EffectSkipped`/`ProbeSkipped`，不抛异常。

---

## 8. 生命周期

- **附着**：Effect/Item/Unit 挂载 TriggerGroup 时，解析其中的 accumulator Probe 引用，创建 `ProbeRuntime` 并写入 `GameState.probes`。
- **求值**：query/computed 不建实例，在 Trigger 条件或动作数值字段中按需 `resolve`。
- **更新**：事件到达时 `ProbeBus.dispatch` 更新匹配的 accumulator。
- **重置**：按 `since` 窗口在 `TurnStarted`/`RoundStarted`/遭遇开始时清零。
- **到期**：`expiresAt` 到达时移除实例；owner 移除（卸下/死亡/效果到期）时一并移除。
- **owner 绑定**：`ProbeRuntime.ownerId` 指向携带它的 Effect/Item/Unit 实例 id；`$self` 解析到单位 id（item → 穿戴者）存于 `ProbeContext.owner`，两者语义不同。

---

## 9. 示例

### 9.1 火焰长剑 on hit

```json
{
  "events": ["AttackRolled"],
  "trigger": {
    "op": "all",
    "args": [
      {
        "id": "hit",
        "conditions": { "op": "probe", "probe": "engine.probe.isHit" }
      }
    ]
  },
  "actions": [
    {
      "op": "damage",
      "target": { "ref": "$target" },
      "dice": "1d6",
      "damageType": "fire"
    }
  ]
}
```

### 9.2 `(A OR B) AND C`（命中/暴击 + 目标半血以下）

```json
{
  "events": ["AttackRolled"],
  "trigger": {
    "op": "all",
    "args": [
      {
        "op": "any",
        "args": [
          { "id": "hit", "conditions": { "op": "probe", "probe": "engine.probe.isHit" } },
          { "id": "crit", "conditions": { "op": "probe", "probe": "engine.probe.isCritical" } }
        ]
      },
      {
        "id": "halfHp",
        "conditions": {
          "op": "lte",
          "left": { "probe": { "id": "engine.probe.hpPercent", "args": { "unit": { "ref": "$target" } } } },
          "right": 50
        }
      }
    ]
  },
  "actions": []
}
```

### 9.3 本轮受到火焰伤害（accumulator）

```json
{
  "events": ["TurnStarted"],
  "trigger": {
    "op": "all",
    "args": [
      {
        "id": "hurt",
        "conditions": {
          "op": "gt",
          "left": {
            "probe": {
              "id": "engine.probe.damageTakenSince",
              "args": { "unit": { "ref": "$self" }, "since": "roundStart", "damageType": "fire" }
            }
          },
          "right": 0
        }
      }
    ]
  },
  "actions": []
}
```

### 9.4 本回合移动 ≥10 尺（accumulator + TurnStarted 重置）

```json
{
  "events": ["AttackRolled"],
  "trigger": {
    "op": "all",
    "args": [
      {
        "id": "moved",
        "conditions": {
          "op": "gte",
          "left": { "probe": { "id": "engine.probe.movedSince", "args": { "unit": { "ref": "$self" }, "since": "turnStart" } } },
          "right": 10
        }
      }
    ]
  },
  "actions": []
}
```

### 9.5 回合开始检查（query）

```json
{
  "events": ["TurnStarted"],
  "trigger": {
    "op": "all",
    "args": [
      {
        "id": "lowHp",
        "conditions": {
          "op": "lte",
          "left": { "probe": { "id": "engine.probe.hpPercent", "args": { "unit": { "ref": "$self" } } } },
          "right": 25
        }
      }
    ]
  },
  "actions": []
}
```

---

## 10. 命名：Probe 的替代词

| 词 | 优点 | 缺点 | 结论 |
|---|---|---|---|
| **Probe** | 同时覆盖监听/查询/取值，无回调暗示 | 略偏硬件 | **采用** |
| Observer | 熟悉、明确的 push 语义 | 无法自然表达数值查询 | 备选（事件订阅接口可用 ObserverHook） |
| Sensor | 直观的观察器语义 | 偏物理/硬件 | 不采用 |
| Watcher | 熟悉 | 偏监视，不表达取值 | 不采用 |
| Query | 精确的拉取语义 | 无累积/订阅含义 | 仅用于 query 子类命名 |
| Scope | 简短 | 不直观，与变量作用域混淆 | 不采用 |
| Signal | 事件载体/响应式常见 | 是载体而非观察器 | 不采用 |

---

## 11. 校验与边界

加载期：

- 未知条件 op、未知 Probe id、未知事件 kind、未知 `duration`/`since` → 整包拒绝。
- `events` 非空；叶子 `events` ⊆ Effect `events`；`not` 不包裹异事件叶子。
- accumulator 的 args 无 `$event`/`$target`；Probe args 不嵌套 `ProbeRef`；同一 owner 下 `(definitionId, resolvedArgs)` 唯一。
- 返回值类型与使用位置匹配。

运行期（前向兼容）：

- 未知/非法 → `ProbeSkipped`，不抛异常（对齐 `EffectSkipped`）。
- Trigger 树深度 ≤ 8、节点 ≤ 64；每 Effect 叶子 ≤ 32；每 owner Probe ≤ 16；accumulator JSON ≤ 1 KiB；每事件 Probe 求值 ≤ 256；事件链 ≤ 16。

---

## 12. 与现有文档的关系

- 动作 op、值引用、哈希、AST 边界：[DATA_FORMAT.md](DATA_FORMAT.md) §7。
- Effect 结构/触发/持续时间/目标/区域：[EFFECT_FORMAT.md](EFFECT_FORMAT.md)。
- 物品 traits / modifiers / effects 挂载：[OBJECT_FORMAT.md](OBJECT_FORMAT.md)。
- 资源包文件分布、资产键与示例包：[RESOURCE_PACK.md](RESOURCE_PACK.md)。
- Spell、VSM 施法门槛（非 Trigger）与环位：[SPELL_FORMAT.md](SPELL_FORMAT.md)。
- 纯函数 / 确定性 / 无回调不变量：[HANDOFF.md](../HANDOFF.md) §8。

---

## 13. 推迟项

- 其余事件载荷扩展（`AttackRolled.actionId`、`HealingDone`、`Condition*`、`Effect*`、`Area*`、`PromptResolved` 等）。
- TriggerGroup/条件树求值、Effect action 执行与 EffectInstance 生命周期（Stage 2）。
- 效果持续时间/时钟与 Effect owner 自动附着/清理。
- `trigger` 标签到事件 kind 的加载期映射。
- `inArea`、`resourceRemaining`、`cover`、`canSee` 等依赖地图/内容/视线的 Probe。
- 完整 `ValueExpr`/`ProbeRef` 内容 AST 解析与加载期校验（Probe 运行时目前接收已解析 JSON args）。
