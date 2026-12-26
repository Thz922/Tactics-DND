import type { AimPoint } from '../../../../shared/point.ts';
import type { Cell, Position } from '../../../../shared/area.ts';
import type { CreatureState, GameState, UnitState } from '../../../../shared/state.ts';
import { isCreature } from '../../../../shared/state.ts';
import { layerOf, type CompiledLayer, type CompiledMap } from '../../../core/map/contract.ts';

export const AIM_EPS = 1e-7;

export function sortedLayers(map: CompiledMap): CompiledLayer[] {
  return [...map.layers].sort((a, b) => a.z - b.z);
}

export function zOfPoint(point: { z?: number }): number {
  return point.z ?? 1;
}

export function aimPoint(point: { x: number; y: number; z?: number }): AimPoint {
  return { x: point.x, y: point.y, z: zOfPoint(point) };
}

export function samePoint(a: AimPoint, b: AimPoint): boolean {
  return Math.abs(a.x - b.x) <= AIM_EPS && Math.abs(a.y - b.y) <= AIM_EPS && Math.abs(a.z - b.z) <= AIM_EPS;
}

/** 连续层号 z → 绝对高度(ft)：相邻层锚点线性插值，高出顶层按顶层高度延伸。 */
export function altitudeAtZ(map: CompiledMap, z: number): number {
  const layers = sortedLayers(map);
  const first = layers[0]!;
  if (layers.length === 1 || z <= first.z) {
    if (z < first.z) {
      return first.elevationFt + (z - first.z) * first.heightFt;
    }
    if (layers.length === 1) {
      return first.elevationFt + (z - first.z) * first.heightFt;
    }
  }
  if (z <= first.z) {
    return first.elevationFt;
  }
  for (let i = 0; i < layers.length - 1; i += 1) {
    const a = layers[i]!;
    const b = layers[i + 1]!;
    if (z <= b.z) {
      const span = b.z - a.z || 1;
      return a.elevationFt + ((z - a.z) / span) * (b.elevationFt - a.elevationFt);
    }
  }
  const top = layers[layers.length - 1]!;
  return top.elevationFt + (z - top.z) * top.heightFt;
}

/** 绝对高度(ft) → 连续层号 z（altitudeAtZ 的逆映射）。 */
export function zAtAltitude(map: CompiledMap, altFt: number): number {
  const layers = sortedLayers(map);
  const first = layers[0]!;
  if (altFt <= first.elevationFt) {
    return first.z + (altFt - first.elevationFt) / Math.max(1, first.heightFt);
  }
  for (let i = 0; i < layers.length - 1; i += 1) {
    const a = layers[i]!;
    const b = layers[i + 1]!;
    if (altFt <= b.elevationFt) {
      const span = b.elevationFt - a.elevationFt;
      if (span <= 0) {
        return b.z;
      }
      return a.z + ((altFt - a.elevationFt) / span) * (b.z - a.z);
    }
  }
  const top = layers[layers.length - 1]!;
  return top.z + (altFt - top.elevationFt) / Math.max(1, top.heightFt);
}

/** 点的逻辑层：z 所在的最高层（低于最低层取最低层）。 */
export function logicalLayerForZ(map: CompiledMap, z: number): CompiledLayer | null {
  const layers = sortedLayers(map);
  let picked = layers[0] ?? null;
  for (const layer of layers) {
    if (layer.z <= z + 1e-9) {
      picked = layer;
    }
  }
  return picked;
}

export function pointInMapBounds(map: CompiledMap, point: AimPoint): boolean {
  return (
    point.x >= -0.5 - AIM_EPS &&
    point.x <= map.width - 0.5 + AIM_EPS &&
    point.y >= -0.5 - AIM_EPS &&
    point.y <= map.height - 0.5 + AIM_EPS
  );
}

export function validAimPoint(map: CompiledMap, point: AimPoint): boolean {
  const layers = sortedLayers(map);
  if (layers.length === 0 || !Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(point.z)) {
    return false;
  }
  const minZ = layers[0]!.z;
  const maxZ = layers[layers.length - 1]!.z + 1;
  return (
    pointInMapBounds(map, point) &&
    point.z >= minZ - AIM_EPS &&
    point.z <= maxZ + AIM_EPS
  );
}

/** 连续点所属格（半开格区间 [c-0.5, c+0.5) → floor(x+0.5)）。 */
export function cellXOf(x: number): number {
  return Math.floor(x + 0.5 + 1e-12);
}

export function cellYOf(y: number): number {
  return Math.floor(y + 0.5 + 1e-12);
}

export function containingCell(map: CompiledMap, point: AimPoint): Cell | null {
  const layer = logicalLayerForZ(map, point.z);
  if (!layer) {
    return null;
  }
  const x = cellXOf(point.x);
  const y = cellYOf(point.y);
  if (x < 0 || y < 0 || x >= map.width || y >= map.height) {
    return null;
  }
  return { x, y, z: layer.z };
}

export function pointCellKey(point: AimPoint, map: CompiledMap): string {
  const layer = logicalLayerForZ(map, point.z);
  return `${layer?.z ?? 1},${cellYOf(point.y)},${cellXOf(point.x)}`;
}

/**
 * 连续点用于落点校验的归属格：通常取包含格；地图右/下外缘半格边界归入相邻的边界格。
 * 调用方应先确保点在 `pointInMapBounds` 内。
 */
export function targetCellForPoint(map: CompiledMap, point: AimPoint): Cell | null {
  const layer = logicalLayerForZ(map, point.z);
  if (!layer || !pointInMapBounds(map, point)) {
    return null;
  }
  const x = Math.min(layer.width - 1, Math.max(0, cellXOf(point.x)));
  const y = Math.min(layer.height - 1, Math.max(0, cellYOf(point.y)));
  if (x < 0 || y < 0 || x >= layer.width || y >= layer.height) {
    return null;
  }
  return { x, y, z: layer.z };
}

/** 该层格是否实际铺有地面 tile（tile 缺失或 opaque:false 空洞均视为无 tile）。 */
export function layerCellHasTile(
  map: CompiledMap,
  layer: CompiledLayer,
  x: number,
  y: number,
): boolean {
  if (x < 0 || y < 0 || x >= layer.width || y >= layer.height) {
    return false;
  }
  const index = layer.ground[y * layer.width + x];
  const tile = index === undefined ? undefined : map.groundTiles[index];
  return tile !== undefined && tile.opaque !== false;
}

/** 该层格是否有任意单位占据（不区分单位状态与类型）。 */
export function cellHasUnit(state: GameState, cell: Cell): boolean {
  return state.units.some(
    (unit) =>
      unit.position.x === cell.x &&
      unit.position.y === cell.y &&
      (unit.position.z ?? 1) === cell.z,
  );
}

/**
 * 某层某处能否被选作攻击/瞄准落点：该格必须有地面 tile 或有单位；
 * 空洞（opaque:false / 无 tile）且无单位的位置不可选。未提供 state 时仅按 tile 判定。
 */
export function isTargetableGroundCell(
  state: GameState | null | undefined,
  map: CompiledMap,
  cell: Cell,
): boolean {
  const layer = layerOf(map, cell.z);
  if (!layer) {
    return false;
  }
  if (layerCellHasTile(map, layer, cell.x, cell.y)) {
    return true;
  }
  if (cell.x < 0 || cell.y < 0 || cell.x >= layer.width || cell.y >= layer.height) {
    return false;
  }
  return state !== null && state !== undefined && cellHasUnit(state, cell);
}

/** 点是否在单位整格空间内（格方形 ±0.5 + 所属层垂直带）。 */
export function pointInUnitSpace(
  unit: CreatureState,
  map: CompiledMap,
  point: AimPoint,
  epsilon = 1e-6,
): boolean {
  if (unit.status !== 'active') {
    return false;
  }
  const layer = layerOf(map, unit.position.z ?? 1);
  if (!layer) {
    return false;
  }
  const alt = altitudeAtZ(map, point.z);
  if (
    alt < layer.elevationFt - epsilon ||
    alt > layer.elevationFt + layer.heightFt + epsilon
  ) {
    return false;
  }
  return (
    point.x >= unit.position.x - 0.5 - epsilon &&
    point.x <= unit.position.x + 0.5 + epsilon &&
    point.y >= unit.position.y - 0.5 - epsilon &&
    point.y <= unit.position.y + 0.5 + epsilon
  );
}

export function activeCreaturesAtPoint(
  state: GameState,
  map: CompiledMap,
  point: AimPoint,
  options: { excludeId?: string | null; preferredUnitId?: string | null } = {},
): CreatureState[] {
  const preferred = options.preferredUnitId
    ? state.units.find(
        (unit): unit is CreatureState =>
          unit.id === options.preferredUnitId && isCreature(unit) && unit.status === 'active',
      )
    : undefined;
  const result: CreatureState[] = [];
  const seen = new Set<string>();
  const layerMatches = (unit: CreatureState): boolean => {
    const layer = layerOf(map, unit.position.z ?? 1);
    if (!layer) {
      return false;
    }
    const alt = altitudeAtZ(map, point.z);
    return alt >= layer.elevationFt - 1e-6 && alt <= layer.elevationFt + layer.heightFt + 1e-6;
  };
  const push = (unit: CreatureState | undefined, preferredUnit: boolean): void => {
    if (!unit || unit.id === options.excludeId || unit.status !== 'active' || seen.has(unit.id)) {
      return;
    }
    const inside = preferredUnit
      ? pointInUnitSpace(unit, map, point, 1e-5)
      : layerMatches(unit) &&
        cellXOf(point.x) === unit.position.x &&
        cellYOf(point.y) === unit.position.y;
    if (!inside) {
      return;
    }
    seen.add(unit.id);
    result.push(unit);
  };
  push(preferred, true);
  for (const unit of state.units) {
    if (isCreature(unit)) {
      push(unit, false);
    }
  }
  return result;
}

export function unitSpaceContainsCell(
  unit: UnitState,
  cell: { x: number; y: number; z: number },
): boolean {
  if (!isCreature(unit) || unit.status !== 'active') {
    return false;
  }
  return (
    unit.position.x === cell.x &&
    unit.position.y === cell.y &&
    (unit.position.z ?? 1) === cell.z
  );
}

export function unitCellKey(position: Position): string {
  return `${position.z ?? 1},${position.y},${position.x}`;
}

export function distance3DFt(map: CompiledMap, a: AimPoint, b: AimPoint): number {
  const dx = (a.x - b.x) * map.tileFt;
  const dy = (a.y - b.y) * map.tileFt;
  const dz = altitudeAtZ(map, a.z) - altitudeAtZ(map, b.z);
  return Math.hypot(dx, dy, dz);
}

export function horizontalDistanceFt(a: AimPoint, b: AimPoint, tileFt: number): number {
  return Math.hypot(a.x - b.x, a.y - b.y) * tileFt;
}

/** 3D Chebyshev 理想射程（连续 x/y 与高度差，按整格向上取整射程比较）。 */
export function withinContinuousRangeFt(
  map: CompiledMap,
  from: AimPoint,
  to: AimPoint,
  rangeFt: number,
): boolean {
  const allowedSteps = rangeFt <= 0 ? 0 : Math.ceil(rangeFt / Math.max(1, map.tileFt));
  const tileFt = Math.max(1, map.tileFt);
  const horizontalSteps = Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y));
  const verticalSteps =
    Math.abs(altitudeAtZ(map, to.z) - altitudeAtZ(map, from.z)) / tileFt;
  return Math.max(horizontalSteps, verticalSteps) <= allowedSteps + 1e-9;
}

export function withinContinuousEuclideanFt(
  map: CompiledMap,
  from: AimPoint,
  to: AimPoint,
  rangeFt: number,
): boolean {
  return distance3DFt(map, from, to) <= rangeFt + 1e-9;
}

export function cellFootprintClamp(
  point: { x: number; y: number },
  cell: { x: number; y: number },
  inset = 1e-6,
): { x: number; y: number } {
  return {
    x: Math.min(cell.x + 0.5 - inset, Math.max(cell.x - 0.5 + inset, point.x)),
    y: Math.min(cell.y + 0.5 - inset, Math.max(cell.y - 0.5 + inset, point.y)),
  };
}
