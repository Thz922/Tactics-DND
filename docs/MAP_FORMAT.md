# MAP_FORMAT.md — 分层地图、Tile、放置物件与背包格式

| 项 | 值 |
|---|---|
| 状态 | **设计稿**：地图/图层/Tile/放置物件/区域触发器/Backpack/二进制网格；运行时代码尚未实现 |
| 层模型 | 第 0 层 = 背景纹理（仅展示）；第 1..N 层 = 完整可玩层（地面/边墙/object/触发器） |
| 存储 | 纯 JSON 默认；大图可选 `.tiles` 二进制网格负载；地面/墙体用类型索引数组 |
| 关联 | [DATA_FORMAT.md](DATA_FORMAT.md) §6、[OBJECT_FORMAT.md](OBJECT_FORMAT.md)、[EFFECT_FORMAT.md](EFFECT_FORMAT.md)、[TRIGGER_PROBE.md](TRIGGER_PROBE.md) |
| 版本 | 示例使用当前内容 `schemaVersion: 2`；新增 `object` kind、`Backpack`、层高/墙高与 map 字段属于 schema 变更，实现加载器时应升 3 |

本文件定义**地图由什么构成**：层、地面、墙体、可交互 Object、区域触发器、出生点、层间通道与容器内容。它只补充 `DATA_FORMAT.md` 的实体信封、ID、哈希与包规则，不重复定义这些机制。

---

## 1. 范围与决策

| 决策 | 结论 |
|---|---|
| 层语义 | 层 = 垂直楼层/高度层；第 0 层仅背景，正层可玩 |
| 坐标 | `Position { x, y, z }`；z 为正整数；所有正层共享 `grid.width/height` |
| Tile 存储 | JSON + 数字索引；`encoding: "array" \| "rle"`；大图可选 `.tiles` 二进制 |
| 地面 | `tilesets.ground[]` 字典；地图只存索引；墙类 tile 带 `heightFt`/`blocksSight` |
| 墙体 | `tilesets.walls[]` 字典 + 每格 N/E/S/W 类型索引；`heightFt: null` = 层高 |
| 层高度 | `layers[].heightFt`（净高）+ `layers[].elevationFt`（地板标高）；各层可不同 |
| 门 | 边上的 `object` placement；关闭时阻挡该边；`object.heightFt` 用于跨层几何 |
| 可交互 Object | 内容 kind `object`（`objects/*.json`）；地图存 `objectId` + placement |
| Backpack | `object` 与 `character` 共用；`capacity` + `entries`；entry 可嵌套容器，深度 ≤ 4 |
| 触发器 | `layers[].triggers[]`；`area` 支持矩形/圆形；单点 = 1×1 矩形 |
| 区域事件 | 新增 `AreaEntered`/`AreaLeft`；`TurnStarted` + `inArea` 处理回合内检查 |
| 出生点 | `layers[].spawns[]`；`ref` 引用 character/unit |
| 层间移动 | `layers[].portals[]`；寻路把 portal 当边 |
| 运行时 | 静态地图在注册表；`GameState.map` 只存 `mapId@version` + 动态 overrides |
| 二进制 | JSON manifest 默认；可选 `.tiles` 定长头 + typed arrays；工具 encode/decode |
| 渲染 | 背景 + 当前层地面/墙/object/触发器 + 同层单位 |

**不在本文件**：跨层视线/光照/掩体实现、逐格高程、地图编辑器、容器转移命令、二进制编解码实现。

---

## 2. 坐标与层模型

```
z = 0   背景纹理（仅展示，不可站立）
z = 1   第 1 层：地面 / 边墙 / object / 触发器 / 出生点 / portal
z = 2   第 2 层：同上
...
z = N   第 N 层
```

- 所有正层共享 `grid.width` / `grid.height`；层 0 没有 tile 网格。
- `Position` 为 `{ x, y, z }`：
  - `x ∈ [0, width-1]`，`y ∈ [0, height-1]`；
  - `z ∈ [1, N]`；层 0 不可作为单位位置。
- 单位、命令、事件、`LegalActions.moveCells` 都带 z。
- 同层内距离仍用 Chebyshev × `tileFt`；跨层距离/视线后续处理。

---

## 3. 地图信封与元数据

```json
{
  "kind": "map",
  "schemaVersion": 2,
  "id": "core.map.goblin_lair",
  "version": 1,
  "ruleset": "2024",
  "name": "Goblin Lair",
  "description": "A two-floor cave lair.",
  "grid": {
    "width": 24,
    "height": 16,
    "tileFt": 5,
    "diagonal": "flat",
    "diagonalCorners": "blocked"
  },
  "background": {
    "texture": "core:bg.cave",
    "fit": "cover"
  },
  "tilesets": {
    "ground": [
      { "id": "stone", "texture": "core:tile.stone", "walkable": true, "costFt": 5, "heightFt": 0, "blocksSight": false },
      { "id": "rubble", "texture": "core:tile.rubble", "walkable": true, "costFt": 10, "heightFt": 0, "blocksSight": false, "tags": ["difficult"] },
      { "id": "wall", "texture": "core:tile.wall", "walkable": false, "heightFt": null, "blocksSight": true },
      { "id": "water", "texture": "core:tile.water", "walkable": false, "heightFt": 0, "blocksSight": false, "tags": ["water"] }
    ],
    "walls": [
      { "id": "none", "heightFt": 0, "blocksMovement": false, "blocksSight": false },
      { "id": "stone_full", "heightFt": null, "blocksMovement": true, "blocksSight": true, "material": "stone", "texture": "core:wall.stone" },
      { "id": "low_stone", "heightFt": 3, "blocksMovement": true, "blocksSight": false, "material": "stone", "texture": "core:wall.low" },
      { "id": "window", "heightFt": null, "blocksMovement": true, "blocksSight": false, "material": "stone", "texture": "core:wall.window" }
    ]
  },
  "layers": []
}
```

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `kind` | `"map"` | 是 | 与 `maps/` 目录一致 |
| `schemaVersion` | 整数 | 是 | 当前 2；实现 object/Backpack/墙高字段时计划升 3 |
| `id` | 字符串 | 是 | `<packId>.map.<snake_case>` |
| `version` | 正整数 | 是 | 内容修改必须自增 |
| `ruleset` | `"2014"` \| `"2024"` | 否 | 与 manifest 一致 |
| `name` / `description` | 字符串 | 是 / 否 | 展示 |
| `grid` | 对象 | 是 | 宽高、每格尺数、对角规则 |
| `background` | 对象 | 否 | 第 0 层背景纹理 |
| `tilesets.ground` | 数组 | 是 | 地面 tile 字典；索引 0..N-1 |
| `tilesets.walls` | 数组 | 是 | 墙体类型字典；索引 0 = `none` |
| `layers` | 数组 | 是 | 正层；z 唯一且 ≥1 |
| `tiles` | 对象 | 否 | 可选二进制网格负载；缺省为内联 JSON |
| `presentation` | 对象 | 否 | 缩略图/主题引用；不进 contentHash |

### 3.1 `background`（层 0）

```json
{
  "texture": "core:bg.cave",
  "fit": "cover",
  "tint": "#8899aa"
}
```

- `fit`：`cover`（铺满裁剪）、`tile`（平铺）、`stretch`（拉伸）。
- 仅展示；没有地面/墙/单位；不参与 `contentHash`。
- 可选的视差/多背景图后续扩展。

### 3.2 `tilesets.ground[]`

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | 字符串 | 地图内唯一；便于调试 |
| `texture` | 字符串 | 主题/资源引用；不进 `contentHash` |
| `walkable` | 布尔 | 能否进入；`false` 表示实心墙/水等 |
| `costFt` | 整数 | 进入该格的移动力消耗；普通 5，困难 10 |
| `heightFt` | 整数 \| null | 墙类/障碍 tile 的高度；`null` = 层 `heightFt`；普通地板 0 |
| `blocksSight` | 布尔 | 是否阻挡视线/光照；默认 false |
| `tags` | 字符串数组 | `difficult`、`water`、`wall` 等；供 AST/Probe 查询 |

### 3.3 `tilesets.walls[]`

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | 字符串 | 地图内唯一；索引 0 约定为 `none` |
| `heightFt` | 整数 \| null | 墙高（相对本层地板）；`null` = 层 `heightFt`；0 仅用于 none |
| `blocksMovement` | 布尔 | 是否阻挡移动；窗/矮墙可为 false |
| `blocksSight` | 布尔 | 是否阻挡视线/光照；为后续 LOS/光照铺垫 |
| `material` | 字符串 | 木/石/铁… |
| `texture` | 字符串 | 主题/资源引用 |

> 墙高与 `blocksSight` 是跨层攻击、光照与视野的基础；具体 LOS/光照算法后续实现。

---

## 4. Layer schema

```json
{
  "z": 1,
  "name": "Ground Floor",
  "heightFt": 12,
  "elevationFt": 0,
  "ground": { "encoding": "rle", "data": [[0, 384]] },
  "walls": {
    "N": { "encoding": "rle", "data": [[0, 384]] },
    "E": { "encoding": "rle", "data": [[0, 384]] },
    "S": { "encoding": "rle", "data": [[0, 384]] },
    "W": { "encoding": "rle", "data": [[0, 384]] }
  },
  "objects": [
    {
      "id": "obj.chest1",
      "x": 3,
      "y": 5,
      "objectId": "core.object.chest",
      "state": { "locked": true }
    },
    {
      "id": "obj.door1",
      "x": 5,
      "y": 5,
      "edge": "N",
      "objectId": "core.object.wooden_door"
    }
  ],
  "triggers": [
    {
      "id": "trigger.trap1",
      "triggerId": "core.trigger.fire_trap",
      "area": { "shape": "rect", "x": 4, "y": 4, "width": 1, "height": 1 }
    },
    {
      "id": "trigger.aura1",
      "triggerId": "core.trigger.aura",
      "area": { "shape": "circle", "x": 8, "y": 8, "radiusFt": 15 },
      "once": "unit"
    }
  ],
  "spawns": [
    { "x": 2, "y": 2, "ref": "core.character.hero" }
  ],
  "portals": [
    {
      "id": "stairs1",
      "from": { "x": 5, "y": 5 },
      "to": { "x": 5, "y": 5, "z": 2 },
      "kind": "stairs",
      "costFt": 5,
      "bidirectional": true
    }
  ]
}
```

| 字段 | 必填 | 说明 |
|---|---|---|
| `z` | 是 | 正层编号；同图唯一 |
| `name` | 否 | 展示名 |
| `heightFt` | 否 | 该层净高（地板到天花板）；默认 10；各层可不同 |
| `elevationFt` | 否 | 地板标高；默认 z=1 为 0、其余为下层 `elevationFt + heightFt` |
| `ground` | 是* | `width*height` 地面索引；二进制模式可省略 |
| `walls` | 是* | N/E/S/W 四个边数组；二进制模式可省略 |
| `objects` | 否 | 放置物件列表（cell 或 edge） |
| `triggers` | 否 | 区域触发器列表 |
| `spawns` | 否 | 出生点列表 |
| `portals` | 否 | 层间通道列表 |

\* `tiles.storage: "binary"` 时 `ground`/`walls` 由 `.tiles` 提供，layer 可省略。

---

## 5. 地面 tile 与编码

### 5.1 `ground`

地面值 = `tilesets.ground` 的索引。

```json
{ "encoding": "array", "data": [0, 0, 1, 1, 0, 2] }
```

```json
{ "encoding": "rle", "data": [[0, 120], [1, 24], [0, 240]] }
```

- `array`：`number[]`，长度必须等于 `width * height`。
- `rle`：`[value, count][]`，按行主序展开；所有 `count` 之和必须等于 `width * height`。
- 行主序：`index = y * width + x`。
- 加载时解码为 `Uint16Array`（地面）/ `Uint8Array`/`Uint16Array`（墙），运行时不再保留 JSON 数组。
- 非均匀 RLE 示例：`[[0,120],[1,24],[0,240]]` 表示 120 格 stone、24 格 rubble、再 240 格 stone；总长必须等于 `width*height`。

### 5.2 困难地形与阻挡

- `costFt: 10` 或 `tags: ["difficult"]` 表示困难地形；移动力消耗按 `costFt`。
- `walkable: false` 表示不可进入；可用于实心墙、水、深渊。
- `heightFt` 与 `blocksSight` 为跨层几何/LOS 铺垫；本版不实现具体视线算法。

---

## 6. 墙体、层高与门

### 6.1 层高与世界垂直坐标

- `layers[].heightFt`：该层净高（默认 10），各层可不同。
- `layers[].elevationFt`：地板标高；可显式指定，也可默认累计。
- 世界垂直坐标：`layer.elevationFt + 局部高度`。
- 墙顶标高：`layer.elevationFt + (wall.heightFt ?? layer.heightFt)`。
- 跨层攻击/LOS/光照后续使用这些几何量；本版只定义数据。

### 6.2 每边类型索引

`walls` 是四个等长数组，每格每条边一个 `tilesets.walls` 索引：

```json
{
  "walls": {
    "N": { "encoding": "array", "data": [0, 1, 2, 0] },
    "E": { "encoding": "array", "data": [0, 1, 0, 0] },
    "S": { "encoding": "array", "data": [0, 2, 0, 0] },
    "W": { "encoding": "array", "data": [0, 0, 0, 0] }
  }
}
```

> 上例为 2×2 示意；实际数组长度必须等于 `width*height`。

- 每个数组长度 = `width * height`；索引 0 = `none`。
- 共享边一致性：`N(x,y) === S(x,y-1)`；`E(x,y) === W(x+1,y)`。加载期校验，不一致整图拒绝。
- `blocksMovement` 或关闭的门视为阻挡；`blocksSight` 用于后续 LOS/光照。
- 边墙高度来自 `tilesets.walls[type].heightFt`；`null` 表示到层顶。

### 6.3 对角移动

- `grid.diagonal` 决定对角成本：当前 2024 规则每格 5 尺（`flat`）；2014 可用 `5-10-5`。
- `grid.diagonalCorners`：
  - `blocked`（默认）：斜走要求目标格与两个正交邻格都 walkable，且斜线经过的两条边都没有 `blocksMovement` 的墙/关闭的门；不能贴角穿过。
  - `allowed`：只检查目标格 walkable，允许贴角。
- 具体判定：从 (x,y) 到 (x+1,y+1) 的斜走要求 `(x+1,y)` 与 `(x,y+1)` 可进入，且 origin 的 E/S 边、目标格的 W/N 边没有阻挡；其他方向同理。实现时写成统一的 `canStep`。

### 6.4 门

- 门是 **edge placement**：

  ```json
  {
    "id": "obj.door1",
    "x": 5,
    "y": 5,
    "edge": "N",
    "objectId": "core.object.wooden_door"
  }
  ```

- `edge: "N"` 表示 cell (5,5) 的北边，即 (5,5) 与 (5,4) 之间；E/S/W 同理。
- 门关闭且未开锁时，该边视为阻挡；打开时清除阻挡。
- 门的高度来自 `object.heightFt`（null = 层高）。
- 门的开关/锁定状态进入 `MapState.overrides.objects`。
- 同一格/边不允许两个冲突门；加载期校验。

---

## 7. Object 内容 kind 与 Backpack

### 7.1 Object 内容

新增第 9 个内容 kind：`object`，目录 `objects/`，id 规则 `<packId>.object.<snake_case>`。

```json
{
  "kind": "object",
  "schemaVersion": 2,
  "id": "core.object.wooden_door",
  "version": 1,
  "ruleset": "2024",
  "name": "Wooden Door",
  "objectType": "door",
  "size": "medium",
  "material": "wood",
  "heightFt": null,
  "defenses": {
    "naturalAc": 15,
    "baseMaxHp": 18,
    "immunities": ["poison", "psychic"],
    "damageThreshold": null
  },
  "occupiesCell": false,
  "blocksEdge": true,
  "initialState": { "open": false, "locked": false },
  "interactions": [
    { "trigger": "onOpen", "effectId": "core.effect.door_creak" }
  ],
  "presentation": { "texture": "core:door.wood" }
}
```

| 字段 | 类型 | 说明 |
|---|---|---|
| `objectType` | 枚举 | `door`/`chest`/`lever`/`wall`/`trap`/`vehicle`/`other`；对齐 `WorldObjectCore.objectType` |
| `size` | 枚举 | 与生物相同的尺寸枚举 |
| `material` | 字符串 | 木/石/铁… |
| `heightFt` | 整数 \| null | 门/墙类对象高度；`null` = 层 `heightFt` |
| `defenses` | 对象 | `naturalAc`、`baseMaxHp`、`immunities`、`damageThreshold`；映射 `WorldObjectCore` |
| `occupiesCell` | 布尔 | 是否占据整格（宝箱/杠杆）；门为 false |
| `blocksEdge` | 布尔 | 关闭时是否阻挡所在边（门/闸门） |
| `initialState` | 对象 | `{ open, locked }` 默认状态；地图 placement 可覆盖 |
| `backpack` | 对象 \| null | 容器初始内容/容量（见 §7.3） |
| `interactions` | 数组 | 交互引用 `trigger`/`effect`（Effect 规范见 [EFFECT_FORMAT.md](EFFECT_FORMAT.md)）；事件如 `onOpen`/`onUse`/`onDestroyed`（后续事件扩展） |
| `presentation` | 对象 | 贴图/图标；不进 contentHash |

### 7.2 地图 placement

**Cell placement**（宝箱、杠杆、可破坏物）：

```json
{
  "id": "obj.chest1",
  "x": 3,
  "y": 5,
  "objectId": "core.object.chest",
  "state": { "locked": true }
}
```

**Edge placement**（门、闸门）：

```json
{
  "id": "obj.door1",
  "x": 5,
  "y": 5,
  "edge": "N",
  "objectId": "core.object.wooden_door"
}
```

- `id` 在地图内唯一；`objectId` 必须解析到 `kind: "object"`。
- `state` 覆盖对象的 `initialState`（如 `locked`）。
- 校验：`occupiesCell` 与 cell placement 匹配；`blocksEdge` 与 edge placement 匹配；同一格/边不能有两个冲突对象。
- 运行时映射到 `WorldObjectCore`：`objectId`→`contentId`、`x/y/z`→`position`、`state`→`objectState`、`defenses`→`defenses`/`baseMaxHp`、`backpack`→`backpack`。`WorldObjectCore.itemId` 仅作可选的来源引用，不承载容器内容物。

### 7.3 共享 Backpack（entity 与 object）

#### 结构

```ts
Backpack = {
  capacity: {
    slots: number | null;        // 最大堆叠/条目数；null = 不限
    maxWeightLb: number | null;  // 最大重量；null = 不限
  };
  entries: BackpackEntry[];
};

BackpackEntry = {
  id: string;                    // item 实例 id（运行时分配）
  itemId: string;                // 内容 item id
  itemVersion: number;           // 内容版本
  quantity: number;              // 堆叠数量
  charges: { max: number; remaining: number } | null;
  attuned: boolean;
  customName: string | null;
  container: Backpack | null;    // 嵌套容器；深度 ≤ 4
};
```

- **entity**：`EntityCore.backpack: Backpack`（新增；所有生物，`CharacterCore` 继承）；`equipmentSlots`/`equipment` 只放已装备物品。
- **object**：`WorldObjectCore.backpack: Backpack | null`（新增）；宝箱/袋子/尸体等容器使用。
- **内容**：`object.backpack` 定义初始内容与容量；运行时复制并分配实例 id。
- **item 容器**：`item.container` trait 提供容量；被携带的容器物品用 `BackpackEntry.container` 存内容物。
- **堆叠**：仅相同 `itemId` 且无独立充能/自定义名时可合并；否则独立 entry。
- **容量**：`slots`/`maxWeightLb` 均可为 null（不限）；重量来自 item 内容。
- **嵌套**：深度 ≤ 4；禁止循环；条目内的容器递归校验。
- **哈希**：entries 按 `id` 排序；嵌套递归排序；`itemId@version` 进状态。
- **实例 id**：建议新增 `itemSeq`（或与 `effectSeq` 共用计数器，未来改名 `instanceSeq`）。
- **转移/拾取/装备切换**：后续命令；本版只定义数据。

#### 内容示例（宝箱初始内容）

```json
{
  "kind": "object",
  "id": "core.object.chest",
  "backpack": {
    "capacity": { "slots": 20, "maxWeightLb": 300 },
    "entries": [
      { "itemId": "core.item.potion_of_healing", "quantity": 2 },
      { "itemId": "core.item.gold_pieces", "quantity": 120 }
    ]
  }
}
```

- 内容 entry 不含运行时 `id`/`attuned`；运行时实例化时补齐。
- 上例为节选；完整 object 字段见 §7.1。
- 货币可先用 `item` 表示；专用货币字段后续。

---

## 8. 区域触发器与出生点

### 8.1 区域触发器

```json
{
  "id": "trigger.trap1",
  "triggerId": "core.trigger.fire_trap",
  "area": { "shape": "rect", "x": 4, "y": 4, "width": 1, "height": 1 }
}
```

```json
{
  "id": "trigger.aura1",
  "triggerId": "core.trigger.aura",
  "area": { "shape": "circle", "x": 8, "y": 8, "radiusFt": 15 },
  "once": "unit"
}
```

| 字段 | 说明 |
|---|---|
| `triggerId` | 引用 `kind: "trigger"`（见 [TRIGGER_PROBE.md](TRIGGER_PROBE.md)） |
| `area.shape` | `rect` 或 `circle`；单点 = `rect` 1×1 |
| `rect` | `x/y/width/height`，单位格；包含 `x..x+w-1`、`y..y+h-1` |
| `circle` | `x/y` 中心格 + `radiusFt`；按格中心欧氏距离判定；可选 `metric: euclidean \| chebyshev` |
| `once` | `null`（每次事件）/ `unit`（每单位一次）/ `placement`（整张图一次） |

- 区域属于所在 layer；跨层垂直柱后续。
- 重叠：一个单位可同时在多个区域；每个 trigger 独立求值。
- 单点触发器不再用顶层 `x/y`，统一用 `area`（rect 1×1）。
- 地图级 trigger 的 `$self` 为 `null`；动作通过 `$event`/`$args`/显式 unit id 指定目标。

> 放置区域（`rect`/`circle`）与 Effect 区域（`point`/`sphere`/`cube`/`cone`）共用“格中心 POI + 格足迹”约定；Effect 区域定义见 [EFFECT_FORMAT.md](EFFECT_FORMAT.md) §5。单点 = 1×1 `rect`；`circle` 的 `metric` 语义与 sphere 一致。

### 8.2 区域事件与求值

- 新增事件（计划）：
  - `AreaEntered`：`{ areaId, triggerId, unitId, z }`，单位进入区域时。
  - `AreaLeft`：同上，离开时。
- 回合内检查：`TurnStarted`/`TurnEnded` + `inArea` 条件/Probe。
- `inArea` Probe：`{ id: "engine.probe.inArea", args: { unit, area } }`，返回布尔。
- 移动/传送/portal 后计算区域变化；按路径或前后位置判定进入/离开。
- `once` 状态进入 `MapState.overrides.triggers`：
  - `fired: boolean`（placement）；
  - `firedBy: string[]`（按单位 id 排序，`once: "unit"` 用；有上限）。
- `inside` 集合可由单位位置推导，不进入状态（避免冗余）。
- 对象交互触发器仍放在 `object.interactions`；地图区域触发器放在 `layers[].triggers`。
- `AreaEntered`/`AreaLeft` 本轮只服务地图触发器；持久效果区域的进入/离开事件后续扩展（未来载荷含 `effectInstanceId`/`sourceUnitId`）。

### 8.3 出生点

```json
{ "x": 2, "y": 2, "ref": "core.character.hero" }
```

- `ref` 引用 `character` 或 `unit`；加载期校验 kind。
- 出生格必须 `walkable`，且没有被 `occupiesCell` 对象占据。
- 同一格多个出生点是否允许由地图决定；默认允许（由运行时选择/报错）。

---

## 9. Portals 与跨层寻路

> 移动/区域在回合循环中的使用（移动拆分、借机攻击、动作后移动）见 [GAME_LOOP.md](GAME_LOOP.md)。

```json
{
  "id": "stairs1",
  "from": { "x": 5, "y": 5 },
  "to": { "x": 5, "y": 5, "z": 2 },
  "kind": "stairs",
  "costFt": 5,
  "bidirectional": true
}
```

| 字段 | 说明 |
|---|---|
| `from` | 当前层的格子 `{x,y}`；z 由所在 layer 提供 |
| `to` | 目标 `{x,y,z}`；必须指向存在的正层 |
| `kind` | `stairs` / `ladder` / `teleport` |
| `costFt` | 穿越代价；默认 5 |
| `bidirectional` | 是否双向；默认 true |

- **寻路**：把 portal 视为一条边，连接两端；`findPath` 的图 = 每层 2D 格 + portal 边。返回的路径可包含不同 z 的节点。
- **校验**：目标层存在；目标格 walkable；目标格没有被 `occupiesCell` 对象占据；同一 portal 两端不能重复；`from` 在当前层内。
- **MVP**：可以先只支持同层移动，portal 数据先定义；跨层寻路与跨层攻击/LOS 后续实现。
- **UI**：跨层移动时，路径经过 portal 后切换显示层；层切换由 UI 控制。

---

## 10. 运行时状态

### 10.1 Position

```ts
type Position = { x: number; y: number; z: number };
```

- `z >= 1`；层 0 不可站立。
- 现有 `PositionSchema` 只有 `x/y`；实现时增加 `z`，并升状态 `schemaVersion` 与协议版本。

### 10.2 MapState 与 Backpack

```ts
map: {
  mapId: string;
  mapVersion: number;
  overrides: {
    ground: Array<{ z: number; index: number; tile: number }>;
    walls: Array<{ z: number; x: number; y: number; edge: 'N' | 'E' | 'S' | 'W'; type: number }>;
    objects: Array<{ z: number; placementId: string; state: JsonValue }>;
    triggers: Array<{
      z: number;
      placementId: string;
      fired: boolean;
      firedBy: string[];
    }>;
  };
} | null;
```

- 静态地图内容在 content registry；状态只存 `mapId@version` + 动态 overrides。
- overrides 按 `(z, index/placementId/edge)` 稳定排序；进入 `hashState`。
- `EntityCore.backpack: Backpack`（`CharacterCore` 继承）、`WorldObjectCore.backpack: Backpack | null` 是权威状态的一部分；entries 排序后进 hash。
- 层高/墙高/`blocksSight` 属于静态内容，不进入状态。
- 地图内容变化必须升 `version`；旧存档版本不符明确报错。

### 10.3 寻路与占位

- `isWalkable(map, z, x, y)`：边界 + `ground.walkable` + `occupiesCell` 对象。
- `stepCost(map, z, from, to)`：`ground.costFt`；对角按 `grid.diagonal`；困难地形按 `costFt`。
- `canStep`：边墙类型 `blocksMovement`、关闭的门、对角规则、portal 边。
- 占位：只检查同一 z 的 active 单位；不同层互不阻挡。
- `findPath`：每层 2D Dijkstra + portal 边；返回 `Position[]`（含 z）。
- `distanceFt`：同层 Chebyshev × `tileFt`；跨层用路径代价或后续规则。
- 攻击/借机攻击：MVP 只处理同层；跨层 LOS/掩体后续。

### 10.4 哈希与回放

- 静态地图不可变；`mapId@version` 进 save 头。
- overrides、backpack 进状态 hash；事件不进入 hash。
- 回放重新执行命令 + 相同地图注册表 → 相同状态。
- `contentHash` 仍按 `id@version`；地图/object/backpack 内容变化通过 `version` 体现。

---

## 11. 渲染

- 第 0 层：`background.texture` + `fit`；仅展示，不参与碰撞/寻路。
- 正层：按当前显示层绘制地面 tile、墙边、object、触发器标记；单位按 `position.z === activeLayer` 过滤。
- 墙高/`blocksSight` 可用于遮挡/阴影；本版只存数据，不实现光照。
- 层切换：UI 会话状态；可显示“上层/下层”提示。
- 大图：相机裁剪，只绘制视口内格子；按 `mapId@version` 缓存解码后的 typed array。
- 贴图来自 `assets/`/主题；主题不进 `contentHash`。

---

## 12. 内容包与校验

### 12.1 目录与 kind

```
core/
├─ maps/*.json
├─ maps/*.tiles        # 可选二进制网格负载
├─ objects/*.json
└─ assets/             # 贴图/音效；不进 contentHash
```

- 内容 kind 为 9 类：新增 `object`。
- `object` id：`<packId>.object.<snake_case>`。
- 严格 JSON、一实体一文件；未知字段拒绝。
- `.tiles` 仅允许在 `maps/` 下；其他目录拒绝。

### 12.2 上限与错误码

| 项 | 上限 |
|---|---|
| `width` / `height` | ≤ 256 |
| 层数 | ≤ 16 |
| 总格数 `width*height*layers` | ≤ 65536 |
| 每层 objects | ≤ 4096 |
| 每层 triggers | ≤ 4096 |
| RLE 段数 | ≤ 总格数 |
| Backpack 嵌套深度 | ≤ 4 |
| `.tiles` 文件 | ≤ 64 MiB；gzip 解压后 ≤ 128 MiB |

常见错误码：

- `INVALID_MAP`、`MAP_DIMENSIONS`
- `RLE_LENGTH_MISMATCH`、`INVALID_TILE_INDEX`
- `WALL_EDGE_MISMATCH`、`INVALID_WALL_TYPE`、`WALL_HEIGHT_INVALID`
- `OBJECT_REF_MISSING`、`TRIGGER_REF_MISSING`、`SPAWN_REF_MISSING`
- `PORTAL_TARGET_INVALID`
- `DUPLICATE_PLACEMENT_ID`、`OBJECT_PLACEMENT_CONFLICT`
- `AREA_OUT_OF_BOUNDS`、`AREA_INVALID`
- `BACKPACK_DEPTH_EXCEEDED`、`BACKPACK_CAPACITY_EXCEEDED`
- `BINARY_HEADER_INVALID`、`BINARY_OFFSET_INVALID`、`BINARY_HASH_MISMATCH`

> 区域字段/方向/射程的扩展错误码（`AREA_FIELD_CONFLICT`、`AREA_DIRECTION_INVALID`、`AREA_RANGE_INVALID`、`AREA_TOO_LARGE`、`AREA_UNIT_LIMIT` 等）见 [DATA_FORMAT.md](DATA_FORMAT.md) §8.2；本表保留 `AREA_INVALID`、`AREA_OUT_OF_BOUNDS`。

### 12.3 哈希与版本

- `contentHash` 仍只含 `id@version` + ruleset + schema/AST 版本。
- 地图/object/backpack 内容变化必须升 `version`。
- 新增 `object` kind、`Backpack`、层高/墙高与 map 字段时，同步 `DATA_FORMAT.md` 并升 `schemaVersion`（计划 3）。
- `.tiles` 变化也必须升 map `version`；`tiles.hash` 做完整性校验。

---

## 13. 二进制 tile 负载（可选）

### 13.1 Manifest

```json
{
  "tiles": {
    "storage": "binary",
    "file": "goblin_lair.tiles",
    "formatVersion": 1,
    "compression": "none",
    "hash": "1a2b3c4d"
  }
}
```

- `storage: "inline"`（默认）：layer 内联 `ground`/`walls` JSON。
- `storage: "binary"`：layer 省略 `ground`/`walls`，由 `.tiles` 提供；对象/触发器/出生点/portal 仍在 JSON。
- `compression`: `none` | `gzip`；`hash`: 未压缩 payload 的 FNV-1a。
- `gzip` 仅压缩 payload（ground/walls 数组），header 与 layer directory 保持可读；offset 指未压缩 payload 的位置。
- `formatVersion` 独立于内容 `schemaVersion`。

### 13.2 字节布局

**Header（32 bytes，little-endian）**

| 偏移 | 类型 | 字段 |
|---|---|---|
| 0 | char[4] | magic `"T5MP"` |
| 4 | u16 | formatVersion |
| 6 | u16 | headerSize |
| 8 | u16 | flags（bit0 gzip、bit1 wallUint16） |
| 10 | u16 | width |
| 12 | u16 | height |
| 14 | u8 | layerCount |
| 15 | u8 | tileFt |
| 16 | u16 | groundTypeCount |
| 18 | u16 | wallTypeCount |
| 20 | u32 | reserved |
| 24 | u32 | reserved |
| 28 | u32 | reserved |

**Layer directory（每层 32 bytes）**

| 偏移 | 类型 | 字段 |
|---|---|---|
| 0 | u8 | z |
| 1 | u8 | reserved |
| 2 | u16 | reserved |
| 4 | u32 | groundOffset |
| 8 | u32 | groundByteLength |
| 12 | u32 | wallNOffset |
| 16 | u32 | wallEOffset |
| 20 | u32 | wallSOffset |
| 24 | u32 | wallWOffset |
| 28 | u32 | reserved |

**Payload**

- Ground：每层 `Uint16Array[width*height]`；值 = ground 字典索引。
- Walls：每层 4 × `Uint8Array[width*height]`（或 `wallTypeCount > 255` 时 `Uint16Array`）；值 = wall 字典索引；0 = none。
- offset 相对文件起点；4 字节对齐；长度以字节计。
- 所有数组 little-endian；读取用 `DataView`/typed array。

**Header 十六进制示意**

```
54 35 4D 50   "T5MP"
01 00         formatVersion = 1
20 00         headerSize = 32
00 00         flags = none
18 00         width = 24
10 00         height = 16
02            layerCount = 2
05            tileFt = 5
04 00         groundTypeCount = 4
04 00         wallTypeCount = 4
00 00 00 00   reserved
00 00 00 00   reserved
00 00 00 00   reserved
```

### 13.3 校验

- magic/formatVersion 匹配；width/height/layerCount 与 manifest 一致；groundTypeCount/wallTypeCount 与字典长度一致。
- offsets/lengths 在文件内且对齐；每个数组长度 = `width*height*elementSize`。
- 索引 < 字典长度；墙共享边一致；文件大小 ≤ 64 MiB；gzip 解压后 ≤ 128 MiB。
- `tiles.hash` 与未压缩 payload 的 FNV-1a 一致。

### 13.4 工具与易用性

- JSON 仍是作者源；`.tiles` 由工具生成：
  - `node scripts/map-tiles.mjs encode maps/foo.json -o maps/foo.tiles`
  - `node scripts/map-tiles.mjs decode maps/foo.tiles -o maps/foo.debug.json`
  - `node scripts/map-tiles.mjs verify maps/foo.json`
- 文档提供字节布局表 + header 十六进制示意；decode 输出可读 JSON 便于排错。
- 加载器：`storage: "binary"` 时读 `.tiles`；先读 header/layer directory，若 flags.bit0 则解压 payload 后再按 offset 读取；缺失/校验失败明确报错（不静默回退）；`inline` 时走 JSON 解码。
- 压缩：`none` 默认；`gzip` 可选。引擎 Node 侧可用 `node:zlib`；若 UI 需要读，使用 `DecompressionStream`。`engine/core` 仍不读文件；加载器在 `engine/content/`。
- 哈希/版本：`contentHash` 仍按 `id@version`；`.tiles` 变化必须升 map `version`；`tiles.hash` 做完整性校验。

---

## 14. 完整示例

### 14.1 两层地图（内联 JSON）

```json
{
  "kind": "map",
  "schemaVersion": 2,
  "id": "core.map.goblin_lair",
  "version": 1,
  "ruleset": "2024",
  "name": "Goblin Lair",
  "grid": {
    "width": 24,
    "height": 16,
    "tileFt": 5,
    "diagonal": "flat",
    "diagonalCorners": "blocked"
  },
  "background": { "texture": "core:bg.cave", "fit": "cover" },
  "tilesets": {
    "ground": [
      { "id": "stone", "texture": "core:tile.stone", "walkable": true, "costFt": 5, "heightFt": 0, "blocksSight": false },
      { "id": "rubble", "texture": "core:tile.rubble", "walkable": true, "costFt": 10, "heightFt": 0, "blocksSight": false, "tags": ["difficult"] },
      { "id": "wall", "texture": "core:tile.wall", "walkable": false, "heightFt": null, "blocksSight": true },
      { "id": "water", "texture": "core:tile.water", "walkable": false, "heightFt": 0, "blocksSight": false, "tags": ["water"] }
    ],
    "walls": [
      { "id": "none", "heightFt": 0, "blocksMovement": false, "blocksSight": false },
      { "id": "stone_full", "heightFt": null, "blocksMovement": true, "blocksSight": true, "material": "stone", "texture": "core:wall.stone" },
      { "id": "low_stone", "heightFt": 3, "blocksMovement": true, "blocksSight": false, "material": "stone", "texture": "core:wall.low" },
      { "id": "window", "heightFt": null, "blocksMovement": true, "blocksSight": false, "material": "stone", "texture": "core:wall.window" }
    ]
  },
  "layers": [
    {
      "z": 1,
      "name": "Ground Floor",
      "heightFt": 12,
      "elevationFt": 0,
      "ground": { "encoding": "rle", "data": [[0, 384]] },
      "walls": {
        "N": { "encoding": "rle", "data": [[0, 384]] },
        "E": { "encoding": "rle", "data": [[0, 384]] },
        "S": { "encoding": "rle", "data": [[0, 384]] },
        "W": { "encoding": "rle", "data": [[0, 384]] }
      },
      "objects": [
        {
          "id": "obj.chest1",
          "x": 3,
          "y": 5,
          "objectId": "core.object.chest",
          "state": { "locked": true }
        },
        {
          "id": "obj.door1",
          "x": 5,
          "y": 5,
          "edge": "N",
          "objectId": "core.object.wooden_door"
        }
      ],
      "triggers": [
        {
          "id": "trigger.trap1",
          "triggerId": "core.trigger.fire_trap",
          "area": { "shape": "rect", "x": 4, "y": 4, "width": 1, "height": 1 }
        },
        {
          "id": "trigger.aura1",
          "triggerId": "core.trigger.aura",
          "area": { "shape": "circle", "x": 8, "y": 8, "radiusFt": 15 },
          "once": "unit"
        }
      ],
      "spawns": [
        { "x": 2, "y": 2, "ref": "core.character.hero" }
      ],
      "portals": [
        {
          "id": "stairs1",
          "from": { "x": 5, "y": 5 },
          "to": { "x": 5, "y": 5, "z": 2 },
          "kind": "stairs",
          "costFt": 5,
          "bidirectional": true
        }
      ]
    },
    {
      "z": 2,
      "name": "Upper Floor",
      "heightFt": 10,
      "elevationFt": 12,
      "ground": { "encoding": "rle", "data": [[0, 384]] },
      "walls": {
        "N": { "encoding": "rle", "data": [[0, 384]] },
        "E": { "encoding": "rle", "data": [[0, 384]] },
        "S": { "encoding": "rle", "data": [[0, 384]] },
        "W": { "encoding": "rle", "data": [[0, 384]] }
      },
      "objects": [],
      "triggers": [],
      "spawns": [],
      "portals": []
    }
  ]
}
```

> 示例为了简洁把 ground/walls 全部设为同一值；真实地图会使用非均匀 RLE 或 `array`，并包含边墙类型索引。

### 14.2 门

```json
{
  "kind": "object",
  "schemaVersion": 2,
  "id": "core.object.wooden_door",
  "version": 1,
  "ruleset": "2024",
  "name": "Wooden Door",
  "objectType": "door",
  "size": "medium",
  "material": "wood",
  "heightFt": null,
  "defenses": {
    "naturalAc": 15,
    "baseMaxHp": 18,
    "immunities": ["poison", "psychic"],
    "damageThreshold": null
  },
  "occupiesCell": false,
  "blocksEdge": true,
  "initialState": { "open": false, "locked": false },
  "interactions": [
    { "trigger": "onOpen", "effectId": "core.effect.door_creak" }
  ],
  "presentation": { "texture": "core:door.wood" }
}
```

### 14.3 宝箱（含 Backpack）

```json
{
  "kind": "object",
  "schemaVersion": 2,
  "id": "core.object.chest",
  "version": 1,
  "ruleset": "2024",
  "name": "Chest",
  "objectType": "chest",
  "size": "medium",
  "material": "wood",
  "heightFt": 3,
  "defenses": {
    "naturalAc": 15,
    "baseMaxHp": 18,
    "immunities": ["poison", "psychic"],
    "damageThreshold": null
  },
  "occupiesCell": true,
  "blocksEdge": false,
  "initialState": { "open": false, "locked": false },
  "backpack": {
    "capacity": { "slots": 20, "maxWeightLb": 300 },
    "entries": [
      { "itemId": "core.item.potion_of_healing", "quantity": 2 },
      { "itemId": "core.item.gold_pieces", "quantity": 120 }
    ]
  },
  "interactions": [],
  "presentation": { "texture": "core:object.chest" }
}
```

---

## 15. 性能与未来

- 加载时 RLE 解码为 `Uint16Array`（ground）/`Uint8Array`/`Uint16Array`（walls）；运行时按 `index = y*width + x` 访问。
- 每层预计算 `walkable`、`blocksMovement`、`blocksSight`；寻路缓存按 `mapId@version`。
- 渲染只画视口内格子；大图用相机裁剪。
- 大图可选 `.tiles` 二进制网格；JSON 仍是作者源，工具生成/解码。
- 未来可选：逐格高程、跨层 LOS/光照/掩体、地图编辑器、`.tiles` 编解码实现、容器转移命令。

---

## 16. 推迟项

| 项 | 状态 | 说明 |
|---|---|---|
| 跨层 LOS/光照/掩体 | 推迟 | 层高/墙高/`blocksSight` 已定义，算法后续 |
| 逐格高程 | 推迟 | 层表达楼层；同层台地/斜坡后续 |
| 地图编辑器 | 推迟 | 手写 JSON 或后续工具 |
| `.tiles` 编解码实现 | 推迟 | 格式已定义；工具/加载器后续 |
| 容器转移命令 | 推迟 | Backpack 数据已定义；拾取/放入/装备切换后续 |
| 对象交互事件 | 推迟 | `onOpen`/`onUse`/`onDestroyed` 事件载荷 |
| 区域触发器跨层柱 | 推迟 | 当前区域属于单层 |
| Effect 区域跨层/3D | 推迟 | Effect 区域同样单层；见 [EFFECT_FORMAT.md](EFFECT_FORMAT.md) §5.15 |
| 货币/专有字段 | 推迟 | 可先用 item 表示 |

---

## 17. 与现有文档的关系

- 实体信封、ID、引用、覆盖、哈希：[DATA_FORMAT.md](DATA_FORMAT.md) §5、§8。
- 物品 traits/modifiers/effects 挂载：见 [OBJECT_FORMAT.md](OBJECT_FORMAT.md)。
- Effect（触发器、持续时间、点/球/立方/锥、`$area`）：见 [EFFECT_FORMAT.md](EFFECT_FORMAT.md)。
- Trigger/Probe 执行模型：见 [TRIGGER_PROBE.md](TRIGGER_PROBE.md)。
- 当前 `grid.ts`/`BoardScene.ts` 的 12×12 硬编码与 `WorldObjectCore` 预留：实现本格式时需要替换/接入；本轮不改代码。
- `Backpack` 为 entity 与 object 共用；`CharacterCore`/`WorldObjectCore` 的字段实现属于后续 state schema 变更。
- 资源包文件分布、资产键与示例地图：[RESOURCE_PACK.md](RESOURCE_PACK.md)。
