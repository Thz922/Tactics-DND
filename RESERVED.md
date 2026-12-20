# RESERVED.md

本文件是工程中**唯一**记录待实现、未实现与搁置项的位置。完成一项即删除对应条目；其他文档不重复维护待办。

## 战斗循环与规则

- 完整动作目录：Dash、Disengage、Dodge、Help、Hide、Ready、Search、UseObject、BonusAction、Interact。
- 计数式行动经济与授予/限制：`actionsRemaining`/`bonusActionsRemaining`/`reactionsRemaining`、`attacksRemaining`、`usedThisTurn`/`usedThisRound`、Extra Attack、Action Surge、Haste 等。
- 通用 Prompt/Respond 与反应窗口：Shield、Counterspell、Ready、通用 Choice；反应链深度限制与重复 Respond 幂等。
- 法术专注、持续法术实例与持续时间结算；专注豁免/打断；`ConcentrationChanged` 等事件。
- 反应法术触发条件与反应施法流程（`reaction` 仅声明施法时间）；仪式施法与分钟/小时施法、休息与法术位恢复。
- 材料库存事务：消耗品移除/数量扣减、背包嵌套查找、价值换算；高价值材料库存消耗。
- 先天施法、物品/卷轴施法来源、法术卷轴引用与消耗、学习/准备法术变更；多职业施法者等级表；升环影响目标数/投射物数等非金额字段。
- 条件与状态完整结算：施加/移除效果动作与事件、持续时间、死亡豁免、回合钩子；条件内容 schema 与 loader。
- 反应/条件相关事件载荷补齐：`AttackRolled.actionId`、`ConditionApplied/Removed`、`ItemUsed`、`ItemEquipped/Unequipped`、`AreaEntered/Left`、`PromptResolved`、`EffectExpired` 等，以及 `inArea`、`resourceRemaining`、`cover`、`canSee` 等 Probe。
- 复现规则细节：突袭、掩体/视线/射程惩罚、困难地形之外的站起、强制移动、传送、飞行/游泳/攀爬/骑乘、擒抱/推撞、专长/多职业/特性授予。
- 先攻细节：保留先攻点数、完整初始事件顺序等细化；当前以 `order` + `activeIndex` 驱动。
- 预览接口：`preview(state, command)` dry-run 投影（路径/花费/借机警告/命中与区域预览）；客户端 `snapshotHash` 校验；网络延迟补偿/客户端预测。

## Effect / Trigger 运行期

- Effect 剩余动作：`applyCondition`、`removeCondition`、`move`、`attack`、`rollSave`、`rollCheck`、`modifyResource`、`spawnUnit`、`removeUnit`、`useEffect`、`branch`、`prompt`、`handler`、`emitEvent`。
- Effect 区域动作执行：`$area` 上下文、`forEach` 遍历区域单位、持久区域、`movesWith`、EffectInstance 生命周期与叠加、持续时间 tick、`EffectExpired`。
- Effect 级 `uses`/`consume` 运行期与充能恢复；物品内联 `actions` 的 AST 校验与执行。
- Trigger/条件树完整内容加载校验与 `trigger` 实体 kind 的加载器；可复用 Trigger 片段解析。
- 事件载荷补齐（见“战斗循环与规则”）；`trigger` 标签到事件 kind 的加载期映射仅按需保留。
- Effect 区域扩展：`line`/`cylinder`/`emanation`、网格交点 POI、3D/跨层区域柱、大型生物多格覆盖、物件区域伤害、区域移动/重新瞄准命令、区域预览 UI；持久区域 `AreaEntered/AreaLeft`。
- Effect 自身区域的 LOS/掩护/line-of-effect 建模（法术传播已有 ray/path/simultaneous 过滤）。
- Effect 动作结果/AST 边界与更多内容 op 扩展（当前仅 damage/heal/forEach）。

## 地图、物品与物件

- 多层地图移动、跨层寻路、portal、跨层 LOS/光照、逐格高程。
- 地图区域触发器（`layers[].triggers`）与 `AreaEntered/AreaLeft`、`inArea` Probe；出生点/trigger/portal 运行时消费。
- 物件交互：`onOpen`/`onUse`/`onDestroyed`、开门/关锁/撬锁、宝箱、受击/破坏、物件 HP 更新与命令。
- 物品运行期：同调流程、物品 `uses`/充能恢复、`destroyOnUse`、使用物品命令 `UseObject`/`ItemUsed`、容器内容管理。
- Backpack 运行期：拾取、放入、转移、消耗、重量/容量计算；角色初始背包目前仅为只读投影；地图物件不携带背包实例。
- 地图编辑器与地图创作辅助工具。

## 内容、战役与导入

- `condition` 内容 schema/loader；`trigger` 内容 loader（如保留独立 trigger 实体）。
- 资源包文件夹/`.zip` 导入器：staging、安全校验、原子安装、覆盖备份、UI 包管理与错误报告。
- 战役 `requirements.downloads` 下载管理器：联网下载、缓存、hash 校验、解压/导入；当前只读取与校验需求。
- 多客户端真实座位映射/重连；战役进度、章节、任务状态与持久化。
- 显式内容 `actions` 与非装备来源内容实例化。

## 联机、AI 与发布

- AI 对手与自动反应策略；本地双开实测。
- 内网穿透/NAT 穿透/中继与互联网联机（当前仅本机/局域网房间号发现）。
- 发布版 sidecar 打包（SEA/engine.exe）、发布包构建与安装流程。
- 隐藏信息/战争迷雾：`viewFor(seat)` 过滤状态/合法动作/事件，客户端按视图投影（当前全信息视角）。
- MOD 管理、LLM 内容生成等扩展（当前 `packs/builtin/dnd_5e` 为唯一示例包）。

## UI、回放与动画

- 额外屏幕：回放播放器/导入分析/时间轴、战役进度、MOD 管理。
- 规则调整卡片接入引擎结算、5E-2014 规则集实现；更多设置项。
- 动作栏/Dash 等新动作 UI（依赖规则侧动作目录）。
- 地图多层切换与高程/portal 的 UI；`LayerStack` 当前只渲染单个活动层。
- 效果文本弹出事件接入：当前 `BoardScene.showStatusEffect`/`BoardController.showStatusEffect` 已提供接口，待效果施加事件接入。
- 动画扩展：移动/tile 交互动画接入现有 `playAnimation` 接口、新动画基元（sprite/beam/shockwave 等）与场地效果动画；当前包含 Magic Missile/impact/generic impact 与默认攻击射线。
- 物品/其他攻击方式的可选中格视觉扩展（沿用 `selectionVisuals` 投影范式）。
- 英雄/怪物主题、粒子与图集表现替换；主题包与资源替换界面。

## 工程与工具

- 迁移/回归覆盖补齐（当前以 `smoke:*` 与 Tauri UI 实际观察为主）。
- 多规则集接入文档与模板完善。
- 撤销/重做与完整回放 UI 依赖的规则侧支持。
