import type {
  GameState,
  Position,
  UnitState,
} from '../../../shared/state.ts';
import type { SpellDefinition, SpellPropagationMode } from '../../../shared/spell.ts';
import {
  placementOf,
  type CompiledLayer,
  type MapRegistry,
  type PlacementEdge,
} from '../../core/map/contract.ts';
import {
  locateGrid,
  rangeCells as gridRangeCells,
  rangeCellsForFt,
  withinRangeFt,
  type GridLocation,
} from './grid.ts';

/**
 * 施法距离/传播限制（纯函数）：
 * - simultaneous：仅按 Chebyshev 射程检查（缺省，不检查墙）；
 * - ray：施法者到目标/释放点中心连线；被高度达标的墙/阻挡地形阻拦；
 * - path：从施法者按 8 向寻路，每步固定消耗地图 tileFt（忽略困难地形加成），
 *   墙/不可通行格/关闭门阻挡；所有路径消耗 ≤ 射程的格均可到达。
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

function inBounds(layer: CompiledLayer, position: Position): boolean {
  return (
    position.x >= 0 &&
    position.y >= 0 &&
    position.x < layer.width &&
    position.y < layer.height
  );
}

function heightIgnored(heightFt: number | null, rule: PropagationRule): boolean {
  return heightFt !== null && heightFt < rule.ignoreWallsBelowFt;
}

function wallAt(
  location: GridLocation,
  axis: 'horizontal' | 'vertical',
  x: number,
  y: number,
) {
  const { map, layer } = location;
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
  location: GridLocation,
  axis: 'horizontal' | 'vertical',
  x: number,
  y: number,
  rule: PropagationRule,
  purpose: 'ray' | 'path',
): boolean {
  const wall = wallAt(location, axis, x, y);
  if (!wall) {
    return true;
  }
  const blocks = purpose === 'ray' ? wall.blocksSight : wall.blocksMovement;
  if (!blocks) {
    return false;
  }
  return !heightIgnored(wall.heightFt, rule);
}

function groundTileAt(location: GridLocation, position: Position) {
  const { map, layer } = location;
  const index = layer.ground[position.y * layer.width + position.x] ?? 0;
  return map.groundTiles[index];
}

function cellBlocksRay(
  state: GameState,
  location: GridLocation,
  position: Position,
  rule: PropagationRule,
): boolean {
  if (!inBounds(location.layer, position)) {
    return true;
  }
  if (edgeClosedObjectBlocks(state, location, null, position)) {
    return true;
  }
  const tile = groundTileAt(location, position);
  if (!tile) {
    return true;
  }
  if (!tile.blocksSight) {
    return false;
  }
  return !heightIgnored(tile.heightFt, rule);
}

function cellBlocksPath(
  state: GameState,
  location: GridLocation,
  position: Position,
): boolean {
  if (!inBounds(location.layer, position)) {
    return true;
  }
  const tile = groundTileAt(location, position);
  if (!tile || !tile.walkable) {
    return true;
  }
  return cellObjectBlocks(state, location.layer, position);
}

function sameEdge(a: PlacementEdge, b: PlacementEdge): boolean {
  return a.axis === b.axis && a.x === b.x && a.y === b.y;
}

function edgeClosedObjectBlocks(
  state: GameState,
  location: GridLocation,
  edge: PlacementEdge | null,
  cell?: Position,
): boolean {
  return state.map.objects.some((object) => {
    if (object.status !== 'active' || object.z !== location.layer.z) {
      return false;
    }
    if (object.open === true) {
      return false;
    }
    if (edge !== null) {
      if (object.edge === null) {
        return false;
      }
      const placement = placementOf(location.layer, object.id);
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
    return placementOf(location.layer, object.id)?.occupiesCell === true;
  });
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

function edgeBlockedForRay(
  state: GameState,
  location: GridLocation,
  axis: 'horizontal' | 'vertical',
  x: number,
  y: number,
  rule: PropagationRule,
): boolean {
  if (edgeWallBlocks(location, axis, x, y, rule, 'ray')) {
    return true;
  }
  return edgeClosedObjectBlocks(state, location, { axis, x, y });
}

function edgeBlockedForPath(
  state: GameState,
  location: GridLocation,
  axis: 'horizontal' | 'vertical',
  x: number,
  y: number,
  rule: PropagationRule,
): boolean {
  if (edgeWallBlocks(location, axis, x, y, rule, 'path')) {
    return true;
  }
  return edgeClosedObjectBlocks(state, location, { axis, x, y });
}

/** 两格中心连线的超覆盖射线：依次检查穿过的墙边与进入的格地形。 */
export function hasLineOfEffect(
  state: GameState,
  location: GridLocation,
  from: Position,
  to: Position,
  rule: PropagationRule,
): boolean {
  if (from.x === to.x && from.y === to.y) {
    return true;
  }
  if (!inBounds(location.layer, from) || !inBounds(location.layer, to)) {
    return false;
  }
  if (cellBlocksRay(state, location, from, rule)) {
    return false;
  }
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const stepX = Math.sign(dx);
  const stepY = Math.sign(dy);
  let cx = from.x;
  let cy = from.y;
  const startX = from.x + 0.5;
  const startY = from.y + 0.5;
  let boundaryX = stepX > 0 ? cx + 1 : cx;
  let boundaryY = stepY > 0 ? cy + 1 : cy;
  const tDeltaX = dx !== 0 ? 1 / Math.abs(dx) : Number.POSITIVE_INFINITY;
  const tDeltaY = dy !== 0 ? 1 / Math.abs(dy) : Number.POSITIVE_INFINITY;
  let tMaxX = dx !== 0 ? (boundaryX - startX) / dx : Number.POSITIVE_INFINITY;
  let tMaxY = dy !== 0 ? (boundaryY - startY) / dy : Number.POSITIVE_INFINITY;
  const EPS = 1e-9;
  let guard = (Math.abs(dx) + Math.abs(dy) + 4) * 4;

  while ((cx !== to.x || cy !== to.y) && guard > 0) {
    guard -= 1;
    if (dx === 0) {
      if (edgeBlockedForRay(state, location, 'horizontal', cx, boundaryY, rule)) {
        return false;
      }
      cy += stepY;
      if (cellBlocksRay(state, location, { x: cx, y: cy }, rule)) {
        return false;
      }
      boundaryY += stepY;
      tMaxY += tDeltaY;
      continue;
    }
    if (dy === 0) {
      if (edgeBlockedForRay(state, location, 'vertical', boundaryX, cy, rule)) {
        return false;
      }
      cx += stepX;
      if (cellBlocksRay(state, location, { x: cx, y: cy }, rule)) {
        return false;
      }
      boundaryX += stepX;
      tMaxX += tDeltaX;
      continue;
    }
    if (tMaxX < tMaxY - EPS) {
      if (edgeBlockedForRay(state, location, 'vertical', boundaryX, cy, rule)) {
        return false;
      }
      cx += stepX;
      if (cellBlocksRay(state, location, { x: cx, y: cy }, rule)) {
        return false;
      }
      boundaryX += stepX;
      tMaxX += tDeltaX;
    } else if (tMaxY < tMaxX - EPS) {
      if (edgeBlockedForRay(state, location, 'horizontal', cx, boundaryY, rule)) {
        return false;
      }
      cy += stepY;
      if (cellBlocksRay(state, location, { x: cx, y: cy }, rule)) {
        return false;
      }
      boundaryY += stepY;
      tMaxY += tDeltaY;
    } else {
      if (
        edgeBlockedForRay(state, location, 'vertical', boundaryX, cy, rule) ||
        edgeBlockedForRay(state, location, 'horizontal', cx, boundaryY, rule)
      ) {
        return false;
      }
      cx += stepX;
      cy += stepY;
      if (cellBlocksRay(state, location, { x: cx, y: cy }, rule)) {
        return false;
      }
      boundaryX += stepX;
      boundaryY += stepY;
      tMaxX += tDeltaX;
      tMaxY += tDeltaY;
    }
  }
  return cx === to.x && cy === to.y;
}

function canPathStep(
  state: GameState,
  location: GridLocation,
  from: Position,
  to: Position,
  rule: PropagationRule,
): boolean {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.abs(dx) > 1 || Math.abs(dy) > 1 || (dx === 0 && dy === 0)) {
    return false;
  }
  if (cellBlocksPath(state, location, to)) {
    return false;
  }
  if (dx !== 0 && dy !== 0) {
    if (location.map.diagonalCorners === 'allowed') {
      return true;
    }
    const sideX = { x: from.x + dx, y: from.y };
    const sideY = { x: from.x, y: from.y + dy };
    if (
      cellBlocksPath(state, location, sideX) ||
      cellBlocksPath(state, location, sideY)
    ) {
      return false;
    }
    const verticalX = dx > 0 ? from.x + 1 : from.x;
    const horizontalY = dy > 0 ? from.y + 1 : from.y;
    if (
      edgeBlockedForPath(state, location, 'vertical', verticalX, from.y, rule) ||
      edgeBlockedForPath(state, location, 'vertical', verticalX, to.y, rule) ||
      edgeBlockedForPath(state, location, 'horizontal', from.x, horizontalY, rule) ||
      edgeBlockedForPath(state, location, 'horizontal', to.x, horizontalY, rule)
    ) {
      return false;
    }
    return true;
  }
  if (dx !== 0) {
    const verticalX = dx > 0 ? from.x + 1 : from.x;
    return !edgeBlockedForPath(state, location, 'vertical', verticalX, from.y, rule);
  }
  const horizontalY = dy > 0 ? from.y + 1 : from.y;
  return !edgeBlockedForPath(state, location, 'horizontal', from.x, horizontalY, rule);
}

function pathDistances(
  state: GameState,
  location: GridLocation,
  from: Position,
  rule: PropagationRule,
  maxSteps: number,
): number[] {
  const { layer } = location;
  const cellCount = layer.width * layer.height;
  const dist = new Array<number>(cellCount).fill(-1);
  if (!inBounds(layer, from)) {
    return dist;
  }
  const start = from.y * layer.width + from.x;
  dist[start] = 0;
  const queue: number[] = [start];
  let head = 0;
  while (head < queue.length) {
    const currentIndex = queue[head] ?? 0;
    head += 1;
    const currentDist = dist[currentIndex] ?? 0;
    if (currentDist >= maxSteps) {
      continue;
    }
    const current: Position = {
      x: currentIndex % layer.width,
      y: Math.floor(currentIndex / layer.width),
    };
    for (const direction of DIRECTIONS) {
      const next = { x: current.x + direction.dx, y: current.y + direction.dy };
      if (!canPathStep(state, location, current, next, rule)) {
        continue;
      }
      const nextIndex = next.y * layer.width + next.x;
      if ((dist[nextIndex] ?? -1) >= 0) {
        continue;
      }
      dist[nextIndex] = currentDist + 1;
      queue.push(nextIndex);
    }
  }
  return dist;
}

/**
 * 校验施法者到目标/释放点是否满足传播规则；返回 null 表示合法，否则返回拒绝原因。
 */
export function propagationRangeFailure(
  state: GameState,
  caster: Pick<UnitState, 'position'>,
  target: Position,
  rangeFt: number,
  rule: PropagationRule,
  maps: MapRegistry,
): string | null {
  const location = locateGrid(state, maps);
  if (!location) {
    return 'MAP_UNAVAILABLE';
  }
  const tileFt = location.map.tileFt;
  if (rule.mode === 'path') {
    const maxSteps = rangeCellsForFt(rangeFt, tileFt);
    const dist = pathDistances(state, location, caster.position, rule, maxSteps);
    if (!inBounds(location.layer, target)) {
      return 'OUT_OF_RANGE';
    }
    const steps = dist[target.y * location.layer.width + target.x] ?? -1;
    return steps >= 0 && steps <= maxSteps ? null : 'OUT_OF_RANGE';
  }
  if (!withinRangeFt(caster.position, target, rangeFt, tileFt)) {
    return 'OUT_OF_RANGE';
  }
  if (rule.mode === 'ray') {
    return hasLineOfEffect(state, location, caster.position, target, rule)
      ? null
      : 'LINE_OF_EFFECT_BLOCKED';
  }
  return null;
}

/** 按传播规则投影射程内可选格（路径可达 / 射线无遮挡 / 仅距离）。 */
export function spellRangeCells(
  state: GameState,
  caster: Pick<UnitState, 'position'>,
  rangeFt: number,
  rule: PropagationRule,
  maps: MapRegistry,
  includeOrigin = false,
): Position[] {
  if (rule.mode === 'simultaneous') {
    return gridRangeCells(state, { position: caster.position }, rangeFt, maps, includeOrigin);
  }
  const location = locateGrid(state, maps);
  if (!location) {
    return [];
  }
  const { layer } = location;
  const tileFt = location.map.tileFt;
  const maxSteps = rangeCellsForFt(rangeFt, tileFt);
  const cells: Position[] = [];
  if (rule.mode === 'path') {
    const dist = pathDistances(state, location, caster.position, rule, maxSteps);
    for (let y = 0; y < layer.height; y += 1) {
      for (let x = 0; x < layer.width; x += 1) {
        const steps = dist[y * layer.width + x] ?? -1;
        if (steps < 0 || steps > maxSteps) {
          continue;
        }
        if (!includeOrigin && steps === 0) {
          continue;
        }
        cells.push({ x, y });
      }
    }
    return cells;
  }
  for (let y = 0; y < layer.height; y += 1) {
    for (let x = 0; x < layer.width; x += 1) {
      const position = { x, y };
      if (!inBounds(layer, position)) {
        continue;
      }
      const sameCell = caster.position.x === x && caster.position.y === y;
      if (sameCell && !includeOrigin) {
        continue;
      }
      const steps = Math.max(
        Math.abs(caster.position.x - x),
        Math.abs(caster.position.y - y),
      );
      if (steps > maxSteps) {
        continue;
      }
      if (hasLineOfEffect(state, location, caster.position, position, rule)) {
        cells.push({ x, y });
      }
    }
  }
  return cells;
}
