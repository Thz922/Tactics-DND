import type { AreaEffectDefinition, AreaEffectState } from '../../../../shared/area-effect.ts';
import type { Cell, Position } from '../../../../shared/area.ts';
import type { MapObjectState } from '../../../../shared/object.ts';
import type { JsonValue } from '../../../../shared/probe.ts';
import type { CreatureState, GameState } from '../../../../shared/state.ts';
import { isCreature } from '../../../../shared/state.ts';
import type { CompiledMap, CompiledPlacement } from '../../../core/map/contract.ts';

export function areaCellKey(cell: { x: number; y: number; z?: number }): string {
  return `${cell.z ?? 1},${cell.y},${cell.x}`;
}

export function sortCells(cells: readonly Position[]): Position[] {
  return [...cells].sort(
    (a, b) => (a.z ?? 1) - (b.z ?? 1) || a.y - b.y || a.x - b.x,
  );
}

/** 校验并规范化 ValueExpr 解析出的 cells 数组；非法返回 null。 */
export function normalizeAreaCells(raw: unknown, maxCells = 4096): Position[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > maxCells * 4) {
    return null;
  }
  const seen = new Set<string>();
  const cells: Position[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      return null;
    }
    const record = item as Record<string, unknown>;
    const x = record.x;
    const y = record.y;
    const z = record.z ?? 1;
    if (
      typeof x !== 'number' ||
      typeof y !== 'number' ||
      typeof z !== 'number' ||
      !Number.isInteger(x) ||
      !Number.isInteger(y) ||
      !Number.isInteger(z) ||
      x < 0 ||
      y < 0 ||
      z < 1
    ) {
      return null;
    }
    const key = `${z},${y},${x}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    cells.push({ x, y, z });
  }
  if (cells.length === 0 || cells.length > maxCells) {
    return null;
  }
  return sortCells(cells);
}

export function areaContainsCell(area: AreaEffectState, cell: Cell): boolean {
  const z = cell.z ?? 1;
  return area.cells.some((entry) => entry.x === cell.x && entry.y === cell.y && (entry.z ?? 1) === z);
}

export function unitInArea(area: AreaEffectState, unit: { position: Position }): boolean {
  return areaContainsCell(area, {
    x: unit.position.x,
    y: unit.position.y,
    z: unit.position.z ?? 1,
  });
}

export function objectCell(object: MapObjectState): Position {
  return { x: object.x, y: object.y, z: object.z };
}

export function objectInArea(area: AreaEffectState, object: MapObjectState): boolean {
  return areaContainsCell(area, objectCell(object));
}

export function activeUnitsInArea(
  state: GameState,
  area: AreaEffectState,
): CreatureState[] {
  return state.units.filter(
    (unit): unit is CreatureState =>
      isCreature(unit) && unit.status === 'active' && unitInArea(area, unit),
  );
}

export function activeObjectsInArea(
  state: GameState,
  area: AreaEffectState,
): MapObjectState[] {
  return state.map.objects
    .filter((object) => object.status === 'active' && objectInArea(area, object))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function placementForObject(
  map: CompiledMap | undefined,
  objectId: string,
): CompiledPlacement | undefined {
  if (!map) {
    return undefined;
  }
  for (const layer of map.layers) {
    const found = layer.placements.find((placement) => placement.id === objectId);
    if (found) {
      return found;
    }
  }
  return undefined;
}

export function areaContextValue(
  state: GameState,
  area: AreaEffectState,
  definition: AreaEffectDefinition | undefined,
): JsonValue {
  const units = activeUnitsInArea(state, area).map((unit) => unit.id);
  const objects = activeObjectsInArea(state, area).map((object) => object.id);
  return {
    id: area.id,
    areaId: area.areaId,
    name: definition?.name ?? area.areaId,
    sourceId: area.sourceId,
    origin: { ...area.origin },
    cells: area.cells.map((cell) => ({ ...cell })),
    units,
    objects,
    tags: [...area.tags],
    remaining: area.duration.remaining,
    duration: { ...area.duration },
  };
}
