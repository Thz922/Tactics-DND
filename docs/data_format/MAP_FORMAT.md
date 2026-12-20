# MAP_FORMAT.md — 地图、Tile 平面与 `.tiles`

本文件定义 `map`（`maps/*.json`）的 base+overlays 平面、边界墙、tileset、放置物/出生点引用与可选 `.tiles` 二进制负载。`schemaVersion = 8`、`.tiles` 的 `formatVersion = 1`。

结构概览：

```text
map.json
├─ grid { width, height, tileFt, diagonal, diagonalCorners }
├─ background?
├─ tilesets { ground[], walls[] }
├─ layers[] { z, name, heightFt, elevationFt, ground?, walls?, objects[], spawns[], triggers[], portals[] }
└─ tiles? { file, formatVersion, compression, hash }  // 与各层 ground/walls 二选一
```

## 地图顶层

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `grid.width` / `grid.height` | 整数 1–256 | 网格列数/行数 |
| `grid.tileFt` | 正整数（示例 5 或 10） | 每格代表尺数 |
| `grid.diagonal` | `"flat"` | 对角规则标记（2024 对角 5 尺） |
| `grid.diagonalCorners` | `"blocked" \| "allowed"` | 贴角移动是否受阻 |
| `background` | `{ texture?: string, fit?: string }` | 背景表现引用 |
| `tilesets` | `{ ground[], walls[] }` | 地面/墙字典 |
| `layers` | 层数组（1–16 项，z 唯一） | 地图各层 |
| `tiles` | `{ file, formatVersion, compression, hash }` | 可选二进制负载引用，与层内 `ground/walls` 二选一 |

## tilesets

`ground[]`：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `id` | 字符串（平面 base/overlay 引用） | 地面类型标识 |
| `texture` | 字符串（可选） | 表现资源键 |
| `walkable` | 布尔 | 是否可通行 |
| `costFt` | 正整数（可选，缺省 `grid.tileFt`） | 进入该格移动消耗 |
| `heightFt` | 非负整数或 `null` | 地面高度；`null` 表示到层净高 |
| `blocksSight` | 布尔 | 是否阻挡视线/射线 |
| `tags` | 字符串数组（可选） | 地形标签（如 `difficult`） |

`walls[]`：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `id` | 字符串；约定首项为 `none` | 墙类型标识 |
| `texture` | 字符串（可选） | 表现资源键 |
| `heightFt` | 正整数或 `null` | 墙高；`null` 表示到层净高 |
| `blocksMovement` | 布尔 | 是否阻挡移动/寻路 |
| `blocksSight` | 布尔 | 是否阻挡视线/射线 |
| `material` | 字符串（可选） | 材质标签 |

## layers

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `z` | 正整数；全图唯一 | 层号，`0` 仅背景不参与网格 |
| `name` | 字符串 | 层展示名 |
| `heightFt` | 正整数 | 层净高 |
| `elevationFt` | 整数 | 层高程 |
| `ground` | `Plane`（见下） | 地面平面（内联模式） |
| `walls` | `{ horizontal: Plane, vertical: Plane }` | 边界墙平面（内联模式） |
| `objects` | Placement 数组 | 放置物实例，字段见 [ITEM_OBJECT_FORMAT.md](ITEM_OBJECT_FORMAT.md) |
| `spawns` | `{ x, y, ref: 字符/单位完整 id }[]` | 出生点引用 |
| `triggers` | 对象数组 | 区域触发器数据 |
| `portals` | 对象数组 | 跨层连接数据 |

### Plane（base + overlays）

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `base` | 对应字典中的 `id` 字符串 | 初始填充值 |
| `overlays` | 覆盖数组，按顺序应用 | 后写覆盖先写 |
| 覆盖矩形 | `{ from: [x1,y1], to: [x2,y2], tile/wall: id }` | 闭区间矩形覆盖 |
| 覆盖单点 | `{ at: [x,y], tile/wall: id }` | 1×1 覆盖 |
| 值字段 | 地面用 `tile`，墙用 `wall` | 引用字典 id |

约束：坐标必须在范围内；`from ≤ to`；未知 id 拒绝。

### 边界墙平面

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `walls.horizontal` | 维度 `width × (height+1)` 的 Plane | 水平边：`(x, yEdge)` 位于格 `(x,yEdge-1)` 与 `(x,yEdge)` 之间 |
| `walls.vertical` | 维度 `(width+1) × height` 的 Plane | 竖直边：`(xEdge, y)` 位于格 `(xEdge-1,y)` 与 `(xEdge,y)` 之间 |
| 门边映射 | `N→horizontal(x,y)`、`S→horizontal(x,y+1)`、`W→vertical(x,y)`、`E→vertical(x+1,y)` | placement 的边定位 |

## 放置物、出生点与校验

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| placement | `{ id, x, y, objectId, edge?, state? }` | 见 [ITEM_OBJECT_FORMAT.md](ITEM_OBJECT_FORMAT.md) |
| spawn | `{ x, y, ref }` | 地图出生点，`ref` 为已加载 character/unit id |
| 物件 placement 校验 | 引用存在；cell/edge 类型匹配；同格/同边/同 id 冲突拒绝 | 保持放置唯一 |
| spawn 校验 | 范围内、地面 `walkable`、未被 cell 物件占据、ref 存在 | 保证开局位置合法 |
| 背包深度 | ≤ 4 | 嵌套 Backpack 限制 |
| 触发器/portal | `layers[].triggers[]` / `layers[].portals[]` 对象数组 | schema 保留该结构 |

## 可选 `.tiles` 二进制

manifest（地图顶层 `tiles`）：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| `file` | 同目录纯文件名（不含路径分隔符） | 二进制负载文件名 |
| `formatVersion` | 整数 `1` | 二进制格式版本 |
| `compression` | `"none" \| "gzip"` | 负载压缩方式 |
| `hash` | 8 位小写 hex | 未压缩逻辑负载的 FNV-1a 32 位哈希 |

模式二选一：内联 `ground/walls` 且无 `tiles`；分发模式带 `tiles` 且所有层省略 `ground/walls`。

Header（24 bytes，所有整数 little-endian）：

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| magic | `u8[4]`，值 `"T5MP"` | 文件标识 |
| `formatVersion` | `u16`，值 `1` | 版本 |
| flags | `u16`；bit0 表示 gzip，其余位为 0 | 压缩标志 |
| `width` / `height` | `u16` | 网格尺寸 |
| `layerCount` | `u16` | 层数 |
| `tileFt` | `u16` | 每格尺数 |
| `groundTypeCount` / `wallTypeCount` | `u16` | 地面/墙字典长度 |
| reserved | `u32`，值 `0` | 保留字段 |

Logical payload（未压缩，按 z 升序逐层）：每层依次为 `z: u16`、ground runs、horizontal runs、vertical runs。每个 runs 段为 `count: u32` 后接 `count` 个 run `{ value: u16, runLength: u32 }`；run 长度之和必须等于对应平面格数，`value` 为字典索引。gzip 时 header 后为逻辑负载的 gzip 流。

| 名称 | 接收数值 | 简要职责 |
|---|---|---|
| 文件大小 | ≤ 64 MiB | 限制读取 |
| 解压后负载 | ≤ 128 MiB | 防止解压膨胀 |
| 一致性 | magic/版本/尺寸/`tileFt`/字典长度/层数/压缩方式/RLE 长度与索引/hash 与 manifest 一致 | 加载校验 |
| 工具 | `npm run map:tiles -- encode|decode|verify ...` | 编解码与校验 |
