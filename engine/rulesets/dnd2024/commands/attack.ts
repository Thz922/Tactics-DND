import type {
  Command,
  CreatureState,
  GameEvent,
  GameState,
  Prompt,
  UnitState,
} from '../../../../shared/state.ts';
import type { RulesOutcome } from '../../../core/loop/contract.ts';
import type { CompiledMap, MapRegistry } from '../../../core/map/contract.ts';
import { isIdealAimPoint, resolveAim } from '../aim/methods.ts';
import { resolveAttack } from '../combat.ts';
import { weaponAction, weaponMethod } from '../derive/index.ts';
import { findUnit, locateGrid } from '../grid.ts';
import { activeCreatureIdsAtImpactForAttack } from '../spells/aim.ts';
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

  const location = locateGrid(state, maps);
  if (!location) {
    return { accepted: false, reason: 'MAP_UNAVAILABLE' };
  }
  const map: CompiledMap = location.map;
  const method = weaponMethod(action.attack);
  const rangeFt = action.attack.rangeFt;
  if (!isIdealAimPoint(map, actor.position, cmd.target, method, rangeFt, false, state)) {
    return { accepted: false, reason: 'OUT_OF_RANGE' };
  }

  const aim = resolveAim(state, map, {
    method,
    from: actor.position,
    requested: cmd.target,
    rangeFt,
    includeOrigin: false,
    ignoreWallsBelowFt: 0,
    parameters: action.attack.parameters,
  });
  const targetIds = activeCreatureIdsAtImpactForAttack(
    state,
    map,
    aim.impact,
    actor.id,
    aim.blockedBy?.kind === 'unit' ? aim.blockedBy.unitId ?? null : null,
  );
  const target = targetIds[0] ? (findUnit(state, targetIds[0]) ?? null) : null;

  const spent: CreatureState = {
    ...actor,
    economy: { ...actor.economy, action: false },
  };
  const aimedEvent: GameEvent = {
    kind: 'AttackAimed',
    attackerId: actor.id,
    actionId: action.id,
    aim,
    targetId: target?.id ?? null,
  };

  if (!target) {
    const nextState: GameState = {
      ...replaceUnits(state, [spent]),
    };
    return { accepted: true, state: nextState, events: [aimedEvent] };
  }

  const resolution = resolveAttack(actor, target, state.rng, action);
  const nextState: GameState = {
    ...replaceUnits(state, [spent, resolution.target]),
    rng: resolution.rng,
  };
  return {
    accepted: true,
    state: nextState,
    events: [aimedEvent, ...resolution.events],
  };
}
