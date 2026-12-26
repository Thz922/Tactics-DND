import type {
  Command,
  CreatureState,
  GameEvent,
  GameState,
  Prompt,
  UnitState,
} from '../../../../shared/state.ts';
import type { RulesOutcome } from '../../../core/loop/contract.ts';
import type { MapRegistry } from '../../../core/map/contract.ts';
import { findPath, isInside, isOccupied, locateGrid, pathDistanceFt, zOf } from '../grid.ts';
import { opportunitySuspension, collectOpportunityReactors } from '../reactions/opportunity.ts';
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

export function applyMove(
  state: GameState,
  cmd: Extract<Command, { kind: 'Move' }>,
  maps: MapRegistry,
): RulesOutcome<GameState, GameEvent, Prompt, Record<string, unknown>> {
  const actor = actorFor(state, cmd.unitId);
  if (!actor) {
    return { accepted: false, reason: 'NOT_ACTIVE' };
  }
  const location = locateGrid(state, maps);
  if (!location) {
    return { accepted: false, reason: 'MAP_UNAVAILABLE' };
  }
  if (!isInside(state, cmd.to, maps)) {
    return { accepted: false, reason: 'OUT_OF_BOUNDS' };
  }
  if (
    actor.position.x === cmd.to.x &&
    actor.position.y === cmd.to.y &&
    zOf(actor.position) === zOf(cmd.to)
  ) {
    return { accepted: false, reason: 'INVALID_DESTINATION' };
  }
  if (isOccupied(state, cmd.to, actor.id, maps)) {
    return { accepted: false, reason: 'OCCUPIED' };
  }
  if (actor.economy.movementFt <= 0) {
    return { accepted: false, reason: 'NO_MOVEMENT' };
  }

  const path = findPath(
    state,
    actor.position,
    cmd.to,
    actor.economy.movementFt,
    actor.id,
    maps,
  );
  if (!path) {
    return { accepted: false, reason: 'UNREACHABLE' };
  }

  const reactors = collectOpportunityReactors(state, actor, path.path, maps);
  const from = { ...actor.position };
  const movedDistanceFt = pathDistanceFt(
    actor.position,
    path.path,
    location.map,
    location.map.tileFt,
  );
  const suspension = opportunitySuspension(
    state,
    actor,
    cmd.to,
    path.path,
    path.costFt,
    reactors,
    from,
    movedDistanceFt,
    path.portals,
  );
  if (suspension) {
    return { accepted: true, state, events: [], suspend: suspension };
  }

  const moved: CreatureState = {
    ...actor,
    position: { ...cmd.to },
    economy: {
      ...actor.economy,
      movementFt: actor.economy.movementFt - path.costFt,
    },
  };

  return {
    accepted: true,
    state: replaceUnits(state, [moved]),
    events: [
      {
        kind: 'Moved',
        unitId: actor.id,
        from,
        path: path.path,
        costFt: path.costFt,
        distanceFt: movedDistanceFt,
        portals: path.portals,
      },
    ],
  };
}

