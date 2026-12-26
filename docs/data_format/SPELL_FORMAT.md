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
| `duration` | 对象 | 持续时间，见下；非瞬发法术可施放并生成带时限的 condition/area_effect（专注暂不结算） |
| `concentration` | 布尔（默认 `false`） | 是否专注；为真时 `duration.kind` 不得为 `instant` |
| `ritual` | 布尔（默认 `false`） | 仪式标签 |
| `propagation` | `{ mode: "path"\|"ray"\|"simultaneous", ignoreWallsBelowFt?: 0..300 整数, parameters?: AimParameters }`（可选） | 传播与墙体过滤；`parameters` 携带 `arcHeightRatio` / `path: { style, curveTension, sampleStepFt }`；缺省 `simultaneous` / `0` / 配置默认 |
| `effects` | 1–32 个 SpellEffect | 有序效果 clause |
| `presentation` | 对象（可选） | 表现资源引用 |

`duration` 接收：`{ kind:"instant" }`、`{ kind:"timed", amount: 正整数, unit:"round"\|"turn"\|"minute"\|"hour"\|"day" }`、`{ kind:"untilDispelled" }`、`{ kind:"untilRest" }`、`{ kind:"permanent" }`。

加载期拒绝：`level`/`school` 越界；战斗施法 `count !== 1`；`concentration && instant`；材料缺 `text`/负价值/非布尔 `consumed`；targeting 与 area 不匹配；`effects` 为空或 clause id 重复/非法；clause 同时含 `actions` 与 `effectId` 或两者都无；`propagation` 非法或未知字段；新动作 op 的 conditionId/areaId 引用或 scope 非法。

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
| `kind: "unit"` | `rangeFt: 0–300 且为 5 的倍数` | 选择 1 个理想请求目标点（`aims` 恰 1 项）；落点修正后命中 `impact` 格存活生物 |
| `kind: "units"` | `rangeFt` 同上；`maxTargets: 1..16` | 选择 1..maxTargets 个理想请求目标点（`aims`）；逐个修正落点后按顺序解析并去重目标进入 `$targets` |
| `kind: "area"` | `area: AreaSpec`（见 EFFECT_FORMAT） | 区域目标：selected origin 以 `areaAim.origin` 为请求落点，经瞄准解析得到修正原点后再计算区域几何 |

`propagation.mode`：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `simultaneous` | 枚举值 | 立刻生效：理想范围按 xyz 三维 L2 距离；不追踪障碍，`impact = requested`、`trajectory=[]` |
| `ray` | 枚举值 | 3D 直线追踪：理想范围按 3D Chebyshev（忽略 LOS 预过滤）；被墙/阻挡地形/关闭物件/边界阻挡时修正 `impact` 与 `impactEdge` |
| `path` | 枚举值 | 跨层寻路覆盖：理想范围按 3D Chebyshev；预算内可达则轨迹为实际路径；否则修正到预算内最近可达格（优先非来源格） |
| `ignoreWallsBelowFt` | 整数 0–300（默认 0） | 墙 `heightFt` 严格小于阈值时不阻挡；`null` 始终阻挡；对 `ray`/`path` 生效 |

`AimResult`（`method/requested/impact/impactEdge/blockedBy/trajectory`）与各方式完整定义见 [GAME_LOOP.md](../backend_logic/GAME_LOOP.md) 的“瞄准结果（AimResult）”。区域法术先由瞄准解析得到修正后的区域原点，再在修正原点按 3D `resolveAreaCells` 同时生效（区域内部不逐格裁切）；`$args.point` 为修正后的原点。unit/units 法术把每个请求点修正到最终连续落点后，以落点空间内的存活生物（任意阵营，可含施法者自身；单位阻挡优先生效）解析目标；落点无生物时仍接受并消耗动作/环位，但不执行目标 clause。

## 施法上下文 token

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `$self` | 施法者 unit id | 施法来源 |
| `$target` | unit id 或 `null` | `unit` 目标、`units` 首目标；`self`/`area` 为 `null` |
| `$targets` | unit id[] | `unit`/`units` 目标列表；`self`/`area` 为空数组 |
| `$area` | AreaContext 或 `null` | 区域目标解析后的上下文 |
| `$args` | 对象 | 命令参数（area 的 `point` 为修正后的区域原点；`direction`、`axisDeg` 等） |
| `$spell` | `{ id, level, slotLevel, upcast, casterLevel, sourceId, abilityMod }` | 本次施法信息 |

## effects 与 ScaledAmount

SpellEffect：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `id` | `^[a-z][a-z0-9_]*$`，法术内唯一 | clause 标识 |
| `condition` | ValueExpr（可选，布尔） | 为真才执行本 clause |
| `actions` | Action[]（含 [DATA_FORMAT.md](DATA_FORMAT.md) 动作 op 表的新增 op）；与 `effectId` 二选一 | 内联动作；非瞬发法术可创建/移除/移动带时限条件与云 |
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
| `aims` | 1..16 个 `{ x, y, z }`（可选） | `unit`/`units` 请求目标点：unit 恰 1 项、units 1..maxTargets；必须在理想范围内 |
| `areaAim` | `{ origin?: { x, y, z? }, direction?: "N"\|"E"\|"S"\|"W", axisDeg?: 0..359, elevationDeg?: -89..89 }`（可选） | 区域瞄准参数：selected origin 的请求落点（须在理想范围内）与方向/朝向；仅 `area` 使用 |

校验顺序：active/pending 门禁 → 法术与来源可用 → 动作/附赠/反应资源 → 环位选择 → VSM → targeting 参数形态（area 仅 `areaAim`、unit/units 仅 `aims`、self 两者皆禁）→ 每个请求点在理想范围内 → 解析瞄准并提交扣减、发 `SpellCast` → 有目标时执行 clause → 产生结果事件。请求点越界/缺省拒绝且不改状态、不取 RNG；在理想范围内被阻挡或落点无生物时接受并消耗动作/环位；timed/untilDispelled/permanent 法术可施放（专注标志暂不结算）。运行期 clause 错误转为 `EffectSkipped`。

`SpellCast` 事件字段：`casterId`、`spellId`、`spellName`、`baseLevel`、`slotLevel`、`slotPoolId`、`sourceId`、`targets`（解析后的目标单位）、`aims`（每个请求点的 `AimResult`；self 为空）、`area`、`areaOrigin`（修正后的区域原点）、`areaCells`（修正后覆盖格）。伤害/治疗复用 `DamageDealt`/`HealingDone`；法术攻击/豁免事件为 `SpellAttackRolled`/`SavingThrowRolled`。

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
| `area` | 区域几何或 `null` | 形状/尺寸/方向/轴角/仰角/散射/影响阵营等 |
| `resolution` | `{ kind:"attack"\|"save", ability, onSuccess }` 或 `null` | 攻击或豁免结算方式 |
| `effectKind` | `harm \| heal \| other` | 效果倾向 |
| `slotOptions` | 1 项以上 `SpellSlotOption` | 可选环位/升环项 |
| `rangeCells` / `areaOrigins` | Position[] | 理想请求点（unit/units：请求目标点；area：请求落点）；ray/path 均不预先剔除墙后点 |
| `targets` | unit id[] | 可被命中存活单位（瞄准其所在格得到未修正落点；area 为空） |
| `areaCandidates` | unit id[] | 区域预筛候选单位 |
| `aims` | AimOption[] | 每个理想请求点的瞄准解析预览（`impact/blockedBy/trajectory/targetIds`） |

`SpellSlotOption`：`{ poolId, slotLevel, upcast, remaining, available, disabledReason }`，按 `slotLevel` 升序、同等级按 `poolId` 排序；戏法为 `slotLevel:0/upcast:0`。

## 环位状态与角色模板

`CharacterCore.spellcasting`：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `sources[]` | `{ classId, ability, known: string[], prepared: string[] }` | 施法来源与法术列表 |
| `slots[]` | `{ id, classId: string\|null, recharge: "shortRest"\|"longRest"\|"dawn"\|"never", levels: [{ level: 1..9, max: 正整数, used: 0..max }] }` | 环位池；`remaining = max - used` 为派生值 |

`slots` 按 `pool.id` 字典序排序，`levels` 按 `level` 升序进入状态哈希；0 环不建槽位。角色内容模板只需写 `sources` 与槽位 `max`，运行时补 `used: 0`。`unit.spellcasting` 使用独立先天施法结构，不使用环位池。
