# RULESETS.md — 规则集边界

本文说明通用战斗进程与规则集的代码边界及接入方式。战斗状态与命令契约见 [GAME_LOOP.md](GAME_LOOP.md)。

## 边界

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| 规则集 | `engine/rulesets/<id>/` TypeScript 模块 | 实现具体规则，不读文件、不依赖内容 loader |
| 通用循环 | `engine/core/loop/` | 遭遇/轮/回合推进、挂起帧、事件上限、结局判定、Prompt id |
| 依赖方向 | `engine/core/loop` 不得 import `engine/rulesets/*` | 组合根显式注入规则集 |
| 规则集注册 | `engine/rulesets/index.ts` 静态映射 | 按规则版本选择引擎与遭遇工厂 |
| 规则无关能力 | `engine/core/{dice,area,probes,effects,map}/` | 骰子、区域几何、ProbeBus、AST 求值、地图契约 |
| 内容读取 | `engine/content/`（Node 侧） | 读取/校验 pack 与实体；不执行规则 |
| 2024 规则 | `engine/rulesets/dnd2024/` | 先攻、经济、移动/攻击/施法、借机攻击、派生、合法动作、Effect 执行 |
| 共享契约 | `shared/{state,protocol,replay,area,effect,spell,map,...}.ts` | wire/内容/回放 schema 与纯工具 |

## 通用契约（摘要）

`Ruleset` 接口（`engine/core/loop/contract.ts`）提供：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `rollInitiative` | 状态 + RNG | 给出权威 `order` |
| `isEligible` | 状态 + 单位 | 判断是否可行动，供自动跳过 |
| `onTurnStart` / `onTurnEnd` | 状态 + 事件输出 | 回合钩子（经济重置等） |
| `checkOutcome` | 状态 | 返回 `victory\|defeat\|retreat\|null` |
| `handleCommand` / `respond` | 状态 + 命令/响应 | 返回 `{ accepted, state, events, suspend? }` |
| `suspend` | `{ resume }` | 可 JSON 序列化的挂起数据，不含闭包 |
| `legal` / `sheets` | 状态 | 投给 UI 的合法动作与派生表 |
| `lifecycleEvent` | 通用生命周期事件 | 转为规则集事件联合 |
| `onEvent` | 状态 + 事件 | 事件后置钩子；只改状态/追加事件，不挂起 |

通用层负责：遭遇开始/结束顺序、轮与回合推进、不可行动者跳过、事件上限、`prompt:<seq>` 分配与 Respond 门禁。挂起帧以数组保存，`Respond` 只匹配栈顶 Prompt，恢复后继续原结算。

## 新增规则集

1. 新建 `engine/rulesets/<id>/` 实现 `Ruleset`；保留通用状态字段。
2. 在 `engine/rulesets/index.ts` 注册静态映射。
3. 组合根显式注入引擎与遭遇工厂；不修改 `engine/core/loop/`。
4. 运行 `npm run typecheck` 与相关冒烟/桌面 UI 观察；wire 形状变化时单独升 `schemaVersion`/`PROTOCOL_VERSION`。
