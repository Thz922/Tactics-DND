import { hashState } from '../../shared/hash.ts';
import type { RngState } from '../../shared/rng.ts';
import type {
  Command,
  CreatureState,
  GameEvent,
  GameState,
  Prompt,
  UnitState,
} from '../../shared/state.ts';
import { resolveAttack } from './combat.ts';
import { weaponAction } from './derive/index.ts';
import { distanceFt, findPath, findUnit, isInside, isOccupied } from './grid.ts';
import {
  collectOpportunityReactors,
  currentPrompt,
  opportunityPendingFor,
  respondToPrompt,
} from './opportunity.ts';
import { activeUnit, beginTurn, nextAliveIndex } from './turn.ts';

export type CommandResult =
  | {
      accepted: true;
      state: GameState;
      events: GameEvent[];
      pendingPrompt: Prompt | null;
      hash: string;
    }
  | {
      accepted: false;
      state: GameState;
      reason: string;
      hash: string;
    };

function reject(state: GameState, reason: string): CommandResult {
  return { accepted: false, state, reason, hash: hashState(state) };
}

function accepted(
  state: GameState,
  events: GameEvent[],
  pendingPrompt: Prompt | null = null,
): CommandResult {
  return {
    accepted: true,
    state,
    events,
    pendingPrompt,
    hash: hashState(state),
  };
}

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

function applyMove(state: GameState, cmd: Extract<Command, { kind: 'Move' }>): CommandResult {
  const actor = actorFor(state, cmd.unitId);
  if (!actor) {
    return reject(state, 'NOT_ACTIVE');
  }
  if (!isInside(cmd.to)) {
    return reject(state, 'OUT_OF_BOUNDS');
  }
  if (actor.position.x === cmd.to.x && actor.position.y === cmd.to.y) {
    return reject(state, 'INVALID_DESTINATION');
  }
  if (isOccupied(state, cmd.to, actor.id)) {
    return reject(state, 'OCCUPIED');
  }
  if (actor.economy.movementFt <= 0) {
    return reject(state, 'NO_MOVEMENT');
  }

  const path = findPath(state, actor.position, cmd.to, actor.economy.movementFt, actor.id);
  if (!path) {
    return reject(state, 'UNREACHABLE');
  }

  const reactors = collectOpportunityReactors(state, actor, path.path);
  if (reactors.length > 0) {
    const pendingState: GameState = {
      ...state,
      pending: opportunityPendingFor(actor, cmd.to, path.path, path.costFt, reactors),
    };
    return accepted(pendingState, [], currentPrompt(pendingState));
  }

  const moved: CreatureState = {
    ...actor,
    position: { ...cmd.to },
    economy: {
      ...actor.economy,
      movementFt: actor.economy.movementFt - path.costFt,
    },
  };

  return accepted(replaceUnits(state, [moved]), [
    { kind: 'Moved', unitId: actor.id, path: path.path, costFt: path.costFt },
  ]);
}

function applyAttack(
  state: GameState,
  cmd: Extract<Command, { kind: 'Attack' }>,
  rng: RngState,
): CommandResult {
  const actor = actorFor(state, cmd.unitId);
  if (!actor) {
    return reject(state, 'NOT_ACTIVE');
  }
  if (!actor.economy.action) {
    return reject(state, 'NO_ACTION');
  }

  const target = findUnit(state, cmd.targetId);
  if (!target || target.status !== 'active' || target.id === actor.id) {
    return reject(state, 'INVALID_TARGET');
  }

  const rangeFt = weaponAction(actor)?.attack?.rangeFt ?? 5;
  if (distanceFt(actor.position, target.position) > rangeFt) {
    return reject(state, 'OUT_OF_RANGE');
  }

  const resolution = resolveAttack(actor, target, rng);
  const spent: CreatureState = {
    ...actor,
    economy: { ...actor.economy, action: false },
  };
  const nextState: GameState = {
    ...replaceUnits(state, [spent, resolution.target]),
    rng: resolution.rng,
  };

  return accepted(nextState, resolution.events);
}

function applyEndTurn(state: GameState, cmd: Extract<Command, { kind: 'EndTurn' }>): CommandResult {
  const actor = actorFor(state, cmd.unitId);
  if (!actor) {
    return reject(state, 'NOT_ACTIVE');
  }

  const next = nextAliveIndex(state.order, state.units, state.activeIndex);
  if (!next) {
    return reject(state, 'NO_ALIVE_UNITS');
  }

  const round = next.wrapped ? state.round + 1 : state.round;
  const begun = beginTurn(state, next.index, round);

  const events: GameEvent[] = [{ kind: 'TurnEnded', unitId: actor.id }];
  if (next.wrapped) {
    events.push({ kind: 'RoundStarted', round });
  }
  events.push(...begun.events);

  return accepted(begun.state, events);
}

/**
 * 唯一结算入口。纯函数：不读文件、不读时钟、不使用 Math.random。
 * 返回完整新快照；拒绝时状态与 hash 不变。
 */
export function applyCommand(state: GameState, cmd: Command, rng: RngState): CommandResult {
  if (state.pending !== null) {
    return reject(state, 'PENDING_PROMPT');
  }

  switch (cmd.kind) {
    case 'Move':
      return applyMove(state, cmd);
    case 'Attack':
      return applyAttack(state, cmd, rng);
    case 'EndTurn':
      return applyEndTurn(state, cmd);
    default: {
      const unknown = cmd as { kind: string };
      return reject(state, `UNKNOWN_COMMAND:${unknown.kind}`);
    }
  }
}

/** 与 applyCommand 同一代码路径；纯函数天然不会落地状态。 */
export function preview(state: GameState, cmd: Command): CommandResult {
  return applyCommand(state, cmd, state.rng);
}

/** 回应待决提示（借机攻击）。与命令行共用同一结果形状与 hash 规则。 */
export function respondCommand(
  state: GameState,
  promptId: string,
  optionId: string,
  rng: RngState,
): CommandResult {
  const outcome = respondToPrompt(state, promptId, optionId, rng);
  if (!outcome.accepted) {
    return reject(state, outcome.reason ?? 'PROMPT_NONE');
  }
  return accepted(outcome.state, outcome.events, outcome.pendingPrompt);
}
