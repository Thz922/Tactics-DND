# 前端 UI 设计（Tauri 三屏）

## 1. 屏幕流程

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| 启动 Loading | `index.html` 内联 `#boot-splash`、`src/app/bootSplash.ts`、`useAppFlow.bootReady`、`tauri.conf.json` 窗口底色 | 窗口打开立即显示零依赖内联深色像素 Loading 画面（纹章/标题/像素块加载动画，无内联脚本）；等待目录与玩家状态加载完成 + `document.fonts.ready` + 双 rAF 确认主菜单已绘制，且从 `performance.now()` 起至少可见 400ms 后淡出（220ms；reducedMotion 60ms）并移除节点；Tauri 原生窗口 `backgroundColor=#120d09` 避免首帧白闪 |
| 屏幕 | `menu \| battle \| result` | 由 `src/app/screens.ts` 注册，`App.tsx` 按当前屏幕渲染 |
| 开始过场 | 准备卡片滑出/居中/宣告 → 连接就绪 + 动画结束 → 幕布下挂载战斗 → 地图首帧 `onBoardReady` → 卡片淡出 → 幕布向两侧分开 | 进入战斗 |
| 结束过场 | 战斗事件播完 + 短暂停顿 → 两半幕布合拢遮住战斗 → 切结算页 → 幕布退去、内容淡入 | 进入结算 |
| 过渡层 | `src/components/ScreenTransitionLayer.tsx`、`src/app/transitionTiming.ts` | 两半幕布、卡片动画与 `reducedMotion` 缩短时长 |
| 流程状态 | `src/app/useAppFlow.ts` | 目录、玩家状态、房间、引擎启动、过场阶段机与重开 |

## 2. 主界面（MainMenuScreen）

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| 左侧导航 | 战役 / 联机 / 规则 / 设置 | 切换右侧面板 |
| 战役 | `ExpeditionPrepCard` + 战役目录（`--catalog`） | 展示作者/资源/敌人数/胜利目标，选战役与种子并开始本地战斗 |
| 联机 | host 创建房间 / 4 位房间码加入 / 房间详情 | UDP 发现本机/局域网主机并建立连接；展示准备卡片 |
| 规则 | 规则集横向索引、规则调整卡片、规则速览 | 2024 当前规则摘要；速览显示规则版本/场景版本/内容版本/协议版本；已实装卡片（“显示全图视野”默认开、“全部显示先攻状态”默认关）即时影响战斗展示，其余卡片仅保存偏好到玩家状态 |
| 设置 | 动画速度、减弱动态、坐标显示、网格边界显示、提示、攻击路径/落点/影响范围显示（默认关）、战斗骰点交互（默认关，建议仅多人模式开启）、玩家名 | 持久化到 localStorage/`player-state.json` |
| 准备卡片 | 标题区、统计、对局信息、资源详情、种子、主操作按钮 | 数据驱动展示，支持打字机/乱码解密/静态详情；战役切换与联机房间使用同一解码/打字机揭示效果 |
| 通关状态 | 奖章、重置按钮 | `player-state.json` 记录已完成战役 |

## 3. 战斗界面（BattleScreen）

布局：

```text
顶栏：← 主菜单 · 战役/模式/房间/player# ｜ 轮数·阶段·状态·hash ｜ >_ · ?（不再显示层数/聚焦层方框与战斗内规则按钮）
左栏：胜利目标 + 先攻进度（PixelScrollArea）
中央：Phaser 地图视口（长按拖动/滚轮缩放/边缘格居中/左上角楼层选择条与模式提示覆层）
右栏：选中对象/选择武器/选择法术卡片（仅此卡片正文可滚动，隐藏滚动条）
      行动卡片（被武器攻击/施法确认卡片覆盖）
底部：事件编年史抽屉
```

- 战斗布局四周保留 12px 边距（`.battle-layout { padding: 12px }`）；地图视口四边金边完整，其下沿与右栏“行动”卡片下沿齐平并距窗口底缘 12px。
- 右侧“选中对象/选择武器/选择法术”检查器正文在内容超高时内部滚动（滚轮/触控板），滚动条按视觉效果隐藏；行动/攻击/施法卡片不单独滚动。

### 3.1 地图渲染与相机

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `MapView` | 尺寸、tilesets、全部 `layers[]`（z/高程/层高/地面/墙索引）、物件投影 | 前端按全部层投影渲染网格/地形/边界墙/物件/单位 |
| `BoardScene` | Phaser 场景 | 地图、LayerStack、相机、遮挡、按层 VFX、顶层像素弹窗 |
| 相机 | 长按拖动；滚轮以指针为锚缩放（`MIN_ZOOM = 0.5`、`MAX_ZOOM = 3`）；边界允许边缘格居中至视口中心 | 平移/缩放地图；aimed 锥形瞄准时滚轮优先调整朝向，不缩放 |
| 层 | `LayerStack`、`setLayerFocus`、地图内左上 `LayerSelector` | 全部层常态叠层；更高层不透明边界向外绘制宽 `CELL * HIGHER_LAYER_SHADOW.widthRatio`（当前 1/4 格）的阴影环，由边界处深黑逐带渐变到透明，用于区分楼层；宽度/分段数/最大透明度集中在 `BoardScene.ts` 的 `HIGHER_LAYER_SHADOW` 参数中便于调整；空洞透出下层；楼层选择条叠放在地图视口内上方（不与左栏先攻进度重叠），点击/拖动楼层节点实心聚焦，隐藏更高层并给更低层加黑色遮罩；再次点击或选中其它内容取消 |
| 网格边界 | `showGridBoundary` 设置、`BoardScene.drawGridBoundary` | 地形无缝铺满 `CELL`；可选亮/暗半透明遮罩描绘格子边界，隐藏时不绘制 |
| 纹理 | `src/render/pixelArt.ts` 程序化 Canvas + CSS 硬纹；`src/render/tokenArt.ts` 加载内置 Betrayal 四角色 SVG token；`src/render/tileArt.ts` 加载内置塔楼 SVG 地砖（`tile.texture` 命中时优先） | 像素中世纪视觉；`tairitsu`/`kokoro`/`james_n`/`milk_d` 使用 `assets/tokens/*.svg`，塔楼 `tower_*` 地砖使用 `assets/tiles/tower_*.svg` 经 Phaser SVG loader 渲染，其余 tile 回退程序化像素纹理 |
| 战争迷雾 | `FogView`、`BoardScene.drawFog`、`LayerBucket.fogLayer` | 每层遮罩位于单位/特效之上、高亮之下：未探索纯黑（alpha 1）、记忆暗色半透明（0.6）、部分可见按 `1-coverage` 减淡；记忆单位按最后目击去饱和半透明绘制、无 HP 条；隐藏单位/物件不绘制；敌人 HP 条始终不显示，队伍显示 |
| 战斗反馈 | `src/render/{combatFeedback,pixelLabel}.ts`、`BoardScene.popupLayer` | 深描边+阴影像素点阵字符；伤害类别颜色、`CRIT`、`MISS`、`SV success/failed`、治疗 `+N`；目标上方弹出并沿攻击反方向衰减弹跳两次后同向滑行（`POPUP_MOTION` 内部参数）；伤害数字与交互/状态/来源名弹窗统一置于所有楼层与迷雾遮罩之上的顶层容器；仅对当前实时视野内的非幽灵单位显示；伤害/治疗实际结算为 0 时仍显示 `0`/`+0` 并写入日志 |
| 攻击路径/落点调试 | `BoardScene.aimDebugLayer`、设置 `showAttackPath` | 开启“攻击路径、落点、影响范围显示”后，光标停留/选中目标点时在独立顶层覆盖层以红点标记实际落点（白描边）及 `(x, y, z)` 坐标、以白线沿轨迹绘制攻击路径（同时保留请求点金框与既有淡黄实线/虚线范围）；迷雾遮蔽的未知落点不展示 |
| 战斗骰点交互 | `src/render/diceRoll.ts`、`src/render/DiceRollOverlay.ts`、`BoardScene.playDiceRollAnimation`、设置 `diceRollInteraction` | 默认关闭；开启后在 `AttackRolled` / `SpellAttackRolled` / `SavingThrowRolled` 对应战斗动画前播放骰点动画；镜头短 tween 将检定者置于视口 `(50%, 75%)`。顶部黑色半透明紧凑面板（`scrollFactor=0` + inverse zoom，位于模式提示条下方并避开单位矩形）只显示检定点标题（`ATTACK ROLL`/`SPELL ATTACK`/`ABILITY SAVE`）与 `AC`/`DC` 大数字或 `?`；0.6s 淡入后 +0.8s 2 位白色乱码跳动，+2.5s 弹跳定型 d20。d20、加值要素、`TOTAL` 小标与结果均改为屏幕顶层悬浮在投掷者单位上方（不遮挡单位）：d20 定型 0.5s 后逐个播放加值要素（名称 + 符号数值，从上方淡入并加速融入主数字，主数字依次递增/递减；加值构成来自事件 `bonusBreakdown`，旧事件回退单条“调整值”）；全部融入后主数字即最终值并显示 `TOTAL`，再间隔 0.8s 在下方淡入 `SUCCESS`/`FAILURE`/`CRITICAL SUCCESS`/`CRITICAL FAILURE`（大成功金色/大失败大红色，主数字同步渐变着色）→ 停留 2s 后淡出并恢复镜头；多目标豁免按事件顺序逐个完整播放；敌方 AC/敌方施法者 DC 按信息遮蔽显示 `?`；既有攻击/法术结果 popup 保持不变，`instant` 跳过 |
| 状态效果文本 | `BoardScene.showStatusEffect` / `BoardController.showStatusEffect` | 复用像素弹窗模板输出效果标签 |

### 3.2 栏位与选择

- 先攻栏：默认仅列队伍成员与在实时视野内行动过的敌人（`FogView.knownInitiative`）；开启“全部显示先攻状态”后列完整 `order` 与当前行动者；敌人 HP 始终显示 `?`，不绘制 HP 条；已揭示但当前隐藏的敌人以记忆行置灰保留。
- 选中对象遮蔽：敌人 HP/AC/先攻/速度/施法 DC/六维属性/行动经济为 `?` 或隐藏；装备仅显示槽位与模糊名称（CSS blur，不提供详情/粗略切换），武器数值、法术/技能、背包、效果详情隐藏；记忆单位标注“最后目击”。雾开启且行动者不可见时禁用行动栏与快捷键并提示开启全图视野。
- 坐标显示：战斗界面所有格点/单位/连续落点坐标统一为 `(x, y, z)`（如 `(2, 3, 1)`、`(3.5, 2, 1.25)`，不显示 `z=`，小数去多余尾零）；攻击/施法卡片、日志、选中卡片与地块卡片一致。
- tile 检查器：地形名称、可通行/阻挡 chip、坐标、移动消耗、高度、视野、地形标签、物件、区域效果云（名称/标签/剩余时限）、占位单位与层信息；未探索格仅显示“未探索区域”，记忆格只显示已知物件/单位，实时可见格显示当前状态。
- unit 检查器：HP/AC/先攻/速度/位置/施法 DC、行动经济、六维 3×2 方格（含调整值与豁免加值）、状态区（图标、名称、Lv/级别名、时限、说明与修正）、装备卡片（详细/粗略）、武器/法术/背包/效果分区（空分区隐藏）；敌方/记忆视图遮蔽状态详情。
- 交互模式：`inspect / attack / spell`；快捷键 `M / A / C / E / Esc`；`Enter` 在已选目标阶段确认（攻击/施法）。
- 移动预览与确认：`inspect` 下点击蓝色可移动格只设置 `movePreview` 并高亮预览目标格（强化填充/金环、右侧显示该格信息、提示目标坐标），不发送命令；未预览时“移动”按钮禁用、`M` 无效；按“移动”按钮或 `M` 才发送 `Move`，结果提交/切换攻击施法/选单位/EndTurn/`Esc` 清除预览。可移动蓝格优先于单位 token 命中：即使格上有阵亡单位也进入移动预览；非蓝格的阵亡单位仍可点击选中查看。
- 攻击/施法两阶段：先选武器/法术，再进入请求目标点/落点选择；确认卡片覆盖行动卡片；卡片悬停与指针悬浮经 `ChoicePreview`、`legal.attackOptions[].aims`/`legal.spellOptions[].aims` 与 `selectionVisuals` 预览。
- 攻击目标点：选择武器后，点击淡黄理想范围内任意可选格点（须有地面 tile 或有单位；空格/障碍格/单位格可，空洞且无单位格不可选）作为请求落点；引擎按攻击方式（近战/远程直线/投掷抛物线）修正落点并命中最终落点空间内任意存活生物（可误伤）；确认后发送 `Attack.target`。无法保证落点的格（被阻挡/修正，或迷雾下未完全实时可见）用**低饱和灰黄虚线框 + 半透明底**标识（与亮黄实线格区分）。已选目标点以橙色方块遮罩覆盖；武器确认卡片保留武器卡片与上方灰字“点击任意淡黄色实线/虚线方格选取目标点”，仅标记所选目标点坐标，不逐条列出请求落点/实际落点/阻挡/命中目标等请求情况；设置开启“攻击路径、落点、影响范围显示”时由棋盘顶层调试覆盖层显示红点实际落点+坐标与白色路径。
- 战斗内规则开关：顶栏不再提供“规则”按钮/规则浮层；“显示全图视野”与“全部显示先攻状态”在主菜单“规则”页切换（持久化到规则选项，仅切换本地展示，不发送命令）；全图视野关闭时日志/动画消费 `fogEvents`。
- 施法目标点：unit/units 法术点击任意淡黄色实线/虚线方格添加请求目标点（多目标至多 `maxTargets`，再点已选点可移除；上方提示“点击任意淡黄色实线/虚线方格选取目标点”并标明“可选取 1 个目标/至多选取 N 个目标”），area 法术点击任意淡黄色实线/虚线方格作为请求目标点/落点；已选目标 chips 保留可点击移除；射线锥形预览按修正后的原点绘制。
- 法术卡片：`SpellCard` 参考武器卡片布局，以“目标 / 约束 / 持续”三列展示；目标行使用 `1个目标`/`≤N个目标` 与 `形状（半径/边长/长度/宽度/高度/张角）` 描述；约束行当前仅显示结算约束（法术攻击检定/豁免及成功效果，无则显示“无”），暂不展示 VSM 成分约束；持续行显示时限与专注/仪式；选择法术卡片与施法确认卡片共用该布局。
- 落点预览：UI 仍点击格心作为请求点；引擎支持任意小数请求点并精确计算连续落点/区域原点。选中的请求点/目标点（攻击、法术目标与区域原点）以橙色方块遮罩覆盖；未选中请求点仍为金框/虚线黄框范围；不展示引擎寻得的攻击路径折线或预期/修正落点标记。自原点 `line`/`cone` 法术（如 Gust of Wind）按 actor 位置与 `axisDeg` 绘制受影响格/轮廓。
- 可选中格：蓝 = 可移动格（点击仅预览，预览目标格以更亮填充+金色环标记，按“移动”/M 确认），亮淡黄 = 理想请求格/受影响格，低饱和灰黄虚线 = 不确定请求格，淡红 = 可攻击单位，淡绿 = 可治疗单位，淡灰 = 区域理想请求 POI；空洞且无单位的层格不显示为可选中格；锥形额外绘制连续扇形边框（修正原点）；引擎与 UI 共用 `resolveAreaCells`。aimed 锥形支持 10° 按钮/滚轮调角。
- 施法确认卡展示环位/升环按钮，确认时发送所选 `slotLevel`/`slotPoolId`。

### 3.3 日志与滚动条

- 事件编年史：`LogDrawer` 底部抽屉（`min(280px, 38vh)`），顶栏 `>_` 切换；日志由 `src/sequencer/eventText.ts` 转为中文（伤害类别本地化、强制推动/状态/云/物件事件）；迷雾开启时使用 `fogEvents`，隐藏单位行动不入日志，`AttackAimed.resultHidden` 记录为“结果未知（视野受限）”；实际结算为 0 的伤害/治疗同样记录（`DamageDealt`/`HealingDone`/`ObjectDamaged` amount=0）。
- 状态与区域表现：棋盘每层 `areas` 容器绘制云覆盖（`presentation.texture`/`icon` 优先，程序化 pattern 回退；迷雾下用 `FogView.areas` 可见 cells），单位 token 显示状态图标/色点；`ConditionApplied/LevelChanged/Removed` 触发状态弹出，`AreaEffectCreated/Removed/Moved`/`AreaEntered/Left`/`ObjectDamaged/Destroyed` 触发云闪烁/进入波纹/物件伤害弹窗（仅物件所在格实时可见时弹出）。
- 全局禁用原生滚动条：`base.css` 对所有元素隐藏 scrollbar；可滚动区域使用 `src/components/PixelScrollArea.tsx`（唯一滚动视口 + 绝对定位 overlay 矩形轨道/thumb，支持拖动/轨道跳转，不占布局宽度）。
- 覆盖范围：主界面/结算页整页、战斗左栏、右栏检查器卡片正文、面板正文、规则书横向索引、日志抽屉、弹窗正文。右栏本身不滚动；检查器隐藏滚动条但保留滚轮滚动。

### 3.4 事件动画

- 法术/物品效果/特性先显示英文来源名称约 800ms（淡入/停留/淡出），再播放绑定动画，`resultAt` 时播放收集的检定/伤害/治疗结果。
- 动画存于资源包 `assets/animations/*.json`，通过 `bindings` 或 `BoardController.playAnimation(id, context)` 调用；字段与默认攻击射线见 [ANIMATION_FORMAT.md](ANIMATION_FORMAT.md)。
- 未绑定专属动画的攻击使用默认模板：单目标/多目标同时从来源向每个目标射出同款射线（来源→目标直接伸展 0.5s→命中/阻挡结果→尾端沿原路收回 0.5s；按伤害类型/治疗/未命中着色）；范围法术（`area` 非 point 且有覆盖格）改为区域覆盖效果，格点以 0.42 透明度快速显现、resultAt 前保持、后半段淡出（参考区域云施加格点闪光）；锥形范围按 POI 距离做放射式波前覆盖后淡出。动画上下文携带 `layerZ`（优先目标单位所在层，其次区域原点/覆盖格/瞄准落点/来源层）与 `area` 快照，`AnimationPlayer` 按该层选择 `LayerBucket.vfx` 容器以遵守楼层渲染顺序（聚焦时统一落入聚焦层）；未提供 `layerZ` 的外部调用回退顶层。执行攻击/施法等事件动画期间隐藏棋盘上的黄色攻击范围与请求光标，结算后重绘。
- 视野限制：`fogEvents` 遮蔽目标/落点时（`AttackAimed.resultHidden`）不播放攻击射线；单位伤害/治疗/状态/豁免/未命中等弹窗只对实时视野内的非幽灵单位显示，隐藏目标的结果动画不泄露。
- 骰点交互动画（设置 `diceRollInteraction`，默认关）：武器攻击（`AttackAimed+AttackRolled` / 旧 `AttackRolled`）在攻击动画前播放；法术在 `playSourceName`/法术动画前按结果顺序逐个播放 `SpellAttackRolled`/`SavingThrowRolled`。顶部黑色紧凑面板只保留检定点标题与 AC/DC 要求值；d20、逐项加值与结果悬浮在投掷者上方（`chooseDiceFloatPlacement`，空间不足等比缩小）。时间轴（正常速度，`diceRollSchedule` 按加值数累加）：0.6s 要求值框 → +0.8s 乱码 → +2.5s 揭晓 d20（两位补零）→ +0.5s 起每个加值要素依次 0.16s 从上方淡入 + 0.36s 加速融入，主数字在到达时更新为累计值 → 全部融入后出现 `TOTAL` 小标并 +0.8s 显示结果文字 → 结果稳定 0.2s + 停留 2s，加约 0.16s 淡出与 0.25s 镜头归位；时长受 `animationSpeed`/`reducedMotion` 的 `duration()` 缩放。加值来源使用引擎 `bonusBreakdown` 的 `label`（中文描边字体，超长截断）与符号数值（像素字体，正金负红），各项之和恒等于 `total - d20`。要求值按阵营遮蔽：攻击目标为敌方时 AC 显示 `?`，豁免施法者为敌方时 DC 显示 `?`，队伍/已知来源显示实际值，缺失也显示 `?`；任意检定 d20=1 无论加值必定大失败（攻击/豁免主数字与结果按 `CRITICAL FAILURE` 展示；豁免自然 20 不特殊处理，仅按总值判定成功/失败）。

## 4. 结算界面（ResultScreen）

- 胜负/统计（伤害、治疗、施法次数、倒下单位、回合数、事件总数）/幸存者/最终日志摘要/回放导出与重开。
- 导出通过 `GetReplay` 获取完整回放，Tauri `save_replay` 写入 `<data-dir>/exports/replays/`；浏览器模式回退 Blob 下载。

## 5. Tauri 桥接与引擎生命周期

| 命令 | 接收数值 | 简要职责 |
|---|---|---|
| `start_engine` / `stop_engine` | 模式、端口、战役、种子、规则集等 | 启动/停止 Node 引擎或 host 房间 |
| `engine_status` | — | 返回引擎地址、房间码、错误 |
| `engine_catalog` | — | 读取 `--catalog` 战役目录 |
| `local_ip` | — | 获取本机局域网 IP |
| `save_replay` | 文件名 + 内容 | 写入回放文件 |
| `resolve_room` | 4 位房间码 | UDP 广播发现主机并返回地址 |
| `load_player_state` / `mark_campaign_completed` / `reset_campaign_completion` / `set_rule_option` | 玩家状态读写 | 读写 `<data-dir>/player-state.json` |

房间号发现：host 引擎启动 UDP 响应器（`node:dgram`，端口 `47891`），匹配房间码后回复 `{ roomCode, wsPort, protocolVersion }`；Tauri `resolve_room` 向回环/广播地址查询。

## 6. 视觉规范

- 像素风 + 中世纪欧式：硬边框、内嵌深木描边、硬偏移阴影、无模糊/圆角；配色由 `src/styles/tokens.css` 变量集中管理。
- 字体：HUD/按钮/标题使用等宽像素感字体栈（`ui-monospace / Consolas`），正文衬线字体栈（Georgia / 宋体）；不依赖网络字体。
- 纹理：CSS 硬条纹/木纹与程序化 Canvas 像素图；SVG 纹章/奖章使用 `shape-rendering="crispEdges"`。
- 反馈：按钮按下位移、激活态森林绿/旧金、危险操作酒红；阵营/通关保持统一色语义。
