import type { AimBlocker, AimEdge, AimPoint } from '../../../../shared/aim.ts';
import type { GameState } from '../../../../shared/state.ts';
import { isCreature } from '../../../../shared/state.ts';
import { layerOf, type CompiledLayer, type CompiledMap } from '../../../core/map/contract.ts';
import {
  crossingEdges,
  edgeClosedObjectBlocks,
  groundTileAt,
  heightIgnored,
  wallAt,
  type PropagationRule,
} from '../propagation.ts';
import { AIM_CONFIG } from './config.ts';
import { altitudeAtZ, cellXOf, cellYOf, pointInMapBounds, zAtAltitude } from './space.ts';

export interface CollisionOptions {
  rule: PropagationRule;
  excludeUnitIds?: ReadonlySet<string>;
  ignoreUnits?: boolean;
}

export interface AimCollisionHit {
  point: AimPoint;
  blocker: AimBlocker;
  t: number;
}

export interface AltitudePoint {
  x: number;
  y: number;
  altFt: number;
}

function inBounds(layer: CompiledLayer, x: number, y: number): boolean {
  return x >= 0 && y >= 0 && x < layer.width && y < layer.height;
}

function activeLayers(state: GameState, map: CompiledMap, altFt: number): CompiledLayer[] {
  void state;
  const layers: CompiledLayer[] = [];
  for (const layer of map.layers) {
    if (altFt >= layer.elevationFt - 1e-6 && altFt <= layer.elevationFt + layer.heightFt + 1e-6) {
      layers.push(layer);
    }
  }
  return layers.sort((a, b) => a.z - b.z);
}

function edgeBlocker(
  state: GameState,
  map: CompiledMap,
  layer: CompiledLayer,
  edge: { axis: 'horizontal' | 'vertical'; x: number; y: number },
  altFt: number,
  rule: PropagationRule,
): AimBlocker | null {
  const relative = altFt - layer.elevationFt;
  if (relative < -1e-6 || relative > layer.heightFt + 1e-6) {
    return null;
  }
  const wall = wallAt(map, layer, edge.axis, edge.x, edge.y);
  const edgeObj = edgeClosedObjectBlocks(state, layer, edge);
  const blocksWall =
    rule.mode === 'path' ? wall?.blocksMovement === true : wall?.blocksSight === true;
  // 关闭的门等边物件与墙一样阻挡；射线按墙高判定，寻路只看边是否可通行。
  if (wall && blocksWall) {
    const height = wall.heightFt ?? layer.heightFt;
    if (
      rule.mode === 'path' ||
      (relative <= height + 1e-6 && !heightIgnored(wall.heightFt, rule))
    ) {
      return { kind: 'wall', cell: null, edge: { ...edge } };
    }
  }
  if (edgeObj) {
    return { kind: 'object', cell: null, edge: { ...edge } };
  }
  return null;
}

function cellBlocker(
  state: GameState,
  map: CompiledMap,
  layer: CompiledLayer,
  x: number,
  y: number,
  altFt: number,
  options: CollisionOptions,
): AimBlocker | null {
  const relative = altFt - layer.elevationFt;
  if (relative < -1e-6 || relative > layer.heightFt + 1e-6) {
    return null;
  }
  if (!inBounds(layer, x, y)) {
    return {
      kind: 'boundary',
      cell: null,
      edge: null,
      unitId: null,
      point: null,
    };
  }
  const position = { x, y, z: layer.z };
  if (edgeClosedObjectBlocks(state, layer, null, position)) {
    return { kind: 'object', cell: { ...position }, edge: null, unitId: null, point: null };
  }
  const tile = groundTileAt(map, layer, position);
  if (!tile) {
    return { kind: 'terrain', cell: { ...position }, edge: null, unitId: null, point: null };
  }
  if (options.rule.mode === 'path') {
    if (!tile.walkable) {
      return { kind: 'terrain', cell: { ...position }, edge: null, unitId: null, point: null };
    }
  } else if (tile.blocksSight && tile.opaque !== false) {
    const blockedByHeight =
      tile.heightFt === null || relative <= tile.heightFt + 1e-6;
    if (blockedByHeight && !heightIgnored(tile.heightFt, options.rule)) {
      return { kind: 'terrain', cell: { ...position }, edge: null, unitId: null, point: null };
    }
  }
  if (!options.ignoreUnits) {
    for (const unit of state.units) {
      if (
        !isCreature(unit) ||
        unit.status !== 'active' ||
        options.excludeUnitIds?.has(unit.id) ||
        unit.position.x !== x ||
        unit.position.y !== y ||
        (unit.position.z ?? 1) !== layer.z
      ) {
        continue;
      }
      return {
        kind: 'unit',
        cell: { ...position },
        edge: null,
        unitId: unit.id,
        point: null,
      };
    }
  }
  return null;
}

function blockerBetweenPoints(
  state: GameState,
  map: CompiledMap,
  p0: AltitudePoint,
  p1: AltitudePoint,
  options: CollisionOptions,
): AimBlocker | null {
  const layers = new Set<CompiledLayer>();
  for (const layer of activeLayers(state, map, p0.altFt)) {
    layers.add(layer);
  }
  for (const layer of activeLayers(state, map, p1.altFt)) {
    layers.add(layer);
  }
  if (!pointInMapBounds(map, { x: p1.x, y: p1.y, z: 1 })) {
    return { kind: 'boundary', cell: null, edge: null, unitId: null, point: null };
  }
  const c0 = { x: cellXOf(p0.x), y: cellYOf(p0.y) };
  const c1 = { x: cellXOf(p1.x), y: cellYOf(p1.y) };
  const altMid = (p0.altFt + p1.altFt) / 2;
  for (const layer of [...layers].sort((a, b) => a.z - b.z)) {
    if (c0.x !== c1.x || c0.y !== c1.y) {
      for (const edge of crossingEdges(c0, c1)) {
        const blocker = edgeBlocker(state, map, layer, edge, altMid, options.rule);
        if (blocker) {
          return blocker;
        }
      }
    }
    const activeAtEnd =
      p1.altFt >= layer.elevationFt - 1e-6 &&
      p1.altFt <= layer.elevationFt + layer.heightFt + 1e-6;
    if (activeAtEnd) {
      const blocker = cellBlocker(state, map, layer, c1.x, c1.y, p1.altFt, options);
      if (blocker) {
        return blocker;
      }
    }
  }
  return null;
}

export interface ParametricTrace {
  pointAt: (t: number) => AimPoint;
  altAt: (t: number) => number;
}

/** 沿参数化轨迹（直线/弧线）寻找首次连续碰撞点；返回精确交点与阻挡者。 */
export function traceParametricCollision(
  state: GameState,
  map: CompiledMap,
  from: AimPoint,
  to: AimPoint,
  trace: ParametricTrace,
  options: CollisionOptions,
): AimCollisionHit | null {
  const horizontal = Math.hypot(to.x - from.x, to.y - from.y);
  const altSpan = Math.abs(trace.altAt(1) - trace.altAt(0));
  const tileFt = Math.max(1, map.tileFt);
  const samples = Math.min(
    AIM_CONFIG.maxTrajectorySamples,
    Math.max(
      32,
      Math.ceil(horizontal * AIM_CONFIG.collisionSamplesPerCell) +
        Math.ceil((altSpan / tileFt) * AIM_CONFIG.collisionSamplesPerCell),
    ),
  );
  let prevT = 0;
  let prevPoint = trace.pointAt(0);
  let prevAlt = trace.altAt(0);
  const prevSample: AltitudePoint = { x: prevPoint.x, y: prevPoint.y, altFt: prevAlt };
  for (let i = 1; i <= samples; i += 1) {
    const t = i / samples;
    const point = trace.pointAt(t);
    const alt = trace.altAt(t);
    const sample: AltitudePoint = { x: point.x, y: point.y, altFt: alt };
    const blocker = blockerBetweenPoints(state, map, prevSample, sample, options);
    if (blocker) {
      let lo = prevT;
      let hi = t;
      let finalBlocker = blocker;
      for (let step = 0; step < AIM_CONFIG.collisionBisectionSteps; step += 1) {
        const mid = (lo + hi) / 2;
        const midPoint = trace.pointAt(mid);
        const midAlt = trace.altAt(mid);
        const test = blockerBetweenPoints(
          state,
          map,
          prevSample,
          { x: midPoint.x, y: midPoint.y, altFt: midAlt },
          options,
        );
        if (test) {
          hi = mid;
          finalBlocker = test;
        } else {
          lo = mid;
        }
      }
      // 取来源侧最后自由参数点作为接触落点，避免越过墙面/进入阻挡格。
      const hitPoint = trace.pointAt(lo);
      const edge: AimEdge | null = finalBlocker.edge;
      return {
        point: hitPoint,
        t: lo,
        blocker: {
          ...finalBlocker,
          point: { ...hitPoint },
          unitId: finalBlocker.unitId ?? null,
          edge,
        },
      };
    }
    prevT = t;
    prevPoint = point;
    prevAlt = alt;
    prevSample.x = point.x;
    prevSample.y = point.y;
    prevSample.altFt = alt;
  }
  return null;
}

export interface StraightTraceOptions extends CollisionOptions {}

export function straightTrace(
  map: CompiledMap,
  from: AimPoint,
  to: AimPoint,
): ParametricTrace {
  return {
    pointAt: (t) => ({
      x: from.x + (to.x - from.x) * t,
      y: from.y + (to.y - from.y) * t,
      z: from.z + (to.z - from.z) * t,
    }),
    altAt: (t) => altitudeAtZ(map, from.z + (to.z - from.z) * t),
  };
}

export function arcTrace(
  map: CompiledMap,
  from: AimPoint,
  to: AimPoint,
  peakFt: number,
): ParametricTrace {
  const startAlt = altitudeAtZ(map, from.z);
  const endAlt = altitudeAtZ(map, to.z);
  return {
    pointAt: (t) => {
      const alt = startAlt + (endAlt - startAlt) * t + 4 * peakFt * t * (1 - t);
      const z =
        t <= 1e-9 ? from.z : t >= 1 - 1e-9 ? to.z : zAtAltitude(map, alt);
      return {
        x: from.x + (to.x - from.x) * t,
        y: from.y + (to.y - from.y) * t,
        z,
      };
    },
    altAt: (t) => startAlt + (endAlt - startAlt) * t + 4 * peakFt * t * (1 - t),
  };
}

/** 非 path 轨迹判定单点是否在障碍/单位中（供寻路曲线段碰撞检查）。 */
export function pointBlocked(
  state: GameState,
  map: CompiledMap,
  point: AimPoint,
  options: CollisionOptions,
): AimBlocker | null {
  const alt = altitudeAtZ(map, point.z);
  const x = cellXOf(point.x);
  const y = cellYOf(point.y);
  for (const layer of activeLayers(state, map, alt)) {
    const blocker = cellBlocker(state, map, layer, x, y, alt, options);
    if (blocker) {
      return blocker;
    }
  }
  return null;
}

/** 连续线段（任意高度函数）是否无碰撞；用于寻路 shortcut / 曲线校验。 */
export function segmentBlocked(
  state: GameState,
  map: CompiledMap,
  from: AimPoint,
  to: AimPoint,
  options: CollisionOptions,
  altitudeOverride?: (t: number) => number,
): AimBlocker | null {
  const trace = altitudeOverride
    ? {
        pointAt: (t: number) => ({
          x: from.x + (to.x - from.x) * t,
          y: from.y + (to.y - from.y) * t,
          z: from.z + (to.z - from.z) * t,
        }),
        altAt: altitudeOverride,
      }
    : straightTrace(map, from, to);
  return traceParametricCollision(state, map, from, to, trace, options)?.blocker ?? null;
}

/** 点从某方向进入格空间的精确边界交点（用于路径终点投影/最近落点）。 */
export function segmentDistanceFt(map: CompiledMap, a: AimPoint, b: AimPoint): number {
  return Math.hypot(
    (a.x - b.x) * map.tileFt,
    (a.y - b.y) * map.tileFt,
    altitudeAtZ(map, a.z) - altitudeAtZ(map, b.z),
  );
}

export function layerAtUnitZ(map: CompiledMap, z: number): CompiledLayer | undefined {
  return layerOf(map, z);
}
