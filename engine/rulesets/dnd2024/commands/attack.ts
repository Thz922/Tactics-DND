import type {
  Command,
  CreatureState,
  GameEvent,
  GameState,
  Prompt,
  UnitState,
} from '../../../../shared/state.ts';
import { isCreature } from '../../../../shared/state.ts';
import type { RulesOutcome } from '../../../core/loop/contract.ts';
import { resolveAttack } from '../combat.ts';
import { weaponAction } from '../derive/index.ts';
import { distanceFt, findUnit } from '../grid.ts';
import { activeUnit } from '../turn.ts';

function replaceUnits(state: GameState, replacements: UnitState[]): GameState {
  const byId = new Map(replacements.map((unit) => [unit.id, unit]));
  return {
    ...state,
    units: state.units.map((unit) => byId.get(unit.id) ?? unit),
  };
}

function actorFor(state: GameState, unitId: string): CreatureState | null {
  const actor = activeUnit(state);
  if (!actor || actor.status !== 'active' || actor.id !== unitId) {
    return null;
  }
  return actor;
}

export function applyAttack(
  state: GameState,
  cmd: Extract<Command, { kind: 'Attack' }>,
): RulesOutcome<GameState, GameEvent, Prompt, Record<string, unknown>> {
  const actor = actorFor(state, cmd.unitId);
  if (!actor) {
    return { accepted: false, reason: 'NOT_ACTIVE' };
  }
  if (!actor.economy.action) {
    return { accepted: false, reason: 'NO_ACTION' };
  }

  const target = findUnit(state, cmd.targetId);
  if (!target || !isCreature(target) || target.status !== 'active' || target.id === actor.id) {
    return { accepted: false, reason: 'INVALID_TARGET' };
  }

  const rangeFt = weaponAction(actor)?.attack?.rangeFt ?? 5;
  if (distanceFt(actor.position, target.position) > rangeFt) {
    return { accepted: false, reason: 'OUT_OF_RANGE' };
  }

  const resolution = resolveAttack(actor, target, state.rng);
  const spent: CreatureState = {
    ...actor,
    economy: { ...actor.economy, action: false },
  };
  const nextState: GameState = {
    ...replaceUnits(state, [spent, resolution.target]),
    rng: resolution.rng,
  };

  return { accepted: true, state: nextState, events: resolution.events };
}
