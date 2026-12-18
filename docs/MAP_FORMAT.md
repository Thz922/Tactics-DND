# MAP_FORMAT.md — 地图、Tile 覆盖、放置物件与二进制负载

| 项 | 值 |
|---|---|
| 状态 | **部分实现**：地图/物件 schema、loader、RLE 二进制编解码、规则集地图读取与阻挡已落地；多层移动/portal/区域触发器/物件交互/Backpack 运行期仍为设计稿 |
| 内容版本 | `schemaVersion: 7`；`.tiles` 的 `formatVersion: 1` |
| 关联 | [DATA_FORMAT.md](DATA_FORMAT.md)、[OBJECT_FORMAT.md](OBJECT_FORMAT.md)、[EFFECT_FORMAT.md](EFFECT_FORMAT.md)、[RULESETS.md](RULESETS.md) |
| 代码 | `shared/{map,object}.ts`、`engine/core/map/contract.ts`、`engine/content/{map-codec,map-loader,object-loader,pack-content}.ts`、`engine/rulesets/dnd2024/grid.ts` |

本文件定义地图由什么构成、作者如何直接修改单格/矩形区域、放置物件如何进入运行时，以及如何可选地压缩为二进制 tile 负载。

---

## 1. 决策摘要

| 问题 | 结论 |
|---|---|
| 作者格式 | **基础填充 + 有序覆盖**（base + ordered overlays，本质是画家算法/painter's algorithm） |
| 坐标 | 始终使用 `(x, y)` 格坐标，**作者层不出现 `y*width+x` 展平索引** |
| 覆盖语法 | 矩形覆盖 `from`/`to`（**闭区间**）+ 单点覆盖 `at`；数组顺序 = 应用顺序，后者覆盖前者 |
| 尺寸 | `grid.width/height` 显式声明；覆盖坐标越界加载期拒绝 |
| 地面 | 每个平面先填 `base`，再按数组顺序应用覆盖；值引用 `tilesets.ground[].id` 字符串 |
| 墙 | **按边界只存一次**：`walls.horizontal` 为 `width × (height+1)` 平面，`walls.vertical` 为 `(width+1) × height` 平面；同样用 base+overlays |
| 运行时表示 | 加载器展开为内部 `Uint16Array`；规则代码只读编译结果，不接触作者 JSON |
| 压缩存储 | 可选 `.tiles` 二进制负载：小端头 + 每平面 RLE（run-length encoding，游程编码）段 + 可选 gzip；作者源仍是可读 JSON |
| 放置物件 | 内容 kind `object`（`objects/*.json`）；地图 placement 在运行时实例化为 `GameState.map.objects` |
| 阻挡 | `occupiesCell` 物件占格；`blocksEdge` 物件关闭时阻挡所在边；地面 `walkable`/墙 `blocksMovement` 参与寻路 |
| 层 | 格式支持多层；运行期当前只使用 `state.map.layerZ`（本轮 `z=1`），跨层移动/portal 后续 |
| 触发器 | `layers[].triggers`、portal 数据字段保留，运行期未实现 |

---

## 2. 坐标与层

- 格坐标 `(x, y)`：`0 ≤ x < width`，`0 ≤ y < height`。
- `z` 为正整数层号；第 0 层仅背景，不参与网格。
- 所有正层共享 `grid.width/height`；运行期 `GameState.map.layerZ` 指定当前活动层（本轮固定 1）。
- 单位位置仍是 `{ x, y }`（`PositionSchema` 无 z）；跨层通信/移动后续再扩展。

---

## 3. 地图信封与平面语法

```json
{
  "kind": "map",
  "schemaVersion": 7,
  "id": "dnd_5e.map.goblin_warren",
  "version": 1,
  "ruleset": "2024",
  "name": "Goblin Warren",
  "grid": { "width": 12, "height": 12, "tileFt": 5, "diagonal": "flat", "diagonalCorners": "blocked" },
  "background": { "texture": "dnd_5e:bg.cave", "fit": "cover" },
  "tilesets": {
    "ground": [
      { "id": "stone", "texture": "dnd_5e:tile.stone", "walkable": true, "costFt": 5, "heightFt": 0, "blocksSight": false },
      { "id": "rubble", "texture": "dnd_5e:tile.rubble", "walkable": true, "costFt": 10, "heightFt": 0, "blocksSight": false, "tags": ["difficult"] },
      { "id": "wall", "texture": "dnd_5e:tile.wall", "walkable": false, "heightFt": null, "blocksSight": true }
    ],
    "walls": [
      { "id": "none", "heightFt": 0, "blocksMovement": false, "blocksSight": false },
      { "id": "stone_full", "heightFt": null, "blocksMovement": true, "blocksSight": true, "material": "stone", "texture": "dnd_5e:wall.stone" }
    ]
  },
  "layers": [
    {
      "z": 1,
      "name": "Goblin Warren",
      "heightFt": 12,
      "elevationFt": 0,
      "ground": {
        "base": "stone",
        "overlays": [
          { "from": [0, 0], "to": [11, 0], "tile": "wall" },
          { "from": [0, 11], "to": [11, 11], "tile": "wall" },
          { "from": [0, 1], "to": [0, 10], "tile": "wall" },
          { "from": [11, 1], "to": [11, 10], "tile": "wall" },
          { "from": [5, 7], "to": [6, 8], "tile": "rubble" }
        ]
      },
      "walls": {
        "horizontal": {
          "base": "none",
          "overlays": [
            { "from": [0, 0], "to": [11, 0], "wall": "stone_full" },
            { "from": [0, 12], "to": [11, 12], "wall": "stone_full" }
          ]
        },
        "vertical": {
          "base": "none",
          "overlays": [
            { "from": [0, 0], "to": [0, 11], "wall": "stone_full" },
            { "from": [12, 0], "to": [12, 11], "wall": "stone_full" }
          ]
        }
      },
      "objects": [
        { "id": "obj.chest1", "x": 4, "y": 4, "objectId": "dnd_5e.object.chest", "state": { "locked": true } },
        { "id": "obj.door1", "x": 6, "y": 5, "edge": "N", "objectId": "dnd_5e.object.wooden_door" }
      ],
      "spawns": [
        { "x": 2, "y": 2, "ref": "dnd_5e.character.fighter" },
        { "x": 5, "y": 5, "ref": "dnd_5e.unit.goblin" }
      ]
    }
  ]
}
```

### 3.1 `base + overlays` 语义

每个平面对象：

```json
{
  "base": "stone",
  "overlays": [
    { "from": [0, 1], "to": [0, 10], "tile": "wall" },
    { "at": [4, 4], "tile": "rubble" }
  ]
}
```

- `base` 必填，值必须存在于对应 tileset 的 `id` 集合中。
- `overlays` 按数组顺序应用；**后写覆盖先写**，重叠区域不再报错。
- 每条覆盖二选一：
  - 矩形覆盖：`from: [x1, y1]`、`to: [x2, y2]`，**闭区间**（包含端点）；要求 `x1 ≤ x2` 且 `y1 ≤ y2`；
  - 单点覆盖：`at: [x, y]`，等价于 1×1 矩形。
- 地面覆盖的值字段为 `tile`，墙平面的为 `wall`。ID 为稳定字符串，不是数字索引。
- 坐标越界、未知 id、`from > to` 均在加载期报错，错误带层/平面/覆盖下标。

修改单格只追加/改一个 `at`；修改一片区域只改 `from/to`。不再需要 RLE 游程计数，也不会出现与 `width*height` 关联的展平编号。

### 3.2 边界墙平面

墙用**两条边界平面**表示共享边只存一次：

- `walls.horizontal`：维度 `width × (height+1)`。坐标 `(x, yEdge)` 表示格 `(x, yEdge-1)` 与 `(x, yEdge)` 之间的水平边；`yEdge=0` 是上边界，`yEdge=height` 是下边界。
- `walls.vertical`：维度 `(width+1) × height`。坐标 `(xEdge, y)` 表示格 `(xEdge-1, y)` 与 `(xEdge, y)` 之间的竖直边；`xEdge=0` 是左边界，`xEdge=width` 是右边界。
- 两平面同样使用 `{ base, overlays }`，值引用 `tilesets.walls[].id`；`tilesets.walls[0]` 约定为 `none`。
- 门 placement 的边映射（唯一）：
  - `N → horizontal(x, y)`
  - `S → horizontal(x, y+1)`
  - `W → vertical(x, y)`
  - `E → vertical(x+1, y)`
- 同一实际边界上不能有两个 placement（无论写成相邻格的 N/S 或 E/W）。

### 3.3 Tilesets

- `tilesets.ground[]`：`id`、`texture?`、`walkable`、`costFt?`（默认 5）、`heightFt`、`blocksSight`、`tags?`。
- `tilesets.walls[]`：`id`、`texture?`、`heightFt`、`blocksMovement`、`blocksSight`、`material?`。
- `heightFt: null` 表示到层净高。`blocksMovement` 决定阻挡；`blocksSight` 为后续 LOS/光照保留。
- 运行期寻路读取 `walkable`、`costFt`、`blocksMovement`；`diagonal` 本轮按 2024 `flat` 计算（每步按目标格 `costFt`，缺省 5）。

---

## 4. 放置物件（object）

### 4.1 内容定义 `objects/*.json`

`object` 是独立内容 kind（不是 `item`；item 是背包/装备物品）：

```json
{
  "kind": "object",
  "schemaVersion": 7,
  "id": "dnd_5e.object.wooden_door",
  "version": 1,
  "ruleset": "2024",
  "name": "Wooden Door",
  "objectType": "door",
  "size": "medium",
  "material": "wood",
  "heightFt": null,
  "defenses": { "naturalAc": 15, "baseMaxHp": 18, "immunities": ["poison", "psychic"], "damageThreshold": null },
  "occupiesCell": false,
  "blocksEdge": true,
  "initialState": { "open": false, "locked": false },
  "interactions": [],
  "presentation": { "texture": "dnd_5e:object.door" }
}
```

| 字段 | 说明 |
|---|---|
| `objectType` | `door/chest/lever/wall/trap/vehicle/other` |
| `size` | 与生物相同尺寸枚举 |
| `material` / `heightFt` | 材质；`heightFt: null` = 层净高 |
| `defenses` | `naturalAc`、`baseMaxHp`、`immunities`、`damageThreshold` |
| `occupiesCell` / `blocksEdge` | 互斥，恰有一个为 true；door 必须 `blocksEdge` |
| `initialState` | `{ open, locked }`，可为 null（不适用） |
| `backpack?` | 初始条目与容量；loader 校验 itemId/嵌套深度；运行期尚未实例化 |
| `interactions?` | `{ trigger: "onOpen"|"onUse"|"onDestroyed", effectId }`；loader 校验 Effect 存在，触发执行后续 |
| `presentation?` | 表现资源，不进 contentHash |

### 4.2 地图 placement

```json
{ "id": "obj.chest1", "x": 4, "y": 4, "objectId": "dnd_5e.object.chest", "state": { "locked": true } }
{ "id": "obj.door1", "x": 6, "y": 5, "edge": "N", "objectId": "dnd_5e.object.wooden_door" }
```

- `id` 在地图内唯一；`x/y` 必须在格范围内。
- 有 `edge` 时必须使用 `blocksEdge: true`、`occupiesCell: false` 的物件；无 `edge` 时必须使用 `occupiesCell: true`、`blocksEdge: false` 的物件。
- `state` 只能覆盖 `open`/`locked`。
- 同一格不能有两个 cell placement；同一边界不能有两个 edge placement。
- 地图 loader 解析物件定义并校验引用；编译地图保存放置的静态信息（阻挡标志、初始状态、HP、边界坐标）。

### 4.3 运行时实例与阻挡

`GameState.map.objects` 保存动态实例 `MapObjectState`：

```ts
{
  id, objectId, contentVersion,
  z, x, y, edge,
  status: 'active' | 'destroyed' | 'inert',
  hp, baseMaxHp,
  open: boolean | null,
  locked: boolean | null
}
```

- 实例由 `instantiateObject()` 从编译 placement 创建；`open/locked` 取 placement.state 覆盖或定义 initialState；`hp = baseMaxHp`。
- 阻挡判定：
  - 存活的 cell 物件（`occupiesCell`）占据该格，单位不能进入；
  - 存活的 edge 物件（`blocksEdge`）且 `open !== true` 时阻挡对应边界；`open === true` 可通过。
- 本轮没有开门/破坏/宝箱交互命令；状态是权威状态的一部分，后续命令只需更新 `open/status/hp` 即可让寻路生效。
- Backpack 实例化、拿取、锁的撬开、对象受击规则尚未实现。

### 4.4 Backpack（entity 与 object 共用，运行期暂缓）

```ts
Backpack = {
  capacity: { slots: number | null; maxWeightLb: number | null };
  entries: BackpackEntryContent[];
};
BackpackEntryContent = {
  itemId: string;
  quantity: number;
  container?: Backpack | null; // 深度 ≤ 4
};
```

- `object.backpack` 与生物（`EntityCore`/`CharacterCore`）共用该结构；内容定义校验 `itemId` 存在与嵌套深度。
- 运行期实例 id、充能/同调、拿取/放入/转移尚未实现；`MapObjectState` 本轮不携带 backpack。
- 物品种类与装备见 [OBJECT_FORMAT.md](OBJECT_FORMAT.md)；`shared/object.ts` 中的 `BackpackContentSchema` 是当前 zod 定义。

---

## 5. 区域触发器、出生点与 portal（数据保留，运行期未实现）

- `layers[].spawns[]`：`{ x, y, ref }`；loader 校验坐标、地面 `walkable`、未被 cell 物件占据、`ref` 属于已加载 character/unit。示例遭遇用 spawn 放置演示单位。
- `layers[].triggers[]` / `layers[].portals[]`：schema 允许保留对象数组；区域事件、portal 跨层寻路后续实现。
- **本轮不做**：`AreaEntered/AreaLeft`、`inArea` Probe、跨层移动、跨层 LOS/光照。

---

## 6. 运行时状态与规则集读取

```ts
map: {
  id: string;
  version: number;
  layerZ: number;
  objects: MapObjectState[];
}
```

- 静态地图（地面、墙、放置静态信息）在内容注册表；`GameState` 只存 `id@version` 引用与动态物件，不存 tile 数组。
- `engine/core/map/contract.ts` 定义 `CompiledMap`、`CompiledLayer`、`CompiledPlacement`、`MapRegistry`；加载器 `engine/content/map-loader.ts` 产出，规则集只读。
- `engine/rulesets/dnd2024` 通过工厂 `createDnd2024Ruleset({ maps })` 注入注册表；`legal`、`Move`、可达格与寻路调用 `locateGrid(state, maps)`：
  - 校验 `map.id/version` 与活动层；
  - 边界、地面可通行性、cell 物件占格、墙边与关闭门阻挡；
  - 对角移动在 `diagonalCorners: "blocked"` 时检查两个正交格与四条相邻边；`allowed` 时允许贴角；
  - 进入目标格按 `ground.costFt` 计费；困难地形为 10ft。
- 地图不可用或版本不匹配：`Move` 返回 `MAP_UNAVAILABLE`；`legal` 的可达格为空。
- 快照消息附带只读 `map` 投影（`MapView`，尺寸、tilesets、当前层地面/墙索引数组），不进权威状态与 hash；TUI `--plain` 输出它以便观察。

---

## 7. 可选 `.tiles` 二进制负载（RLE）

作者 JSON 是唯一源；大图分发时可编译为 `.tiles` 节省空间。二进制内部使用 **run-length encoding（RLE，游程编码）** 表示每个平面的等值连续段。

### 7.1 Manifest

```json
{
  "tiles": {
    "file": "goblin_warren.tiles",
    "formatVersion": 1,
    "compression": "none",
    "hash": "77b2ad38"
  }
}
```

- map JSON 二选一：
  - 内联作者模式：各层包含 `ground` 与 `walls`，且没有 `tiles`；
  - 分发模式：map JSON 带 `tiles` 引用，所有层省略 `ground`/`walls`；对象/出生点等仍在 JSON。
  同时出现或都缺失均加载期拒绝。
- `file` 必须是同目录下的纯 `.tiles` 文件名（不允许路径分隔符）。
- `compression`：`none` | `gzip`。
- `hash`：未压缩逻辑负载（含层 z、RLE 段）的 FNV-1a 32 位小写 hex。

### 7.2 字节布局

所有整数 little-endian。

**Header（24 bytes）**

| 偏移 | 类型 | 字段 |
|---|---|---|
| 0 | u8[4] | magic `"T5MP"` |
| 4 | u16 | `formatVersion` = 1 |
| 6 | u16 | flags：bit0 = gzip；其余位必须为 0 |
| 8 | u16 | `width` |
| 10 | u16 | `height` |
| 12 | u16 | `layerCount` |
| 14 | u16 | `tileFt` |
| 16 | u16 | `groundTypeCount` |
| 18 | u16 | `wallTypeCount` |
| 20 | u32 | reserved（0） |

**Logical payload（未压缩）**

按层（z 升序）重复：

| 字段 | 类型 | 说明 |
|---|---|---|
| `z` | u16 | 层号 |
| ground runs | u32 + runs | 值数量 `groundTypeCount`；格数 `width*height` |
| horizontal runs | u32 + runs | 值数量 `wallTypeCount`；格数 `width*(height+1)` |
| vertical runs | u32 + runs | 值数量 `wallTypeCount`；格数 `(width+1)*height` |

每个 run：`value: u16, runLength: u32`，`runLength > 0`。所有 run 的 `runLength` 之和必须等于对应平面格数；`value` 必须小于对应字典长度（值就是 `tilesets` 数组索引）。

- flags bit0 置位时，header 之后的字节是 logical payload 的 gzip 压缩流；header 本身不压缩。
- 文件 ≤ 64 MiB；解压后 payload ≤ 128 MiB。
- 加载校验：magic/版本/尺寸/`tileFt`/字典长度/层数与 map JSON 一致，compression 与 manifest 一致，RLE 长度与索引合法，hash 一致；失败明确报错不回退。
- 解码产物与内联 base+overlays 展开得到相同的 `CompiledMap`。

### 7.3 工具与读取路径

```bash
node scripts/map-tiles.mjs encode packs/builtin/dnd_5e/maps/goblin_warren.json -o out.tiles [--gzip]
node scripts/map-tiles.mjs decode out.tiles -o decoded.json --map map.json
node scripts/map-tiles.mjs verify packs/builtin/dnd_5e/maps/goblin_warren.json
```

- 也可用 `npm run map:tiles -- <command> ...`。
- `encode` 输出 hash 与可粘贴的 `tiles` manifest 片段；原 JSON 仍是内联作者文件，改成分发模式时移除各层 `ground/walls` 并加入该 `tiles`。
- `decode` 需要对应的 map JSON（默认同目录同名 `.json`），把平面还原为 base+矩形覆盖；它输出可读作者 JSON，不保留原 `tiles` 字段。
- `verify`：内联模式计算 RLE 逻辑 hash；分发模式校验收到的 `.tiles` 与 manifest。
- 编解码字节逻辑在 `engine/content/map-codec.ts`（纯函数，不读文件）；fs/zlib 在 loader 与工具中。`engine/core`、`engine/rulesets` 不读文件。

---

## 8. 校验、限制与推迟项

| 项 | 限制/行为 |
|---|---|
| `width` / `height` | 1..256 |
| 层数 | 1..16；z 唯一 |
| 覆盖 | 坐标整数、范围内；`from ≤ to`；未知 id 拒绝 |
| 物件 | 引用存在；cell/edge 类型匹配；同格/同边/同 placement id 冲突拒绝 |
| 背包 | 嵌套深度 ≤ 4；itemId 必须存在（运行期未实例化） |
| spawn | 范围内、地面 walkable、未被 cell 物件占据；ref 存在 |
| `.tiles` | header/RLE/hash/压缩校验；见 §7 |

推迟：多层移动/portal、区域触发器与 `inArea`、对象交互事件、Backpack 运行期、对象受击/破坏、跨层 LOS/光照、逐格高程、地图编辑器。

---

## 9. 与其它文档的关系

- 实体信封、ID、引用、哈希：[DATA_FORMAT.md](DATA_FORMAT.md)。
- 物品/装备与 object 的边界：[OBJECT_FORMAT.md](OBJECT_FORMAT.md)。
- Effect 的触发/区域/持续时间：[EFFECT_FORMAT.md](EFFECT_FORMAT.md)。
- 规则集边界与注入方式：[RULESETS.md](RULESETS.md)。
- 资源包目录与样例：[RESOURCE_PACK.md](RESOURCE_PACK.md)、`packs/builtin/dnd_5e/README.md`。
