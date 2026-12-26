import { layerOf, type CompiledLayer, type CompiledMap } from '../../../core/map/contract.ts';
import type { Position, UnitState } from '../../../../shared/state.ts';
import { isCreature } from '../../../../shared/state.ts';
import type { VolumePoint } from '../aim/trace.ts';

/** 视线采样常量：集中定义，规则文档与冒烟测试共用。 */
export const EYE_HEIGHT_FT = 5;
export const CELL_SAMPLE_HEIGHT_FT = 1;
export const BODY_HEIGHTS_FT = [1, 3, 5] as const;
export const SAMPLE_INSET = 0.25;

export interface SightPoint extends VolumePoint {
  cell: Position;
}

const EYE_OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [-SAMPLE_INSET, -SAMPLE_INSET],
  [SAMPLE_INSET, -SAMPLE_INSET],
  [-SAMPLE_INSET, SAMPLE_INSET],
  [SAMPLE_INSET, SAMPLE_INSET],
];

const CELL_OFFSETS = EYE_OFFSETS;
const BODY_OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [-SAMPLE_INSET, -SAMPLE_INSET],
  [0, -SAMPLE_INSET],
  [SAMPLE_INSET, -SAMPLE_INSET],
  [-SAMPLE_INSET, 0],
  [0, 0],
  [SAMPLE_INSET, 0],
  [-SAMPLE_INSET, SAMPLE_INSET],
  [0, SAMPLE_INSET],
  [SAMPLE_INSET, SAMPLE_INSET],
];

function cellOf(position: Position): Position {
  return { x: position.x, y: position.y, z: position.z ?? 1 };
}

export function observerEyePoints(
  position: Position,
  map: CompiledMap,
  all = true,
): SightPoint[] {
  const cell = cellOf(position);
  const layer = layerOf(map, cell.z);
  if (!layer) {
    return [];
  }
  const offsets = all ? EYE_OFFSETS : [EYE_OFFSETS[0]!];
  return offsets.map(([dx, dy]) => ({
    x: cell.x + dx,
    y: cell.y + dy,
    altFt: layer.elevationFt + EYE_HEIGHT_FT,
    cell,
  }));
}

/** 格点覆盖采样：中心 + 四角内缩。 */
export function cellFloorPoints(position: Position, layer: CompiledLayer): SightPoint[] {
  return CELL_OFFSETS.map(([dx, dy]) => ({
    x: position.x + dx,
    y: position.y + dy,
    altFt: layer.elevationFt + CELL_SAMPLE_HEIGHT_FT,
    cell: { x: position.x, y: position.y, z: layer.z },
  }));
}

/** 目标身体体积采样：3×3 内缩水平点 × 低/中/高三个高度。 */
export function bodySamplePoints(position: Position, map: CompiledMap): SightPoint[] {
  const cell = cellOf(position);
  const layer = layerOf(map, cell.z);
  if (!layer) {
    return [];
  }
  const points: SightPoint[] = [];
  for (const heightFt of BODY_HEIGHTS_FT) {
    for (const [dx, dy] of BODY_OFFSETS) {
      points.push({
        x: cell.x + dx,
        y: cell.y + dy,
        altFt: layer.elevationFt + heightFt,
        cell,
      });
    }
  }
  return points;
}

export function pointDistanceFt(a: VolumePoint, b: VolumePoint, tileFt: number): number {
  const dx = (a.x - b.x) * tileFt;
  const dy = (a.y - b.y) * tileFt;
  const dz = a.altFt - b.altFt;
  return Math.hypot(dx, dy, dz);
}

/** 黑暗区域适用的感官最大范围；无感官为 0。各类感官暂统一按同一射线遮挡处理。 */
export function darkSightRangeFt(unit: UnitState): number {
  if (!isCreature(unit)) {
    return 0;
  }
  let range = 0;
  for (const sense of unit.senses) {
    range = Math.max(range, sense.rangeFt);
  }
  return range;
}
