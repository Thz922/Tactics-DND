import type {
  CreatureState,
  GameState,
  MovedPortalTraversal,
  Position,
  UnitState,
} from '../../../shared/state.ts';
import {
  layerOf,
  placementOf,
  type CompiledLayer,
  type CompiledMap,
  type CompiledPortal,
  type MapRegistry,
  type PlacementEdge,
} from '../../core/map/contract.ts';

export const FEET_PER_SQUARE = 5;

export interface GridLocation {
  map: CompiledMap;
}

export interface PathResult {
  path: Position[];
  costFt: number;
  portals: MovedPortalTraversal[];
}

/** 统一读取 z（兼容旧测试/旧数据中缺省 z）。 */
export function zOf(position: { z?: number }): number {
  return position.z ?? 1;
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

/** 2024 水平平面距离：Chebyshev；忽略 z（用于单层平面步进/传统距离）。 */
export function distanceFt(a: Position, b: Position, tileFt = FEET_PER_SQUARE): number {
  const step = tileFt > 0 ? tileFt : FEET_PER_SQUARE;
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) * step;
}

/** 射程在给定格宽下覆盖的格数：正射程向上取整。 */
export function rangeCellsForFt(rangeFt: number, tileFt = FEET_PER_SQUARE): number {
  if (rangeFt <= 0) {
    return 0;
  }
  const step = tileFt > 0 ? tileFt : FEET_PER_SQUARE;
  return Math.ceil(rangeFt / step);
}

export function layerForZ(map: CompiledMap, z: number): CompiledLayer | undefined {
  return layerOf(map, z);
}

export function layerElevationFt(map: CompiledMap, z: number): number {
  return layerOf(map, z)?.elevationFt ?? 0;
}

export function chebyshev3DFt(
  a: Position,
  b: Position,
  tileFt: number,
  map?: CompiledMap,
): number {
  const step = tileFt > 0 ? tileFt : FEET_PER_SQUARE;
  const horizontal = Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) * step;
  const vertical = map
    ? Math.abs(layerElevationFt(map, zOf(a)) - layerElevationFt(map, zOf(b)))
    : 0;
  return Math.max(horizontal, vertical);
}

export function euclidean3DFt(
  a: Position,
  b: Position,
  tileFt: number,
  map?: CompiledMap,
): number {
  const step = tileFt > 0 ? tileFt : FEET_PER_SQUARE;
  const dx = (a.x - b.x) * step;
  const dy = (a.y - b.y) * step;
  const dz = map ? layerElevationFt(map, zOf(b)) - layerElevationFt(map, zOf(a)) : 0;
  return Math.hypot(dx, dy, dz);
}

/** 普通射程（攻击/单体法术/目标）：3D Chebyshev 格步；保留原射程向上取整到整格规则。 */
export function withinRangeFt(
  a: Position,
  b: Position,
  rangeFt: number,
  tileFt = FEET_PER_SQUARE,
  map?: CompiledMap,
): boolean {
  const step = tileFt > 0 ? tileFt : FEET_PER_SQUARE;
  const allowedSteps = rangeCellsForFt(rangeFt, step);
  const horizontalSteps = Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
  const verticalSteps = map
    ? Math.abs(layerElevationFt(map, zOf(a)) - layerElevationFt(map, zOf(b))) / step
    : 0;
  return Math.max(horizontalSteps, verticalSteps) <= allowedSteps + 1e-9;
}

/** 当前地图格宽；无地图时回退 5ft。 */
export function mapTileFt(state: GameState, maps: MapRegistry): number {
  const location = locateGrid(state, maps);
  return location ? location.map.tileFt : FEET_PER_SQUARE;
}

export function findUnit(state: GameState, unitId: string): UnitState | undefined {
  return state.units.find((unit) => unit.id === unitId);
}

/** 从 GameState.map 解析当前地图；id/version 不匹配返回 null。 */
export function locateGrid(state: GameState, maps: MapRegistry): GridLocation | null {
  const map = maps.get(state.map.id);
  if (!map || map.definition.version !== state.map.version) {
    return null;
  }
  return { map };
}

function layerInBounds(layer: CompiledLayer, position: Position): boolean {
  return (
    position.x >= 0 &&
    position.y >= 0 &&
    position.x < layer.width &&
    position.y < layer.height
  );
}

function inBounds(map: CompiledMap, position: Position): boolean {
  const layer = layerOf(map, zOf(position));
  return layer !== undefined && layerInBounds(layer, position);
}

function sameEdge(a: PlacementEdge, b: PlacementEdge): boolean {
  return a.axis === b.axis && a.x === b.x && a.y === b.y;
}

function groundTileAt(map: CompiledMap, layer: CompiledLayer, position: Position) {
  const index = layer.ground[position.y * layer.width + position.x] ?? 0;
  return map.groundTiles[index];
}

function wallBlocksMovement(
  map: CompiledMap,
  layer: CompiledLayer,
  axis: 'horizontal' | 'vertical',
  x: number,
  y: number,
): boolean {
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
  map: CompiledMap,
  layer: CompiledLayer,
  axis: 'horizontal' | 'vertical',
  x: number,
  y: number,
): boolean {
  if (wallBlocksMovement(map, layer, axis, x, y)) {
    return true;
  }
  return closedEdgeObjectBlocks(state, layer, { axis, x, y });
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
  const z = zOf(position);
  return state.units.some(
    (unit) =>
      unit.status === 'active' &&
      unit.id !== exceptUnitId &&
      unit.position.x === position.x &&
      unit.position.y === position.y &&
      zOf(unit.position) === z,
  );
}

/** 不含边墙/物件阻挡的地面可通行性 + 占位。 */
function cellPassable(
  state: GameState,
  map: CompiledMap,
  layer: CompiledLayer,
  position: Position,
  exceptUnitId?: string,
): boolean {
  if (zOf(position) !== layer.z || !layerInBounds(layer, position)) {
    return false;
  }
  const tile = groundTileAt(map, layer, position);
  if (!tile || !tile.walkable) {
    return false;
  }
  if (cellObjectBlocks(state, layer, position)) {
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
  return location !== null && inBounds(location.map, position);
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
  const layer = layerOf(location.map, zOf(position));
  if (!layer) {
    return true;
  }
  return (
    unitOccupies(state, position, exceptUnitId) ||
    cellObjectBlocks(state, layer, position)
  );
}

function canStep(
  state: GameState,
  map: CompiledMap,
  layer: CompiledLayer,
  from: Position,
  to: Position,
  moverId: string,
): boolean {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.abs(dx) > 1 || Math.abs(dy) > 1 || (dx === 0 && dy === 0)) {
    return false;
  }
  if (!cellPassable(state, map, layer, to, moverId)) {
    return false;
  }
  if (dx !== 0 && dy !== 0) {
    if (map.diagonalCorners === 'allowed') {
      return true;
    }
    const sideX = { x: from.x + dx, y: from.y, z: layer.z };
    const sideY = { x: from.x, y: from.y + dy, z: layer.z };
    if (
      !cellPassable(state, map, layer, sideX, moverId) ||
      !cellPassable(state, map, layer, sideY, moverId)
    ) {
      return false;
    }
    const verticalX = dx > 0 ? from.x + 1 : from.x;
    const horizontalY = dy > 0 ? from.y + 1 : from.y;
    if (
      edgeBlocked(state, map, layer, 'vertical', verticalX, from.y) ||
      edgeBlocked(state, map, layer, 'vertical', verticalX, to.y) ||
      edgeBlocked(state, map, layer, 'horizontal', from.x, horizontalY) ||
      edgeBlocked(state, map, layer, 'horizontal', to.x, horizontalY)
    ) {
      return false;
    }
    return true;
  }
  if (dx !== 0) {
    const verticalX = dx > 0 ? from.x + 1 : from.x;
    return !edgeBlocked(state, map, layer, 'vertical', verticalX, from.y);
  }
  const horizontalY = dy > 0 ? from.y + 1 : from.y;
  return !edgeBlocked(state, map, layer, 'horizontal', from.x, horizontalY);
}

interface HeapItem {
  index: number;
  cost: number;
  turns: number;
}

class MinHeap {
  private readonly items: HeapItem[] = [];

  get size(): number {
    return this.items.length;
  }

  push(item: HeapItem): void {
    this.items.push(item);
    let i = this.items.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.less(this.items[i]!, this.items[p]!)) {
        break;
      }
      [this.items[i], this.items[p]] = [this.items[p]!, this.items[i]!];
      i = p;
    }
  }

  pop(): HeapItem | undefined {
    const first = this.items[0];
    const last = this.items.pop();
    if (this.items.length > 0 && last) {
      this.items[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let best = i;
        if (l < this.items.length && this.less(this.items[l]!, this.items[best]!)) {
          best = l;
        }
        if (r < this.items.length && this.less(this.items[r]!, this.items[best]!)) {
          best = r;
        }
        if (best === i) {
          break;
        }
        [this.items[i], this.items[best]] = [this.items[best]!, this.items[i]!];
        i = best;
      }
    }
    return first;
  }

  private less(a: HeapItem, b: HeapItem): boolean {
    return (
      a.cost < b.cost ||
      (a.cost === b.cost &&
        (a.turns < b.turns || (a.turns === b.turns && a.index < b.index)))
    );
  }
}

interface NodeSpace {
  layers: CompiledLayer[];
  layerIndex: Map<number, number>;
  nodes: Array<{ z: number; x: number; y: number }>;
  indexOf: Map<string, number>;
  portalsByNode: Map<number, CompiledPortal[]>;
}

function buildNodeSpace(map: CompiledMap): NodeSpace {
  const layers = [...map.layers].sort((a, b) => a.z - b.z);
  const layerIndex = new Map<number, number>();
  const nodes: Array<{ z: number; x: number; y: number }> = [];
  const indexOf = new Map<string, number>();
  layers.forEach((layer, li) => {
    layerIndex.set(layer.z, li);
    for (let y = 0; y < layer.height; y += 1) {
      for (let x = 0; x < layer.width; x += 1) {
        const index = nodes.length;
        nodes.push({ z: layer.z, x, y });
        indexOf.set(`${layer.z},${x},${y}`, index);
      }
    }
  });
  const portalsByNode = new Map<number, CompiledPortal[]>();
  for (const portal of map.portals) {
    const fromIndex = indexOf.get(`${portal.from.z},${portal.from.x},${portal.from.y}`);
    if (fromIndex === undefined) {
      continue;
    }
    const list = portalsByNode.get(fromIndex) ?? [];
    list.push(portal);
    portalsByNode.set(fromIndex, list);
  }
  return { layers, layerIndex, nodes, indexOf, portalsByNode };
}

interface DijkstraResult {
  space: NodeSpace;
  dist: number[];
  turns: number[];
  previous: number[];
  previousPortal: Array<string | null>;
  startIndex: number;
}

function runDijkstra(
  state: GameState,
  map: CompiledMap,
  from: Position,
  maxCostFt: number,
  moverId: string,
): DijkstraResult {
  const space = buildNodeSpace(map);
  const count = space.nodes.length;
  const dist = new Array<number>(count).fill(Number.POSITIVE_INFINITY);
  const turns = new Array<number>(count).fill(Number.POSITIVE_INFINITY);
  const previous = new Array<number>(count).fill(-1);
  const previousPortal: Array<string | null> = new Array<string | null>(count).fill(null);
  const lastDir: string[] = new Array<string>(count).fill('');
  const startIndex = space.indexOf.get(`${zOf(from)},${from.x},${from.y}`) ?? -1;
  if (startIndex < 0) {
    return { space, dist, turns, previous, previousPortal, startIndex };
  }
  dist[startIndex] = 0;
  turns[startIndex] = 0;
  const heap = new MinHeap();
  heap.push({ index: startIndex, cost: 0, turns: 0 });
  const settled = new Array<boolean>(count).fill(false);

  while (heap.size > 0) {
    const top = heap.pop();
    if (!top) {
      break;
    }
    const currentCost = dist[top.index] ?? Number.POSITIVE_INFINITY;
    const currentTurns = turns[top.index] ?? Number.POSITIVE_INFINITY;
    if (top.cost > currentCost || (top.cost === currentCost && top.turns > currentTurns)) {
      continue;
    }
    if (settled[top.index]) {
      continue;
    }
    settled[top.index] = true;
    const node = space.nodes[top.index];
    if (!node) {
      continue;
    }
    const layerIndex = space.layerIndex.get(node.z);
    if (layerIndex === undefined) {
      continue;
    }
    const layer = space.layers[layerIndex];
    if (!layer) {
      continue;
    }

    const relax = (
      nextIndex: number,
      nextCost: number,
      nextTurns: number,
      stepKey: string,
      portalId: string | null,
    ): void => {
      if (nextCost > maxCostFt || !Number.isFinite(nextCost)) {
        return;
      }
      const oldCost = dist[nextIndex] ?? Number.POSITIVE_INFINITY;
      const oldTurns = turns[nextIndex] ?? Number.POSITIVE_INFINITY;
      if (
        nextCost < oldCost ||
        (nextCost === oldCost && nextTurns < oldTurns)
      ) {
        dist[nextIndex] = nextCost;
        turns[nextIndex] = nextTurns;
        lastDir[nextIndex] = stepKey;
        previous[nextIndex] = top.index;
        previousPortal[nextIndex] = portalId;
        heap.push({ index: nextIndex, cost: nextCost, turns: nextTurns });
      }
    };

    for (const direction of DIRECTIONS) {
      const next = {
        x: node.x + direction.dx,
        y: node.y + direction.dy,
        z: node.z,
      };
      if (!canStep(state, map, layer, { x: node.x, y: node.y, z: node.z }, next, moverId)) {
        continue;
      }
      const tile = groundTileAt(map, layer, next);
      const stepCost = tile?.costFt ?? map.tileFt;
      const nextIndex = space.indexOf.get(`${node.z},${next.x},${next.y}`);
      if (nextIndex === undefined) {
        continue;
      }
      const stepKey = `${direction.dx},${direction.dy}`;
      const currentDir = lastDir[top.index] ?? '';
      const nextTurns =
        currentTurns + (currentDir !== '' && currentDir !== stepKey ? 1 : 0);
      relax(nextIndex, top.cost + stepCost, nextTurns, stepKey, null);
    }

    for (const portal of space.portalsByNode.get(top.index) ?? []) {
      const targetLayer = layerOf(map, portal.to.z);
      if (!targetLayer) {
        continue;
      }
      if (!cellPassable(state, map, targetLayer, portal.to, moverId)) {
        continue;
      }
      const nextIndex = space.indexOf.get(`${portal.to.z},${portal.to.x},${portal.to.y}`);
      if (nextIndex === undefined || nextIndex === top.index) {
        continue;
      }
      const stepKey = `portal:${portal.id}`;
      const currentDir = lastDir[top.index] ?? '';
      const nextTurns =
        currentTurns + (currentDir !== '' && currentDir !== stepKey ? 1 : 0);
      relax(nextIndex, top.cost + portal.costFt, nextTurns, stepKey, portal.id);
    }
  }

  return { space, dist, turns, previous, previousPortal, startIndex };
}

/** 最短路径；路径不含起点、含终点；跨层传送边记录在 portals。 */
export function findPath(
  state: GameState,
  from: Position,
  to: Position,
  maxCostFt: number,
  moverId: string,
  maps: MapRegistry,
): PathResult | null {
  const location = locateGrid(state, maps);
  if (!location) {
    return null;
  }
  const map = location.map;
  const fromZ = zOf(from);
  const toZ = zOf(to);
  const fromLayer = layerOf(map, fromZ);
  const toLayer = layerOf(map, toZ);
  if (!fromLayer || !toLayer || !layerInBounds(fromLayer, from) || !layerInBounds(toLayer, to)) {
    return null;
  }
  if (from.x === to.x && from.y === to.y && fromZ === toZ) {
    return null;
  }
  if (!cellPassable(state, map, toLayer, to, moverId)) {
    return null;
  }
  const { space, dist, previous, previousPortal, startIndex } = runDijkstra(
    state,
    map,
    from,
    maxCostFt,
    moverId,
  );
  const goal = space.indexOf.get(`${toZ},${to.x},${to.y}`);
  if (goal === undefined || startIndex < 0) {
    return null;
  }
  const total = dist[goal] ?? Number.POSITIVE_INFINITY;
  if (!Number.isFinite(total) || total > maxCostFt) {
    return null;
  }

  const reversed: number[] = [];
  let cursor = goal;
  while (cursor !== startIndex) {
    reversed.push(cursor);
    cursor = previous[cursor] ?? -1;
    if (cursor < 0) {
      return null;
    }
  }
  reversed.reverse();
  const path: Position[] = [];
  const portals: MovedPortalTraversal[] = [];
  let prevPos: Position = { x: from.x, y: from.y, z: fromZ };
  for (const index of reversed) {
    const node = space.nodes[index];
    if (!node) {
      continue;
    }
    const position: Position = { x: node.x, y: node.y, z: node.z };
    const portalId = previousPortal[index];
    if (portalId) {
      portals.push({ portalId, from: prevPos, to: position });
    }
    path.push(position);
    prevPos = position;
  }
  return { path, costFt: total, portals };
}

/** 路径距离：同层按平面 Chebyshev 步距，跨层段叠加 |ΔelevationFt|。 */
export function pathDistanceFt(
  from: Position,
  path: readonly Position[],
  map: CompiledMap | undefined,
  tileFt: number,
): number {
  let total = 0;
  let previous = from;
  for (const step of path) {
    total += distanceFt(previous, step, tileFt);
    if (map && zOf(previous) !== zOf(step)) {
      total += Math.abs(
        layerElevationFt(map, zOf(step)) - layerElevationFt(map, zOf(previous)),
      );
    }
    previous = step;
  }
  return total;
}

/** 全部层上射程内格（普通射程：3D Chebyshev）。 */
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
  const { map } = location;
  const cells: Position[] = [];
  for (const layer of [...map.layers].sort((a, b) => a.z - b.z)) {
    for (let y = 0; y < layer.height; y += 1) {
      for (let x = 0; x < layer.width; x += 1) {
        const position: Position = { x, y, z: layer.z };
        const sameCell =
          actor.position.x === x &&
          actor.position.y === y &&
          zOf(actor.position) === layer.z;
        if (sameCell && !includeOrigin) {
          continue;
        }
        if (withinRangeFt(actor.position, position, rangeFt, map.tileFt, map)) {
          cells.push(position);
        }
      }
    }
  }
  return cells;
}

/** 当前移动力内所有可到达的空格（全部层，经由单向传送点参与跨层计算）。 */
export function reachableCells(
  state: GameState,
  unit: CreatureState,
  maps: MapRegistry,
): Position[] {
  const location = locateGrid(state, maps);
  if (!location) {
    return [];
  }
  const map = location.map;
  const { space, dist, startIndex } = runDijkstra(
    state,
    map,
    unit.position,
    unit.economy.movementFt,
    unit.id,
  );
  const cells: Position[] = [];
  for (let i = 0; i < space.nodes.length; i += 1) {
    if (i === startIndex) {
      continue;
    }
    const cost = dist[i] ?? Number.POSITIVE_INFINITY;
    if (Number.isFinite(cost) && cost <= unit.economy.movementFt) {
      const node = space.nodes[i];
      if (node) {
        cells.push({ x: node.x, y: node.y, z: node.z });
      }
    }
  }
  return cells;
}
