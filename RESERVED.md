# RESERVED.md

本文件是工程中**唯一**记录待实现、未实现与搁置项的位置。完成一项即删除对应条目；其他文档不重复维护待办。

## 战斗循环与规则

- 完整动作目录：Dash、Disengage、Dodge、Help、Hide、Ready、Search、UseObject、BonusAction、Interact。
- 计数式行动经济与授予/限制：`actionsRemaining`/`bonusActionsRemaining`/`reactionsRemaining`、`attacksRemaining`、`usedThisTurn`/`usedThisRound`、Extra Attack、Action Surge、Haste 等。
- 通用 Prompt/Respond 与反应窗口：Shield、Counterspell、Ready、通用 Choice；反应链深度限制与重复 Respond 幂等。
- 法术专注结算（占用/替换/打断/受伤体质豁免）、`ConcentrationChanged` 等事件；非专注 timed 条件/云时限已支持。
- 反应法术触发条件与反应施法流程（`reaction` 仅声明施法时间）；仪式施法与分钟/小时施法、休息与法术位恢复。
- 材料库存事务：消耗品移除/数量扣减、背包嵌套查找、价值换算；高价值材料库存消耗。
- 先天施法、物品/卷轴施法来源、法术卷轴引用与消耗、学习/准备法术变更；多职业施法者等级表；升环影响目标数/投射物数等非金额字段。
- 死亡豁免与更多战斗条件结算细节；条件内容/loader、施加/移除/改级、时限与规则钩子已支持。
- 反应/条件相关事件载荷补齐：`AttackRolled.actionId`、`ItemUsed`、`ItemEquipped/Unequipped`、`PromptResolved`、`EffectExpired` 等，以及 `resourceRemaining`、`cover`、`canSee` 等 Probe；条件/区域事件与 `unitInAreaEffect`/`objectInAreaEffect`/`areaEffectTag` 已支持。
- 复现规则细节：突袭、掩体/视线/射程惩罚、困难地形之外的站起、强制移动、传送、飞行/游泳/攀爬/骑乘、擒抱/推撞、专长/多职业/特性授予。
- D&D 2024 交付形态进阶：多射线/多弹丸重复攻击与逐发攻击检定（Scorching Ray/Eldritch Blast 同目标多发）、范围掩体/LOS 细则、持久区域与 Concentration、自由选点 UI（格内小数/层间高度）。
- 战争迷雾进阶：动态光源/火把/区域明暗过渡与黑暗视觉色彩、盲视/震颤感知/真实视觉的差异化穿透语义、按生物体型调整身体采样、攻击不可见目标劣势与掩体规则、AI 对最后目击位置的记忆使用与隐藏期间变化后的记忆细化；区域云暗光/遮挡与致盲视野已接入。
- 远程/投掷长射程劣势、弹药消耗与投掷武器脱手/拾取；抛射弧高参数化/内容字段。
- 怪物 traits/actions 与内容字段：Multiattack、Pack Tactics、吐息、Spellcasting、Recharge、条件附加、豁免劣势/优势、强制位移、盟友增益、再生、传奇抗性等；当前内置怪物仅录现有字段可表达的属性、防御、感官与装备化主攻击，未支持特性不写入 JSON。
- 先攻细节：保留先攻点数、完整初始事件顺序等细化；当前以 `order` + `activeIndex` 驱动。
- 预览接口：`preview(state, command)` dry-run 投影（路径/花费/借机警告/命中与区域预览）；客户端 `snapshotHash` 校验；网络延迟补偿/客户端预测。

## Effect / Trigger 运行期

- Effect 剩余动作：`move`、`attack`、`rollSave`、`rollCheck`、`modifyResource`、`spawnUnit`、`removeUnit`、`useEffect`、`branch`、`prompt`、`handler`、`emitEvent`（条件/区域/推移/物件动作已支持）。
- Effect 的 `target:"area"` 挂载执行与 `movesWith`、EffectInstance 生命周期/叠加/触发次数；条件与区域云持续时间 tick 已支持。
- Effect 级 `uses`/`consume` 运行期与充能恢复；物品内联 `actions` 的 AST 校验与执行。
- Trigger/条件树完整内容加载校验与 `trigger` 实体 kind 的加载器；可复用 Trigger 片段解析。
- 事件载荷补齐（见“战斗循环与规则”）；`trigger` 标签到事件 kind 的加载期映射仅按需保留。
- 区域云进阶：大型生物多格覆盖、云的自由瞄准/移动 UI、云掩体与复杂 LOS、更多内容范例；持久云与 `AreaEntered/AreaLeft` 已支持。
- Effect 自身区域的 LOS/掩护/line-of-effect 建模（法术传播已有 ray/path/simultaneous 过滤）。
- Effect 动作结果/AST 边界与更多内容 op 扩展（当前仅 damage/heal/forEach）。

## 地图、物品与物件

- 逐格高程/复杂楼梯高度、跨层光照/阴影与多层寻路动画；当前使用层级 `elevationFt` 简化。
- 地图区域触发器（`layers[].triggers`）与 `AreaEntered/AreaLeft`、`inArea` Probe。
- 物件交互：`onOpen`/`onUse`/`onDestroyed`、开门/关锁/撬锁、宝箱、受击/破坏、物件 HP 更新与命令。
- 物品运行期：同调流程、物品 `uses`/充能恢复、容器内容管理（物品使用、耐久/次数消耗、`destroyOnUse` 与 `ItemUsed` 已实现）。
- Backpack 运行期：拾取、放入、转移、重量/容量计算；角色与地图物件运行期背包初始化、消耗与检查器展示已实现。
- 地图编辑器与地图创作辅助工具。

## 内容、战役与导入

- `condition` 内容 schema/loader；`trigger` 内容 loader（如保留独立 trigger 实体）。
- 常用法术扩展与缺失机制：self 起点锥形（Burning Hands/Cone of Cold）、线形/圆柱（Lightning Bolt/Flame Strike/Ice Storm）、多射线/多目标分配（Scorching Ray/Eldritch Blast）、反应施法（Shield/Counterspell/Hellish Rebuke）、条件/持续/增益类（Bless/Haste/Hold Person/Spiritual Weapon 等）、法术附加条款（Shatter 构装体豁免劣势、Blight 植物/物件条款、Sacred Flame 掩体条款）。
- 资源包文件夹/`.zip` 导入器：staging、安全校验、原子安装、覆盖备份、UI 包管理与错误报告。
- 战役 `requirements.downloads` 下载管理器：联网下载、缓存、hash 校验、解压/导入；当前只读取与校验需求。
- 多客户端真实座位映射/重连；战役进度、章节、任务状态与持久化。
- 显式内容 `actions` 与非装备来源内容实例化。

## 联机、AI 与发布

- AI 行动扩展：法术/物品/疾走等非武器动作的预览与评分，掩体、威胁与范围误伤位置特征，借机风险扣分与反应提示的收益比较，低血风筝等规则的策略驻留时间、进出双阈值与可序列化记忆（需撤离动作），`BrainDef` 的包内 `ai_profile` 实体化，门等需要动作的可交互边；AI 当前只规划移动、武器攻击与结束回合，借机提示默认接受。
- 多客户端座位中的 AI 控制与本地双开实测。
- 内网穿透/NAT 穿透/中继与互联网联机（当前仅本机/局域网房间号发现）。
- 按座位的网络层 `viewFor(seat)` 裁剪快照/合法动作/事件与对抗客户端隐藏信息；当前迷雾视图由引擎投影下发但完整快照仍发送，且所有玩家共享队伍视野。
- MOD 管理、LLM 内容生成等扩展（当前 `packs/builtin/dnd_5e` 为唯一示例包）。

## UI、回放与动画

- 额外屏幕：回放播放器/导入分析/时间轴、战役进度、MOD 管理。
- 其余规则调整卡片接入引擎结算、5E-2014 规则集实现；更多设置项。
- 动作栏/Dash 等新动作 UI（依赖规则侧动作目录）。
- 法术卡片 VSM 成分/条件约束展示：当前“约束”行仅显示法术攻击/豁免等结算约束，待施法成分与条件约束系统补齐后恢复显示。
- 先攻检定与通用属性检定的骰点动画：当前“战斗骰点交互”仅覆盖武器攻击检定、法术攻击检定与豁免检定。
- 效果文本弹出事件接入：当前 `BoardView` / `BattleScreen` 的状态效果弹窗接口已提供，待效果施加事件接入。
- 动画扩展：移动/tile 交互动画接入现有 `AnimationRuntime`/`AnimationSequencer` 接口、新动画基元（sprite/beam/shockwave 等）与场地效果动画；当前包含 Magic Missile/impact/generic impact 与默认攻击模板（多目标同时射线/范围格点覆盖/锥形 POI 放射）。
- 物品/其他攻击方式的可选中格视觉扩展（沿用 `SelectionVisuals` 投影范式）。
- 英雄/怪物主题、粒子与图集表现替换；主题包与资源替换界面。

## 工程与工具

- 回归覆盖补齐（当前以 `TacticsDND.Conformance`、`TacticsDND.Tools` 校验、`--phase1/2/3/4-smoke` 与 Godot 桌面 UI 实机观察为主）。
- C# 内容加载器、协议解析与 `validate-pack` 目前覆盖关键结构、取值与引用错误，尚未逐字段、逐错误文案完整对齐历史严格 schema 校验（未知键/默认值/嵌套细节）；规则与内容一致性以冻结黄金样张与工具基线为准。
- C# `JsMath.Hypot` 三参数实现与 V8 Kahan 补偿求和存在约 1 ulp 差异（已确认仅影响 `segmentDistanceFt` 个别边界值，不影响样张与规则结果）；如需位级一致可补 V8 等价实现。
- C# 引擎在 24×24 多单位战役下令牌/合法动作结算存在数百毫秒级延迟（DOM 深拷贝与逐命令迷雾可见性重算），待后续做性能优化。
- 多规则集接入文档与模板完善。
- 撤销/重做与完整回放 UI 依赖的规则侧支持。
