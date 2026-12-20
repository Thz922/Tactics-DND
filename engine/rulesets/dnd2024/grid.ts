import type { CreatureState, GameState, Position, UnitState } from '../../../shared/state.ts';
import {
  layerOf,
  placementOf,
  type CompiledLayer,
  type CompiledMap,
  type MapRegistry,
  type PlacementEdge,
} from '../../core/map/contract.ts';

export const FEET_PER_SQUARE = 5;

export interface GridLocation {
  map: CompiledMap;
  layer: CompiledLayer;
}

/** 8 向邻居，顺序固定，保证寻路结果可复现。 */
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

export interface PathResult {
  path: Position[];
  costFt: number;
}

/** 2024 规则：对角线按平直计费（Chebyshev）；默认格宽 5ft，地图可声明 tileFt。 */
export function distanceFt(a: Position, b: Position, tileFt = FEET_PER_SQUARE): number {
  const step = tileFt > 0 ? tileFt : FEET_PER_SQUARE;
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) * step;
}

/** 射程在给定格宽下覆盖的格数：正射程向上取整，保证 5ft 触及在 10ft 格图上覆盖相邻格。 */
export function rangeCellsForFt(rangeFt: number, tileFt = FEET_PER_SQUARE): number {
  if (rangeFt <= 0) {
    return 0;
  }
  const step = tileFt > 0 ? tileFt : FEET_PER_SQUARE;
  return Math.ceil(rangeFt / step);
}

/** 目标是否在射程内（按 Chebyshev 格数；射程向上取整到整格）。 */
export function withinRangeFt(
  a: Position,
  b: Position,
  rangeFt: number,
  tileFt = FEET_PER_SQUARE,
): boolean {
  const steps = Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
  return steps <= rangeCellsForFt(rangeFt, tileFt);
}

/** 当前地图格宽；无地图时回退 5ft。 */
export function mapTileFt(state: GameState, maps: MapRegistry): number {
  const location = locateGrid(state, maps);
  return location ? location.map.tileFt : FEET_PER_SQUARE;
}

export function findUnit(state: GameState, unitId: string): UnitState | undefined {
  return state.units.find((unit) => unit.id === unitId);
}

/** 从 GameState.map 解析当前地图与层；id/version 不匹配返回 null。 */
export function locateGrid(state: GameState, maps: MapRegistry): GridLocation | null {
  const map = maps.get(state.map.id);
  if (!map || map.definition.version !== state.map.version) {
    return null;
  }
  const layer = layerOf(map, state.map.layerZ);
  if (!layer) {
    return null;
  }
  return { map, layer };
}

function inBounds(layer: CompiledLayer, position: Position): boolean {
  return (
    position.x >= 0 &&
    position.y >= 0 &&
    position.x < layer.width &&
    position.y < layer.height
  );
}

function sameEdge(a: PlacementEdge, b: PlacementEdge): boolean {
  return a.axis === b.axis && a.x === b.x && a.y === b.y;
}

function groundTileAt(location: GridLocation, position: Position) {
  const { map, layer } = location;
  const index = layer.ground[position.y * layer.width + position.x] ?? 0;
  return map.groundTiles[index];
}

function wallBlocksMovement(
  location: GridLocation,
  axis: 'horizontal' | 'vertical',
  x: number,
  y: number,
): boolean {
  const { map, layer } = location;
  if (axis === 'horizontal') {
    if (x < 0 || x >= layer.width || y < 0 || y > layer.height) {
      return true;
    }
    const type = layer.horizontalWalls[y * layer.width + x] ?? 0;
    return map.wallTiles[type]?.blocksMovement === true;
  }
  if (x < 0 || x > layer.width || y < 0 || y >= layer.height) {
    return true;
  }
  const type = layer.verticalWalls[y * (layer.width + 1) + x] ?? 0;
  return map.wallTiles[type]?.blocksMovement === true;
}

function closedEdgeObjectBlocks(
  state: GameState,
  layer: CompiledLayer,
  edge: PlacementEdge,
): boolean {
  return state.map.objects.some((object) => {
    if (object.status !== 'active' || object.edge === null || object.z !== layer.z) {
      return false;
    }
    if (object.open === true) {
      return false;
    }
    const placement = placementOf(layer, object.id);
    if (!placement || !placement.blocksEdge || !placement.boundary) {
      return false;
    }
    return sameEdge(placement.boundary, edge);
  });
}

function edgeBlocked(
  state: GameState,
  location: GridLocation,
  axis: 'horizontal' | 'vertical',
  x: number,
  y: number,
): boolean {
  if (wallBlocksMovement(location, axis, x, y)) {
    return true;
  }
  return closedEdgeObjectBlocks(state, location.layer, { axis, x, y });
}

function cellObjectBlocks(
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

function unitOccupies(
  state: GameState,
  position: Position,
  exceptUnitId?: string,
): boolean {
  return state.units.some(
    (unit) =>
      unit.status === 'active' &&
      unit.id !== exceptUnitId &&
      unit.position.x === position.x &&
      unit.position.y === position.y,
  );
}

/** 不含边墙/物件阻挡的地面可通行性 + 占位。 */
function cellPassable(
  state: GameState,
  location: GridLocation,
  position: Position,
  exceptUnitId?: string,
): boolean {
  if (!inBounds(location.layer, position)) {
    return false;
  }
  const tile = groundTileAt(location, position);
  if (!tile || !tile.walkable) {
    return false;
  }
  if (cellObjectBlocks(state, location.layer, position)) {
    return false;
  }
  if (unitOccupies(state, position, exceptUnitId)) {
    return false;
  }
  return true;
}

export function isInside(
  state: GameState,
  position: Position,
  maps: MapRegistry,
): boolean {
  const location = locateGrid(state, maps);
  return location !== null && inBounds(location.layer, position);
}

export function isOccupied(
  state: GameState,
  position: Position,
  exceptUnitId: string | undefined,
  maps: MapRegistry,
): boolean {
  const location = locateGrid(state, maps);
  if (!location) {
    return true;
  }
  return (
    unitOccupies(state, position, exceptUnitId) ||
    cellObjectBlocks(state, location.layer, position)
  );
}

function canStep(
  state: GameState,
  location: GridLocation,
  from: Position,
  to: Position,
  moverId: string,
): boolean {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.abs(dx) > 1 || Math.abs(dy) > 1 || (dx === 0 && dy === 0)) {
    return false;
  }
  if (!cellPassable(state, location, to, moverId)) {
    return false;
  }
  if (dx !== 0 && dy !== 0) {
    if (location.map.diagonalCorners === 'allowed') {
      return true;
    }
    const sideX = { x: from.x + dx, y: from.y };
    const sideY = { x: from.x, y: from.y + dy };
    if (
      !cellPassable(state, location, sideX, moverId) ||
      !cellPassable(state, location, sideY, moverId)
    ) {
      return false;
    }
    const verticalX = dx > 0 ? from.x + 1 : from.x;
    const horizontalY = dy > 0 ? from.y + 1 : from.y;
    if (
      edgeBlocked(state, location, 'vertical', verticalX, from.y) ||
      edgeBlocked(state, location, 'vertical', verticalX, to.y) ||
      edgeBlocked(state, location, 'horizontal', from.x, horizontalY) ||
      edgeBlocked(state, location, 'horizontal', to.x, horizontalY)
    ) {
      return false;
    }
    return true;
  }
  if (dx !== 0) {
    const verticalX = dx > 0 ? from.x + 1 : from.x;
    return !edgeBlocked(state, location, 'vertical', verticalX, from.y);
  }
  const horizontalY = dy > 0 ? from.y + 1 : from.y;
  return !edgeBlocked(state, location, 'horizontal', from.x, horizontalY);
}

interface DijkstraResult {
  dist: number[];
  previous: number[];
}

function runDijkstra(
  state: GameState,
  location: GridLocation,
  from: Position,
  maxCostFt: number,
  moverId: string,
): DijkstraResult {
  const { layer } = location;
  const cellCount = layer.width * layer.height;
  const start = from.y * layer.width + from.x;
  const dist = new Array<number>(cellCount).fill(Number.POSITIVE_INFINITY);
  const turns = new Array<number>(cellCount).fill(Number.POSITIVE_INFINITY);
  const lastDir = new Array<string>(cellCount).fill('');
  const previous = new Array<number>(cellCount).fill(-1);
  const visited = new Array<boolean>(cellCount).fill(false);

  if (start < 0 || start >= cellCount) {
    return { dist, previous };
  }
  dist[start] = 0;
  turns[start] = 0;

  for (;;) {
    let best = -1;
    let bestCost = Number.POSITIVE_INFINITY;
    let bestTurns = Number.POSITIVE_INFINITY;
    for (let i = 0; i < cellCount; i += 1) {
      if (visited[i]) {
        continue;
      }
      const cost = dist[i] ?? Number.POSITIVE_INFINITY;
      const turnCount = turns[i] ?? Number.POSITIVE_INFINITY;
      if (cost < bestCost || (cost === bestCost && turnCount < bestTurns)) {
        best = i;
        bestCost = cost;
        bestTurns = turnCount;
      }
    }
    if (best === -1 || !Number.isFinite(bestCost)) {
      break;
    }
    visited[best] = true;
    const current: Position = {
      x: best % layer.width,
      y: Math.floor(best / layer.width),
    };

    for (const direction of DIRECTIONS) {
      const next = { x: current.x + direction.dx, y: current.y + direction.dy };
      if (!canStep(state, location, current, next, moverId)) {
        continue;
      }
      const tile = groundTileAt(location, next);
      const stepCost = tile?.costFt ?? location.map.tileFt;
      const cost = bestCost + stepCost;
      if (cost > maxCostFt) {
        continue;
      }
      const nextIndex = next.y * layer.width + next.x;
      const stepKey = `${direction.dx},${direction.dy}`;
      const currentDir = lastDir[best] ?? '';
      const nextTurns =
        bestTurns + (currentDir !== '' && currentDir !== stepKey ? 1 : 0);
      const existingCost = dist[nextIndex] ?? Number.POSITIVE_INFINITY;
      const existingTurns = turns[nextIndex] ?? Number.POSITIVE_INFINITY;
      if (cost < existingCost || (cost === existingCost && nextTurns < existingTurns)) {
        dist[nextIndex] = cost;
        turns[nextIndex] = nextTurns;
        lastDir[nextIndex] = stepKey;
        previous[nextIndex] = best;
      }
    }
  }
  return { dist, previous };
}

/** 最短路径；移动力不足、目标不可达或地图不可用时返回 null。路径不含起点、含终点。 */
export function findPath(
  state: GameState,
  from: Position,
  to: Position,
  maxCostFt: number,
  moverId: string,
  maps: MapRegistry,
): PathResult | null {
  const location = locateGrid(state, maps);
  if (!location || !inBounds(location.layer, from) || !inBounds(location.layer, to)) {
    return null;
  }
  if (from.x === to.x && from.y === to.y) {
    return null;
  }
  if (!cellPassable(state, location, to, moverId)) {
    return null;
  }
  const start = from.y * location.layer.width + from.x;
  const goal = to.y * location.layer.width + to.x;
  const { dist, previous } = runDijkstra(state, location, from, maxCostFt, moverId);
  const total = dist[goal] ?? Number.POSITIVE_INFINITY;
  if (!Number.isFinite(total) || total > maxCostFt) {
    return null;
  }

  const path: Position[] = [];
  let cursor = goal;
  while (cursor !== start) {
    path.push({
      x: cursor % location.layer.width,
      y: Math.floor(cursor / location.layer.width),
    });
    cursor = previous[cursor] ?? -1;
    if (cursor < 0) {
      return null;
    }
  }
  path.reverse();
  return { path, costFt: total };
}

/** 射程内的全部地图格（按距离规则；includeOrigin 控制是否含施法者所在格）。 */
export function rangeCells(
  state: GameState,
  actor: Pick<CreatureState, 'position'>,
  rangeFt: number,
  maps: MapRegistry,
  includeOrigin = false,
): Position[] {
  const location = locateGrid(state, maps);
  if (!location) {
    return [];
  }
  const { layer } = location;
  const cells: Position[] = [];
  for (let y = 0; y < layer.height; y += 1) {
    for (let x = 0; x < layer.width; x += 1) {
      const sameCell = actor.position.x === x && actor.position.y === y;
      if (sameCell && !includeOrigin) {
        continue;
      }
      if (withinRangeFt(actor.position, { x, y }, rangeFt, location.map.tileFt)) {
        cells.push({ x, y });
      }
    }
  }
  return cells;
}

/** 当前移动力内所有可到达的空格（不含自身所在格），按格序返回。 */
export function reachableCells(
  state: GameState,
  unit: CreatureState,
  maps: MapRegistry,
): Position[] {
  const location = locateGrid(state, maps);
  if (!location) {
    return [];
  }
  const { layer } = location;
  const { dist } = runDijkstra(
    state,
    location,
    unit.position,
    unit.economy.movementFt,
    unit.id,
  );
  const cells: Position[] = [];
  for (let i = 0; i < layer.width * layer.height; i += 1) {
    const cost = dist[i] ?? Number.POSITIVE_INFINITY;
    if (Number.isFinite(cost) && cost > 0 && cost <= unit.economy.movementFt) {
      cells.push({ x: i % layer.width, y: Math.floor(i / layer.width) });
    }
  }
  return cells;
}
