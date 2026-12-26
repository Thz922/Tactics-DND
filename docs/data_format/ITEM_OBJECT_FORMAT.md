# ITEM_OBJECT_FORMAT.md — 物品与放置物件

本文件定义 `item`（`items/*.json`）、`object`（`objects/*.json`）、共享 `Backpack` 与地图 placement。通用信封/ID/哈希见 [DATA_FORMAT.md](DATA_FORMAT.md)。

## item 顶层

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `category` | `weapon \| armor \| shield \| consumable \| trinket \| tool \| ammunition \| container \| gem \| other` | 物品类别 |
| `rarity` | `common \| uncommon \| rare \| very_rare \| legendary \| artifact` | 稀有度 |
| `cost` | `{ amount: 非负整数, unit: "cp"\|"sp"\|"ep"\|"gp"\|"pp" }` | 价格 |
| `weight` | 非负数 | 重量（磅） |
| `tags` | 字符串数组 | 标签与效果匹配 |
| `equip` | 对象或 `null` | 装备槽位与占用 |
| `weapon` | 对象或 `null` | 武器 trait |
| `armor` | 对象或 `null` | 护甲 trait |
| `shield` | 对象或 `null` | 盾牌 trait |
| `container` | 对象或 `null` | 容器容量 trait |
| `modifiers` | Modifier[] | 装备期被动数值修正 |
| `effects` | `{ effectId } \| { actions }` 数组 | 物品效果挂载 |
| `uses` | `{ max: 正整数, recharge: "never"\|"dawn"\|"shortRest"\|"longRest"\|"turn"\|"round" }` 或 `null` | 物品次数/充能 |
| `destroyOnUse` | 布尔 | 使用后销毁标记 |
| `presentation` | 对象 | 表现资源引用，不进哈希 |

约束：`weapon/armor/shield` 类别必须带对应 trait；带三者之一必须有 `equip`；`effects[].effectId` 必须存在；`ruleset` 仅接受 `2024`。运行期武器动作投影带 `method: "melee"|"ranged"|"thrown"`（`thrown` 由 `weapon.thrown` 派生），轨迹/落点修正见 [GAME_LOOP.md](../backend_logic/GAME_LOOP.md)。

## equip 与 traits

`equip`：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `slots` | 至少 1 项：`armor \| shield \| mainHand \| offHand \| ring1 \| ring2 \| amulet \| other` | 可装备槽位 |
| `hands` | `0 \| 1 \| 2` | 占用双手/单手数量 |
| `attunement` | `{ required: boolean, by?: string }` | 同调要求标记 |

`weapon`：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `kind` | `melee \| ranged` | 近战或远程 |
| `category` | `simple \| martial` | 熟练类别 |
| `ability` | `str \| dex \| finesse` | 使用的攻击属性 |
| `damage` | `{ dice: ^\d+d\d+$, type: 伤害类型 }` | 基础伤害骰与类别 |
| `versatile` | `{ dice }` | 双手伤害骰 |
| `rangeFt` | 正整数 | 触及或射程 |
| `longRangeFt` | 正整数 | 最大射程 |
| `thrown` | `{ normalFt: 正整数, longFt: 正整数 }` | 投掷射程；运行期额外派生投掷攻击动作（`method:"thrown"`，`normalFt` 为理想射程，`longFt` 仅展示） |
| `parameters` | `AimParameters`（可选） | 武器攻击轨迹参数（`arcHeightRatio`、`path.style/curveTension/sampleStepFt`）；缺省用引擎默认 |
| `magicBonus` | 整数；默认 `0` | 攻击/伤害魔法加值 |
| `properties` | 字符串数组 | 武器属性关键字 |
| `mastery` | 字符串 | 2024 武器精通标记 |
| `extraDamage` | 对象数组 | 扩展伤害数据 |

`armor`：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `category` | `light \| medium \| heavy` | 护甲类别与熟练 |
| `baseAc` | 正整数 | 基础 AC |
| `dexCap` | 非负整数或 `null` | 敏捷加值上限；`null` 表示不限制 |
| `strengthRequirement` | 正整数 | 力量要求标记 |
| `stealthDisadvantage` | 布尔 | 隐匿劣势标记 |
| `donDoff` | 对象 | 穿脱时间数据 |

`shield`：`bonus` 为正整数 AC 加值。

`container`：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `capacityLb` | 正数 | 重量容量（磅） |
| `capacityCuFt` | 正数 | 体积容量（立方英尺） |
| `extradimensional` | 布尔 | 次元容器标记 |
| `preserves` | 布尔 | 保鲜标记 |

## modifiers 与 effects

`modifiers[]`：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `id` | 非空字符串 | 同来源唯一修正 id，同 id 只生效一次 |
| `target` | `ac \| attack \| damage \| save \| check \| speed \| maxHp \| initiative \| spellSaveDc` | 修正目标 |
| `value` | 整数 | 修正值 |
| `op` | `add \| set \| min \| max \| multiply` | 修正运算 |
| `bonusType` | `untyped \| armor \| shield \| natural \| deflection \| circumstance \| morale` | 加值类型 |
| `appliesTo` | 字符串或 `null` | 作用范围；`null` 为通用 |

`effects[]` 每项二选一：`{ effectId }` 引用 `effects/` 中实体；`{ actions: Action[] }` 内联动作。`uses`/`destroyOnUse` 描述物品自身次数与销毁。

## object

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `objectType` | `door \| chest \| lever \| wall \| trap \| vehicle \| other` | 放置物件类别 |
| `size` | `tiny \| small \| medium \| large \| huge \| gargantuan` | 尺寸 |
| `material` | 字符串 | 材质 |
| `heightFt` | 正整数或 `null` | 高度；`null` 表示到层净高 |
| `defenses` | `{ naturalAc: 正整数\|null, baseMaxHp: 正整数, immunities: string[], damageThreshold: 非负整数\|null }` | 防御与生命 |
| `occupiesCell` | 布尔 | 是否占据格 |
| `blocksEdge` | 布尔 | 是否阻挡边界 |
| `initialState` | `{ open: boolean\|null, locked: boolean\|null }` | 初始开合/锁定 |
| `backpack` | Backpack 或 `null` | 初始内容物 |
| `interactions` | `{ trigger: "onOpen"\|"onUse"\|"onDestroyed", effectId: string }[]` | 交互触发效果 |
| `presentation` | 对象 | 表现资源引用 |

约束：`occupiesCell` 与 `blocksEdge` 恰有一个为真；`door` 必须 `blocksEdge: true, occupiesCell: false`；`backpack` 深度 ≤ 4；`backpack[].itemId` 与 `interactions[].effectId` 必须存在。

## Backpack

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `capacity.slots` | 正整数或 `null` | 格数容量；`null` 不限制 |
| `capacity.maxWeightLb` | 正数或 `null` | 重量上限；`null` 不限制 |
| `entries[].itemId` | 已加载 item 完整 id | 内容物种类 |
| `entries[].quantity` | 正整数 | 数量 |
| `entries[].container` | Backpack 或 `null` | 嵌套容器，深度 ≤ 4 |

## 地图 placement 与运行时实例

`layers[].objects[]`：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `id` | 字符串（跨层唯一） | placement id |
| `x` / `y` | 非负整数 | 格坐标，必须在 map 范围内 |
| `objectId` | 已加载 object 完整 id | 引用物件定义 |
| `edge` | `N \| E \| S \| W`（可选） | 边界放置；省略为格放置 |
| `state` | `{ open?: boolean, locked?: boolean }` | 覆盖初始状态 |

放置规则：有 `edge` 必须是 `blocksEdge` 物件；无 `edge` 必须是 `occupiesCell` 物件；同格/同边不可重复（边界映射见 [MAP_FORMAT.md](MAP_FORMAT.md)）。

`MapObjectState`（`GameState.map.objects[]`）：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `id` / `objectId` / `contentVersion` | 字符串 / 字符串 / 正整数 | 实例身份与内容版本 |
| `z` / `x` / `y` / `edge` | 层、格、可选边 | 放置位置 |
| `status` | `active \| destroyed \| inert` | 物件状态 |
| `hp` / `baseMaxHp` | 非负整数 / 正整数 | 当前与基础生命 |
| `open` / `locked` | 布尔或 `null` | 开合与锁定状态 |

阻挡语义：存活且 `occupiesCell` 的物件阻挡所在格；存活、`blocksEdge` 且 `open !== true` 阻挡所在边。
