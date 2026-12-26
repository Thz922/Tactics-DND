import type { ConditionDefinition, ConditionLevel } from '../../../../shared/condition.ts';
import type {
  ConditionInstance,
  GameEvent,
  GameState,
  UnitState,
} from '../../../../shared/state.ts';
import { isCreature } from '../../../../shared/state.ts';
import type { RuntimeDuration } from '../../../../shared/duration.ts';
import type { ConditionRegistry } from '../../../core/conditions/contract.ts';
import type { Modifier } from '../../../../shared/modifier.ts';

export interface ConditionMutationOk {
  ok: true;
  state: GameState;
  events: GameEvent[];
}

export interface ConditionMutationError {
  ok: false;
  reason: string;
}

export type ConditionMutationResult = ConditionMutationOk | ConditionMutationError;

export const MAX_CONDITIONS_PER_UNIT = 32;

export function conditionLevelEntry(
  definition: ConditionDefinition,
  level: number,
): ConditionLevel | undefined {
  return definition.levels.find((entry) => entry.level === level);
}

export function conditionMaxLevel(definition: ConditionDefinition): number {
  return definition.levels.length;
}

export function conditionLevelOf(unit: UnitState, conditionId: string): number {
  if (!isCreature(unit)) {
    return 0;
  }
  return unit.conditions.find((entry) => entry.conditionId === conditionId)?.level ?? 0;
}

export function conditionHasVisionBlind(
  unit: UnitState,
  registry: ConditionRegistry | undefined,
): boolean {
  if (!isCreature(unit) || unit.status !== 'active') {
    return false;
  }
  for (const instance of unit.conditions) {
    const definition = registry?.get(instance.conditionId);
    if (!definition) {
      continue;
    }
    const level = conditionLevelEntry(definition, instance.level);
    if (level?.vision?.blind === true) {
      return true;
    }
  }
  return false;
}

function cloneModifiers(modifiers: readonly Modifier[]): Modifier[] {
  return modifiers.map((modifier) => ({ ...modifier }));
}

function replaceUnit(state: GameState, unit: UnitState): GameState {
  return {
    ...state,
    units: state.units.map((entry) => (entry.id === unit.id ? unit : entry)),
  };
}

function levelNameOf(
  definition: ConditionDefinition,
  level: number,
): string | null {
  return conditionLevelEntry(definition, level)?.name ?? null;
}

function appliedEvent(
  unit: UnitState,
  instance: ConditionInstance,
  definition: ConditionDefinition,
): GameEvent {
  return {
    kind: 'ConditionApplied',
    unitId: unit.id,
    instanceId: instance.id,
    conditionId: instance.conditionId,
    conditionName: definition.name,
    level: instance.level,
    maxLevel: conditionMaxLevel(definition),
    levelName: levelNameOf(definition, instance.level),
    sourceId: instance.sourceId,
    duration: { ...instance.duration },
  };
}

function levelChangedEvent(
  unit: UnitState,
  instance: ConditionInstance,
  definition: ConditionDefinition,
  fromLevel: number,
): GameEvent {
  return {
    kind: 'ConditionLevelChanged',
    unitId: unit.id,
    instanceId: instance.id,
    conditionId: instance.conditionId,
    conditionName: definition.name,
    fromLevel,
    toLevel: instance.level,
    maxLevel: conditionMaxLevel(definition),
    levelName: levelNameOf(definition, instance.level),
    sourceId: instance.sourceId,
  };
}

function removedEvent(
  unitId: string,
  instance: ConditionInstance,
  definition: ConditionDefinition | undefined,
  reason: 'removed' | 'expired' | 'replaced' | 'level_zero',
): GameEvent {
  return {
    kind: 'ConditionRemoved',
    unitId,
    instanceId: instance.id,
    conditionId: instance.conditionId,
    conditionName: definition?.name ?? instance.conditionId,
    reason,
  };
}

export interface ApplyConditionParams {
  targetId: string;
  conditionId: string;
  sourceId: string | null;
  level?: number;
  duration: RuntimeDuration;
}

export function applyCondition(
  state: GameState,
  registry: ConditionRegistry | undefined,
  params: ApplyConditionParams,
): ConditionMutationResult {
  const definition = registry?.get(params.conditionId);
  if (!definition) {
    return { ok: false, reason: `UNKNOWN_CONDITION:${params.conditionId}` };
  }
  const unit = state.units.find((entry) => entry.id === params.targetId);
  if (!unit || !isCreature(unit) || unit.status !== 'active') {
    return { ok: false, reason: `CONDITION_TARGET_NOT_ACTIVE:${params.targetId}` };
  }
  const maxLevel = conditionMaxLevel(definition);
  const incomingLevel = Math.min(
    maxLevel,
    Math.max(1, Math.trunc(params.level ?? definition.defaultLevel)),
  );
  const existing = unit.conditions.find((entry) => entry.conditionId === params.conditionId);
  if (existing) {
    if (definition.stacking.mode === 'ignore') {
      return { ok: true, state, events: [] };
    }
    let nextLevel = incomingLevel;
    let nextSource = params.sourceId;
    if (definition.stacking.mode === 'replace') {
      nextLevel = incomingLevel;
    } else if (definition.stacking.mode === 'max') {
      nextLevel = Math.max(existing.level, incomingLevel);
      nextSource =
        existing.level > incomingLevel ? existing.sourceId : params.sourceId;
    } else if (definition.stacking.mode === 'add') {
      nextLevel = Math.min(maxLevel, existing.level + incomingLevel);
      nextSource = existing.sourceId ?? params.sourceId;
    }
    const nextEntry = conditionLevelEntry(definition, nextLevel) ?? definition.levels[0]!;
    const updated: ConditionInstance = {
      ...existing,
      level: nextLevel,
      sourceId: nextSource,
      modifiers: cloneModifiers(nextEntry.modifiers),
      duration: { ...params.duration },
    };
    const nextUnit: UnitState = {
      ...unit,
      conditions: unit.conditions.map((entry) =>
        entry.id === existing.id ? updated : entry,
      ),
    };
    const nextState = replaceUnit(state, nextUnit);
    const events =
      nextLevel !== existing.level
        ? [levelChangedEvent(nextUnit, updated, definition, existing.level)]
        : [appliedEvent(nextUnit, updated, definition)];
    return { ok: true, state: nextState, events };
  }
  if (unit.conditions.length >= MAX_CONDITIONS_PER_UNIT) {
    return { ok: false, reason: 'CONDITION_LIMIT' };
  }
  const seq = (state.conditionSeq ?? 0) + 1;
  const entry = conditionLevelEntry(definition, incomingLevel) ?? definition.levels[0]!;
  const instance: ConditionInstance = {
    id: `condition:${seq}`,
    conditionId: params.conditionId,
    sourceId: params.sourceId,
    level: incomingLevel,
    modifiers: cloneModifiers(entry.modifiers),
    duration: { ...params.duration },
  };
  const nextUnit: UnitState = {
    ...unit,
    conditions: [...unit.conditions, instance],
  };
  const nextState: GameState = {
    ...replaceUnit(state, nextUnit),
    conditionSeq: seq,
  };
  return {
    ok: true,
    state: nextState,
    events: [appliedEvent(nextUnit, instance, definition)],
  };
}

export interface ChangeConditionLevelParams {
  targetId: string;
  conditionId: string;
  mode: 'set' | 'add';
  value: number;
}

export function changeConditionLevel(
  state: GameState,
  registry: ConditionRegistry | undefined,
  params: ChangeConditionLevelParams,
): ConditionMutationResult {
  const definition = registry?.get(params.conditionId);
  if (!definition) {
    return { ok: false, reason: `UNKNOWN_CONDITION:${params.conditionId}` };
  }
  const unit = state.units.find((entry) => entry.id === params.targetId);
  if (!unit || !isCreature(unit) || unit.status !== 'active') {
    return { ok: false, reason: `CONDITION_TARGET_NOT_ACTIVE:${params.targetId}` };
  }
  const existing = unit.conditions.find((entry) => entry.conditionId === params.conditionId);
  if (!existing) {
    return { ok: false, reason: `CONDITION_NOT_FOUND:${params.conditionId}` };
  }
  const maxLevel = conditionMaxLevel(definition);
  const rawLevel =
    params.mode === 'add' ? existing.level + Math.trunc(params.value) : Math.trunc(params.value);
  const nextLevel = Math.min(maxLevel, Math.max(0, rawLevel));
  if (nextLevel <= 0) {
    const nextUnit: UnitState = {
      ...unit,
      conditions: unit.conditions.filter((entry) => entry.id !== existing.id),
    };
    return {
      ok: true,
      state: replaceUnit(state, nextUnit),
      events: [removedEvent(unit.id, existing, definition, 'level_zero')],
    };
  }
  if (nextLevel === existing.level) {
    return { ok: true, state, events: [] };
  }
  const entry = conditionLevelEntry(definition, nextLevel) ?? definition.levels[0]!;
  const updated: ConditionInstance = {
    ...existing,
    level: nextLevel,
    modifiers: cloneModifiers(entry.modifiers),
  };
  const nextUnit: UnitState = {
    ...unit,
    conditions: unit.conditions.map((item) => (item.id === existing.id ? updated : item)),
  };
  return {
    ok: true,
    state: replaceUnit(state, nextUnit),
    events: [levelChangedEvent(nextUnit, updated, definition, existing.level)],
  };
}

export function removeCondition(
  state: GameState,
  registry: ConditionRegistry | undefined,
  params: { targetId: string; conditionId: string; reason?: 'removed' | 'replaced' },
): ConditionMutationResult {
  const unit = state.units.find((entry) => entry.id === params.targetId);
  if (!unit || !isCreature(unit)) {
    return { ok: true, state, events: [] };
  }
  const existing = unit.conditions.find((entry) => entry.conditionId === params.conditionId);
  if (!existing) {
    return { ok: true, state, events: [] };
  }
  const nextUnit: UnitState = {
    ...unit,
    conditions: unit.conditions.filter((entry) => entry.id !== existing.id),
  };
  return {
    ok: true,
    state: replaceUnit(state, nextUnit),
    events: [
      removedEvent(
        unit.id,
        existing,
        registry?.get(params.conditionId),
        params.reason ?? 'removed',
      ),
    ],
  };
}

export interface ConditionBoundary {
  kind: 'turn' | 'round';
}

/** 回合/轮边界递减时限；到期条件移除并发出 ConditionRemoved(expired)。 */
export function tickConditionDurations(
  state: GameState,
  registry: ConditionRegistry | undefined,
  boundary: ConditionBoundary,
): { state: GameState; events: GameEvent[] } {
  const events: GameEvent[] = [];
  let changed = false;
  const units = state.units.map((unit) => {
    if (!isCreature(unit) || unit.conditions.length === 0) {
      return unit;
    }
    let unitChanged = false;
    const kept: ConditionInstance[] = [];
    for (const instance of unit.conditions) {
      const duration = instance.duration;
      const matches =
        duration.remaining !== null &&
        ((boundary.kind === 'turn' && duration.kind === 'turns') ||
          (boundary.kind === 'round' && duration.kind === 'rounds'));
      if (!matches) {
        kept.push(instance);
        continue;
      }
      const remaining = Math.max(0, (duration.remaining ?? 0) - 1);
      if (remaining <= 0) {
        unitChanged = true;
        events.push(
          removedEvent(
            unit.id,
            instance,
            registry?.get(instance.conditionId),
            'expired',
          ),
        );
      } else {
        unitChanged = true;
        kept.push({
          ...instance,
          duration: { ...duration, remaining },
        });
      }
    }
    if (!unitChanged) {
      return unit;
    }
    changed = true;
    return { ...unit, conditions: kept };
  });
  return {
    state: changed ? { ...state, units } : state,
    events,
  };
}
