import type {
  AreaContext,
  AreaSnapshot,
  AreaSpec,
} from '../../../shared/area.ts';
import type { AimPoint } from '../../../shared/point.ts';
import { isCreature, type GameState } from '../../../shared/state.ts';
import {
  resolveAreaCells,
  selectAreaTargets,
  type AreaGeometry,
  type AreaGrid,
  type CardinalDirection,
  type ResolvedShape,
} from '../../core/area/index.ts';
import type { MapRegistry } from '../../core/map/contract.ts';
import { findUnit, locateGrid, zOf } from './grid.ts';
import { aimPoint, withinContinuousRangeFt } from './aim/space.ts';
import { isHostile } from './identity.ts';

export interface AreaRefValue {
  unitId?: string | null;
  cell?: { x: number; y: number; z?: number };
}

export interface DndAreaContext {
  maps: MapRegistry;
  selfId: string | null;
  /** 解析 content 中的 `$...` 引用：unit 回归一化单位 id，selected 回归一化 Cell。 */
  resolveRef: (ref: string) => AreaRefValue | null;
  /** cube direction=aimed 时命令/参数提供的四正向。 */
  aimedDirection?: CardinalDirection | null;
  /** cone axisDeg=aimed 时命令/参数提供的 0..359。 */
  aimedAxisDeg?: number | null;
  /** cone 发射仰角；提供时覆盖 spec.elevationDeg（预留）。 */
  aimedElevationDeg?: number | null;
  /** cone axisDeg=towardTarget 时的参照目标单位 id。 */
  targetId?: string | null;
  /** selected 落点到施法者的射程/传播校验；返回 null 合法，否则为拒绝原因。 */
  originRangeCheck?: (origin: AimPoint, rangeFt: number) => string | null;
  /** 已由瞄准解析器修正的区域原点；提供时直接使用，跳过 origin ref/range 解析。 */
  resolvedOrigin?: AimPoint | null;
}

export interface DndAreaResult {
  ok: true;
  context: AreaContext;
  snapshot: AreaSnapshot;
  geometry: AreaGeometry;
}

export interface DndAreaFailure {
  ok: false;
  reason: string;
}

function directionToward(
  origin: { x: number; y: number },
  target: { x: number; y: number },
): number | null {
  const dx = target.x - origin.x;
  const dy = target.y - origin.y;
  if (dx === 0 && dy === 0) {
    return null;
  }
  let deg = Math.round((Math.atan2(dx, -dy) * 180) / Math.PI);
  deg = ((deg % 360) + 360) % 360;
  return deg;
}

/**
 * 2024 适配器：把 AreaSpec/引用解析成格子几何 + 目标单位上下文。
 * 纯函数：不修改 GameState、不取 RNG、不读文件。
 */
export function resolveDnd2024Area(
  state: GameState,
  spec: AreaSpec,
  areaCtx: DndAreaContext,
): DndAreaResult | DndAreaFailure {
  const location = locateGrid(state, areaCtx.maps);
  if (!location) {
    return { ok: false, reason: 'MAP_UNAVAILABLE' };
  }
  const { map } = location;
  const grid: AreaGrid = {
    width: map.width,
    height: map.height,
    tileFt: map.tileFt,
    layers: map.layers.map((layer) => ({
      z: layer.z,
      elevationFt: layer.elevationFt,
      heightFt: layer.heightFt,
    })),
  };
  const baseZ = [...map.layers].sort((a, b) => a.z - b.z)[0]?.z ?? 1;
  const selfUnit =
    areaCtx.selfId !== null ? findUnit(state, areaCtx.selfId) : undefined;
  const defaultZ = selfUnit ? zOf(selfUnit.position) : baseZ;

  let origin: AimPoint | null;
  if (areaCtx.resolvedOrigin) {
    origin = {
      x: areaCtx.resolvedOrigin.x,
      y: areaCtx.resolvedOrigin.y,
      z: areaCtx.resolvedOrigin.z ?? defaultZ,
    };
  } else if (spec.origin.kind === 'self') {
    if (!selfUnit) {
      return { ok: false, reason: 'AREA_ORIGIN_INVALID' };
    }
    origin = aimPoint(selfUnit.position);
  } else if (spec.origin.kind === 'unit') {
    const resolved = areaCtx.resolveRef(spec.origin.unit.ref);
    if (!resolved || typeof resolved.unitId !== 'string') {
      return { ok: false, reason: 'AREA_ORIGIN_INVALID' };
    }
    const unit = findUnit(state, resolved.unitId);
    if (!unit) {
      return { ok: false, reason: 'AREA_ORIGIN_INVALID' };
    }
    origin = aimPoint(unit.position);
  } else if (spec.origin.kind === 'cell') {
    const z = spec.origin.cell.z ?? baseZ;
    origin = { x: spec.origin.cell.x, y: spec.origin.cell.y, z };
  } else {
    const resolved = areaCtx.resolveRef(spec.origin.selected.ref);
    if (!resolved || !resolved.cell) {
      return { ok: false, reason: 'AREA_ORIGIN_INVALID' };
    }
    const z = resolved.cell.z ?? defaultZ;
    if (areaCtx.selfId === null) {
      return { ok: false, reason: 'AREA_SOURCE_REQUIRED' };
    }
    if (!selfUnit) {
      return { ok: false, reason: 'AREA_ORIGIN_INVALID' };
    }
    const targetOrigin: AimPoint = { x: resolved.cell.x, y: resolved.cell.y, z };
    const rangeFt = spec.rangeFt ?? 0;
    const rangeFailure = areaCtx.originRangeCheck
      ? areaCtx.originRangeCheck(targetOrigin, rangeFt)
      : withinContinuousRangeFt(map, aimPoint(selfUnit.position), targetOrigin, rangeFt)
        ? null
        : 'OUT_OF_RANGE';
    if (rangeFailure !== null) {
      return { ok: false, reason: rangeFailure };
    }
    origin = targetOrigin;
  }

  let shape: ResolvedShape;
  if (spec.shape === 'point') {
    shape = { shape: 'point' };
  } else if (spec.shape === 'sphere') {
    shape = {
      shape: 'sphere',
      radiusFt: spec.radiusFt,
      metric: spec.metric ?? 'euclidean',
    };
  } else if (spec.shape === 'emanation') {
    shape = {
      shape: 'emanation',
      radiusFt: spec.radiusFt,
      metric: spec.metric ?? 'euclidean',
    };
  } else if (spec.shape === 'cylinder') {
    shape = {
      shape: 'cylinder',
      radiusFt: spec.radiusFt,
      heightFt: spec.heightFt,
      metric: spec.metric ?? 'euclidean',
    };
  } else if (spec.shape === 'cube') {
    let direction: CardinalDirection;
    if (spec.direction === 'aimed') {
      if (!areaCtx.aimedDirection) {
        return { ok: false, reason: 'AREA_AIM_REQUIRED' };
      }
      direction = areaCtx.aimedDirection;
    } else {
      direction = spec.direction;
    }
    shape = { shape: 'cube', sizeFt: spec.sizeFt, direction };
  } else {
    let axisDeg: number;
    if (spec.axisDeg === 'aimed') {
      if (
        areaCtx.aimedAxisDeg === null ||
        areaCtx.aimedAxisDeg === undefined ||
        !Number.isInteger(areaCtx.aimedAxisDeg) ||
        areaCtx.aimedAxisDeg < 0 ||
        areaCtx.aimedAxisDeg > 359
      ) {
        return { ok: false, reason: 'AREA_AIM_REQUIRED' };
      }
      axisDeg = areaCtx.aimedAxisDeg;
    } else if (spec.axisDeg === 'towardTarget') {
      if (areaCtx.targetId === null || areaCtx.targetId === undefined) {
        return { ok: false, reason: 'AREA_TARGET_REQUIRED' };
      }
      const targetUnit = findUnit(state, areaCtx.targetId);
      if (!targetUnit || !origin) {
        return { ok: false, reason: 'AREA_TARGET_REQUIRED' };
      }
      const computed = directionToward(origin, targetUnit.position);
      if (computed === null) {
        return { ok: false, reason: 'AREA_TARGET_REQUIRED' };
      }
      axisDeg = computed;
    } else {
      axisDeg = spec.axisDeg;
    }
    if (spec.shape === 'line') {
      shape = {
        shape: 'line',
        lengthFt: spec.lengthFt,
        widthFt: spec.widthFt ?? 5,
        axisDeg,
        elevationDeg: areaCtx.aimedElevationDeg ?? spec.elevationDeg ?? 0,
        includeOrigin: spec.includeOrigin ?? false,
      };
    } else {
      shape = {
        shape: 'cone',
        lengthFt: spec.lengthFt,
        axisDeg,
        elevationDeg: areaCtx.aimedElevationDeg ?? spec.elevationDeg ?? 0,
        spreadDeg: spec.spreadDeg,
        includeOrigin: spec.includeOrigin ?? false,
      };
    }
  }

  const geometryInputOrigin: AimPoint | null = origin
    ? { x: origin.x, y: origin.y, z: origin.z ?? defaultZ }
    : null;
  const geometryResult = resolveAreaCells(shape, grid, geometryInputOrigin);
  if (!geometryResult.ok) {
    return geometryResult;
  }
  const geometry = geometryResult.geometry;
  if (!geometry.origin) {
    return { ok: false, reason: 'AREA_ORIGIN_INVALID' };
  }

  const candidates = state.units
    .filter((unit) => isCreature(unit) && unit.status === 'active')
    .map((unit) => ({
      id: unit.id,
      cells: [{ x: unit.position.x, y: unit.position.y, z: zOf(unit.position) }],
    }));
  const sourceUnit = selfUnit;
  const targetResult = selectAreaTargets(geometry.cells, candidates, {
    affects: spec.affects,
    sourceId: areaCtx.selfId,
    isAlly: (sourceId, targetId) => {
      const source = sourceUnit ?? findUnit(state, sourceId);
      const target = findUnit(state, targetId);
      return Boolean(source && target && !isHostile(source, target));
    },
  });
  if (!targetResult.ok) {
    return targetResult;
  }

  const context: AreaContext = {
    origin: geometry.origin,
    cells: geometry.cells,
    units: targetResult.units,
    shape: spec.shape,
    count: targetResult.units.length,
    effectInstanceId: null,
    direction: geometry.direction,
    axisDeg: geometry.axisDeg,
    elevationDeg: geometry.elevationDeg,
    spreadDeg: geometry.spreadDeg,
  };
  const snapshot: AreaSnapshot = {
    shape: context.shape,
    direction: geometry.direction,
    axisDeg: geometry.axisDeg,
    elevationDeg: geometry.elevationDeg,
    spreadDeg: geometry.spreadDeg,
    radiusFt:
      spec.shape === 'sphere' || spec.shape === 'cylinder' || spec.shape === 'emanation'
        ? spec.radiusFt
        : null,
    sizeFt: spec.shape === 'cube' ? spec.sizeFt : null,
    lengthFt: spec.shape === 'cone' || spec.shape === 'line' ? spec.lengthFt : null,
    widthFt: spec.shape === 'line' ? (spec.widthFt ?? 5) : null,
    heightFt: spec.shape === 'cylinder' ? spec.heightFt : null,
    metric:
      spec.shape === 'sphere' || spec.shape === 'cylinder' || spec.shape === 'emanation'
        ? (spec.metric ?? 'euclidean')
        : null,
    includeOrigin:
      spec.shape === 'cone' || spec.shape === 'line' ? (spec.includeOrigin ?? false) : false,
    affects: spec.affects,
  };
  return { ok: true, context, snapshot, geometry };
}
