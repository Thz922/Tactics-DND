# AREA_EFFECT_FORMAT.md — 区域效果云（area_effect）

本文件定义覆盖在地块上的动态区域效果云 `area_effect`（`area_effects/*.json`）及其运行时实例。几何复用 `AreaSpec`/`resolveAreaCells`，动作 op 见 [EFFECT_FORMAT.md](EFFECT_FORMAT.md)，Probe/Trigger 见 [TRIGGER_PROBE.md](TRIGGER_PROBE.md)。

结构概览：

```text
area_effect = { 信封字段, tags[], defaultDuration, vision?, rules[], presentation? }
rules[] = { id, trigger: TriggerNode, actions: Action[] }
AreaEffectState = { id, areaId, contentVersion, sourceId, origin, cells[], tags[], duration }
```

## 根字段

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `kind` | `"area_effect"` | 实体种类 |
| `schemaVersion` | 整数 `9` | 与 pack 一致 |
| `id` | `<packId>.area_effect.<snake_case>` | 内容 id |
| `version` | 正整数 | 内容版本 |
| `ruleset` | `"2014" \| "2024"` | 规则集 |
| `name` / `description?` | 字符串 | 展示信息 |
| `tags` | 字符串数组（≤16） | 云标签（如 `darkness`/`fire`/`flame`/`gas`/`wind`） |
| `defaultDuration` | Duration（默认 `permanent`） | 创建动作未指定时限且无施法时限时使用；不得为 `instant` |
| `vision` | `{ lighting?: "bright"\|"dim"\|"dark", blocksSight?: boolean, priority?: -1000..1000 }` | 动态光照与战争迷雾视线遮挡 |
| `rules` | AreaRule[]（≤16） | 事件规则；每事件每云规则触发 ≤64 |
| `presentation` | `{ label?, color?, accent?, alpha?, pattern?, icon?, texture? }` | 棋盘覆盖/图标表现；`pattern` ∈ `darkness\|fire\|wind\|fog\|generic` |

## 规则上下文与成员事件

- 规则上下文：`$self` 为云实例 id；`$area = { id, areaId, name, sourceId, origin, cells, units, objects, tags, remaining, duration }`；`$event/$source/$target/$args` 沿用。
- 作用域事件（`AreaEffectCreated`/`Moved`/`Removed`、`AreaEntered`/`AreaLeft`、`AreaOverlapped`）只对该实例的规则求值；其他事件（`TurnStarted`/`Moved` 等）对所有云求值。
- 创建/移动云时对初始或差异单位（active 生物）与 active 物件按稳定顺序发 `AreaEntered`/`AreaLeft`；云与已有云共享格时发有向 `AreaOverlapped`（双方各一次）。
- 单位移动/强制推移路径逐格跨越云边界时由 `Moved` 同步产生 `AreaEntered`/`AreaLeft`（带 `forced`）。
- `damageObject` 对 active 物件结算伤害，按编译物件定义的材料/免疫/伤害阈值处理并产生 `ObjectDamaged`/`ObjectDestroyed`。
- `pushUnit` 沿远离 `origin` 的 8 向推动，遇到墙体/障碍/占位停止；不耗移动力、不触发借机攻击，发 `Moved{ forced:true }`。

## 运行时与视野

`AreaEffectState` 存入 `GameState.map.areas[]`：`id` 为 `area:<areaSeq>`；`origin` 为连续 AimPoint；`cells` 为唯一且按 z/y/x 排序的格列表（≤4096）；`tags` 是创建时的标签快照；`duration` 为运行期时限。`FogView.areas[]` 只投影当前实时可见（coverage>0）的云及可见 cells。

- 光照覆盖：`vision.lighting` 按 `priority` 高者优先，平手按 dark→dim→bright、实例 id 排序，缺省回退地图 tile 光照。
- 视线遮挡：`vision.blocksSight` 云格参与战争迷雾视线追踪（不影响攻击/瞄准碰撞）。
- 冲突/上限：同时活动云 ≤64；`AreaEffectCreated`/`Moved`/`Removed` 事件携带 cells，进入 `fogEvents` 时按观察格裁剪。
