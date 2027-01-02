# DATA_FORMAT.md — 内容包、实体信封与 JSON AST

本文件定义资源包的目录结构、`pack.json`、实体信封、ID/引用/覆盖规则、JSON AST 与加载哈希/导入约束。`schemaVersion = 10`、`astVersion = 5`、`packFormat = 1`。

结构概览：

```text
pack.json
units/ characters/ items/ objects/ spells/ conditions/ area_effects/ maps/ effects/ triggers/ campaigns/
assets/
```

实体专属字段见各格式文档；地图/物品/法术/战役见对应文件，Effect/Trigger/状态效果/区域效果云见 backend_logic。

## pack.json

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `packFormat` | 整数；当前仅 `1` | 包结构版本 |
| `schemaVersion` | 整数；当前 `10` | 实体 schema 版本 |
| `astVersion` | 整数；当前 `5` | 逻辑 AST 原语集版本 |
| `id` | 字符串 `^[a-z][a-z0-9_]*$` | 包 id 与实体命名空间 |
| `version` | 字符串（精确版本） | 包版本，依赖按精确字符串匹配 |
| `name` | 字符串 | 展示名 |
| `ruleset` | `"2014" \| "2024"` | 所属规则集 |
| `priority` | 整数；默认 `0` | 加载排序，越大越晚 |
| `dependencies` | `{ id: string, version: string }[]` | 精确版本依赖 |
| `overrides` | 字符串数组（完整实体 id） | 声明本包替换的实体 |
| `license` | `{ id: string, attribution: string }` | 许可与署名 |
| `authors` | 字符串数组 | 作者 |
| `description` | 字符串 | 说明 |

未知顶层字段拒绝。

## 目录与加载

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| 包目录 | `<root>/packs/builtin|local/<packId>/` 或 `<data-dir>/packs/<packId>/` | 一个目录即一个包 |
| 实体目录 | 与 `kind` 同名的复数目录 | 一文件一实体，仅读取 `.json` |
| 地图二进制 | `maps/*.tiles`（可选） | 地图压缩负载，见 [MAP_FORMAT.md](MAP_FORMAT.md) |
| 资产目录 | `assets/`（白名单媒体扩展名） | 表现资源，不进 `contentHash` |
| 加载顺序 | `builtin` → `local` → `user`；同层 `priority` 升序后 `packId` 字典序 | 决定覆盖顺序 |

## 通用实体信封

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `kind` | `unit \| character \| item \| object \| spell \| condition \| area_effect \| map \| effect \| trigger \| campaign` | 实体种类，必须与目录一致 |
| `schemaVersion` | 整数；当前 `10` | 与 `pack.json` 一致 |
| `id` | `<packId>.<kind>.<snake_case>`（覆盖实体可用原 id） | 全局内容 id |
| `version` | 正整数 | 内容修改时递增，哈希使用 `id@version` |
| `ruleset` | `"2014" \| "2024"`（可选） | 必须与 manifest 一致 |
| `name` | 非空字符串 | 展示名 |
| `description` | 字符串（可选） | 说明 |
| `presentation` | 对象（可选） | 表现引用，不进 `contentHash` |

## ID、引用与覆盖

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| 实体 id | `<packId>.<kind>.<snake_case>`；`kind` 用单数 | 唯一标识实体 |
| 重复 id | 同包内拒绝 | 防止歧义 |
| 引用 | 完整内容 id | 跨实体引用，加载后校验存在与 kind |
| 相对/简写引用 | 不接受 | 不做隐式补全 |
| `overrides` 声明 | manifest 中列出完整 id | 允许替换其他包实体 |
| 覆盖文件 id | 被覆盖实体原 id，`kind` 一致 | 唯一允许前缀不同于包 id 的情况 |
| 覆盖版本 | 严格大于被覆盖 `version` | 否则拒绝 |
| 未声明同 id | 拒绝 | 未声明覆盖不生效 |
| 缺失覆盖目标 | 拒绝 | `overrides` 必须指向已有实体 |

## 实体种类

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `unit` | `units/*.json` | 敌人/NPC/基础生物模板 |
| `character` | `characters/*.json` | 玩家角色模板，引用 `unitId` 并叠加角色字段 |
| `item` | `items/*.json` | 装备/背包物品，见 [ITEM_OBJECT_FORMAT.md](ITEM_OBJECT_FORMAT.md) |
| `object` | `objects/*.json` | 门/宝箱/可破坏物等放置物件 |
| `spell` | `spells/*.json` | 法术与施法效果，见 [SPELL_FORMAT.md](SPELL_FORMAT.md) |
| `condition` | `conditions/*.json` | 状态效果定义，见 [CONDITION_FORMAT.md](../backend_logic/CONDITION_FORMAT.md) |
| `area_effect` | `area_effects/*.json` | 动态区域效果云定义，见 [AREA_EFFECT_FORMAT.md](../backend_logic/AREA_EFFECT_FORMAT.md) |
| `map` | `maps/*.json` | 地图与放置，见 [MAP_FORMAT.md](MAP_FORMAT.md) |
| `effect` | `effects/*.json` | 可复用效果，见 [EFFECT_FORMAT.md](../backend_logic/EFFECT_FORMAT.md) |
| `trigger` | `triggers/*.json` | 可复用触发片段，见 [TRIGGER_PROBE.md](../backend_logic/TRIGGER_PROBE.md) |
| `campaign` | `campaigns/*.json` | 遭遇清单与开局，见 [CAMPAIGN_FORMAT.md](CAMPAIGN_FORMAT.md) |

### 生物属性分层

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `GameObjectCore` | `id`、`contentId`、`contentVersion`、`name`、`faction`、`control{seatId,controller}`、`position`、`size`、`status`、`hp`、`baseMaxHp`、`tempHp`、`defenses`、`effects`、`tags` | 所有世界实例共有字段 |
| `EntityCore` | `GameObjectCore` + `creatureType`、`abilities`、`challenge`、`proficiencyOverride`、`speed`、`senses`、`languages`、`saveProficiencies`、`skillProficiencies`、`armorProficiencies`、`weaponProficiencies`、`equipment`、`backpack`、`actions`、`spellcasting`、`conditions`、`economy` | 生物运行时字段 |
| `CharacterCore` | `EntityCore` + `speciesId`、`backgroundId`、`classes`、`feats`、`expertise`、`equipmentSlots`、`resources`、`xp`、`spellcasting` | 玩家角色运行时字段 |
| `WorldObjectCore` | `GameObjectCore` + `objectType`、`material`、`heightFt`、`itemId`、`objectState`、`backpack` | 物件运行时字段 |
| `DerivedSheet` | `ac`、`maxHp`、`initiative`、`proficiencyBonus`、`speed`、`attacks`、`saves`、`skills`、`spellSaveDC`、`abilityMods`、`equipment`、`weapons`、`backpack` | 引擎纯函数派生投影，不进状态哈希 |

## JSON AST

### ValueExpr 与引用

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| 字面量 | 整数、布尔、字符串、`null` | 常量值 |
| 引用 | `{ "ref": "$<token>" }`，支持点路径 | 读取作用域变量，不接受函数/下标/模板字符串 |
| Probe 引用 | `{ "probe": "<id>" }` 或 `{ "probe": { "id": string, "args"?: Record<string, ValueExpr> } }` | 只读 Probe 求值 |
| 算术 | `{ "op": "add"\|"sub"\|"mul"\|"div"\|"min"\|"max", "args": ValueExpr[] }`（1–16 项） | 整数运算，除法向下取整 |
| 骰子表达式 | 字符串 `XdY[ +/- Z]`，如 `"1d6 + 2"` | 受控骰子解析，不使用 `eval` |

| 作用域 token | 接收数值 | 简要职责 |
|---|---|---|
| `$self` | 单位/物品持有者/施法者/地图级 `null` | Effect/Trigger 挂载来源 |
| `$event` | 当前事件载荷 | 读取事件字段 |
| `$args` | 调用参数对象 | 读取显式传入的参数 |
| `$source` | 效果来源单位 id 或 `null` | 来源上下文 |
| `$target` | 当前主目标单位 id 或 `null` | 当前动作目标 |
| `$targets` | 单位 id 数组 | 法术多目标列表 |
| `$spell` | `{ id, level, slotLevel, upcast, casterLevel, sourceId, abilityMod }` | 本次施法信息 |
| `$area` | 施法时为 `{ origin, cells, units, shape, count, effectInstanceId, direction, axisDeg, spreadDeg }`；区域云规则时为 `{ id, areaId, name, sourceId, origin, cells, units, objects, tags, remaining, duration }` | 区域上下文 |
| `$condition` | `{ instanceId, conditionId, level, maxLevel, name, levelName, sourceId, duration }` | 条件规则上下文 |
| `$<name>` | `forEach.as` 绑定的变量 | 循环当前项 |

### 条件与事件

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| 逻辑组合 | `all`/`any`（`args`）、`not`（`arg`） | 组合条件表达式 |
| 比较 | `eq`/`neq`/`lt`/`lte`/`gt`/`gte` 的 `left`/`right`（ValueExpr） | 值比较 |
| 谓词语法糖 | `hasCondition`、`distance`、`isAlive`、`isHostile`、`hasTag`、`hasResource`、`canSee`、`inArea`、`isActiveTurn`、`hpAtMost` 对应字段 | 常用条件快捷写法 |
| 事件 kind | 运行时 `GameEvent.kind` 的 PascalCase 值 | 事件订阅与触发匹配 |
| Trigger 树 | 叶子 `{ event, probe? | left/cmp/right }` + `all/any/not` | 见 [TRIGGER_PROBE.md](../backend_logic/TRIGGER_PROBE.md) |

### 动作 op

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `damage` | `{ op:"damage", target: ValueExpr, parts: [{ damageType: string, amount: AmountExpr }] }`；`parts` 1–16 段 | 对单目标依次结算每段伤害 |
| `heal` | `{ op:"heal", target: ValueExpr, amount: AmountExpr }` | 对单目标治疗 |
| `forEach` | `{ op:"forEach", over: ValueExpr, as: 标识符, max: 1..64, actions: Action[] }` | 按列表顺序执行动作，变量用 `$<as>` 引用 |
| `applyCondition` | `{ op:"applyCondition", target: ValueExpr, conditionId: string, level?: ValueExpr, duration?: Duration }` | 施加/刷新/合并状态效果 |
| `changeConditionLevel` | `{ op:"changeConditionLevel", target: ValueExpr, conditionId: string, mode:"set"\|"add", value: ValueExpr }` | 改级（clamp 0..maxLevel；0 移除） |
| `removeCondition` | `{ op:"removeCondition", target: ValueExpr, conditionId: string }` | 移除状态效果 |
| `createAreaEffect` | `{ op:"createAreaEffect", areaId: string, origin: ValueExpr, cells: ValueExpr, duration?: Duration, sourceId?: ValueExpr }` | 在格集合上创建区域效果云 |
| `moveAreaEffect` | `{ op:"moveAreaEffect", target: ValueExpr, origin: ValueExpr, cells: ValueExpr }` | 移动/重设区域云覆盖 |
| `removeAreaEffect` | `{ op:"removeAreaEffect", target: ValueExpr, reason?: "removed"\|"expired"\|"dispersed" }` | 移除区域云 |
| `pushUnit` | `{ op:"pushUnit", target: ValueExpr, origin: ValueExpr, distanceFt: ValueExpr }` | 沿远离原点方向强制推移单位 |
| `damageObject` | `{ op:"damageObject", target: ValueExpr, amount: AmountExpr, damageType: string }` | 对地图物件结算伤害 |

### 边界与确定性

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| 单实体 ops | ≤ 500 | 加载期 AST 限制 |
| AST 深度 | ≤ 8 | 加载期限制 |
| `forEach.max` | 1–64 | 循环上限 |
| 区域格数 | ≤ 4096 | 区域解析上限 |
| 受影响单位 | ≤ 64 | 单次区域单位上限 |
| 事件链 | ≤ 16 层 | 运行期触发链上限 |
| 单次结算 ops | ≤ 1000 | 运行期执行上限 |
| 触发顺序 | `priority` 降序 → trigger id 字典序 → effects 数组顺序 | 确定性排序 |
| 随机源 | 引擎 `rng` | 所有随机统一来源 |

## 加载、校验、哈希与导入

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| 加载流程 | 发现包 → manifest 校验 → 逐文件 schema/语义校验 → 合并覆盖 → 引用完整性 → 排序 → `contentHash` → 原子激活 | 载入注册表 |
| 错误报告 | `{ ok: false, errors: [{ phase, packId, file, path, code, message }], warnings }` | 聚合错误信息 |
| 常见错误码 | `INVALID_JSON`、`INVALID_MANIFEST`、`UNSUPPORTED_VERSION`、`INVALID_SCHEMA`、`INVALID_ID`、`DUPLICATE_ID`、`KIND_MISMATCH`、`MISSING_REFERENCE`、`UNDECLARED_OVERRIDE`、`MISSING_OVERRIDE_TARGET`、`OVERRIDE_VERSION_NOT_NEWER`、`UNKNOWN_OP`、`UNKNOWN_HANDLER`、`AST_TOO_DEEP`、`INVALID_DICE`、`PATH_TRAVERSAL`、`UNSAFE_ENTRY`、`PAYLOAD_TOO_LARGE` 及 `AREA_*` | 校验失败分类 |
| `contentHash` | `fnv1a(canonicalJson({ ruleset, schemaVersion, astVersion, entities: [{ id, kind, version }] }))`，实体按 id 排序 | 联机兼容指纹；不含表现/内部属性/包清单 |
| 存档头 | `saveFormat`、`protocolVersion`、`stateSchemaVersion`、`ruleset`、`contentHash`、`packs[{id,version}]`、`entities[{id,version}]`、`seed`、`commandLog` | 存档版本与内容锁定 |
| 导入形式 | 含 `pack.json` 的文件夹或 `.zip`（解压后同结构） | 包分发 |
| 导入流程 | 解压/复制到 `.staging` → 全量校验 → 通过后移入 `packs/<packId>`；失败清理 staging | 原子安装 |
| 导入安全 | 拒绝绝对路径、`..`、符号链接、加密 zip、设备文件；文件数 ≤ 10000；总量 ≤ 256 MiB；单文件 ≤ 64 MiB；压缩比异常拒绝 | 防止路径穿越与 zip bomb |
| 允许扩展名 | `.json`、`.png`、`.webp`、`.svg`、`.ogg`、`.mp3`、`.wav`、`.ttf`、`.otf`、`.woff2`；`.tiles` 仅 `maps/` | 白名单限制 |
