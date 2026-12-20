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
import type { MapRegistry } from '../../../core/map/contract.ts';
import { resolveAttack } from '../combat.ts';
import { weaponAction } from '../derive/index.ts';
import { findUnit, mapTileFt, withinRangeFt } from '../grid.ts';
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
  maps: MapRegistry,
): RulesOutcome<GameState, GameEvent, Prompt, Record<string, unknown>> {
  const actor = actorFor(state, cmd.unitId);
  if (!actor) {
    return { accepted: false, reason: 'NOT_ACTIVE' };
  }
  if (!actor.economy.action) {
    return { accepted: false, reason: 'NO_ACTION' };
  }

  let action = weaponAction(actor);
  if (cmd.actionId !== undefined) {
    const selected = actor.actions.find((candidate) => candidate.id === cmd.actionId) ?? null;
    if (!selected) {
      return { accepted: false, reason: 'UNKNOWN_ACTION' };
    }
    action = selected;
  }
  if (!action || !action.attack) {
    return { accepted: false, reason: 'INVALID_ACTION' };
  }

  const target = findUnit(state, cmd.targetId);
  if (!target || !isCreature(target) || target.status !== 'active' || target.id === actor.id) {
    return { accepted: false, reason: 'INVALID_TARGET' };
  }

  const rangeFt = action.attack.rangeFt;
  if (!withinRangeFt(actor.position, target.position, rangeFt, mapTileFt(state, maps))) {
    return { accepted: false, reason: 'OUT_OF_RANGE' };
  }

  const resolution = resolveAttack(actor, target, state.rng, action);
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
