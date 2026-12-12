import type { CreatureState, GameState, Position, UnitState } from '../../shared/state.ts';

export const GRID_WIDTH = 12;
export const GRID_HEIGHT = 12;
export const FEET_PER_SQUARE = 5;

/** 8 向邻居，顺序固定，保证寻路结果可复现。 */
const DIRECTIONS: readonly Position[] = [
  { x: 0, y: -1 },
  { x: 1, y: -1 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
  { x: -1, y: 1 },
  { x: -1, y: 0 },
  { x: -1, y: -1 },
];

const CELL_COUNT = GRID_WIDTH * GRID_HEIGHT;

export interface PathResult {
  path: Position[];
  costFt: number;
}

export function isInside(position: Position): boolean {
  return (
    position.x >= 0 &&
    position.y >= 0 &&
    position.x < GRID_WIDTH &&
    position.y < GRID_HEIGHT
  );
}

/** 2024 规则：对角线每格 5 尺，因此距离取 Chebyshev 度量。 */
export function distanceFt(a: Position, b: Position): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) * FEET_PER_SQUARE;
}

export function findUnit(state: GameState, unitId: string): UnitState | undefined {
  return state.units.find((unit) => unit.id === unitId);
}

export function isOccupied(state: GameState, position: Position, exceptUnitId?: string): boolean {
  return state.units.some(
    (unit) =>
      unit.status === 'active' &&
      unit.id !== exceptUnitId &&
      unit.position.x === position.x &&
      unit.position.y === position.y,
  );
}

function indexOf(position: Position): number {
  return position.y * GRID_WIDTH + position.x;
}

function positionOf(index: number): Position {
  return { x: index % GRID_WIDTH, y: Math.floor(index / GRID_WIDTH) };
}

interface DijkstraResult {
  dist: number[];
  previous: number[];
}

/**
 * 从 from 出发的 Dijkstra。占位阻挡：除移动者外所有存活单位。
 * 邻接顺序固定，距离相同时取索引更小者，结果可复现。
 */
function runDijkstra(
  state: GameState,
  from: Position,
  maxCostFt: number,
  moverId: string,
): DijkstraResult {
  const start = indexOf(from);
  const dist = new Array<number>(CELL_COUNT).fill(Number.POSITIVE_INFINITY);
  const previous = new Array<number>(CELL_COUNT).fill(-1);
  const visited = new Array<boolean>(CELL_COUNT).fill(false);
  const blocked = new Array<boolean>(CELL_COUNT).fill(false);

  for (const unit of state.units) {
    if (unit.status === 'active' && unit.id !== moverId) {
      blocked[indexOf(unit.position)] = true;
    }
  }

  dist[start] = 0;

  for (;;) {
    let best = -1;
    let bestCost = Number.POSITIVE_INFINITY;

    for (let i = 0; i < CELL_COUNT; i += 1) {
      if (!visited[i] && (dist[i] ?? Number.POSITIVE_INFINITY) < bestCost) {
        best = i;
        bestCost = dist[i] ?? Number.POSITIVE_INFINITY;
      }
    }

    if (best === -1 || !Number.isFinite(bestCost)) {
      break;
    }

    visited[best] = true;
    const current = positionOf(best);

    for (const direction of DIRECTIONS) {
      const next = { x: current.x + direction.x, y: current.y + direction.y };
      if (!isInside(next)) {
        continue;
      }

      const nextIndex = indexOf(next);
      if (blocked[nextIndex]) {
        continue;
      }

      const cost = bestCost + FEET_PER_SQUARE;
      if (cost > maxCostFt) {
        continue;
      }

      if (cost < (dist[nextIndex] ?? Number.POSITIVE_INFINITY)) {
        dist[nextIndex] = cost;
        previous[nextIndex] = best;
      }
    }
  }

  return { dist, previous };
}

/** 最短路径；移动力不足或目标不可达时返回 null。路径不含起点、含终点。 */
export function findPath(
  state: GameState,
  from: Position,
  to: Position,
  maxCostFt: number,
  moverId: string,
): PathResult | null {
  if (!isInside(from) || !isInside(to)) {
    return null;
  }

  const start = indexOf(from);
  const goal = indexOf(to);
  const { dist, previous } = runDijkstra(state, from, maxCostFt, moverId);

  const total = dist[goal] ?? Number.POSITIVE_INFINITY;
  if (!Number.isFinite(total) || total > maxCostFt) {
    return null;
  }

  const path: Position[] = [];
  let cursor = goal;
  while (cursor !== start) {
    path.push(positionOf(cursor));
    cursor = previous[cursor] ?? -1;
    if (cursor < 0) {
      return null;
    }
  }
  path.reverse();

  return { path, costFt: total };
}

/** 当前移动力内所有可到达的空格（不含自身所在格），按索引顺序返回。 */
export function reachableCells(state: GameState, unit: CreatureState): Position[] {
  const { dist } = runDijkstra(state, unit.position, unit.economy.movementFt, unit.id);
  const cells: Position[] = [];

  for (let i = 0; i < CELL_COUNT; i += 1) {
    const cost = dist[i] ?? Number.POSITIVE_INFINITY;
    if (Number.isFinite(cost) && cost > 0 && cost <= unit.economy.movementFt) {
      cells.push(positionOf(i));
    }
  }

  return cells;
}
