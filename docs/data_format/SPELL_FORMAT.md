# SPELL_FORMAT.md — 法术与环位

本文件定义 `spell`（`spells/*.json`）、VSM 检测、targeting/propagation、effects 与施法环位。通用信封/ID/哈希见 [DATA_FORMAT.md](DATA_FORMAT.md)，Action/AreaSpec 见 [EFFECT_FORMAT.md](../backend_logic/EFFECT_FORMAT.md)。

## 顶层字段

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `level` | 整数 0–9 | 0 为戏法，1–9 为法术环级 |
| `school` | `abjuration \| conjuration \| divination \| enchantment \| evocation \| illusion \| necromancy \| transmutation` | 法术学派 |
| `castingTime` | `{ kind: "action"\|"bonusAction"\|"reaction"\|"minute"\|"hour", count: 正整数 }`；战斗内 kind 的 count 必须为 1 | 施法时间 |
| `components` | `{ verbal, somatic, material }` | V/S/M 成分声明 |
| `targeting` | 对象 | 目标选择与射程，见下 |
| `duration` | 对象 | 持续时间，见下 |
| `concentration` | 布尔（默认 `false`） | 是否专注；为真时 `duration.kind` 不得为 `instant` |
| `ritual` | 布尔（默认 `false`） | 仪式标签 |
| `propagation` | `{ mode: "path"\|"ray"\|"simultaneous", ignoreWallsBelowFt?: 0..300 整数 }`（可选） | 施法者到目标/释放点的传播与墙体过滤；缺省 `simultaneous` / `0` |
| `effects` | 1–32 个 SpellEffect | 有序效果 clause |
| `presentation` | 对象（可选） | 表现资源引用 |

`duration` 接收：`{ kind:"instant" }`、`{ kind:"timed", amount: 正整数, unit:"round"\|"turn"\|"minute"\|"hour"\|"day" }`、`{ kind:"untilDispelled" }`、`{ kind:"untilRest" }`、`{ kind:"permanent" }`。

加载期拒绝：`level`/`school` 越界；战斗施法 `count !== 1`；`concentration && instant`；材料缺 `text`/负价值/非布尔 `consumed`；targeting 与 area 不匹配；`effects` 为空或 clause id 重复/非法；clause 同时含 `actions` 与 `effectId` 或两者都无；`propagation` 非法或未知字段。

## components（VSM）

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `verbal` | 布尔 | 是否需要言语成分 |
| `somatic` | 布尔 | 是否需要姿势成分 |
| `material` | 对象或 `null` | 材料成分；`null` 表示不需要 |
| `material.text` | 字符串 | 材料说明文本，不参与匹配 |
| `material.costGp` | 非负整数 | 材料最低价值（gp） |
| `material.consumed` | 布尔 | 使用材料时是否消耗 |
| `material.itemId` | 字符串或 `null` | 精确指定物品内容 id |
| `material.tags` | 字符串数组（≤ 8） | 所需材料标签，物品须包含全部标签 |

检测规则：V 需要能发音；S 需要至少一只空闲手（双手占用合计 < 2）；M 按解析顺序：`material=null` 通过 → `itemId` 精确匹配与价值检查 → 无成本材料可用法器/材料包/标签物品 → 有成本材料不可由法器/材料包替代，只能按 `tags` 找价值足够物品。法器/材料包替代不消耗。检测只读、不取 RNG、不写状态。

## targeting

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `kind: "self"` | 无额外字段 | 以施法者为 `$self`，`$target = null` |
| `kind: "unit"` | `rangeFt: 0–300 且为 5 的倍数` | 选择 1 个合法单位 |
| `kind: "units"` | `rangeFt` 同上；`maxTargets: 1..16` | 选择 1..maxTargets 个去重单位，按选择顺序进入 `$targets` |
| `kind: "area"` | `area: AreaSpec`（见 EFFECT_FORMAT） | 以区域为目标，沿用 AreaSpec 的 origin/shape/affects/方向与 `resolveAreaCells` |

`propagation.mode`：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `simultaneous` | 枚举值 | 仅按 Chebyshev 距离（`tileFt` 向上取整到格）检查射程 |
| `ray` | 枚举值 | 施法者格中心到目标/释放点格中心做射线；墙/阻挡地形阻挡时目标或落点非法 |
| `path` | 枚举值 | 从施法者做 8 向寻路，每步固定消耗地图 `tileFt`（忽略困难地形加倍），路径步数 × `tileFt` ≤ 射程才合法 |
| `ignoreWallsBelowFt` | 整数 0–300（默认 0） | 墙 `heightFt` 严格小于阈值时不阻挡；`null` 始终阻挡；对 `ray`/`path` 生效 |

区域法术仅判定施法者→释放点（`selected` origin）；落点合法后区域内部按 `resolveAreaCells` 同时生效。射线使用 `blocksSight`/关闭边界物件/占格物件；寻路使用 `blocksMovement`/地面 `walkable`/占格与关闭边界物件，并忽略单位占位。

## 施法上下文 token

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `$self` | 施法者 unit id | 施法来源 |
| `$target` | unit id 或 `null` | `unit` 目标、`units` 首目标；`self`/`area` 为 `null` |
| `$targets` | unit id[] | `unit`/`units` 目标列表；`self`/`area` 为空数组 |
| `$area` | AreaContext 或 `null` | 区域目标解析后的上下文 |
| `$args` | 对象 | 命令参数（如 `point`、`direction`、`axisDeg`） |
| `$spell` | `{ id, level, slotLevel, upcast, casterLevel, sourceId, abilityMod }` | 本次施法信息 |

## effects 与 ScaledAmount

SpellEffect：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `id` | `^[a-z][a-z0-9_]*$`，法术内唯一 | clause 标识 |
| `condition` | ValueExpr（可选，布尔） | 为真才执行本 clause |
| `actions` | Action[]；与 `effectId` 二选一 | 内联动作 |
| `effectId` | 已加载 `effect` 完整 id；与 `actions` 二选一 | 仅复用该 Effect 的 `actions` payload，忽略其 trigger/target/area/duration/stacking/uses |

`effects[]` 按数组顺序执行，每条最多一次；`condition=false` 跳过该条。内联动作的 `target` 必须显式写 `$target`/`$targets`/`$area.units` 经 `forEach` 等引用。

`ScaledAmount`（spell 的 `damage.parts[].amount` 与 `heal.amount`）：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `base` | 受控骰子表达式字符串，如 `"8d6"` | 基础骰子 |
| `bonus` | ValueExpr（可选，整数） | 骰子后的整数加值 |
| `scaling.metric: "slotLevel"` | `{ metric:"slotLevel", perStep: string }`；仅 `level ≥ 1` | 每高于基础环 1 级增加一次 `perStep`；步数 `slotLevel - level` |
| `scaling.metric: "characterLevel"` | `{ metric:"characterLevel", thresholds: number[≤4] 严格递增, perStep: string }`；仅 `level = 0` | 戏法按施法者等级达到的阈值次数增加 `perStep` |

spell 作用域的 `forEach.over` 额外允许 `$targets`；`max` 必须显式且 ≥ 目标数量。

## CastSpell 命令

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `kind` | `"CastSpell"` | 命令种类 |
| `unitId` | 非空字符串 | 施法者；必须为 active actor |
| `spellId` | 非空字符串 | 法术完整 id |
| `slotLevel` | 整数 0–9（可选） | 支付环位等级；戏法省略或 0，有环法术缺省 `spell.level` |
| `slotPoolId` | 非空字符串（可选） | 支付环位池；多池同等级时必填 |
| `sourceId` | 非空字符串（可选） | 施法来源；多来源匹配时必填 |
| `targets` | 1..16 个 unit id（可选） | `unit`/`units` 目标；其他 targeting 禁止 |
| `areaAim` | `{ origin?: { x, y, z? }, direction?: "N"\|"E"\|"S"\|"W", axisDeg?: 0..359 }`（可选） | 区域瞄准参数；仅 `area` 使用 |

校验顺序：active/pending 门禁 → 法术与来源可用 → 动作/附赠/反应资源 → 环位选择 → VSM → 目标/区域/射程与传播 → 提交扣减并发 `SpellCast` → 执行 clause → 产生结果事件。校验失败不改状态、不取 RNG；运行期 clause 错误转为 `EffectSkipped`。

`SpellCast` 事件字段：`casterId`、`spellId`、`spellName`、`baseLevel`、`slotLevel`、`slotPoolId`、`sourceId`、`targets`、`area`、`areaOrigin`、`areaCells`。伤害/治疗复用 `DamageDealt`/`HealingDone`；法术攻击/豁免事件为 `SpellAttackRolled`/`SavingThrowRolled`。

## LegalActions 法术投影

`SpellOption`（按法术 × 来源）：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `spellId` / `name` / `description` | 字符串 / 字符串 / 字符串或 `null` | 法术身份与说明 |
| `school` / `baseLevel` / `castingTime` | 学派枚举 / 0–9 / `action\|bonusAction\|reaction` | 展示与动作类别 |
| `sourceId` | 字符串或 `null` | 施法来源 |
| `available` / `disabledReason` | 布尔 / 字符串或 `null` | 可施放性 |
| `components` | `{ verbal, somatic, materialText, materialCostGp }` | 成分展示与材料成本 |
| `duration` / `concentration` / `ritual` | `{ kind, amount, unit }` / 布尔 / 布尔 | 持续时间与标签 |
| `targeting` | `{ kind, maxTargets, rangeFt }` | 目标形态 |
| `area` | 区域几何或 `null` | 形状/尺寸/方向/轴角/散射/影响阵营等 |
| `resolution` | `{ kind:"attack"\|"save", ability, onSuccess }` 或 `null` | 攻击或豁免结算方式 |
| `effectKind` | `harm \| heal \| other` | 效果倾向 |
| `slotOptions` | 1 项以上 `SpellSlotOption` | 可选环位/升环项 |
| `rangeCells` / `targets` / `areaOrigins` / `areaCandidates` | 合法格/目标/落点/预筛单位 | 引擎过滤后的可选范围 |

`SpellSlotOption`：`{ poolId, slotLevel, upcast, remaining, available, disabledReason }`，按 `slotLevel` 升序、同等级按 `poolId` 排序；戏法为 `slotLevel:0/upcast:0`。

## 环位状态与角色模板

`CharacterCore.spellcasting`：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `sources[]` | `{ classId, ability, known: string[], prepared: string[] }` | 施法来源与法术列表 |
| `slots[]` | `{ id, classId: string\|null, recharge: "shortRest"\|"longRest"\|"dawn"\|"never", levels: [{ level: 1..9, max: 正整数, used: 0..max }] }` | 环位池；`remaining = max - used` 为派生值 |

`slots` 按 `pool.id` 字典序排序，`levels` 按 `level` 升序进入状态哈希；0 环不建槽位。角色内容模板只需写 `sources` 与槽位 `max`，运行时补 `used: 0`。`unit.spellcasting` 使用独立先天施法结构，不使用环位池。
