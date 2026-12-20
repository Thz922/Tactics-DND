# 前端 UI 设计（Tauri 三屏）

## 1. 屏幕流程

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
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
| 规则 | 规则集横向索引、规则调整卡片、规则速览 | 2024 当前规则摘要；调整卡片仅保存偏好到玩家状态 |
| 设置 | 动画速度、减弱动态、坐标显示、提示、玩家名 | 持久化到 localStorage/`player-state.json` |
| 准备卡片 | 标题区、统计、对局信息、资源详情、种子、主操作按钮 | 数据驱动展示，支持打字机/乱码解密/静态详情 |
| 通关状态 | 奖章、重置按钮 | `player-state.json` 记录已完成战役 |

## 3. 战斗界面（BattleScreen）

布局：

```text
顶栏：← 主菜单 · 战役/模式/房间/player# ｜ 轮数·阶段·层·状态·hash ｜ >_ · ?
左栏：胜利目标 + 先攻进度（PixelScrollArea）
中央：Phaser 地图视口（长按拖动/边缘格居中/模式提示覆层）
右栏：选中对象/选择武器/选择法术卡片（仅此卡片正文可滚动，隐藏滚动条）
      行动卡片（被武器攻击/施法确认卡片覆盖）
底部：事件编年史抽屉
```

- 战斗布局四周保留 12px 边距（`.battle-layout { padding: 12px }`）；地图视口四边金边完整，其下沿与右栏“行动”卡片下沿齐平并距窗口底缘 12px。
- 右侧“选中对象/选择武器/选择法术”检查器正文在内容超高时内部滚动（滚轮/触控板），滚动条按视觉效果隐藏；行动/攻击/施法卡片不单独滚动。

### 3.1 地图渲染与相机

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `MapView` | 尺寸、tilesets、当前层地面/墙索引、物件投影 | 前端按投影渲染网格/地形/边界墙/物件/单位 |
| `BoardScene` | Phaser 场景 | 地图、LayerStack、相机、遮挡、高亮、VFX、像素弹窗 |
| 相机 | 长按拖动；边界允许边缘格居中至视口中心 | 平移地图 |
| 层 | `LayerStack`、`setActiveLayer`、顶栏层 z | 当前渲染活动层 |
| 纹理 | `src/render/pixelArt.ts` 程序化 Canvas + CSS 硬纹 | 像素中世纪视觉 |
| 战斗反馈 | `src/render/{combatFeedback,pixelLabel}.ts` | 深描边+阴影像素点阵字符；伤害类别颜色、`CRIT`、`MISS`、`SV success/failed`、治疗 `+N`；目标上方弹出并沿攻击反方向衰减弹跳两次后同向滑行（`POPUP_MOTION` 内部参数） |
| 状态效果文本 | `BoardScene.showStatusEffect` / `BoardController.showStatusEffect` | 复用像素弹窗模板输出效果标签 |

### 3.2 栏位与选择

- 先攻列表按阵营着色，支持 `isUnitVisible` 过滤；当前行动者与选中单位高亮。
- tile 检查器：地形名称、可通行/阻挡 chip、坐标、移动消耗、高度、视野、地形标签、物件、占位单位与层信息。
- unit 检查器：HP/AC/先攻/速度/位置/施法 DC、行动经济、六维 3×2 方格（含调整值与豁免加值）、装备卡片（详细/粗略）、武器/法术/背包/效果分区（空分区隐藏）。
- 交互模式：`inspect / move / attack / spell`；快捷键 `M / A / C / E / Esc`；`Enter` 在已选目标阶段确认。
- 攻击/施法两阶段：先选武器/法术，再进入目标/区域选择；确认卡片覆盖行动卡片；卡片悬停与 POI 悬浮经 `ChoicePreview` 与 `selectionVisuals` 预览。
- 可选中格：淡黄 = 可选/受影响格，淡红 = 可攻击单位，淡绿 = 可治疗单位，淡灰 = 合法 POI；锥形额外绘制连续扇形边框；引擎与 UI 共用 `resolveAreaCells`。aimed 锥形支持 10° 按钮/滚轮调角。
- 施法确认卡展示环位/升环按钮，确认时发送所选 `slotLevel`/`slotPoolId`。

### 3.3 日志与滚动条

- 事件编年史：`LogDrawer` 底部抽屉（`min(280px, 38vh)`），顶栏 `>_` 切换；日志由 `src/sequencer/eventText.ts` 转为中文（伤害类别本地化）。
- 全局禁用原生滚动条：`base.css` 对所有元素隐藏 scrollbar；可滚动区域使用 `src/components/PixelScrollArea.tsx`（唯一滚动视口 + 绝对定位 overlay 矩形轨道/thumb，支持拖动/轨道跳转，不占布局宽度）。
- 覆盖范围：主界面/结算页整页、战斗左栏、右栏检查器卡片正文、面板正文、规则书横向索引、日志抽屉、弹窗正文。右栏本身不滚动；检查器隐藏滚动条但保留滚轮滚动。

### 3.4 事件动画

- 法术/物品效果/特性先显示英文来源名称约 800ms（淡入/停留/淡出），再播放绑定动画，`resultAt` 时播放收集的检定/伤害/治疗结果。
- 动画存于资源包 `assets/animations/*.json`，通过 `bindings` 或 `BoardController.playAnimation(id, context)` 调用；字段与默认攻击射线见 [ANIMATION_FORMAT.md](ANIMATION_FORMAT.md)。
- 未绑定专属动画的攻击使用默认直线射线：伸展 0.5s，命中弹出结果，尾端收回受击目标 0.5s；线宽约 5.33px，按伤害类型/治疗/未命中着色。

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
