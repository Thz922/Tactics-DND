import { z } from 'zod';

import {
  MapEdgeSchema,
  MapObjectStateSchema,
  ObjectPlacementStateSchema,
} from './object.ts';

/**
 * 地图内容格式 schemaVersion 8。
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
    })
    .strict(),
  z
    .object({
      at: CoordSchema,
      tile: z.string().min(1),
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

export const MapLayerSchema = z
  .object({
    z: z.number().int().positive(),
    name: z.string().optional(),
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
    portals: z.array(z.record(z.string(), z.unknown())).optional(),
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
    schemaVersion: z.literal(8),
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
    layerZ: z.number().int().positive(),
    objects: z.array(MapObjectStateSchema),
  })
  .strict();
export type MapState = z.infer<typeof MapStateSchema>;

/** 快照附带的只读静态地图投影；不进权威状态与 hash。 */
export const MapViewSchema = z
  .object({
    id: z.string().min(1),
    version: z.number().int().positive(),
    layerZ: z.number().int().positive(),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    tileFt: z.number().int().positive(),
    diagonal: z.enum(['flat', '5-10-5']),
    diagonalCorners: z.enum(['blocked', 'allowed']),
    groundTiles: z.array(MapGroundTileSchema),
    wallTiles: z.array(MapWallTileSchema),
    layer: z
      .object({
        z: z.number().int().positive(),
        ground: z.array(z.number().int().nonnegative()),
        horizontalWalls: z.array(z.number().int().nonnegative()),
        verticalWalls: z.array(z.number().int().nonnegative()),
      })
      .strict(),
  })
  .strict();
export type MapView = z.infer<typeof MapViewSchema>;
