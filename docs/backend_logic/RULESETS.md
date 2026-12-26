# RULESETS.md — 规则集边界

本文说明通用战斗进程与规则集的代码边界及接入方式。战斗状态与命令契约见 [GAME_LOOP.md](GAME_LOOP.md)。

## 边界

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| 规则集 | `engine/rulesets/<id>/` TypeScript 模块 | 实现具体规则，不读文件、不依赖内容 loader |
| 通用循环 | `engine/core/loop/` | 遭遇/轮/回合推进、挂起帧、事件上限、结局判定、Prompt id |
| 依赖方向 | `engine/core/loop` 不得 import `engine/rulesets/*` | 组合根显式注入规则集 |
| 规则集注册 | `engine/rulesets/index.ts` 静态映射 | 按规则集 id 选择引擎与遭遇工厂 |
| 规则无关能力 | `engine/core/{dice,area,probes,effects,map}/` | 骰子、区域几何、ProbeBus、AST 求值、地图契约 |
| 内容读取 | `engine/content/`（Node 侧） | 读取/校验 pack 与实体；不执行规则 |
| 2024 规则 | `engine/rulesets/dnd2024/` | 先攻、经济、移动/攻击/施法、统一瞄准/轨迹解析（`aim/`）、战争迷雾视线/记忆/投影（`visibility/`）、借机攻击、派生、合法动作、Effect 执行 |
| 共享契约 | `shared/{state,protocol,replay,area,effect,spell,map,aim,fog,...}.ts` | wire/内容/回放 schema、瞄准与迷雾视图契约、纯工具 |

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
| `afterCommit` | 上一状态 + 新状态 + 事件 | 可选提交后钩子；在结算/自动推进/结局判定后、哈希前调用，2024 规则更新迷雾记忆 |
| `fogView` | 状态 | 可选观察者 `FogView` 投影，附加到 Welcome/Snapshot/Result |
| `fogEvents` | 上一状态 + 新状态 + 事件 | 可选迷雾事件流投影；Result 同时保留完整 events |

通用层负责：遭遇开始/结束顺序、轮与回合推进、不可行动者跳过、事件上限、`prompt:<seq>` 分配与 Respond 门禁。挂起帧以数组保存，`Respond` 只匹配栈顶 Prompt，恢复后继续原结算。

## 2024 战争迷雾规则常量

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `EYE_HEIGHT_FT` | `5` 尺 | 观察者眼高采样层 |
| `CELL_SAMPLE_HEIGHT_FT` | `1` 尺 | 格点覆盖采样高度（中心 + 四角内缩 1/4 格） |
| `BODY_HEIGHTS_FT` | `[1, 3, 5]` 尺 | 目标身体采样高度；配合 3×3 内缩 1/4 格水平点 |
| `SAMPLE_INSET` | `0.25` 格 | 眼点、地面点、身体点的格内缩距离 |
| 视野距离 | 目标采样点光照 | `bright`/`dim` 不限距；`dark` 取 `max(senses[].rangeFt)`（3D Euclidean 英尺）；无感官仅自身格 |
| 感官语义 | `darkvision`/`blindsight`/`tremorsense`/`truesense` | 当前统一按同一套三维射线遮挡与最大距离处理；差异化穿透语义待后续 |
| 遮挡判定 | 墙、`blocksSight` 地形（`opaque:false` 除外）、关闭物件、边界 | 与 `aim/trace.ts` 共用 `propagation.ts` 阻挡谓词与三维步进 |
| 单位暴露 | 任一“眼点→身体点”射线可见 | 与格点 `coverage` 独立；部分遮挡格上的单位可因露出身体一点而可见 |
| 先攻揭示 | 非队伍单位在实时队伍视野内行动 | 提交命令前后位置、Moved 路径或可见行动命中实时视野即永久记入 |
| 预览阈值（UI 展示） | `coverage < 1` 或被阻挡/修正 | 攻击请求格显示虚线黄框；未完全实时可见时不展示实际修正/目标 |

## 连续瞄准与 2024 分类补充

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| 连续坐标 | `AimPoint { x, y, z }` | x/y 格单位（±0.5 格边）；z 连续层号（层间 elevation 插值，顶层按 heightFt 延伸） |
| 单位空间 | 整格方形 `[x-0.5,x+0.5)` × `[y-0.5,y+0.5)` × 层垂直带 | 所有活动生物阻挡（含友方，排除来源；死亡不阻挡）；寻路绕开单位，允许终点位于目标单位空间 |
| 可落点层格 | 同层格有 `tile`（存在且 `opaque !== false`）或有任意单位 | 空洞且无单位的位置不可选为请求落点/区域原点（`idealAimCells`/`isIdealAimPoint`/命令校验统一过滤，连续请求按归属格判定） |
| 连续碰撞 | `aim/collision.ts`、`aim/config.ts` | 线段/弧线采样 + 二分精确接触点；墙/阻挡地形/关闭物件/边界/单位共用同一阻挡谓词 |
| 连续寻路 | `aim/methods.ts` | `pathSearch` 拓扑 + 连续 shortcut；`style`/`curveTension`/`sampleStepFt` 轨迹参数；不可达取可达区域最近连续落点 |
| 区域形状补充 | `point/sphere/cube/cone/line/cylinder/emanation`；`origin.kind='self'` | `resolveAreaCells` 接受连续原点与整数格心兼容的格心归属；`line`（length/width/axis）、`cylinder`（radius/height）、`emanation`（半径发散） |
| 状态效果 | `condition` 内容实体 + `ConditionInstance` | 每级完整定义（modifiers/rules/vision）、stacking、时限边界递减、Probe/事件规则、`applyCondition`/`changeConditionLevel`/`removeCondition`；见 CONDITION_FORMAT |
| 区域效果云 | `area_effect` 内容实体 + `map.areas` | 动态云 cells/origin/tags/duration/vision/rules；成员进入离开、重叠、推移、物件伤害、光照/视线覆盖；见 AREA_EFFECT_FORMAT |
| 事件后置顺序 | Effect → 条件规则 → 区域规则 → Moved 跨界 → 边界时限递减 | 追加事件进入 FIFO 队列；确定性排序与深度/数量上限 |
| 检定自然 1 | 武器攻击 / 法术攻击 / 豁免检定 d20=1 | 无论 AC/DC 与加值必定大失败：攻击不命中且不暴击，豁免 `success=false`（不半伤）；自然 20 仍仅攻击暴击 |
| 2024 分类审计 | 传播方式 + targeting + area + resolution + 升环 | 多射线重复攻击/逐发检定、持久区域与掩体/LOS 细则暂留 RESERVED |

## 新增规则集

1. 新建 `engine/rulesets/<id>/` 实现 `Ruleset`；保留通用状态字段。
2. 在 `engine/rulesets/index.ts` 注册静态映射。
3. 组合根显式注入引擎与遭遇工厂；不修改 `engine/core/loop/`。
4. 运行 `npm run typecheck` 与相关冒烟/桌面 UI 观察；wire 形状变化时单独升 `schemaVersion`/`PROTOCOL_VERSION`。
