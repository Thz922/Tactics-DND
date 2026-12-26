import type {
  MapDefinition,
  MapGroundTile,
  MapSpawn,
  MapView,
  MapViewLayer,
  MapWallTile,
  PortalCostExpr,
} from '../../../shared/map.ts';
import type { Cell } from '../../../shared/area.ts';
import type { LightingLevel } from '../../../shared/fog.ts';
import type {
  MapEdge,
  MapObjectState,
  ObjectType,
} from '../../../shared/object.ts';

export interface PlacementEdge {
  axis: 'horizontal' | 'vertical';
  /** 边界平面坐标：horizontal 为 (x, yEdge)，vertical 为 (xEdge, y)。 */
  x: number;
  y: number;
}

/** 地图 placement 解析后的静态信息；运行期只保留动态 MapObjectState。 */
export interface CompiledPlacement {
  id: string;
  objectId: string;
  contentVersion: number;
  name: string;
  z: number;
  x: number;
  y: number;
  edge: MapEdge | null;
  objectType: ObjectType;
  occupiesCell: boolean;
  blocksEdge: boolean;
  initialOpen: boolean | null;
  initialLocked: boolean | null;
  baseMaxHp: number;
  naturalAc: number | null;
  immunities: string[];
  material: string;
  damageThreshold: number | null;
  /** edge placement 对应的唯一边界坐标；cell placement 为 null。 */
  boundary: PlacementEdge | null;
}

export interface CompiledPortal {
  id: string;
  from: Cell;
  to: Cell;
  cost: PortalCostExpr;
  costFt: number;
}

export const LIGHTING_LEVELS: readonly LightingLevel[] = ['bright', 'dim', 'dark'];

export function lightingIndexOf(level: LightingLevel | undefined): number {
  if (level === 'dim') {
    return 1;
  }
  if (level === 'dark') {
    return 2;
  }
  return 0;
}

export function lightingAt(layer: CompiledLayer, x: number, y: number): LightingLevel {
  if (x < 0 || y < 0 || x >= layer.width || y >= layer.height) {
    return 'bright';
  }
  return LIGHTING_LEVELS[layer.lighting[y * layer.width + x] ?? 0] ?? 'bright';
}

export interface CompiledLayer {
  z: number;
  name: string | null;
  heightFt: number;
  elevationFt: number;
  width: number;
  height: number;
  /** 值 = 索引到 CompiledMap.groundTiles。 */
  ground: Uint16Array;
  /** 逐格光照索引：0 bright / 1 dim / 2 dark，维度 width × height。 */
  lighting: Uint8Array;
  /** 维度 width × (height+1)，值 = 索引到 CompiledMap.wallTiles。 */
  horizontalWalls: Uint16Array;
  /** 维度 (width+1) × height，值 = 索引到 CompiledMap.wallTiles。 */
  verticalWalls: Uint16Array;
  spawns: MapSpawn[];
  placements: CompiledPlacement[];
  portals: CompiledPortal[];
}

/** 加载器产出的只读编译地图；规则代码只读它，不接触文件与作者 JSON。 */
export interface CompiledMap {
  definition: MapDefinition;
  width: number;
  height: number;
  tileFt: number;
  diagonal: 'flat' | '5-10-5';
  diagonalCorners: 'blocked' | 'allowed';
  groundTiles: MapGroundTile[];
  wallTiles: MapWallTile[];
  layers: CompiledLayer[];
  layerByZ: Map<number, CompiledLayer>;
  portals: CompiledPortal[];
}

export interface MapRegistry {
  get(id: string): CompiledMap | undefined;
  ids(): string[];
}

export function createMapRegistry(maps: CompiledMap[]): MapRegistry {
  const byId = new Map<string, CompiledMap>();
  for (const map of maps) {
    if (byId.has(map.definition.id)) {
      throw new Error(`DUPLICATE_MAP_ID:${map.definition.id}`);
    }
    byId.set(map.definition.id, map);
  }
  return {
    get(id) {
      return byId.get(id);
    },
    ids() {
      return [...byId.keys()].sort();
    },
  };
}

export function layerOf(map: CompiledMap, z: number): CompiledLayer | undefined {
  return map.layerByZ.get(z);
}

export function placementOf(
  layer: CompiledLayer,
  placementId: string,
): CompiledPlacement | undefined {
  return layer.placements.find((placement) => placement.id === placementId);
}

/** 由 placement 的静态定义创建初始运行时实例。 */
export function instantiateObject(placement: CompiledPlacement): MapObjectState {
  return {
    id: placement.id,
    objectId: placement.objectId,
    contentVersion: placement.contentVersion,
    z: placement.z,
    x: placement.x,
    y: placement.y,
    edge: placement.edge,
    status: 'active',
    hp: placement.baseMaxHp,
    baseMaxHp: placement.baseMaxHp,
    open: placement.initialOpen,
    locked: placement.initialLocked,
  };
}

/** 快照用的只读静态地图投影（全部层按 z 升序）。 */
export function buildMapView(map: CompiledMap): MapView {
  const layers: MapViewLayer[] = map.layers.map((layer) => ({
    z: layer.z,
    name: layer.name,
    heightFt: layer.heightFt,
    elevationFt: layer.elevationFt,
    ground: Array.from(layer.ground),
    horizontalWalls: Array.from(layer.horizontalWalls),
    verticalWalls: Array.from(layer.verticalWalls),
  }));
  return {
    id: map.definition.id,
    version: map.definition.version,
    width: map.width,
    height: map.height,
    tileFt: map.tileFt,
    diagonal: map.diagonal,
    diagonalCorners: map.diagonalCorners,
    groundTiles: map.groundTiles.map((tile) => ({ ...tile })),
    wallTiles: map.wallTiles.map((tile) => ({ ...tile })),
    layers,
  };
}
