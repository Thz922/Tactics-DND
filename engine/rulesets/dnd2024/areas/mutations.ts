import type { AreaEffectState } from '../../../../shared/area-effect.ts';
import type { Position } from '../../../../shared/area.ts';
import type { RuntimeDuration } from '../../../../shared/duration.ts';
import type { MapObjectState } from '../../../../shared/object.ts';
import type { GameEvent, GameState, UnitState } from '../../../../shared/state.ts';
import { isCreature } from '../../../../shared/state.ts';
import type { AreaEffectRegistry } from '../../../core/areas/contract.ts';
import {
  layerOf,
  placementOf,
  type CompiledMap,
  type CompiledLayer,
} from '../../../core/map/contract.ts';
import {
  edgeClosedObjectBlocks,
  groundTileAt,
  wallAt,
} from '../propagation.ts';
import {
  activeObjectsInArea,
  activeUnitsInArea,
  areaCellKey,
  areaContainsCell,
  normalizeAreaCells,
  objectCell,
  placementForObject,
  sortCells,
} from './members.ts';

export const MAX_AREA_EFFECTS = 64;

export interface AreaMutationOk {
  ok: true;
  state: GameState;
  events: GameEvent[];
}

export interface AreaMutationError {
  ok: false;
  reason: string;
}

export type AreaMutationResult = AreaMutationOk | AreaMutationError;

function areasOf(state: GameState): AreaEffectState[] {
  return state.map.areas ?? [];
}

function replaceAreas(state: GameState, areas: AreaEffectState[]): GameState {
  return { ...state, map: { ...state.map, areas } };
}

function areaNameOf(
  registry: AreaEffectRegistry | undefined,
  areaId: string,
  fallback?: string,
): string {
  return registry?.get(areaId)?.name ?? fallback ?? areaId;
}

function overlapEvents(
  newArea: AreaEffectState,
  existing: readonly AreaEffectState[],
  registry: AreaEffectRegistry | undefined,
): GameEvent[] {
  const events: GameEvent[] = [];
  const newCells = new Set(newArea.cells.map(areaCellKey));
  const newName = areaNameOf(registry, newArea.areaId);
  for (const other of existing) {
    if (other.id === newArea.id) {
      continue;
    }
    if (!other.cells.some((cell) => newCells.has(areaCellKey(cell)))) {
      continue;
    }
    const otherName = areaNameOf(registry, other.areaId);
    events.push({
      kind: 'AreaOverlapped',
      areaInstanceId: newArea.id,
      areaId: newArea.areaId,
      areaName: newName,
      otherAreaInstanceId: other.id,
      otherAreaId: other.areaId,
      otherAreaName: otherName,
    });
    events.push({
      kind: 'AreaOverlapped',
      areaInstanceId: other.id,
      areaId: other.areaId,
      areaName: otherName,
      otherAreaInstanceId: newArea.id,
      otherAreaId: newArea.areaId,
      otherAreaName: newName,
    });
  }
  return events;
}

function occupantEvents(
  state: GameState,
  map: CompiledMap | undefined,
  area: AreaEffectState,
  registry: AreaEffectRegistry | undefined,
  kind: 'AreaEntered' | 'AreaLeft',
  options: { initial?: boolean; forced?: boolean } = {},
): GameEvent[] {
  const events: GameEvent[] = [];
  const name = areaNameOf(registry, area.areaId);
  for (const unit of state.units) {
    if (!isCreature(unit) || unit.status !== 'active' || !activeUnitsInArea(state, area).some((u) => u.id === unit.id)) {
      continue;
    }
    events.push({
      kind,
      areaInstanceId: area.id,
      areaId: area.areaId,
      areaName: name,
      unitId: unit.id,
      objectId: null,
      material: null,
      cell: { x: unit.position.x, y: unit.position.y, z: unit.position.z ?? 1 },
      forced: options.forced ?? false,
      ...(options.initial ? { initial: true } : {}),
    });
  }
  for (const object of activeObjectsInArea(state, area)) {
    events.push({
      kind,
      areaInstanceId: area.id,
      areaId: area.areaId,
      areaName: name,
      unitId: null,
      objectId: object.id,
      material: placementForObject(map, object.id)?.material ?? null,
      cell: objectCell(object),
      forced: options.forced ?? false,
      ...(options.initial ? { initial: true } : {}),
    });
  }
  return events;
}

export interface CreateAreaEffectParams {
  areaId: string;
  origin: { x: number; y: number; z: number };
  cells: unknown;
  sourceId: string | null;
  duration: RuntimeDuration;
}

export function createAreaEffect(
  state: GameState,
  registry: AreaEffectRegistry | undefined,
  map: CompiledMap | undefined,
  params: CreateAreaEffectParams,
): AreaMutationResult {
  const definition = registry?.get(params.areaId);
  if (!definition) {
    return { ok: false, reason: `UNKNOWN_AREA_EFFECT:${params.areaId}` };
  }
  const cells = normalizeAreaCells(params.cells);
  if (!cells) {
    return { ok: false, reason: 'AREA_EFFECT_INVALID_CELLS' };
  }
  if (!Number.isFinite(params.origin.x) || !Number.isFinite(params.origin.y)) {
    return { ok: false, reason: 'AREA_EFFECT_INVALID_ORIGIN' };
  }
  const existing = areasOf(state);
  if (existing.length >= MAX_AREA_EFFECTS) {
    return { ok: false, reason: 'AREA_EFFECT_LIMIT' };
  }
  const seq = (state.areaSeq ?? 0) + 1;
  const area: AreaEffectState = {
    id: `area:${seq}`,
    areaId: definition.id,
    contentVersion: definition.version,
    sourceId: params.sourceId,
    origin: {
      x: params.origin.x,
      y: params.origin.y,
      z: params.origin.z,
    },
    cells: sortCells(cells),
    tags: [...definition.tags],
    duration: { ...params.duration },
  };
  const nextState: GameState = {
    ...replaceAreas(state, [...existing, area]),
    areaSeq: seq,
  };
  const events: GameEvent[] = [
    {
      kind: 'AreaEffectCreated',
      instanceId: area.id,
      areaId: area.areaId,
      areaName: definition.name,
      sourceId: area.sourceId,
      origin: { ...area.origin },
      cells: area.cells.map((cell) => ({ ...cell })),
      tags: [...area.tags],
      duration: { ...area.duration },
    },
  ];
  events.push(
    ...occupantEvents(nextState, map, area, registry, 'AreaEntered', {
      initial: true,
    }),
  );
  events.push(...overlapEvents(area, existing, registry));
  return { ok: true, state: nextState, events };
}

export interface MoveAreaEffectParams {
  targetId: string;
  origin: { x: number; y: number; z: number };
  cells: unknown;
}

export function moveAreaEffect(
  state: GameState,
  registry: AreaEffectRegistry | undefined,
  map: CompiledMap | undefined,
  params: MoveAreaEffectParams,
): AreaMutationResult {
  const existingAreas = areasOf(state);
  const oldArea = existingAreas.find((area) => area.id === params.targetId);
  if (!oldArea) {
    return { ok: false, reason: `AREA_EFFECT_NOT_FOUND:${params.targetId}` };
  }
  const cells = normalizeAreaCells(params.cells);
  if (!cells) {
    return { ok: false, reason: 'AREA_EFFECT_INVALID_CELLS' };
  }
  if (!Number.isFinite(params.origin.x) || !Number.isFinite(params.origin.y)) {
    return { ok: false, reason: 'AREA_EFFECT_INVALID_ORIGIN' };
  }
  const newArea: AreaEffectState = {
    ...oldArea,
    origin: { x: params.origin.x, y: params.origin.y, z: params.origin.z },
    cells: sortCells(cells),
  };
  const nextAreas = existingAreas.map((area) => (area.id === newArea.id ? newArea : area));
  const nextState = replaceAreas(state, nextAreas);
  const events: GameEvent[] = [];
  const name = areaNameOf(registry, newArea.areaId);
  events.push({
    kind: 'AreaEffectMoved',
    instanceId: newArea.id,
    areaId: newArea.areaId,
    areaName: name,
    origin: { ...newArea.origin },
    cells: newArea.cells.map((cell) => ({ ...cell })),
  });
  for (const unit of state.units) {
    if (!isCreature(unit) || unit.status !== 'active') {
      continue;
    }
    const was = areaContainsCell(oldArea, {
      x: unit.position.x,
      y: unit.position.y,
      z: unit.position.z ?? 1,
    });
    const now = areaContainsCell(newArea, {
      x: unit.position.x,
      y: unit.position.y,
      z: unit.position.z ?? 1,
    });
    if (was === now) {
      continue;
    }
    events.push({
      kind: now ? 'AreaEntered' : 'AreaLeft',
      areaInstanceId: newArea.id,
      areaId: newArea.areaId,
      areaName: name,
      unitId: unit.id,
      objectId: null,
      material: null,
      cell: { x: unit.position.x, y: unit.position.y, z: unit.position.z ?? 1 },
      forced: false,
    });
  }
  for (const object of state.map.objects) {
    if (object.status !== 'active') {
      continue;
    }
    const cell = objectCell(object);
    const was = areaContainsCell(oldArea, cell);
    const now = areaContainsCell(newArea, cell);
    if (was === now) {
      continue;
    }
    events.push({
      kind: now ? 'AreaEntered' : 'AreaLeft',
      areaInstanceId: newArea.id,
      areaId: newArea.areaId,
      areaName: name,
      unitId: null,
      objectId: object.id,
      material: placementForObject(map, object.id)?.material ?? null,
      cell,
      forced: false,
    });
  }
  events.push(
    ...overlapEvents(
      newArea,
      nextAreas.filter((area) => area.id !== newArea.id),
      registry,
    ),
  );
  return { ok: true, state: nextState, events };
}

export function removeAreaEffect(
  state: GameState,
  registry: AreaEffectRegistry | undefined,
  params: { targetId: string; reason?: 'removed' | 'expired' | 'dispersed' },
): AreaMutationResult {
  const areas = areasOf(state);
  const area = areas.find((entry) => entry.id === params.targetId);
  if (!area) {
    return { ok: true, state, events: [] };
  }
  const nextState = replaceAreas(
    state,
    areas.filter((entry) => entry.id !== area.id),
  );
  return {
    ok: true,
    state: nextState,
    events: [
      {
        kind: 'AreaEffectRemoved',
        instanceId: area.id,
        areaId: area.areaId,
        areaName: areaNameOf(registry, area.areaId),
        reason: params.reason ?? 'removed',
        cells: area.cells.map((cell) => ({ ...cell })),
      },
    ],
  };
}

export function tickAreaDurations(
  state: GameState,
  registry: AreaEffectRegistry | undefined,
  boundary: { kind: 'turn' | 'round' },
): { state: GameState; events: GameEvent[] } {
  const areas = areasOf(state);
  if (areas.length === 0) {
    return { state, events: [] };
  }
  const events: GameEvent[] = [];
  const kept: AreaEffectState[] = [];
  for (const area of areas) {
    const duration = area.duration;
    const matches =
      duration.remaining !== null &&
      ((boundary.kind === 'turn' && duration.kind === 'turns') ||
        (boundary.kind === 'round' && duration.kind === 'rounds'));
    if (!matches) {
      kept.push(area);
      continue;
    }
    const remaining = Math.max(0, (duration.remaining ?? 0) - 1);
    if (remaining <= 0) {
      events.push({
        kind: 'AreaEffectRemoved',
        instanceId: area.id,
        areaId: area.areaId,
        areaName: areaNameOf(registry, area.areaId),
        reason: 'expired',
        cells: area.cells.map((cell) => ({ ...cell })),
      });
    } else {
      kept.push({ ...area, duration: { ...duration, remaining } });
    }
  }
  if (events.length === 0) {
    return { state, events: [] };
  }
  return { state: replaceAreas(state, kept), events };
}

function cellPassableForPush(
  state: GameState,
  map: CompiledMap,
  layer: CompiledLayer,
  unit: { id: string },
  x: number,
  y: number,
): boolean {
  if (x < 0 || y < 0 || x >= layer.width || y >= layer.height) {
    return false;
  }
  const tile = groundTileAt(map, layer, { x, y, z: layer.z });
  if (!tile || !tile.walkable) {
    return false;
  }
  if (
    state.map.objects.some(
      (object) =>
        object.status === 'active' &&
        object.edge === null &&
        object.z === layer.z &&
        object.x === x &&
        object.y === y &&
        placementOf(layer, object.id)?.occupiesCell === true,
    )
  ) {
    return false;
  }
  if (
    state.units.some(
      (other) =>
        other.status === 'active' &&
        other.id !== unit.id &&
        other.position.x === x &&
        other.position.y === y &&
        (other.position.z ?? 1) === layer.z,
    )
  ) {
    return false;
  }
  return true;
}

function edgePassableForPush(
  state: GameState,
  map: CompiledMap,
  layer: CompiledLayer,
  from: { x: number; y: number },
  to: { x: number; y: number },
): boolean {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const checks: Array<{ axis: 'horizontal' | 'vertical'; x: number; y: number }> = [];
  if (dx !== 0) {
    checks.push({ axis: 'vertical', x: dx > 0 ? from.x + 1 : from.x, y: from.y });
  }
  if (dy !== 0) {
    checks.push({ axis: 'horizontal', x: from.x, y: dy > 0 ? from.y + 1 : from.y });
  }
  if (dx !== 0 && dy !== 0) {
    checks.push({ axis: 'vertical', x: dx > 0 ? from.x + 1 : from.x, y: to.y });
    checks.push({ axis: 'horizontal', x: to.x, y: dy > 0 ? from.y + 1 : from.y });
  }
  for (const edge of checks) {
    const wall = wallAt(map, layer, edge.axis, edge.x, edge.y);
    if (wall?.blocksMovement) {
      return false;
    }
    if (edgeClosedObjectBlocks(state, layer, edge)) {
      return false;
    }
  }
  return true;
}

export interface PushUnitParams {
  targetId: string;
  origin: { x: number; y: number; z?: number };
  distanceFt: number;
}

export function pushUnit(
  state: GameState,
  map: CompiledMap | undefined,
  params: PushUnitParams,
): AreaMutationResult {
  const unit = state.units.find((entry) => entry.id === params.targetId);
  if (!unit || !isCreature(unit) || unit.status !== 'active') {
    return { ok: false, reason: `PUSH_TARGET_NOT_ACTIVE:${params.targetId}` };
  }
  if (!map) {
    return { ok: false, reason: 'MAP_UNAVAILABLE' };
  }
  const layer = layerOf(map, unit.position.z ?? 1);
  if (!layer) {
    return { ok: false, reason: 'MAP_LAYER_NOT_FOUND' };
  }
  const steps = Math.max(
    0,
    Math.floor(Math.max(0, Math.trunc(params.distanceFt)) / Math.max(1, map.tileFt)),
  );
  if (steps === 0) {
    return { ok: true, state, events: [] };
  }
  const dx = Math.sign(unit.position.x - params.origin.x);
  const dy = Math.sign(unit.position.y - params.origin.y);
  if (dx === 0 && dy === 0) {
    return { ok: true, state, events: [] };
  }
  const from: Position = {
    x: unit.position.x,
    y: unit.position.y,
    z: unit.position.z ?? 1,
  };
  let cursor = { x: from.x, y: from.y };
  const path: Position[] = [];
  for (let step = 0; step < steps; step += 1) {
    const next = { x: cursor.x + dx, y: cursor.y + dy };
    if (!cellPassableForPush(state, map, layer, unit, next.x, next.y)) {
      break;
    }
    if (!edgePassableForPush(state, map, layer, cursor, next)) {
      break;
    }
    cursor = next;
    path.push({ x: cursor.x, y: cursor.y, z: layer.z });
  }
  if (path.length === 0) {
    return { ok: true, state, events: [] };
  }
  const destination = path[path.length - 1]!;
  const moved: UnitState = {
    ...unit,
    position: { ...destination },
  };
  const nextState: GameState = {
    ...state,
    units: state.units.map((entry) => (entry.id === unit.id ? moved : entry)),
  };
  return {
    ok: true,
    state: nextState,
    events: [
      {
        kind: 'Moved',
        unitId: unit.id,
        from,
        path,
        costFt: 0,
        distanceFt: path.length * map.tileFt,
        forced: true,
      },
    ],
  };
}

export interface DamageObjectParams {
  objectId: string;
  sourceId: string | null;
  amount: number;
  damageType: string;
}

export function damageObject(
  state: GameState,
  map: CompiledMap | undefined,
  params: DamageObjectParams,
): AreaMutationResult {
  const object = state.map.objects.find((entry) => entry.id === params.objectId);
  if (!object || object.status !== 'active') {
    return { ok: false, reason: `OBJECT_NOT_ACTIVE:${params.objectId}` };
  }
  const placement = placementForObject(map, object.id);
  let effective = Math.max(0, Math.trunc(params.amount));
  if (placement?.immunities.includes(params.damageType)) {
    effective = 0;
  }
  const threshold = placement?.damageThreshold ?? null;
  if (threshold !== null && effective > 0 && effective < threshold) {
    effective = 0;
  }
  const hpAfter = Math.max(0, object.hp - effective);
  const status: MapObjectState['status'] = hpAfter === 0 ? 'destroyed' : object.status;
  const updated: MapObjectState = { ...object, hp: hpAfter, status };
  const nextState: GameState = {
    ...state,
    map: {
      ...state.map,
      objects: state.map.objects.map((entry) =>
        entry.id === object.id ? updated : entry,
      ),
    },
  };
  const events: GameEvent[] = [
    {
      kind: 'ObjectDamaged',
      objectId: object.id,
      sourceId: params.sourceId,
      amount: effective,
      hpAfter,
      damageType: params.damageType,
    },
  ];
  if (hpAfter === 0) {
    events.push({
      kind: 'ObjectDestroyed',
      objectId: object.id,
      sourceId: params.sourceId,
    });
  }
  return { ok: true, state: nextState, events };
}

/** 重新计算成员事件时用的辅助（供测试/规则使用）。 */
export function areaCellsForState(area: AreaEffectState): Set<string> {
  return new Set(area.cells.map(areaCellKey));
}

export function objectMarkedMaterial(
  map: CompiledMap | undefined,
  objectId: string,
): string | null {
  return placementForObject(map, objectId)?.material ?? null;
}
