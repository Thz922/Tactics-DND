# CONDITION_FORMAT.md — 状态效果（condition）

本文件定义单位状态 `condition`（`conditions/*.json`）的内容结构、级别定义与运行时实例。通用动作 op 见 [EFFECT_FORMAT.md](EFFECT_FORMAT.md)，Trigger/Probe 见 [TRIGGER_PROBE.md](TRIGGER_PROBE.md)，时限换算见 [../data_format/DATA_FORMAT.md](../data_format/DATA_FORMAT.md)。

结构概览：

```text
condition = { 信封字段, level, defaultLevel, defaultDuration, stacking, presentation? }
levels[] = { level, name?, description?, modifiers[], rules[], vision? }
rules[] = { id, trigger: TriggerNode, actions: Action[] }
ConditionInstance = { id, conditionId, sourceId, level, modifiers[], duration }
```

## Condition 根字段

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `kind` | `"condition"` | 实体种类 |
| `schemaVersion` | 整数 `9` | 与 pack 一致 |
| `id` | `<packId>.condition.<snake_case>` | 内容 id |
| `version` | 正整数 | 内容版本 |
| `ruleset` | `"2014" \| "2024"` | 规则集 |
| `name` / `description?` | 字符串 | 展示信息 |
| `levels` | ConditionLevel[]（1–16 项） | 每级完整定义；`level` 必须为连续 `1..maxLevel` |
| `stacking.mode` | `"replace" \| "max" \| "add" \| "ignore"`（默认 `replace`） | 重复施加同一 condition 时的合并策略 |
| `defaultLevel` | 整数 1..maxLevel（默认 `1`） | 未显式指定级别时的初始级别 |
| `defaultDuration` | Duration（默认 `{ kind:"permanent" }`） | 未显式指定时限时的默认时限；不得为 `instant` |
| `presentation` | `{ color?: string, icon?: string }` | UI 状态颜色与图标资产键 |

## levels[]

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `level` | 整数 1–16 | 连续级别编号 |
| `name?` / `description?` | 字符串 | 该级名称/说明 |
| `modifiers` | Modifier[]（≤32） | 该级被动修正；与装备/Effect 一起进入派生计算 |
| `rules` | ConditionRule[]（≤16） | 当前级别激活的事件规则；改级时整体切换 |
| `vision.blind?` | 布尔 | 该级使队伍观察者不产生迷雾视线射线（仅自身格已知） |

规则 `{ id, trigger, actions }`：`trigger` 为 TriggerNode，按当前事件求值；动作使用统一 action op。规则上下文：`$self` 为条件所属单位；`$condition = { instanceId, conditionId, level, maxLevel, name, levelName, sourceId, duration }`；`$event/$source/$target/$args` 沿用 Effect 上下文。

## 运行时与事件

`ConditionInstance`（进入 `GameState.units[].conditions` 与哈希）：`id` 为 `condition:<conditionSeq>`；`modifiers` 为当前级别解析结果；`duration` 为运行期时限 `{ kind:"rounds"\|"turns"\|"permanent"\|"untilDispelled", remaining }`。

- 施加：`applyCondition { target, conditionId, level?, duration? }`；不存在新建，存在按 stacking 合并。
- 改级：`changeConditionLevel { target, conditionId, mode:"set"\|"add", value }`；结果 clamp 到 `0..maxLevel`，0 移除。
- 移除：`removeCondition { target, conditionId }`（幂等）。
- 时限：`turns` 在 `TurnEnded` 递减，`rounds` 在 `RoundEnded` 递减；到 0 移除；边界事件先求值规则再结算到期。
- 事件：`ConditionApplied`、`ConditionLevelChanged`、`ConditionRemoved`（`reason: removed\|expired\|replaced\|level_zero`）。
- 上限：每单位 ≤32 个 condition；每事件条件规则触发 ≤64；动作执行沿用 `Action` 上限。
