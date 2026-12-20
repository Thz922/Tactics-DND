import type {
  AreaContext,
  AreaSnapshot,
  AreaSpec,
  Cell,
} from '../../../shared/area.ts';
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
import { findUnit, locateGrid, withinRangeFt } from './grid.ts';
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
  /** cone axisDeg=towardTarget 时的参照目标单位 id。 */
  targetId?: string | null;
  /** selected 落点到施法者的射程/传播校验；返回 null 合法，否则为拒绝原因。 */
  originRangeCheck?: (origin: { x: number; y: number }, rangeFt: number) => string | null;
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
  const { layer } = location;
  const grid: AreaGrid = {
    width: layer.width,
    height: layer.height,
    tileFt: location.map.tileFt,
    layerZ: layer.z,
  };

  let origin: Cell | null;
  if (spec.origin.kind === 'unit') {
    const resolved = areaCtx.resolveRef(spec.origin.unit.ref);
    if (!resolved || typeof resolved.unitId !== 'string') {
      return { ok: false, reason: 'AREA_ORIGIN_INVALID' };
    }
    const unit = findUnit(state, resolved.unitId);
    if (!unit) {
      return { ok: false, reason: 'AREA_ORIGIN_INVALID' };
    }
    origin = { x: unit.position.x, y: unit.position.y, z: grid.layerZ };
  } else if (spec.origin.kind === 'cell') {
    const z = spec.origin.cell.z ?? grid.layerZ;
    if (z !== grid.layerZ) {
      return { ok: false, reason: 'AREA_CROSS_LAYER_UNSUPPORTED' };
    }
    origin = { x: spec.origin.cell.x, y: spec.origin.cell.y, z };
  } else {
    const resolved = areaCtx.resolveRef(spec.origin.selected.ref);
    if (!resolved || !resolved.cell) {
      return { ok: false, reason: 'AREA_ORIGIN_INVALID' };
    }
    const z = resolved.cell.z ?? grid.layerZ;
    if (z !== grid.layerZ) {
      return { ok: false, reason: 'AREA_CROSS_LAYER_UNSUPPORTED' };
    }
    if (areaCtx.selfId === null) {
      return { ok: false, reason: 'AREA_SOURCE_REQUIRED' };
    }
    const selfUnit = findUnit(state, areaCtx.selfId);
    if (!selfUnit) {
      return { ok: false, reason: 'AREA_ORIGIN_INVALID' };
    }
    const rangeFt = spec.rangeFt ?? 0;
    const rangeFailure = areaCtx.originRangeCheck
      ? areaCtx.originRangeCheck({ x: resolved.cell.x, y: resolved.cell.y }, rangeFt)
      : withinRangeFt(selfUnit.position, resolved.cell, rangeFt, location.map.tileFt)
        ? null
        : 'OUT_OF_RANGE';
    if (rangeFailure !== null) {
      return { ok: false, reason: rangeFailure };
    }
    origin = { x: resolved.cell.x, y: resolved.cell.y, z };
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
    shape = {
      shape: 'cone',
      lengthFt: spec.lengthFt,
      axisDeg,
      spreadDeg: spec.spreadDeg,
      includeOrigin: spec.includeOrigin ?? false,
    };
  }

  const geometryResult = resolveAreaCells(shape, grid, origin);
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
      cells: [{ x: unit.position.x, y: unit.position.y, z: grid.layerZ }],
    }));
  const sourceUnit = areaCtx.selfId ? findUnit(state, areaCtx.selfId) : undefined;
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
    spreadDeg: geometry.spreadDeg,
  };
  const snapshot: AreaSnapshot = {
    shape: context.shape,
    direction: geometry.direction,
    axisDeg: geometry.axisDeg,
    spreadDeg: geometry.spreadDeg,
    radiusFt: spec.shape === 'sphere' ? spec.radiusFt : null,
    sizeFt: spec.shape === 'cube' ? spec.sizeFt : null,
    lengthFt: spec.shape === 'cone' ? spec.lengthFt : null,
    metric: spec.shape === 'sphere' ? (spec.metric ?? 'euclidean') : null,
    includeOrigin: spec.shape === 'cone' ? (spec.includeOrigin ?? false) : false,
    affects: spec.affects,
  };
  return { ok: true, context, snapshot, geometry };
}
