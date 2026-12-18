# RULESETS.md — 规则集边界与战斗全局进程

| 项 | 值 |
|---|---|
| 状态 | **已落地（最小子集）**：通用循环 + 2024 规则集隔离；生命周期事件、挂起/恢复、轮转、结局判定 |
| 入口 | 实现契约见 `engine/core/loop/contract.ts`；2024 实现在 `engine/rulesets/dnd2024/` |
| 不在本文件 | Probe/Effect 语法（见 TRIGGER_PROBE / EFFECT_FORMAT）；动作目录与完整循环（见 GAME_LOOP）；具体 5E 数值 |

本文说明**哪些代码属于规则集、哪些属于规则集无关的通用战斗进程**，以及如何替换或新增一个规则集。

---

## 1. 策略

- 规则集是**编译期纯函数模块**（TypeScript），不是数据插件。规则是代码，内容才是数据；Probe/Effect 的数据驱动留给 `engine/effects` 与规则集提供的内置 Probe/op/handler。
- **依赖方向单向**：`engine/core/loop` 不 import `engine/rulesets/*`，也不出现 5E 词汇；组合根（`engine/main.ts`、`engine/rulesets/index.ts`、TUI）显式选择具体规则集并注入。
- 本阶段**不抽象协议、快照 wire schema 和 UI**：`shared/state.ts` 仍是 2024 形状的跨端契约；先隔离规则执行层，第二个规则集真正出现后再拆 wire 协议。

---

## 2. 目录与职责

| 路径 | 职责 | 不负责 |
|---|---|---|
| `engine/core/loop/contract.ts` | `BattleState` 最小结构、`Ruleset` 接口、`Step`/`PendingFrame` | 任何具体规则 |
| `engine/core/loop/engine.ts` | `createBattleEngine(ruleset)`：`start/applyCommand/respond/preview`、Prompt id 分配、结局检查、自动跳过不可行动者 | 动作校验、伤害公式 |
| `engine/core/loop/lifecycle.ts` | 遭遇开始、轮/回合推进、`RoundEnded/RoundStarted` | 先攻怎么掷、经济怎么重置 |
| `engine/core/loop/events.ts` | 有界 FIFO 事件队列与事件后置钩子（Probe/Effect 入口） | 解释具体事件/效果 |
| `engine/core/loop/pending.ts` | 当前 Prompt/栈顶帧查询 | 借机攻击/护盾语义 |
| `engine/rulesets/index.ts` | 显式规则集清单：`'2024'` → 引擎 + 初始遭遇工厂（接收已加载内容注册表） | 通用循环逻辑 |
| `engine/core/map/contract.ts` | 编译地图/地图注册表/快照地图投影的类型与构造工具 | 读文件、具体规则 |
| `engine/core/dice/` | 规则无关骰子表达式解析、骰池/暴击投点、`ScaledAmount` 步数与投点（`expression/roll/scaled.ts`） | 内容类型、HP 结算 |
| `engine/core/area/` | 规则无关区域形状→格子（point/sphere/cube/cone/rect/circle）与目标集合映射（`contract/geometry/targets.ts`） | ValueExpr、地图读取、阵营/掩体 |
| `engine/core/spells/contract.ts` | `SpellRegistry` 纯接口与构造 | 读文件、施法执行 |
| `engine/content/{pack-content,map-loader,object-loader,map-codec,effect-loader,spell-loader}.ts` | 读取 pack 的 Effect/法术/物件/地图、交叉校验、RLE 二进制编解码 | 规则执行 |
| `engine/rulesets/dnd2024/` | 全部 2024 规则行为：先攻、经济、移动/攻击、借机攻击、合法性、派生、结局判定 | 网络、UI、内容加载 |
| `engine/scenarios/demo-duel.ts` | 演示遭遇：读取注入地图的地形/物件/出生点并启动绑定引擎 | 规则实现 |

2024 目录中另有 `area.ts`（把 `AreaSpec`/引用/地图适配为通用几何 + 敌友目标）与 `spells/targeting.ts`（只读 spell targeting → 目标/区域/`$spell` token）。`initiative.ts`、`turn.ts`、`combat.ts`、`legal.ts`、`grid.ts`（2024 距离/移动规则）、`identity.ts`、`derive/`、`views/`、`commands/{move,attack}.ts`、`reactions/opportunity.ts`、`probes/`（内置 query/computed/accumulator 定义与注册表）、`effects/{attach,apply}.ts`（挂载与事件触发执行）、`api.ts`（`createDnd2024Engine(maps)`）。规则集通过工厂 `createDnd2024Ruleset({ maps })` 注入只读地图注册表；不读文件，不 import `engine/content/*`。未来的 `ops/`、`handlers/` 也放在该目录。

通用骰子与区域模块被 Effect 投点、武器伤害、法术 `ScaledAmount`、法术/未来 Effect 区域与地图触发器共用；规则集适配器只注入地图尺寸、ValueExpr 解析结果与阵营谓词，不把 5E 规则写进 core。

Effect 定义读取/校验在 `engine/content/effect-loader.ts`（Node 侧，不在纯 core）；通用 trigger/value/dice 求值在 `engine/core/effects/`，只依赖 `shared/effect.ts`、ProbeBus 和 loop 契约；2024 负责把动作落到单位 HP/状态并产出 `DamageDealt`/`HealingDone`/`EffectSkipped`。

地图静态数据由 `engine/content/map-loader.ts` 编成 `CompiledMap` 后放入 `MapRegistry`；`legal`/`Move`/寻路只读 `state.map` 引用与注入的注册表。移动阻挡、物件占格、墙边/门与困难地形成本都在 2024 `grid.ts` 中按地图计算。

通用 ProbeBus（注册/派发/求值/上限/跳过）在 `engine/core/probes/`，只依赖 `shared/probe.ts` 与 loop 契约，不读取 2024 状态；`engine/core/loop/events.ts` 在调用 `ruleset.onEvent` 前先执行 `dispatchProbes`。

---

## 3. 通用契约（摘要）

- `BattleState`：`ruleset/seed/rng`、`phase`（`initiative|turn|ended`）、`outcome`、`round/order/activeIndex`、`promptSeq`、`pending`（通用挂起帧数组）。
- `Ruleset<S,C,E,L,P,D>`：
  - `rollInitiative`：给出权威 `order`；
  - `isEligible`：死亡/失能判定，供通用层跳过；
  - `onTurnStart` / `onTurnEnd`：重置经济等钩子；
  - `checkOutcome`：返回 `victory|defeat|retreat|null`；
  - `handleCommand` / `respond`：返回 `{accepted, state, events, suspend?}`；`suspend.resume` 必须是可 JSON 序列化的数据，不得是闭包；
  - `legal` / `sheets`：不透明投给表现层；
  - `lifecycleEvent`：把通用生命周期事件转成该规则集的事件联合；
  - `onEvent`（可选）：事件后置钩子，未来挂 Probe/Effect；当前只允许改状态与追加事件，不能挂起。
- 通用层拥有：遭遇开始/结束顺序、轮与回合推进、跳过不可行动单位、事件上限（深度 16、单次结算 256）、Prompt id（`prompt:<seq>`）与 Respond 门禁。
- 挂起与恢复：命令处理器或 `respond` 返回 `suspend`，通用层压帧并返回 `pendingPrompt`；`Respond` 只能匹配栈顶 Prompt。规则集把续体写进 `resume`，因此换 Prompt/链式选择不需要回调，回放与哈希保持确定。

---

## 4. 新增一个规则集

1. 新建 `engine/rulesets/<id>/`，实现 `Ruleset`；如果需要自己的状态字段，扩展 `BattleState` 并保留通用字段。
2. 在 `engine/rulesets/index.ts` 注册（编译期静态映射，不做动态 import）。
3. 组合根显式注入 `engine` 与 `createEncounter`；不要改 `engine/core/loop`。
4. 用 `npm run typecheck` 与 `npm run tui` 实际观察通用循环（启动/挂起/恢复/轮转/结局）；共享 wire 协议若需变化，再单独升 `schemaVersion`/`PROTOCOL_VERSION`。

不属于规则集：地图/内容加载、主题、效果解释器框架、网络/Hub、UI/TUI 渲染。
