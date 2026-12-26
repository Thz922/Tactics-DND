import type { GameEvent, GameState } from '../../../../shared/state.ts';
import type {
  ProbeDefinition,
  ProbeEventRefs,
  ProbeRegistry,
} from '../../../core/probes/contract.ts';
import { accumulatorProbes } from './accumulator.ts';
import { computedProbes } from './computed.ts';
import { queryProbes } from './query.ts';

const DEFINITIONS: ProbeDefinition<GameState, GameEvent>[] = [
  ...queryProbes,
  ...computedProbes,
  ...accumulatorProbes,
];

const BY_ID = new Map(DEFINITIONS.map((definition) => [definition.id, definition]));

function eventRefs(event: GameEvent): ProbeEventRefs {
  switch (event.kind) {
    case 'AttackAimed':
    case 'AttackRolled':
      return { source: event.attackerId, target: event.targetId };
    case 'SpellCast':
      return { source: event.casterId, target: event.targets[0] ?? null };
    case 'SpellAttackRolled':
    case 'SavingThrowRolled':
      return { source: event.casterId, target: event.targetId };
    case 'DamageDealt':
    case 'HealingDone':
      return { source: event.sourceId, target: event.targetId };
    case 'EffectTriggered':
      return { source: event.sourceId ?? event.ownerId, target: event.targetId };
    case 'ConditionApplied':
    case 'ConditionLevelChanged':
      return { source: event.sourceId ?? null, target: event.unitId };
    case 'ConditionRemoved':
      return { source: null, target: event.unitId };
    case 'AreaEffectCreated':
      return { source: event.sourceId, target: null };
    case 'AreaEffectMoved':
    case 'AreaEffectRemoved':
      return { source: null, target: null };
    case 'AreaEntered':
    case 'AreaLeft':
      return { source: event.unitId, target: null };
    case 'AreaOverlapped':
      return { source: event.areaInstanceId, target: event.otherAreaInstanceId };
    case 'ObjectDamaged':
    case 'ObjectDestroyed':
      return { source: event.sourceId, target: event.objectId };
    case 'Moved':
    case 'TurnStarted':
    case 'TurnEnded':
    case 'UnitDied':
      return { source: event.unitId, target: null };
    default:
      return { source: null, target: null };
  }
}

export const dnd2024Probes: ProbeRegistry<GameState, GameEvent> = {
  get(id) {
    return BY_ID.get(id);
  },
  ids() {
    return [...BY_ID.keys()].sort();
  },
  eventRefs,
};
