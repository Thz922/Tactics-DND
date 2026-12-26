import type {
  AimBlocker,
  AimMethod,
  AimParameters,
  AimPoint,
  AimResult,
  ResolvedAimParameters,
} from '../../../../shared/aim.ts';
import type { Cell, Position } from '../../../../shared/area.ts';
import type { GameState } from '../../../../shared/state.ts';
import { isCreature } from '../../../../shared/state.ts';
import { layerOf, type CompiledLayer, type CompiledMap } from '../../../core/map/contract.ts';
import { euclidean3DFt, withinRangeFt } from '../grid.ts';
import { pathSearch } from '../propagation.ts';
import {
  arcTrace,
  segmentBlocked,
  straightTrace,
  traceParametricCollision,
  type CollisionOptions,
} from './collision.ts';
import { resolveAimParameters } from './config.ts';
import {
  pathRule,
  rayRule,
  type AimRequest,
  type AimResolver,
} from './contract.ts';
import {
  AIM_EPS,
  activeCreaturesAtPoint,
  aimPoint,
  altitudeAtZ,
  cellFootprintClamp,
  containingCell,
  distance3DFt,
  horizontalDistanceFt,
  isTargetableGroundCell,
  logicalLayerForZ,
  pointInMapBounds,
  samePoint,
  sortedLayers,
  targetCellForPoint,
  validAimPoint,
  withinContinuousEuclideanFt,
  withinContinuousRangeFt,
  zOfPoint,
} from './space.ts';

function sortedLayersMap(map: CompiledMap): CompiledLayer[] {
  return sortedLayers(map);
}

/**
 * 理想瞄准范围（格心枚举，供 UI 预览）：沿用原格距规则。
 * 空洞（无 tile 且无单位）的层格不可选；传入 state 时该格有单位则允许。
 */
export function idealAimCells(
  map: CompiledMap,
  from: Position,
  method: AimMethod,
  rangeFt: number,
  includeOrigin = false,
  state?: GameState,
): Position[] {
  const cells: Position[] = [];
  const fromZ = zOfPoint(from);
  for (const layer of sortedLayersMap(map)) {
    for (let y = 0; y < layer.height; y += 1) {
      for (let x = 0; x < layer.width; x += 1) {
        const same = x === from.x && y === from.y && layer.z === fromZ;
        if (same && !includeOrigin) {
          continue;
        }
        const position: Position = { x, y, z: layer.z };
        if (!isTargetableGroundCell(state, map, position)) {
          continue;
        }
        const inside =
          method === 'simultaneous'
            ? euclidean3DFt(from, position, map.tileFt, map) <= rangeFt + AIM_EPS
            : withinRangeFt(from, position, rangeFt, map.tileFt, map);
        if (inside) {
          cells.push(position);
        }
      }
    }
  }
  return cells;
}

/** 判断连续请求点是否属于方法理想范围（不检查障碍）；支持小数 x/y/z。 */
export function isIdealAimPoint(
  map: CompiledMap,
  from: Position | AimPoint,
  requested: AimPoint,
  method: AimMethod,
  rangeFt: number,
  includeOrigin = false,
  state?: GameState,
): boolean {
  const target = aimPoint(requested);
  if (!validAimPoint(map, target)) {
    return false;
  }
  const targetCell = targetCellForPoint(map, target);
  if (!targetCell || !isTargetableGroundCell(state, map, targetCell)) {
    return false;
  }
  const source = aimPoint(from);
  const fromCell = containingCell(map, source);
  const toCell = containingCell(map, target);
  if (
    !includeOrigin &&
    fromCell &&
    toCell &&
    fromCell.x === toCell.x &&
    fromCell.y === toCell.y &&
    fromCell.z === toCell.z
  ) {
    return false;
  }
  if (!fromCell || !toCell) {
    // 边界上的点仍允许，只要在地图范围内且层高存在；按格心比较不可行时用连续射程。
    if (method !== 'simultaneous' && !pointInMapBounds(map, target)) {
      return false;
    }
  }
  if (method === 'simultaneous') {
    return withinContinuousEuclideanFt(map, source, target, rangeFt);
  }
  return withinContinuousRangeFt(map, source, target, rangeFt);
}

function reconstructCellPath(
  nodes: Array<{ z: number; x: number; y: number }>,
  previous: number[],
  startIndex: number,
  goalIndex: number,
): Position[] {
  if (goalIndex === startIndex) {
    return [];
  }
  const reversed: Position[] = [];
  let cursor = goalIndex;
  let guard = 0;
  while (cursor !== startIndex && cursor >= 0 && guard < nodes.length + 1) {
    const node = nodes[cursor];
    if (!node) {
      break;
    }
    reversed.push({ x: node.x, y: node.y, z: node.z });
    cursor = previous[cursor] ?? -1;
    guard += 1;
  }
  reversed.reverse();
  return reversed;
}

function distanceCellsFt(a: AimPoint, b: AimPoint, tileFt: number): number {
  return Math.hypot(a.x - b.x, a.y - b.y) * tileFt;
}

function subdivideSegment(
  a: AimPoint,
  b: AimPoint,
  stepFt: number,
  map: CompiledMap,
  output: AimPoint[],
): void {
  const horizFt = distanceCellsFt(a, b, map.tileFt);
  const steps = Math.max(
    1,
    Math.min(
      256,
      Math.ceil(Math.max(horizFt, Math.abs(altitudeAtZ(map, b.z) - altitudeAtZ(map, a.z))) / Math.max(0.25, stepFt)),
    ),
  );
  for (let i = 1; i <= steps; i += 1) {
    const t = i / steps;
    const p: AimPoint = {
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      z: a.z + (b.z - a.z) * t,
    };
    const last = output[output.length - 1];
    if (!last || !samePoint(last, p)) {
      output.push(p);
    }
  }
}

function samplePolyline(
  points: readonly AimPoint[],
  stepFt: number,
  map: CompiledMap,
): AimPoint[] {
  if (points.length === 0) {
    return [];
  }
  const result: AimPoint[] = [{ ...points[0]! }];
  for (let i = 1; i < points.length; i += 1) {
    subdivideSegment(points[i - 1]!, points[i]!, stepFt, map, result);
  }
  return result;
}

function smoothPathWithTension(
  points: readonly AimPoint[],
  tension: number,
  stepFt: number,
  map: CompiledMap,
): AimPoint[] {
  if (points.length <= 2 || tension <= 0) {
    return samplePolyline(points, stepFt, map);
  }
  const result: AimPoint[] = [{ ...points[0]! }];
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[Math.max(0, i - 1)]!;
    const p1 = points[i]!;
    const p2 = points[i + 1]!;
    const p3 = points[Math.min(points.length - 1, i + 2)]!;
    const segLenFt = distanceCellsFt(p1, p2, map.tileFt);
    const steps = Math.max(2, Math.min(128, Math.ceil(segLenFt / Math.max(0.25, stepFt))));
    for (let s = 1; s <= steps; s += 1) {
      const t = s / steps;
      const t2 = t * t;
      const t3 = t2 * t;
      const cr = {
        x: 0.5 * (2 * p1.x + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
        y: 0.5 * (2 * p1.y + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
        z: p1.z + (p2.z - p1.z) * t,
      };
      const linear = {
        x: p1.x + (p2.x - p1.x) * t,
        y: p1.y + (p2.y - p1.y) * t,
        z: p1.z + (p2.z - p1.z) * t,
      };
      const blended: AimPoint = {
        x: linear.x + (cr.x - linear.x) * tension,
        y: linear.y + (cr.y - linear.y) * tension,
        z: linear.z + (cr.z - linear.z) * tension,
      };
      const last = result[result.length - 1];
      if (!last || !samePoint(last, blended)) {
        result.push(blended);
      }
    }
  }
  const lastControl = points[points.length - 1]!;
  result[result.length - 1] = { ...lastControl };
  return result;
}

function polylineClear(
  state: GameState,
  map: CompiledMap,
  points: readonly AimPoint[],
  options: CollisionOptions,
): boolean {
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]!;
    const b = points[i]!;
    if (samePoint(a, b)) {
      continue;
    }
    const layerA = logicalLayerForZ(map, a.z);
    const layerB = logicalLayerForZ(map, b.z);
    if (layerA && layerB && layerA.z !== layerB.z) {
      // 跨层 portal 段由拓扑寻路保证；不对垂直段做连续障碍采样。
      continue;
    }
    if (segmentBlocked(state, map, a, b, options)) {
      return false;
    }
  }
  return true;
}

function simplifyWaypoints(
  state: GameState,
  map: CompiledMap,
  points: readonly AimPoint[],
  options: CollisionOptions,
): AimPoint[] {
  if (points.length <= 2) {
    return points.map((p) => ({ ...p }));
  }
  const out: AimPoint[] = [{ ...points[0]! }];
  let i = 0;
  while (i < points.length - 1) {
    let next = i + 1;
    for (let j = points.length - 1; j > i + 1; j -= 1) {
      const a = points[i]!;
      const b = points[j]!;
      const layerA = logicalLayerForZ(map, a.z);
      const layerB = logicalLayerForZ(map, b.z);
      const clear =
        (layerA && layerB && layerA.z !== layerB.z) ||
        !segmentBlocked(state, map, a, b, options);
      if (clear) {
        next = j;
        break;
      }
    }
    out.push({ ...points[next]! });
    i = next;
  }
  return out;
}

function buildPathTrajectory(
  state: GameState,
  map: CompiledMap,
  waypoints: readonly AimPoint[],
  parameters: ResolvedAimParameters,
  options: CollisionOptions,
): AimPoint[] | null {
  const simplified = simplifyWaypoints(state, map, waypoints, options);
  const simplifiedClear = polylineClear(state, map, simplified, options);
  if (parameters.path.style === 'line') {
    return simplifiedClear
      ? samplePolyline(simplified, parameters.path.sampleStepFt, map)
      : null;
  }
  const baseTension = parameters.path.curveTension;
  if (simplifiedClear) {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const tension = baseTension / 2 ** attempt;
      const curve = smoothPathWithTension(
        simplified,
        tension,
        parameters.path.sampleStepFt,
        map,
      );
      if (polylineClear(state, map, curve, options)) {
        return curve;
      }
    }
    return samplePolyline(simplified, parameters.path.sampleStepFt, map);
  }
  return null;
}

function pathUnitExclusions(
  state: GameState,
  map: CompiledMap,
  source: AimPoint,
  targetCell: Cell | null,
  includeTargetCell: boolean,
): Set<string> {
  const sourceCell = containingCell(map, source);
  const excluded = new Set<string>();
  for (const unit of state.units) {
    if (!isCreature(unit) || unit.status !== 'active') {
      continue;
    }
    const cell = { x: unit.position.x, y: unit.position.y, z: unit.position.z ?? 1 };
    if (
      (sourceCell && cell.x === sourceCell.x && cell.y === sourceCell.y && cell.z === sourceCell.z) ||
      (includeTargetCell &&
        targetCell &&
        cell.x === targetCell.x &&
        cell.y === targetCell.y &&
        cell.z === targetCell.z)
    ) {
      excluded.add(unit.id);
    }
  }
  return excluded;
}

function pathReturn(
  requested: AimPoint,
  impact: AimPoint,
  trajectory: AimPoint[],
  parameters: ResolvedAimParameters,
  blockedBy: AimBlocker | null,
): AimResult {
  return {
    method: 'path',
    requested: { ...requested },
    impact: { ...impact },
    impactEdge: null,
    blockedBy,
    trajectory,
    parameters,
  };
}

function resolvePathAim(
  state: GameState,
  map: CompiledMap,
  source: AimPoint,
  requested: AimPoint,
  rangeFt: number,
  ignoreWallsBelowFt: number,
  parameters: ResolvedAimParameters,
): AimResult {
  const rule = pathRule(ignoreWallsBelowFt);
  const budgetFt = Math.max(0, Math.ceil(rangeFt / Math.max(1, map.tileFt))) * Math.max(1, map.tileFt);
  const sourceCell = containingCell(map, source);
  const targetCell = containingCell(map, requested);
  if (!sourceCell) {
    return pathReturn(requested, source, [{ ...source }], parameters, {
      kind: 'path',
      cell: null,
      edge: null,
      unitId: null,
      point: { ...source },
    });
  }
  const blockedCells = new Set<string>();
  for (const unit of state.units) {
    if (!isCreature(unit) || unit.status !== 'active') {
      continue;
    }
    const cell = { x: unit.position.x, y: unit.position.y, z: unit.position.z ?? 1 };
    const isSource = cell.x === sourceCell.x && cell.y === sourceCell.y && cell.z === sourceCell.z;
    const isTarget =
      targetCell !== null &&
      cell.x === targetCell.x &&
      cell.y === targetCell.y &&
      cell.z === targetCell.z;
    if (!isSource && !isTarget) {
      blockedCells.add(`${cell.z},${cell.y},${cell.x}`);
    }
  }
  const search = pathSearch(state, map, sourceCell, rule, budgetFt, blockedCells);
  if (search.startIndex < 0) {
    return pathReturn(requested, source, [{ ...source }], parameters, {
      kind: 'path',
      cell: sourceCell,
      edge: null,
      unitId: null,
      point: { ...source },
    });
  }

  const makePoints = (route: Position[], end: AimPoint): AimPoint[] => {
    const points: AimPoint[] = [{ ...source }];
    for (const cell of route) {
      const p: AimPoint = { x: cell.x, y: cell.y, z: cell.z ?? 1 };
      const last = points[points.length - 1];
      if (!last || !samePoint(last, p)) {
        points.push(p);
      }
    }
    const last = points[points.length - 1];
    if (!last || !samePoint(last, end)) {
      points.push({ ...end });
    }
    return points;
  };

  // 1) 目标格可达：尝试精确到达请求点（允许目标单位所在格作为终点）。
  if (targetCell) {
    const goalIndex = search.indexOf.get(`${targetCell.z},${targetCell.x},${targetCell.y}`);
    if (goalIndex !== undefined) {
      const cost = search.dist[goalIndex] ?? Number.POSITIVE_INFINITY;
      if (cost <= budgetFt + 1e-6) {
        const route = reconstructCellPath(
          search.nodes,
          search.previous,
          search.startIndex,
          goalIndex,
        );
        const points = makePoints(route, requested);
        const excluded = pathUnitExclusions(state, map, source, targetCell, true);
        const options: CollisionOptions = { rule, excludeUnitIds: excluded };
        const trajectory = buildPathTrajectory(state, map, points, parameters, options);
        if (trajectory) {
          return pathReturn(requested, requested, trajectory, parameters, null);
        }
      }
    }
  }

  // 2) 不可达：在预算内可达格/连续边界上取离目标最近的合法落点。
  interface Candidate {
    point: AimPoint;
    cellIndex: number;
    cost: number;
    distance: number;
    cell: Position;
  }
  const candidates: Candidate[] = [];
  const targetLayer = targetCell ? layerOf(map, targetCell.z) : null;
  for (let index = 0; index < search.nodes.length; index += 1) {
    const node = search.nodes[index];
    if (!node) {
      continue;
    }
    const cost = search.dist[index] ?? Number.POSITIVE_INFINITY;
    if (!Number.isFinite(cost) || cost > budgetFt + 1e-6) {
      continue;
    }
    if (index !== search.startIndex && search.previous[index] === -1) {
      continue;
    }
    const cell: Position = { x: node.x, y: node.y, z: node.z };
    if (blockedCells.has(`${node.z},${node.y},${node.x}`)) {
      continue;
    }
    const cellLayer = layerOf(map, node.z);
    if (!cellLayer) {
      continue;
    }
    const clamped = cellFootprintClamp(requested, cell);
    let z: number;
    if (targetLayer && targetLayer.z === node.z) {
      z = Math.min(node.z + 1 - 1e-6, Math.max(node.z, requested.z));
    } else if (targetCell && targetCell.x === node.x && targetCell.y === node.y && targetCell.z === node.z) {
      z = requested.z;
    } else {
      z = node.z;
    }
    const point: AimPoint = { x: clamped.x, y: clamped.y, z };
    const extraCost = Math.max(Math.abs(point.x - node.x), Math.abs(point.y - node.y)) * map.tileFt;
    const totalCost = cost + extraCost;
    if (totalCost > budgetFt + 1e-6) {
      continue;
    }
    candidates.push({
      point,
      cellIndex: index,
      cost: totalCost,
      distance: distance3DFt(map, point, requested),
      cell,
    });
  }
  candidates.sort(
    (a, b) =>
      a.distance - b.distance ||
      a.cost - b.cost ||
      a.point.z - b.point.z ||
      a.point.y - b.point.y ||
      a.point.x - b.point.x,
  );
  for (const candidate of candidates) {
    const route = reconstructCellPath(
      search.nodes,
      search.previous,
      search.startIndex,
      candidate.cellIndex,
    );
    const points = makePoints(route, candidate.point);
    const excluded = pathUnitExclusions(state, map, source, null, false);
    const options: CollisionOptions = { rule, excludeUnitIds: excluded };
    const trajectory = buildPathTrajectory(state, map, points, parameters, options);
    if (trajectory) {
      return pathReturn(requested, candidate.point, trajectory, parameters, {
        kind: 'path',
        cell: candidate.cell,
        edge: null,
        unitId: null,
        point: { ...candidate.point },
      });
    }
  }
  return pathReturn(requested, source, [{ ...source }], parameters, {
    kind: 'path',
    cell: sourceCell,
    edge: null,
    unitId: null,
    point: { ...source },
  });
}

function rayResolverFor(
  state: GameState,
  map: CompiledMap,
  from: Position | AimPoint,
  method: AimMethod,
  rangeFt: number,
  ignoreWallsBelowFt: number,
  parameters: AimParameters | undefined,
): AimResolver {
  const source = aimPoint(from);
  const resolvedParams = resolveAimParameters(map, method, parameters);
  return (requestedInput: AimPoint): AimResult => {
    const requested = aimPoint(requestedInput);
    if (method === 'simultaneous') {
      return {
        method,
        requested: { ...requested },
        impact: { ...requested },
        impactEdge: null,
        blockedBy: null,
        trajectory: [],
        parameters: resolvedParams,
        collision: null,
      };
    }
    if (method === 'path') {
      return resolvePathAim(
        state,
        map,
        source,
        requested,
        rangeFt,
        ignoreWallsBelowFt,
        resolvedParams,
      );
    }
    const rule = rayRule(ignoreWallsBelowFt);
    const excluded = new Set<string>();
    // 射手自身格/单位不作为阻挡；仅排除来源点所在单位格中的活动单位（射手）。
    for (const unit of state.units) {
      if (!isCreature(unit) || unit.status !== 'active') {
        continue;
      }
      const layer = layerOf(map, unit.position.z ?? 1);
      if (!layer) {
        continue;
      }
      if (
        containingCell(map, source)?.x === unit.position.x &&
        containingCell(map, source)?.y === unit.position.y &&
        containingCell(map, source)?.z === layer.z
      ) {
        excluded.add(unit.id);
      }
    }
    const collisionOptions: CollisionOptions = {
      rule,
      excludeUnitIds: excluded,
    };
    const isArc = method === 'thrown';
    const peakFt = isArc
      ? horizontalDistanceFt(source, requested, map.tileFt) * resolvedParams.arcHeightRatio
      : 0;
    const trace = isArc
      ? arcTrace(map, source, requested, peakFt)
      : straightTrace(map, source, requested);
    const hit = traceParametricCollision(
      state,
      map,
      source,
      requested,
      trace,
      collisionOptions,
    );
    const impact = hit ? { ...hit.point } : { ...requested };
    const trajectory: AimPoint[] = [];
    if (isArc) {
      const endT = hit ? hit.t : 1;
      const steps = Math.max(2, Math.min(256, Math.ceil(horizontalDistanceFt(source, impact, map.tileFt) / Math.max(0.5, resolvedParams.path.sampleStepFt))));
      for (let i = 0; i <= steps; i += 1) {
        const p = trace.pointAt((i / steps) * endT);
        const last = trajectory[trajectory.length - 1];
        if (!last || !samePoint(last, p)) {
          trajectory.push(p);
        }
      }
      const lastP = trajectory[trajectory.length - 1];
      if (!lastP || !samePoint(lastP, impact)) {
        trajectory.push({ ...impact });
      }
    } else {
      trajectory.push({ ...source }, { ...impact });
    }
    return {
      method,
      requested: { ...requested },
      impact,
      impactEdge: hit?.blocker.edge ?? null,
      blockedBy: hit?.blocker ?? null,
      trajectory,
      parameters: resolvedParams,
      collision: hit
        ? {
            point: { ...hit.point },
            blocker: {
              ...hit.blocker,
              unitId: hit.blocker.unitId ?? null,
              point: { ...hit.point },
            },
          }
        : null,
    };
  };
}

export interface AimResolverOptions {
  state: GameState;
  map: CompiledMap;
  from: Position | AimPoint;
  method: AimMethod;
  rangeFt: number;
  ignoreWallsBelowFt?: number;
  parameters?: AimParameters;
}

export function createAimResolver(options: AimResolverOptions): AimResolver {
  return rayResolverFor(
    options.state,
    options.map,
    options.from,
    options.method,
    options.rangeFt,
    options.ignoreWallsBelowFt ?? 0,
    options.parameters,
  );
}

export function resolveAim(
  state: GameState,
  map: CompiledMap,
  request: AimRequest,
): AimResult {
  return createAimResolver({
    state,
    map,
    from: request.from,
    method: request.method,
    rangeFt: request.rangeFt,
    ignoreWallsBelowFt: request.ignoreWallsBelowFt ?? 0,
    parameters: request.parameters,
  })(request.requested);
}

export function resolveAimBatch(
  state: GameState,
  map: CompiledMap,
  request: Omit<AimRequest, 'requested'>,
  requestedCells: readonly (Position | AimPoint)[],
): AimResult[] {
  const resolver = createAimResolver({
    state,
    map,
    from: request.from,
    method: request.method,
    rangeFt: request.rangeFt,
    ignoreWallsBelowFt: request.ignoreWallsBelowFt ?? 0,
    parameters: request.parameters,
  });
  return requestedCells.map((cell) => resolver(aimPoint(cell)));
}

/** 精确计算合法范围（格心枚举）；供 legal/options 直接复用。 */
export function idealAimCellsForRequest(
  map: CompiledMap,
  request: Omit<AimRequest, 'requested'>,
  state?: GameState,
): Position[] {
  return idealAimCells(
    map,
    aimPoint(request.from),
    request.method,
    request.rangeFt,
    request.includeOrigin ?? false,
    state,
  );
}

/** 给定连续落点，返回其空间内可命中的活动生物（供影响范围阶段）。 */
export function targetIdsAtImpact(
  state: GameState,
  map: CompiledMap,
  impact: AimPoint,
  aim: AimResult,
  excludeAttackerIds: readonly string[] = [],
): string[] {
  const preferred = aim.blockedBy?.kind === 'unit' ? aim.blockedBy.unitId ?? null : null;
  const units = activeCreaturesAtPoint(state, map, impact, {
    excludeId: excludeAttackerIds[0] ?? null,
    preferredUnitId: preferred,
  });
  const excluded = new Set(excludeAttackerIds);
  return units.filter((unit) => !excluded.has(unit.id)).map((unit) => unit.id);
}
