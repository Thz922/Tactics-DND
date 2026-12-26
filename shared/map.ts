import { z } from 'zod';

import { AreaEffectStateSchema } from './area-effect.ts';
import { LightingLevelSchema } from './fog.ts';
import {
  MapEdgeSchema,
  MapObjectStateSchema,
  ObjectPlacementStateSchema,
} from './object.ts';

/**
 * 地图内容格式 schemaVersion 9。
 *
 * 作者层地面/墙使用“基础填充 + 有序覆盖”（base + ordered overlays，画家算法）：
 * 坐标始终是 (x, y)，不出现展平索引。加载器再展开为内部紧密数组。
 * 大图可选 tiles/二进制 RLE 负载（见 engine/content/map-codec.ts），只是派生表示。
 */

const CoordSchema = z.tuple([z.number().int(), z.number().int()]);

export const MapGroundTileSchema = z
  .object({
    id: z.string().min(1),
    texture: z.string().min(1).optional(),
    walkable: z.boolean(),
    costFt: z.number().int().positive().optional(),
    heightFt: z.number().int().nonnegative().nullable(),
    blocksSight: z.boolean(),
    /** 是否绘制不透明地面（默认 true）；false 表示楼层空洞，可透出下层。 */
    opaque: z.boolean().optional(),
    /** 可选光照；缺省继承层 ambientLight。 */
    lighting: LightingLevelSchema.optional(),
    tags: z.array(z.string().min(1)).optional(),
  })
  .strict();
export type MapGroundTile = z.infer<typeof MapGroundTileSchema>;

export const MapWallTileSchema = z
  .object({
    id: z.string().min(1),
    texture: z.string().min(1).optional(),
    heightFt: z.number().int().nonnegative().nullable(),
    blocksMovement: z.boolean(),
    blocksSight: z.boolean(),
    material: z.string().min(1).optional(),
  })
  .strict();
export type MapWallTile = z.infer<typeof MapWallTileSchema>;

export const MapTilesetsSchema = z
  .object({
    ground: z.array(MapGroundTileSchema).min(1),
    walls: z.array(MapWallTileSchema).min(1),
  })
  .strict();

export const GroundOverlaySchema = z.union([
  z
    .object({
      from: CoordSchema,
      to: CoordSchema,
      tile: z.string().min(1),
      lighting: LightingLevelSchema.optional(),
    })
    .strict(),
  z
    .object({
      at: CoordSchema,
      tile: z.string().min(1),
      lighting: LightingLevelSchema.optional(),
    })
    .strict(),
]);
export type GroundOverlay = z.infer<typeof GroundOverlaySchema>;

export const GroundPlaneSchema = z
  .object({
    base: z.string().min(1),
    overlays: z.array(GroundOverlaySchema),
  })
  .strict();
export type GroundPlane = z.infer<typeof GroundPlaneSchema>;

export const WallOverlaySchema = z.union([
  z
    .object({
      from: CoordSchema,
      to: CoordSchema,
      wall: z.string().min(1),
    })
    .strict(),
  z
    .object({
      at: CoordSchema,
      wall: z.string().min(1),
    })
    .strict(),
]);
export type WallOverlay = z.infer<typeof WallOverlaySchema>;

export const WallPlaneSchema = z
  .object({
    base: z.string().min(1),
    overlays: z.array(WallOverlaySchema),
  })
  .strict();
export type WallPlane = z.infer<typeof WallPlaneSchema>;

export const MapObjectPlacementSchema = z
  .object({
    id: z.string().min(1),
    x: z.number().int().nonnegative(),
    y: z.number().int().nonnegative(),
    objectId: z.string().min(1),
    edge: MapEdgeSchema.optional(),
    state: ObjectPlacementStateSchema.optional(),
  })
  .strict();
export type MapObjectPlacement = z.infer<typeof MapObjectPlacementSchema>;

export const MapSpawnSchema = z
  .object({
    x: z.number().int().nonnegative(),
    y: z.number().int().nonnegative(),
    ref: z.string().min(1),
  })
  .strict();
export type MapSpawn = z.infer<typeof MapSpawnSchema>;

export type PortalCostExpr =
  | number
  | { ref: '$layerHeight' | '$l2Distance' }
  | {
      op: 'add' | 'sub' | 'mul' | 'div' | 'min' | 'max' | 'floor' | 'ceil' | 'round';
      args: PortalCostExpr[];
    };

export const PortalCostExprSchema: z.ZodType<PortalCostExpr> = z.lazy(() =>
  z.union([
    z.number().nonnegative(),
    z.object({ ref: z.enum(['$layerHeight', '$l2Distance']) }).strict(),
    z
      .object({
        op: z.enum(['add', 'sub', 'mul', 'div', 'min', 'max', 'floor', 'ceil', 'round']),
        args: z.array(PortalCostExprSchema).min(1).max(16),
      })
      .strict(),
  ]),
);

export const MapPortalSchema = z
  .object({
    id: z.string().min(1),
    x: z.number().int().nonnegative(),
    y: z.number().int().nonnegative(),
    target: z
      .object({
        x: z.number().int().nonnegative(),
        y: z.number().int().nonnegative(),
        z: z.number().int().positive().optional(),
      })
      .strict(),
    /** 单向传送移动消耗表达式（英尺）；缺省为 0。 */
    cost: PortalCostExprSchema.optional(),
  })
  .strict();
export type MapPortal = z.infer<typeof MapPortalSchema>;

export const MapLayerSchema = z
  .object({
    z: z.number().int().positive(),
    name: z.string().optional(),
    /** 未标明光照或图块/覆盖光照的格默认采用的环境光照。 */
    ambientLight: LightingLevelSchema.optional(),
    heightFt: z.number().int().positive().optional(),
    elevationFt: z.number().int().optional(),
    ground: GroundPlaneSchema.optional(),
    walls: z
      .object({
        horizontal: WallPlaneSchema,
        vertical: WallPlaneSchema,
      })
      .strict()
      .optional(),
    objects: z.array(MapObjectPlacementSchema).optional(),
    spawns: z.array(MapSpawnSchema).optional(),
    triggers: z.array(z.record(z.string(), z.unknown())).optional(),
    portals: z.array(MapPortalSchema).optional(),
  })
  .strict();
export type MapLayer = z.infer<typeof MapLayerSchema>;

export const MapTilesRefSchema = z
  .object({
    file: z
      .string()
      .min(1)
      .regex(/^[A-Za-z0-9_.-]+\.tiles$/, 'tiles file must be a plain *.tiles file name'),
    formatVersion: z.literal(1),
    compression: z.enum(['none', 'gzip']),
    hash: z.string().regex(/^[0-9a-f]{8}$/),
  })
  .strict();
export type MapTilesRef = z.infer<typeof MapTilesRefSchema>;

export const MapDefinitionSchema = z
  .object({
    kind: z.literal('map'),
    schemaVersion: z.literal(9),
    id: z.string().min(1),
    version: z.number().int().positive(),
    ruleset: z.enum(['2014', '2024']).optional(),
    name: z.string().min(1),
    description: z.string().optional(),
    grid: z
      .object({
        width: z.number().int().positive().max(256),
        height: z.number().int().positive().max(256),
        tileFt: z.number().int().positive(),
        diagonal: z.enum(['flat', '5-10-5']),
        diagonalCorners: z.enum(['blocked', 'allowed']),
      })
      .strict(),
    tilesets: MapTilesetsSchema,
    layers: z.array(MapLayerSchema).min(1).max(16),
    tiles: MapTilesRefSchema.optional(),
    background: z.record(z.string(), z.unknown()).optional(),
    presentation: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
export type MapDefinition = z.infer<typeof MapDefinitionSchema>;

/** 运行时地图引用 + 物件实例；静态 tile/wall 数据仍在内容注册表。 */
export const MapStateSchema = z
  .object({
    id: z.string().min(1),
    version: z.number().int().positive(),
    objects: z.array(MapObjectStateSchema),
    /** 动态区域效果云；旧快照缺省为空数组。 */
    areas: z.array(AreaEffectStateSchema).default([]),
  })
  .strict();
export type MapState = z.infer<typeof MapStateSchema>;

export const MapViewLayerSchema = z
  .object({
    z: z.number().int().positive(),
    name: z.string().nullable(),
    heightFt: z.number().int().positive(),
    elevationFt: z.number().int(),
    ground: z.array(z.number().int().nonnegative()),
    horizontalWalls: z.array(z.number().int().nonnegative()),
    verticalWalls: z.array(z.number().int().nonnegative()),
  })
  .strict();
export type MapViewLayer = z.infer<typeof MapViewLayerSchema>;

/** 快照附带的只读静态地图投影；不进权威状态与 hash。 */
export const MapViewSchema = z
  .object({
    id: z.string().min(1),
    version: z.number().int().positive(),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    tileFt: z.number().int().positive(),
    diagonal: z.enum(['flat', '5-10-5']),
    diagonalCorners: z.enum(['blocked', 'allowed']),
    groundTiles: z.array(MapGroundTileSchema),
    wallTiles: z.array(MapWallTileSchema),
    layers: z.array(MapViewLayerSchema).min(1),
  })
  .strict();
export type MapView = z.infer<typeof MapViewSchema>;
