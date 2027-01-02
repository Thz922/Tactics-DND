# RULESETS.md — 规则集边界

本文说明通用战斗进程与规则集的代码边界及接入方式。战斗状态与命令契约见 [GAME_LOOP.md](GAME_LOOP.md)。

## 边界

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| C# 核心库 | `godot/engine/TacticsDND.Core/` | 纯契约/循环/骰子/区域几何/Probe/Effect/状态 DOM 模型、JS 兼容 canonical JSON 与 FNV-1a 哈希；不引用 Godot、不做 I/O |
| C# 行动 AI | `godot/engine/TacticsDND.Ai/` | 纯求解：移动图距离场、锚点场、关系带场、评分场、动作期望求和与单命令选择；只引用 Core |
| C# 2024 规则集 | `rulesets/dnd2024/` | 编译期类库（不动态加载外部 DLL），实现 `IRuleset`：先攻、经济、移动/攻击/施法、统一瞄准/轨迹解析、战争迷雾视线/记忆/投影、借机攻击、派生、合法动作、Effect 执行；`DndAiOracle` 提供 AI 的移动图、攻击候选与期望特征 |
| C# 内容读取 | `godot/engine/TacticsDND.Content/` | 读取/校验 resourcepack（`PackLoader`/`PackValidator`）、地图编译与 `.tiles` 编解码（`MapLoader`/`TileCodec`）、目录构建；不执行规则 |
| C# 组合与网络 | `godot/engine/TacticsDND.Engine/` | 内容加载注入、遭遇工厂、`LocalEngine`、`GameHub`、协议编解码、回放、最小 WebSocket 服务端与 UDP 发现 |
| 工具 | `godot/engine/TacticsDND.Tools/` | `validate-pack` 资源包校验与 `map-tiles` 地图二进制工具 |
| 一致性测试 | `godot/engine/TacticsDND.Conformance/` | 黄金样张、工具与 `.tiles` 检查；`godot/tests/fixtures/` 为冻结基线 |
| 依赖方向 | `TacticsDND.Core` 不得引用 `TacticsDND.Rulesets.*` 或 `TacticsDND.Content`/`Engine` | 组合根显式注入规则集与内容 |
| 规则集注册 | `godot/engine/TacticsDND.Engine/LocalEngine.cs` 显式装配 | 按规则集 id 选择 `IRuleset` 与遭遇工厂 |

## 通用契约（摘要）

`IRuleset` 接口（`godot/engine/TacticsDND.Core/Loop.cs`）提供：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `RollInitiative` | 状态 + RNG | 给出权威 `order` |
| `IsEligible` | 状态 + 单位 | 判断是否可行动，供自动跳过 |
| `OnTurnStart` / `OnTurnEnd` | 状态 + 事件输出 | 回合钩子（经济重置等） |
| `CheckOutcome` | 状态 | 返回 `victory\|defeat\|retreat\|null` |
| `HandleCommand` / `Respond` | 状态 + 命令/响应 | 返回 `{ accepted, state, events, suspend? }` |
| `suspend` | `{ resume }` | 可 JSON 序列化的挂起数据，不含闭包 |
| `Legal` / `Sheets` | 状态 | 投给 UI 的合法动作与派生表 |
| `LifecycleEvent` | 通用生命周期事件 | 转为规则集事件联合 |
| `OnEvent` | 状态 + 事件 | 事件后置钩子；只改状态/追加事件，不挂起 |
| `AfterCommit` | 上一状态 + 新状态 + 事件 | 提交后钩子在结算/自动推进/结局判定后、哈希前调用，2024 规则更新迷雾记忆 |
| `FogView` | 状态 | 观察者 `FogView` 投影，附加到 Welcome/Snapshot/Result |
| `FogEvents` | 上一状态 + 新状态 + 事件 | 迷雾事件流投影；Result 同时保留完整 events |
| `Probes` / `ProbeSkippedEvent` | — / 跳过信息 | 规则集探针注册与跳过事件 |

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
| 遮挡判定 | 墙、`blocksSight` 地形（`opaque:false` 除外）、关闭物件、边界 | 与 `AimTrace` 共用 `Propagation` 阻挡谓词与三维步进 |
| 单位暴露 | 任一“眼点→身体点”射线可见 | 与格点 `coverage` 独立；部分遮挡格上的单位可因露出身体一点而可见 |
| 先攻揭示 | 非队伍单位在实时队伍视野内行动 | 提交命令前后位置、Moved 路径或可见行动命中实时视野即永久记入 |
| 预览阈值（UI 展示） | `coverage < 1` 或被阻挡/修正 | 攻击请求格显示虚线黄框；未完全实时可见时不展示实际修正/目标 |

## 连续瞄准与 2024 分类补充

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| 连续坐标 | `AimPoint { x, y, z }` | x/y 格单位（±0.5 格边）；z 连续层号（层间 elevation 插值，顶层按 heightFt 延伸） |
| 单位空间 | 整格方形 `[x-0.5,x+0.5)` × `[y-0.5,y+0.5)` × 层垂直带 | 所有活动生物阻挡（含友方，排除来源；死亡不阻挡）；寻路绕开单位，允许终点位于目标单位空间 |
| 可落点层格 | 同层格有 `tile`（存在且 `opaque !== false`）或有任意单位 | 空洞且无单位的位置不可选为请求落点/区域原点（理想落点与命令校验统一过滤，连续请求按归属格判定） |
| 连续碰撞 | `rulesets/dnd2024/AimCollision.cs`、`AimConfig.cs` | 线段/弧线采样 + 二分精确接触点；墙/阻挡地形/关闭物件/边界/单位共用同一阻挡谓词 |
| 连续寻路 | `rulesets/dnd2024/AimMethods.cs` | 寻路拓扑 + 连续 shortcut；`style`/`curveTension`/`sampleStepFt` 轨迹参数；不可达取可达区域最近连续落点 |
| 区域形状补充 | `point/sphere/cube/cone/line/cylinder/emanation`；`origin.kind='self'` | 区域格点解析接受连续原点与整数格心兼容的格心归属；`line`（length/width/axis）、`cylinder`（radius/height）、`emanation`（半径发散） |
| 状态效果 | `condition` 内容实体 + `ConditionInstance` | 每级完整定义（modifiers/rules/vision）、stacking、时限边界递减、Probe/事件规则、`applyCondition`/`changeConditionLevel`/`removeCondition`；见 CONDITION_FORMAT |
| 区域效果云 | `area_effect` 内容实体 + `map.areas` | 动态云 cells/origin/tags/duration/vision/rules；成员进入离开、重叠、推移、物件伤害、光照/视线覆盖；见 AREA_EFFECT_FORMAT |
| 事件后置顺序 | Effect → 条件规则 → 区域规则 → Moved 跨界 → 边界时限递减 | 追加事件进入 FIFO 队列；确定性排序与深度/数量上限 |
| 检定自然 1 | 武器攻击 / 法术攻击 / 豁免检定 d20=1 | 无论 AC/DC 与加值必定大失败：攻击不命中且不暴击，豁免 `success=false`（不半伤）；自然 20 仍仅攻击暴击 |
| 2024 分类审计 | 传播方式 + targeting + area + resolution + 升环 | 多射线重复攻击/逐发检定、持久区域与掩体/LOS 细则暂留 RESERVED |

## 新增规则集

1. 在 `rulesets/<id>/` 新建类库实现 `IRuleset`；保留通用状态字段，不读文件、不引用 Godot、不引用其他规则集。
2. 在 `godot/engine/TacticsDND.Engine/` 组合根显式注册 `IRuleset` 与遭遇工厂。
3. 组合根显式注入引擎与遭遇工厂；不修改 `TacticsDND.Core` 的通用循环，不反向依赖具体规则集。
4. 运行 `dotnet build godot/engine/TacticsDND.Engine.sln`、`TacticsDND.Conformance` 与 `--phase1/2/3/4-smoke`；wire 形状变化时单独升 `schemaVersion`/`PROTOCOL_VERSION` 并同步格式文档。
