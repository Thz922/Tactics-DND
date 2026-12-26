# ANIMATION_FORMAT.md — 战斗动画 JSON

本文件定义资源包 `assets/animations/*.json` 的声明式动画、坐标上下文与播放约定。`formatVersion = 1`，严格 JSON、无脚本/表达式、未知字段拒绝；动画不进 `contentHash`，随 `Welcome.animations` 下发。

结构概览：

```text
<name>.json
└─ { formatVersion, id, name?, durationMs, resultAt, bindings?, layers[], triggers? }
```

文件名必须与 id 后缀一致：`<packId>:animation.<name>`。

## 根字段

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `formatVersion` | 整数 `1` | 格式版本 |
| `id` | `<packId>:animation.<snake_case>` | 动画唯一 id |
| `name` | 字符串（可选） | 展示/调试名 |
| `durationMs` | 整数 50–10000 | 基准时长（ms），实际播放乘 UI 动画速度 |
| `resultAt` | 数值 0..1（默认 `0.65`） | 触发结果回调的归一化进度 |
| `bindings` | `{ kind, id }[]`（≤ 32） | 绑定到内容来源 |
| `layers` | 1–32 个图层 | 按数组顺序绘制 |
| `triggers` | ≤ 16 个子动画触发 | 到进度播放子动画 |

`binding.kind` 接收：`spell \| effect \| item \| trait \| move \| tile \| area \| generic`；`binding.id` 为对应完整内容 id。未绑定的攻击使用内置默认攻击射线；`dnd_5e:animation.generic_impact` 可显式引用。

## 坐标上下文与锚点

`AnimationContext`（棋盘局部像素，`CELL = 48`）：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `source` | `{ unitId, x, y } \| null` | 施法者/攻击者/效果来源 |
| `aim` | `{ method, requested, impact, impactEdge, blockedBy, trajectory } \| null`（可选） | 统一瞄准结果转为棋盘局部像素；`trajectory` 为来源→精确落点的连续动画路径像素点（由引擎 `AimResult.trajectory` 连续坐标转换；近战/远程/射线为直接射线，投掷/寻路按参数输出弧线或平滑曲线；`impactEdge` 时终点为边中点） |
| `targets` | `{ unitId, x, y }[]` | 目标单位坐标 |
| `poi` | `{ x, y } \| null` | 区域落点 |
| `cells` | `{ x, y }[]` | 覆盖格点中心 |
| `objects` | `{ id, objectId, x, y }[]` | 地图物件坐标 |
| `orientationDeg` | 数值或 `null`（0=+x，顺时针） | 来源到主目标/POI 的方向 |
| `layerZ` | 数值（可选） | 动效所在 Z 轴层；`BoardScene` 优先取主目标所在层，其次区域原点/覆盖格/瞄准落点/来源层；播放器据此选用对应楼层 `LayerBucket.vfx`（聚焦时落入聚焦层，省略时回退顶层） |
| `area` | AreaSnapshot 或 `null`（可选） | 范围法术快照（形状等）；默认范围动画据此识别锥形放射覆盖 |
| `grid` | `{ width, height, tileFt, cellPx }` | 网格信息 |

`Anchor`（可选 `index`、`offsetX`/`offsetY`，偏移范围 ±2048）：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `at: "caster"` | `source` | 施法者位置 |
| `at: "target"` | `targets[index]`（默认 0）；空则 `poi → caster` | 单个目标 |
| `at: "targets"` | 全部 `targets`；空则 `poi → caster` | 多目标 |
| `at: "impact"` | `aim.impact`；空则 `targets[0] → poi → caster` | 修正后的最终落点（含墙边中点） |
| `at: "requested"` | `aim.requested`；空则 `impact → targets[0] → poi → caster` | 玩家请求的目标点 |
| `at: "poi"` | `poi`；空则 `targets[0] → caster` | 区域落点（已按修正原点投影） |
| `at: "cells"` | 全部 `cells` | 覆盖格点 |
| `at: "cellCenter"` | `cells` 重心；空则 `poi` | 区域中心 |
| `at: "objects"` | 全部 `objects` | 物件坐标 |
| `at: "objectsCenter"` | `objects` 重心 | 物件中心 |

## 图层（`layers[]`）

公共字段：`type`、`start`/`end`（0..1 且 `start < end`）；颜色为 `#RRGGBB`。

`projectile`：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `from` / `to` | Anchor | 起点/终点；`to` 多点时按目标扇出多枚弹体 |
| `curvePx` | 数值 -512..512（默认 0） | 垂直飞行方向的有符号弯曲峰值 |
| `easing` | `linear \| easeIn \| easeOut \| easeInOut`（默认 `easeIn`） | 进度缓动 |
| `color` / `glowColor` | `#RRGGBB` / `#RRGGBB`（可选） | 核心/光晕颜色 |
| `radiusPx` | 数值 1–64 | 光球半径 |
| `trail` | `{ lengthPx: 1..256, widthPx: 0.5..64, color?, alpha?: 0..1 }` | 拖尾 |
| `shards` | `{ count: 1..64, colors: 1..8 色, sizePx: 1..32, lifeMs: 20..3000, spreadPx: 0..256 }` | 三角形残片 |

`burst`：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `at` | Anchor | 发射中心 |
| `shape` | `triangle \| circle \| square`（默认 `triangle`） | 粒子形状 |
| `count` | 整数 1–64 | 粒子数量 |
| `colors` | 1–8 个 `#RRGGBB` | 粒子颜色循环 |
| `sizePx` | 数值 1–32 | 粒子尺寸 |
| `speedPx` | 数值 0–1024 | 粒子速度 |
| `lifeMs` | 整数 20–5000 | 生命周期 |
| `gravityPx` | 数值 -1024..1024（可选） | 重力加速度 |
| `spreadDeg` | 数值 1–360（默认 360） | 散射角；360 均匀环向 |
| `directionDeg` | 数值 0–359（可选） | 非全向散射中心角 |

`ring`：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `at` | Anchor | 环中心 |
| `radiusFromPx` / `radiusToPx` | 数值 0–512 | 起始/结束半径 |
| `color` | `#RRGGBB` | 环颜色 |
| `widthPx` | 数值 0.5–32 | 线宽 |
| `alpha` | 数值 0..1（可选） | 透明度 |

`flash`：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `at` | Anchor | 闪光中心 |
| `radiusPx` | 数值 1–512 | 闪光半径 |
| `color` | `#RRGGBB` | 颜色 |
| `alpha` | 数值 0..1（可选） | 透明度 |

## 结果进度、触发与播放

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `resultAt` | 0..1 | 到达时回调一次，播放收集的战斗结果事件 |
| `triggers[]` | `{ at: 0..1, animation: id, anchor?: Anchor }` | 到进度递归播放子动画；`anchor` 覆盖子动画 `poi` |
| 递归深度 | 上限 4 | 防止循环触发 |
| 播放顺序 | 来源英文名约 800ms（法术/效果）→ 绑定动画 → `resultAt` 播放结果 | 事件编排 |
| 直接调用 | `BoardScene.playAnimation(id, context, options?)` / `BoardController.playAnimation` | 按 id 与上下文播放 |
| 未绑定回退 | 默认攻击射线 | UI 内置直线射线（非 JSON） |

默认攻击模板：`durationMs = 1000`、`resultAt = 0.5`；`area` 非 point 且有 `cells` 时走范围覆盖效果，否则走射线模板。
- 射线模板：来源→每个目标各一条同款射线同时播放（多目标同时释放，不串行），单目标行为与旧版一致；无目标单位时回退 `targets[0]` 拆成单目标 → `poi` → 覆盖格重心 → `aim.impact` → 来源。射线为来源→目标直接直线，不沿格点轨迹折行；伸展段 `p = (2t)²` 由静止匀加速，尾端固定来源、前端向目标推进；收回段 `p = (2(1-t))²`，前端固定终点、尾端沿原路收缩至终点。线宽 `16/3px ≈ 5.33px`；颜色取首个 `DamageDealt.damageType`，治疗为 `#8fd08a`，无结果时为 `#9c9890`；命中时播放结果；落点无目标或被阻挡时在落点弹出 `MISS`/`BLOCKED`。
- 范围覆盖模板：覆盖格以 `0.42` 透明度绘制（格宽 `cellPx - 4`），非锥形格点快速显现→`resultAt` 前保持→后半段淡出；锥形范围各格按相对 `poi` 的归一化距离由近及远在 `resultAt` 前完成放射式波前覆盖，随后统一淡出。颜色取首个 `DamageDealt.damageType`/治疗色/中性灰；`resultAt` 触发结果事件。

事件上下文：`AttackAimed.aim` 与 `SpellCast.aims` 直接作为 `BoardScene` 构建 `AnimationContext.aim` 的权威来源；法术同时以修正后的 `areaOrigin`/`areaCells` 投影 `poi`/`cells`。事件动画播放期间棋盘选择高亮（攻击范围/光标）暂时隐藏，结算后按新状态重绘。战争迷雾开启时消费引擎 `fogEvents`：隐藏单位事件不播放；`AttackAimed.resultHidden=true` 表示目标/实际落点被遮蔽，不播放攻击射线与落点弹窗（仅按日志记录“结果未知”）；目标/落点/对象不在实时视野时，伤害、治疗、豁免、状态等结果弹窗不显示。伤害数字与交互/状态/来源名弹窗由 `BoardScene.popupLayer` 置于所有楼层与迷雾遮罩之上。
