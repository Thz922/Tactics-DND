# Godot 布局组织

本文件记录 Godot 三屏布局分区与场景节点 / 脚本 / 尺寸常量的对应关系，便于后续调整元素布局。修改布局时优先改对应 `.tscn` 节点，尺寸常量集中在 `scripts/UI/LayoutSpec.cs`，配色与控件样式集中在 `scripts/UI/ThemeTokens.cs` / `TacticsTheme.cs`。

## 场景骨架

| 场景 | 布局节点路径 | 填充脚本 | 布局分区 |
|---|---|---|---|
| `scenes/MainMenu.tscn` | `Backdrop`、`PageScroll/PageMargin/Root/{HeroSlot,HeroRule,ShellCenter/Shell/{NavSlot/NavBox,ContentBox/{BannerRow,TabHost}}}` | `scripts/UI/MainMenuScreen.cs` | `.menu-screen` / `.menu-backdrop` / `.menu-scroll-area` / `.menu-scroll-content` / `.menu-hero` / `.menu-shell`（190px 导航 + 内容，最大宽 1240 居中） |
| `scenes/Battle.tscn` | `Backdrop`、`Topbar`（`TopbarLeft`/`TopbarCenter`/`TopbarRight`）、`Body/LayoutRow/{LeftShell,Center,BattleRight}`、`Center/BoardShell/{InnerFrame,BoardView,DiceOverlaySlot,LayerSelectorSlot,BoardHint,ConnectionOverlay}`、`BattleRight/{InspectorSlot,ActionCardSlot}`、`LogDrawer`、`PromptLayer`、`HelpLayer`、`TransitionSlot` | `scripts/UI/BattleScreen.cs` | `.battle-screen` / `.battle-topbar` / `.battle-layout`（236px / 1fr / 372px，四周 12px）/ `.board-shell` / `.layer-selector` / `.battle-right` / `.log-drawer` |
| `scenes/Result.tscn` | `Backdrop`、`ResultScroll/ResultContent/{ResultHero,ResultLayout/{LeftColumn/{StatsSlot,SurvivorsSlot},RightColumn/{ExportSlot,LogSlot}}}` | `scripts/UI/ResultScreen.cs` | `.result-screen` / `.result-hero` / `.result-layout` 两列 / 内容入场淡入 |
| `scenes/BootSplash.tscn` | 根 `BootSplash`（代码居中面板） | `scripts/UI/BootSplash.cs` | 启动 Loading 覆盖层 |
| `scenes/App.tscn` | 根 `App`（屏幕容器 + 代码创建的过场层） | `scripts/App/App.cs` | 根舞台 + `ScreenTransitionLayer` |

## 主界面分区 → 内容组件

| 骨架区域 | 内容脚本 / 方法 | 说明 |
|---|---|---|
| `Backdrop` | `Components/BackdropArt.cs`（`Variant="menu"`） | 顶部金光径向、竖纹、渐变、扫描线、右下酒红径向（静态绘制） |
| `PageScroll` | `Components/PixelScrollArea.cs` | 整页滚动（`ScrollContainer.ShowNever` + 顶层 9px 轨道/矩形 thumb），兼容页内交互与滚轮 |
| `PageMargin` / `ShellCenter` | `MainMenuScreen.UpdateResponsiveMargins` | 侧边距 `clamp(18px,4vw,56px)`、上 28/下 32；Shell 最大宽 1240 居中 |
| `HeroSlot` / `HeroRule` | `MainMenuScreen.BuildHero` | 纹章 76px、`DESKTOP COMBAT SIMULATION`、`Tactics DND`、副标题；2px 金线分隔 |
| `NavSlot/NavBox` | `MainMenuScreen.BuildNavInto` | 战役/联机/规则/设置导航（木底/激活酒红金边）、底部版本与路径信息 |
| `TabHost` 战役 | `BuildCampaignTab` + `Components/PrepCard.cs`（Campaign） | 1.2/0.8 两列；左战役列表（最大 460px 内部滚动 + 选中高亮/通关星标），右准备卡（横幅美术/统计/信息/资源详情/种子/开始/重置） |
| `TabHost` 联机 | `BuildMultiplayerTab` + `PrepCard`（Room） | 左创建房间/加入房间卡片；右房间准备卡与进入/复制/停止按钮 |
| `TabHost` 规则 / 设置 | `BuildRulesTab` / `BuildSettingsTab` | 规则书卡片（2024/2014 预留、本地规则选项）与 8 项设置行（整页滚动） |
| 解码/打字机 | `Components/AnimatedText.cs`（`DecodeLabel`/`TypewriterLabel`） | 乱码揭示 42ms/帧、打字机 100 字/秒 + 金色闪烁光标；`reducedMotion` 直接显示 |

## 战斗屏幕分区 → 内容组件

| 骨架区域 | 内容脚本 / 方法 | 说明 |
|---|---|---|
| `Topbar/*` | `BattleScreen.BuildTopbar` | 返回主菜单、战役/模式/房间/座位、轮次徽章、phase/状态/hash、`>_` 日志、`?` 帮助 |
| `LeftShell/BattleLeft/LeftContent` | `BattlePanels.VictoryObjectiveCard`、`BattlePanels.BuildInitiative` | 胜利目标 + 先攻进度；整栏 `PixelScrollArea` 滚动，底部留 12px |
| `Center/BoardShell/InnerFrame` | `Components/BoardFrameArt.cs` | 深色底 + 2px 金色外框 + 2px 深木内嵌边；外框下沿与右栏卡片下沿齐平 |
| `Center/BoardShell/BoardView` | `scripts/Board/BoardView.cs` | 棋盘即时绘制（向内缩进 4px 位于边框内）：平移/缩放、分层、迷雾、选择遮罩、程序化像素纹理、VFX 层、5×7 像素弹窗 |
| `Center/BoardShell/DiceOverlaySlot` | `scripts/UI/DiceRollOverlay.cs` | 骰点交互覆盖层（顶部要求值面板 + 投掷者上方悬浮区），位于棋盘与楼层条之上 |
| `Center/BoardShell/LayerSelectorSlot` | `UI/Components/PixelComponents.cs → LayerSelectorControl` | 楼层选择条（左上角 8px 内缩） |
| `Center/BoardShell/BoardHint` | `BattleScreen.UpdateHints` | 模式提示 + 快捷键提示 |
| `Center/BoardShell/ConnectionOverlay` | `BattleScreen.UpdateConnectionOverlay` | 连接/重连/错误遮罩 |
| `BattleRight/InspectorSlot` | `PixelPanelFactory.Build` + `BattlePanels.BuildSelected` + `UnitInspectorPanel` | 选中单位/地块检查器；单位面板含条纹 HP 条、六维水晶格、装备/武器详细与粗略切换、法术环位/背包/状态/效果及敌方遮蔽面板；弹性占满剩余高度、裁剪内容，正文 `PixelScrollArea` 隐藏滚动条仅滚轮滚动 |
| `BattleRight/ActionCardSlot` | `BattlePanels.BuildActionBar` / `BuildAttackPanel` / `BuildSpellPanel` | 按内容高度由容器排布在右栏底部；底边距窗口 12px；攻击/施法确认卡占用同一槽位不向下溢出 |
| `LogDrawer` | `BattlePanels.BuildLog` | 事件编年史抽屉，高 `min(280px, 38vh)`，左右/下边距 12，`PixelScrollArea` |
| `PromptLayer` / `HelpLayer` | `BattlePanels.ShowPrompt` / `ShowHelp` | 借机攻击 Prompt、操作帮助弹窗（`PixelModalControl`） |
| `App` 顶层过场层 | `scripts/UI/ScreenTransitionLayer.cs` | 开局准备卡移动/宣告/幕布分幕；结束停顿/幕布合拢/结算揭示 |

## 棋盘内部层级

`BoardView._Draw` 按层从低到高：地形 → 网格边界 → 墙 → 坐标 → 区域云 → 物件 → 单位 → **VFX（声明式动画/默认射线/区域格闪光，位于 units 与 fog 之间，遵守 `layerZ` 与聚焦层）** → 迷雾。随后聚焦遮罩、选择高亮（事件动画期间隐藏），最上层为 5×7 像素战斗弹窗。弹窗/动画坐标使用棋盘局部像素，经 `MARGIN` 与相机变换到屏幕。

## 尺寸与主题常量

- `scripts/UI/LayoutSpec.cs`：主菜单边距/导航/内容最大宽/列表最大高度、战斗三栏宽度与间距、日志抽屉最大高度与比例、LayerSelector 内缩、棋盘 `CELL/MARGIN/ZOOM/DRAG`、结算边距。
- `scripts/UI/ThemeTokens.cs`：色板与间距。
- `scripts/UI/TacticsTheme.cs`：Godot Theme（Button/OptionButton/LineEdit/CheckBox/PanelContainer/PopupMenu/RichTextLabel）；硬偏移阴影、面板头部条。
- `scripts/UI/PixelUi.cs`：面板/按钮/标签/滚动区域等构建助手（`MakeScroll` 返回 `PixelScrollArea`）。
- `scripts/UI/Components/PixelComponents.cs`：`PixelPanelFactory`（头部条 + 12px 正文边距）、`PixelModalControl`、`LayerSelectorControl`。
- `project.godot`：基准视口 1600×900，`canvas_items` + `expand` 拉伸，窗口可缩放。

## 后续调整提示

- 调整整体分区尺寸：改 `LayoutSpec.cs` 与对应 `.tscn` 中 `custom_minimum_size` / offsets / margins；战斗右栏底边由 `Body` 的下边距 12px 统一控制，不要给 `ActionCardSlot` 写死最小高度。
- 调整某块内容：改对应的 `BattlePanels.*` 或 `BattleScreen.Build*`；不要在棋盘绘制脚本中放规则逻辑。
- 改配色/字体/边框：改 `ThemeTokens.cs` / `TacticsTheme.cs`；背景纹理由 `Components/BackdropArt.cs` 控制。
- 战斗交互规则只由 `GameSession` 驱动；事件动画由 `scripts/Board/AnimationSequencer.cs` 编排，只读事件与设置，不推导规则。
