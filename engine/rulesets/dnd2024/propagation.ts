import type { GameState, Position, UnitState } from '../../../shared/state.ts';
import type { SpellDefinition, SpellPropagationMode } from '../../../shared/spell.ts';
import {
  layerOf,
  placementOf,
  type CompiledLayer,
  type CompiledMap,
  type MapRegistry,
  type PlacementEdge,
} from '../../core/map/contract.ts';
import {
  euclidean3DFt,
  rangeCellsForFt,
  withinRangeFt,
  zOf,
} from './grid.ts';
import { isTargetableGroundCell } from './aim/space.ts';

/**
 * 施法距离/传播限制（纯函数）：
 * - simultaneous（立刻生效）：xyz 空间 L2 距离覆盖；
 * - ray：3D 直线视线；被高度达标的墙/阻挡地形/物件阻拦（按层高程区间求交）；
 * - path：跨层寻路覆盖；平面步数换算尺数 + 跨层 |ΔelevationFt| 叠加，支持 portal 连接；
 * `ignoreWallsBelowFt` 低于阈值的墙不阻挡（null 墙高表示到层高，始终阻挡）。
 */

export interface PropagationRule {
  mode: SpellPropagationMode;
  ignoreWallsBelowFt: number;
}

export function propagationOf(spell: SpellDefinition): PropagationRule {
  return {
    mode: spell.propagation?.mode ?? 'simultaneous',
    ignoreWallsBelowFt: spell.propagation?.ignoreWallsBelowFt ?? 0,
  };
}

const DIRECTIONS: readonly { dx: number; dy: number }[] = [
  { dx: 0, dy: -1 },
  { dx: 1, dy: -1 },
  { dx: 1, dy: 0 },
  { dx: 1, dy: 1 },
  { dx: 0, dy: 1 },
  { dx: -1, dy: 1 },
  { dx: -1, dy: 0 },
  { dx: -1, dy: -1 },
];

const EPS = 1e-9;
const MAX_LOS_SAMPLES = 4096;

export function inBounds(layer: CompiledLayer, position: Position): boolean {
  return (
    position.x >= 0 &&
    position.y >= 0 &&
    position.x < layer.width &&
    position.y < layer.height
  );
}

export function heightIgnored(heightFt: number | null, rule: PropagationRule): boolean {
  return heightFt !== null && heightFt < rule.ignoreWallsBelowFt;
}

export function wallAt(
  map: CompiledMap,
  layer: CompiledLayer,
  axis: 'horizontal' | 'vertical',
  x: number,
  y: number,
) {
  if (axis === 'horizontal') {
    if (x < 0 || x >= layer.width || y < 0 || y > layer.height) {
      return null;
    }
    const type = layer.horizontalWalls[y * layer.width + x] ?? 0;
    return map.wallTiles[type];
  }
  if (x < 0 || x > layer.width || y < 0 || y >= layer.height) {
    return null;
  }
  const type = layer.verticalWalls[y * (layer.width + 1) + x] ?? 0;
  return map.wallTiles[type];
}

function edgeWallBlocks(
  map: CompiledMap,
  layer: CompiledLayer,
  axis: 'horizontal' | 'vertical',
  x: number,
  y: number,
  rule: PropagationRule,
  purpose: 'ray' | 'path',
  altitudeFt?: number,
): boolean {
  const wall = wallAt(map, layer, axis, x, y);
  if (!wall) {
    return true;
  }
  const blocks = purpose === 'ray' ? wall.blocksSight : wall.blocksMovement;
  if (!blocks) {
    return false;
  }
  if (purpose === 'ray' && altitudeFt !== undefined) {
    const heightFt = wall.heightFt ?? layer.heightFt;
    if (altitudeFt - layer.elevationFt > heightFt + EPS) {
      return false;
    }
  }
  return !heightIgnored(wall.heightFt, rule);
}

export function groundTileAt(map: CompiledMap, layer: CompiledLayer, position: Position) {
  const index = layer.ground[position.y * layer.width + position.x] ?? 0;
  return map.groundTiles[index];
}

function sameEdge(a: PlacementEdge, b: PlacementEdge): boolean {
  return a.axis === b.axis && a.x === b.x && a.y === b.y;
}

export function edgeClosedObjectBlocks(
  state: GameState,
  layer: CompiledLayer,
  edge: PlacementEdge | null,
  cell?: Position,
): boolean {
  return state.map.objects.some((object) => {
    if (object.status !== 'active' || object.z !== layer.z) {
      return false;
    }
    if (object.open === true) {
      return false;
    }
    if (edge !== null) {
      if (object.edge === null) {
        return false;
      }
      const placement = placementOf(layer, object.id);
      if (!placement || !placement.blocksEdge || !placement.boundary) {
        return false;
      }
      return sameEdge(placement.boundary, edge);
    }
    if (!cell || object.edge !== null) {
      return false;
    }
    if (object.x !== cell.x || object.y !== cell.y) {
      return false;
    }
    return placementOf(layer, object.id)?.occupiesCell === true;
  });
}

export function cellObjectBlocks(
  state: GameState,
  layer: CompiledLayer,
  position: Position,
): boolean {
  return state.map.objects.some((object) => {
    if (
      object.status !== 'active' ||
      object.edge !== null ||
      object.z !== layer.z ||
      object.x !== position.x ||
      object.y !== position.y
    ) {
      return false;
    }
    return placementOf(layer, object.id)?.occupiesCell === true;
  });
}

function cellBlocksRayAt(
  state: GameState,
  map: CompiledMap,
  layer: CompiledLayer,
  position: Position,
  rule: PropagationRule,
  altitudeFt?: number,
): boolean {
  if (!inBounds(layer, position)) {
    return true;
  }
  const relativeAltitude =
    altitudeFt === undefined ? 0 : altitudeFt - layer.elevationFt;
  if (relativeAltitude < -EPS || relativeAltitude > layer.heightFt + EPS) {
    return false;
  }
  if (edgeClosedObjectBlocks(state, layer, null, position)) {
    if (relativeAltitude <= layer.heightFt + EPS) {
      return true;
    }
  }
  const tile = groundTileAt(map, layer, position);
  if (!tile) {
    return true;
  }
  if (!tile.blocksSight || tile.opaque === false) {
    return false;
  }
  if (heightIgnored(tile.heightFt, rule)) {
    return false;
  }
  if (tile.heightFt !== null && relativeAltitude > tile.heightFt + EPS) {
    return false;
  }
  return true;
}

function cellBlocksPath(
  state: GameState,
  map: CompiledMap,
  layer: CompiledLayer,
  position: Position,
): boolean {
  if (!inBounds(layer, position)) {
    return true;
  }
  const tile = groundTileAt(map, layer, position);
  if (!tile || !tile.walkable) {
    return true;
  }
  return cellObjectBlocks(state, layer, position);
}

function edgeBlockedForRay(
  state: GameState,
  map: CompiledMap,
  layer: CompiledLayer,
  axis: 'horizontal' | 'vertical',
  x: number,
  y: number,
  rule: PropagationRule,
  altitudeFt?: number,
): boolean {
  if (edgeWallBlocks(map, layer, axis, x, y, rule, 'ray', altitudeFt)) {
    return true;
  }
  if (edgeClosedObjectBlocks(state, layer, { axis, x, y })) {
    const relativeAltitude =
      altitudeFt === undefined ? 0 : altitudeFt - layer.elevationFt;
    return relativeAltitude >= -EPS && relativeAltitude <= layer.heightFt + EPS;
  }
  return false;
}

function edgeBlockedForPath(
  state: GameState,
  map: CompiledMap,
  layer: CompiledLayer,
  axis: 'horizontal' | 'vertical',
  x: number,
  y: number,
  rule: PropagationRule,
): boolean {
  if (edgeWallBlocks(map, layer, axis, x, y, rule, 'path')) {
    return true;
  }
  return edgeClosedObjectBlocks(state, layer, { axis, x, y });
}

/** 判断两层之间从 previous cell 到 current cell 的跨越是否被边墙阻挡。 */
export function crossingEdges(
  previous: { x: number; y: number },
  current: { x: number; y: number },
): Array<{ axis: 'horizontal' | 'vertical'; x: number; y: number }> {
  const dx = current.x - previous.x;
  const dy = current.y - previous.y;
  if (dx === 0 && dy === 0) {
    return [];
  }
  const edges: Array<{ axis: 'horizontal' | 'vertical'; x: number; y: number }> = [];
  if (dx !== 0) {
    edges.push({ axis: 'vertical', x: dx > 0 ? previous.x + 1 : previous.x, y: previous.y });
  }
  if (dy !== 0) {
    edges.push({ axis: 'horizontal', x: previous.x, y: dy > 0 ? previous.y + 1 : previous.y });
  }
  if (dx !== 0 && dy !== 0) {
    // 对角跨越时同时检查另一侧的边，保守阻挡擦角射线。
    edges.push({ axis: 'vertical', x: dx > 0 ? previous.x + 1 : previous.x, y: current.y });
    edges.push({ axis: 'horizontal', x: current.x, y: dy > 0 ? previous.y + 1 : previous.y });
  }
  return edges;
}

/**
 * 3D 直线视线：沿 from→to 的三维线段采样，检查各层墙体/阻挡地形/物件的高度区间。
 * 不对楼层楼板做隐式阻挡；空洞/非阻挡格开放。
 */
export function hasLineOfEffect(
  state: GameState,
  map: CompiledMap,
  from: Position,
  to: Position,
  rule: PropagationRule,
): boolean {
  const fromZ = zOf(from);
  const toZ = zOf(to);
  if (from.x === to.x && from.y === to.y && fromZ === toZ) {
    return true;
  }
  const fromLayer = layerOf(map, fromZ);
  const toLayer = layerOf(map, toZ);
  if (!fromLayer || !toLayer || !inBounds(fromLayer, from) || !inBounds(toLayer, to)) {
    return false;
  }
  const fromAlt = fromLayer.elevationFt;
  const toAlt = toLayer.elevationFt;
  const layers = [...map.layers].sort((a, b) => a.z - b.z);
  const horizontalDistance = Math.hypot(to.x - from.x, to.y - from.y);
  const samples = Math.min(
    MAX_LOS_SAMPLES,
    Math.max(
      8,
      Math.ceil(horizontalDistance * 6) +
        Math.ceil((Math.abs(toAlt - fromAlt) / Math.max(1, map.tileFt)) * 6),
    ),
  );
  const previousCell = new Map<number, { x: number; y: number }>();

  for (let i = 0; i <= samples; i += 1) {
    const t = i / samples;
    const sx = from.x + (to.x - from.x) * t;
    const sy = from.y + (to.y - from.y) * t;
    const alt = fromAlt + (toAlt - fromAlt) * t;
    const cx = Math.round(sx);
    const cy = Math.round(sy);
    for (const layer of layers) {
      if (alt < layer.elevationFt - EPS || alt > layer.elevationFt + layer.heightFt + EPS) {
        // 仍记录样本所在格，便于射线随后进入该层时只检查进入后的格。
        continue;
      }
      const cell = { x: cx, y: cy, z: layer.z };
      const prev = previousCell.get(layer.z);
      if (prev) {
        for (const edge of crossingEdges(prev, cell)) {
          if (edgeBlockedForRay(state, map, layer, edge.axis, edge.x, edge.y, rule, alt)) {
            return false;
          }
        }
      }
      if (cellBlocksRayAt(state, map, layer, cell, rule, alt)) {
        return false;
      }
      previousCell.set(layer.z, { x: cx, y: cy });
    }
  }
  return true;
}

function canPathStep(
  state: GameState,
  map: CompiledMap,
  layer: CompiledLayer,
  from: Position,
  to: Position,
  rule: PropagationRule,
): boolean {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.abs(dx) > 1 || Math.abs(dy) > 1 || (dx === 0 && dy === 0)) {
    return false;
  }
  if (cellBlocksPath(state, map, layer, to)) {
    return false;
  }
  if (dx !== 0 && dy !== 0) {
    if (map.diagonalCorners === 'allowed') {
      return true;
    }
    const sideX = { x: from.x + dx, y: from.y, z: layer.z };
    const sideY = { x: from.x, y: from.y + dy, z: layer.z };
    if (
      cellBlocksPath(state, map, layer, sideX) ||
      cellBlocksPath(state, map, layer, sideY)
    ) {
      return false;
    }
    const verticalX = dx > 0 ? from.x + 1 : from.x;
    const horizontalY = dy > 0 ? from.y + 1 : from.y;
    if (
      edgeBlockedForPath(state, map, layer, 'vertical', verticalX, from.y, rule) ||
      edgeBlockedForPath(state, map, layer, 'vertical', verticalX, to.y, rule) ||
      edgeBlockedForPath(state, map, layer, 'horizontal', from.x, horizontalY, rule) ||
      edgeBlockedForPath(state, map, layer, 'horizontal', to.x, horizontalY, rule)
    ) {
      return false;
    }
    return true;
  }
  if (dx !== 0) {
    const verticalX = dx > 0 ? from.x + 1 : from.x;
    return !edgeBlockedForPath(state, map, layer, 'vertical', verticalX, from.y, rule);
  }
  const horizontalY = dy > 0 ? from.y + 1 : from.y;
  return !edgeBlockedForPath(state, map, layer, 'horizontal', from.x, horizontalY, rule);
}

interface PathNodeSpace {
  layers: CompiledLayer[];
  nodes: Array<{ z: number; x: number; y: number }>;
  indexOf: Map<string, number>;
  portalsByNode: Map<number, Array<{ to: Position; costFt: number }>>;
}

function buildPathSpace(map: CompiledMap): PathNodeSpace {
  const layers = [...map.layers].sort((a, b) => a.z - b.z);
  const nodes: Array<{ z: number; x: number; y: number }> = [];
  const indexOf = new Map<string, number>();
  for (const layer of layers) {
    for (let y = 0; y < layer.height; y += 1) {
      for (let x = 0; x < layer.width; x += 1) {
        indexOf.set(`${layer.z},${x},${y}`, nodes.length);
        nodes.push({ z: layer.z, x, y });
      }
    }
  }
  const portalsByNode = new Map<number, Array<{ to: Position; costFt: number }>>();
  for (const portal of map.portals) {
    const index = indexOf.get(`${portal.from.z},${portal.from.x},${portal.from.y}`);
    if (index === undefined) {
      continue;
    }
    const fromLayer = layerOf(map, portal.from.z);
    const toLayer = layerOf(map, portal.to.z);
    if (!fromLayer || !toLayer) {
      continue;
    }
    const vertical = Math.abs(toLayer.elevationFt - fromLayer.elevationFt);
    const list = portalsByNode.get(index) ?? [];
    list.push({ to: portal.to, costFt: vertical });
    portalsByNode.set(index, list);
  }
  return { layers, nodes, indexOf, portalsByNode };
}

export interface PathSearchResult {
  nodes: Array<{ z: number; x: number; y: number }>;
  indexOf: Map<string, number>;
  dist: number[];
  previous: number[];
  startIndex: number;
}

/** 跨层 path 可达图（忽略单位占位）：返回每个可达节点的最小路径成本与前驱。 */
export function pathSearch(
  state: GameState,
  map: CompiledMap,
  from: Position,
  rule: PropagationRule,
  maxCostFt: number,
  blockedCells?: ReadonlySet<string>,
): PathSearchResult {
  const space = buildPathSpace(map);
  const dist = new Array<number>(space.nodes.length).fill(Number.POSITIVE_INFINITY);
  const previous = new Array<number>(space.nodes.length).fill(-1);
  const start = space.indexOf.get(`${zOf(from)},${from.x},${from.y}`) ?? -1;
  if (start < 0) {
    return { nodes: space.nodes, indexOf: space.indexOf, dist, previous, startIndex: start };
  }
  dist[start] = 0;
  const queue: Array<{ index: number; cost: number }> = [{ index: start, cost: 0 }];
  const stepCost = map.tileFt;
  while (queue.length > 0) {
    queue.sort((a, b) => a.cost - b.cost || a.index - b.index);
    const current = queue.shift();
    if (!current) {
      break;
    }
    if (current.cost > (dist[current.index] ?? Number.POSITIVE_INFINITY) + EPS) {
      continue;
    }
    const node = space.nodes[current.index];
    if (!node) {
      continue;
    }
    const layer = layerOf(map, node.z);
    if (!layer) {
      continue;
    }
    const relax = (nextIndex: number, nextCost: number): void => {
      if (nextCost > maxCostFt + EPS) {
        return;
      }
      if (nextCost + EPS < (dist[nextIndex] ?? Number.POSITIVE_INFINITY)) {
        dist[nextIndex] = nextCost;
        previous[nextIndex] = current.index;
        queue.push({ index: nextIndex, cost: nextCost });
      }
    };
    for (const direction of DIRECTIONS) {
      const next = { x: node.x + direction.dx, y: node.y + direction.dy, z: node.z };
      if (!canPathStep(state, map, layer, { x: node.x, y: node.y, z: node.z }, next, rule)) {
        continue;
      }
      if (blockedCells?.has(`${next.z},${next.y},${next.x}`)) {
        continue;
      }
      const nextIndex = space.indexOf.get(`${node.z},${next.x},${next.y}`);
      if (nextIndex !== undefined) {
        relax(nextIndex, current.cost + stepCost);
      }
    }
    for (const portal of space.portalsByNode.get(current.index) ?? []) {
      const targetLayer = layerOf(map, portal.to.z);
      if (!targetLayer || cellBlocksPath(state, map, targetLayer, portal.to)) {
        continue;
      }
      if (blockedCells?.has(`${portal.to.z},${portal.to.y},${portal.to.x}`)) {
        continue;
      }
      const nextIndex = space.indexOf.get(`${portal.to.z},${portal.to.x},${portal.to.y}`);
      if (nextIndex !== undefined) {
        relax(nextIndex, current.cost + portal.costFt);
      }
    }
  }
  return { nodes: space.nodes, indexOf: space.indexOf, dist, previous, startIndex: start };
}

function pathDistancesFt(
  state: GameState,
  map: CompiledMap,
  from: Position,
  rule: PropagationRule,
  maxCostFt: number,
): number[] {
  return pathSearch(state, map, from, rule, maxCostFt).dist;
}

/** 校验施法者到目标/释放点是否满足传播规则；返回 null 表示合法，否则返回拒绝原因。 */
export function propagationRangeFailure(
  state: GameState,
  caster: Pick<UnitState, 'position'>,
  target: Position,
  rangeFt: number,
  rule: PropagationRule,
  maps: MapRegistry,
): string | null {
  const map = maps.get(state.map.id);
  if (!map || map.definition.version !== state.map.version) {
    return 'MAP_UNAVAILABLE';
  }
  const tileFt = map.tileFt;
  if (rule.mode === 'path') {
    if (!layerOf(map, zOf(target))) {
      return 'OUT_OF_RANGE';
    }
    const budgetFt = rangeCellsForFt(rangeFt, tileFt) * tileFt;
    const dist = pathDistancesFt(state, map, caster.position, rule, budgetFt);
    const targetLayer = layerOf(map, zOf(target));
    if (!targetLayer || !inBounds(targetLayer, target)) {
      return 'OUT_OF_RANGE';
    }
    const targetIndexMap = buildPathSpace(map).indexOf;
    const targetIndex = targetIndexMap.get(`${zOf(target)},${target.x},${target.y}`);
    const cost = targetIndex === undefined ? Number.POSITIVE_INFINITY : (dist[targetIndex] ?? Number.POSITIVE_INFINITY);
    return cost <= budgetFt + EPS ? null : 'OUT_OF_RANGE';
  }
  if (rule.mode === 'simultaneous') {
    return euclidean3DFt(caster.position, target, tileFt, map) <= rangeFt + EPS
      ? null
      : 'OUT_OF_RANGE';
  }
  if (!withinRangeFt(caster.position, target, rangeFt, tileFt, map)) {
    return 'OUT_OF_RANGE';
  }
  if (rule.mode === 'ray') {
    return hasLineOfEffect(state, map, caster.position, target, rule)
      ? null
      : 'LINE_OF_EFFECT_BLOCKED';
  }
  return null;
}

/** 按传播规则投影射程内可选格（全部层；带 z）。 */
export function spellRangeCells(
  state: GameState,
  caster: Pick<UnitState, 'position'>,
  rangeFt: number,
  rule: PropagationRule,
  maps: MapRegistry,
  includeOrigin = false,
): Position[] {
  const map = maps.get(state.map.id);
  if (!map || map.definition.version !== state.map.version) {
    return [];
  }
  const tileFt = map.tileFt;
  const layers = [...map.layers].sort((a, b) => a.z - b.z);
  const cells: Position[] = [];
  const isOrigin = (x: number, y: number, z: number): boolean =>
    caster.position.x === x && caster.position.y === y && zOf(caster.position) === z;

  if (rule.mode === 'path') {
    const budgetFt = rangeCellsForFt(rangeFt, tileFt) * tileFt;
    const dist = pathDistancesFt(state, map, caster.position, rule, budgetFt);
    const space = buildPathSpace(map);
    for (let i = 0; i < space.nodes.length; i += 1) {
      const node = space.nodes[i];
      if (!node) {
        continue;
      }
      const cost = dist[i] ?? Number.POSITIVE_INFINITY;
      if (!Number.isFinite(cost) || cost > budgetFt + EPS) {
        continue;
      }
      if (!includeOrigin && isOrigin(node.x, node.y, node.z)) {
        continue;
      }
      const position: Position = { x: node.x, y: node.y, z: node.z };
      if (!isTargetableGroundCell(state, map, position)) {
        continue;
      }
      cells.push(position);
    }
    return cells;
  }

  for (const layer of layers) {
    for (let y = 0; y < layer.height; y += 1) {
      for (let x = 0; x < layer.width; x += 1) {
        const position: Position = { x, y, z: layer.z };
        if (!includeOrigin && isOrigin(x, y, layer.z)) {
          continue;
        }
        if (!isTargetableGroundCell(state, map, position)) {
          continue;
        }
        if (rule.mode === 'simultaneous') {
          if (euclidean3DFt(caster.position, position, tileFt, map) <= rangeFt + EPS) {
            cells.push(position);
          }
          continue;
        }
        if (!withinRangeFt(caster.position, position, rangeFt, tileFt, map)) {
          continue;
        }
        if (hasLineOfEffect(state, map, caster.position, position, rule)) {
          cells.push(position);
        }
      }
    }
  }
  return cells;
}
