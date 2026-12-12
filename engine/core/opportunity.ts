import type { RngState } from '../../shared/rng.ts';
import type {
  CreatureState,
  GameEvent,
  GameState,
  OpportunityPending,
  Position,
  Prompt,
  UnitState,
} from '../../shared/state.ts';
import { isCreature } from '../../shared/state.ts';
import { resolveAttack } from './combat.ts';
import { weaponAction } from './derive/index.ts';
import { distanceFt, findUnit } from './grid.ts';
import { isHostile } from './identity.ts';

function replaceUnits(state: GameState, replacements: UnitState[]): GameState {
  const byId = new Map(replacements.map((unit) => [unit.id, unit]));
  return {
    ...state,
    units: state.units.map((unit) => byId.get(unit.id) ?? unit),
  };
}

function initiativeIndex(state: GameState, unitId: string): number {
  const index = state.order.indexOf(unitId);
  return index === -1 ? Number.MAX_SAFE_INTEGER : index;
}

/**
 * 借机攻击反应者：敌对、存活、反应未用、近战武器，
 * 且移动开始时在触及内、路径中途离开触及。按先攻顺序稳定排序。
 */
export function collectOpportunityReactors(
  state: GameState,
  mover: CreatureState,
  path: Position[],
): CreatureState[] {
  return state.units
    .filter(
      (unit): unit is CreatureState =>
        isCreature(unit) &&
        unit.status === 'active' &&
        unit.id !== mover.id &&
        isHostile(unit, mover) &&
        unit.economy.reaction &&
        weaponAction(unit)?.attack?.kind === 'melee',
    )
    .filter((unit) => {
      const rangeFt = weaponAction(unit)?.attack?.rangeFt ?? 5;
      return (
        distanceFt(unit.position, mover.position) <= rangeFt &&
        path.some((step) => distanceFt(unit.position, step) > rangeFt)
      );
    })
    .sort((a, b) => initiativeIndex(state, a.id) - initiativeIndex(state, b.id));
}

export function opportunityPendingFor(
  mover: CreatureState,
  destination: Position,
  path: Position[],
  costFt: number,
  reactors: CreatureState[],
): OpportunityPending {
  return {
    kind: 'OpportunityAttacks',
    moverId: mover.id,
    destination,
    path,
    costFt,
    queue: reactors.map((reactor) => reactor.id),
    index: 0,
  };
}

/** 当前待决提示；没有 pending 时返回 null。 */
export function currentPrompt(state: GameState): Prompt | null {
  const pending = state.pending;
  if (!pending || pending.kind !== 'OpportunityAttacks') {
    return null;
  }

  const reactorId = pending.queue[pending.index];
  if (reactorId === undefined) {
    return null;
  }

  const reactor = findUnit(state, reactorId);
  if (!reactor || !isCreature(reactor) || reactor.control.seatId === null) {
    return null;
  }

  return {
    id: `opportunity:${pending.moverId}:${reactorId}`,
    kind: 'OpportunityAttack',
    seat: reactor.control.seatId,
    reactorId,
    targetId: pending.moverId,
    options: ['accept', 'decline'],
  };
}

function completeMove(
  state: GameState,
  pending: OpportunityPending,
): { state: GameState; events: GameEvent[] } {
  const mover = findUnit(state, pending.moverId);
  if (!mover || mover.status !== 'active' || !isCreature(mover)) {
    return { state: { ...state, pending: null }, events: [] };
  }

  const moved: CreatureState = {
    ...mover,
    position: { ...pending.destination },
    economy: {
      ...mover.economy,
      movementFt: mover.economy.movementFt - pending.costFt,
    },
  };

  return {
    state: replaceUnits({ ...state, pending: null }, [moved]),
    events: [{ kind: 'Moved', unitId: mover.id, path: pending.path, costFt: pending.costFt }],
  };
}

export interface ResponseOutcome {
  accepted: boolean;
  state: GameState;
  events: GameEvent[];
  pendingPrompt: Prompt | null;
  rng: RngState;
  reason?: string;
}

/**
 * 推进借机攻击队列。拒绝不消耗反应；接受才消耗。
 * 移动在队列全部处理完后才落地；移动者死亡则中止移动。
 */
export function respondToPrompt(
  state: GameState,
  promptId: string,
  optionId: string,
  rng: RngState,
): ResponseOutcome {
  const failure = (reason: string): ResponseOutcome => ({
    accepted: false,
    state,
    events: [],
    pendingPrompt: currentPrompt(state),
    rng,
    reason,
  });

  const pending = state.pending;
  const prompt = currentPrompt(state);
  if (!pending || pending.kind !== 'OpportunityAttacks' || !prompt) {
    return failure('PROMPT_NONE');
  }
  if (prompt.id !== promptId) {
    return failure('INVALID_PROMPT');
  }
  if (!prompt.options.includes(optionId as 'accept' | 'decline')) {
    return failure('INVALID_OPTION');
  }

  const reactor = findUnit(state, prompt.reactorId);
  const mover = findUnit(state, pending.moverId);
  if (!reactor || !mover || !isCreature(reactor)) {
    return failure('INVALID_PROMPT');
  }

  let nextState = state;
  let nextRng = rng;
  const events: GameEvent[] = [];

  if (optionId === 'accept') {
    const spent: CreatureState = {
      ...reactor,
      economy: { ...reactor.economy, reaction: false },
    };
    const resolution = resolveAttack(spent, mover, nextRng);
    nextRng = resolution.rng;
    events.push(...resolution.events);
    nextState = replaceUnits(nextState, [spent, resolution.target]);

    if (resolution.target.status !== 'active') {
      return {
        accepted: true,
        state: { ...nextState, pending: null, rng: nextRng },
        events,
        pendingPrompt: null,
        rng: nextRng,
      };
    }
  }

  const nextIndex = pending.index + 1;
  if (nextIndex < pending.queue.length) {
    nextState = {
      ...nextState,
      pending: { ...pending, index: nextIndex },
      rng: nextRng,
    };
    return {
      accepted: true,
      state: nextState,
      events,
      pendingPrompt: currentPrompt(nextState),
      rng: nextRng,
    };
  }

  const finished = completeMove({ ...nextState, rng: nextRng }, pending);
  return {
    accepted: true,
    state: finished.state,
    events: [...events, ...finished.events],
    pendingPrompt: null,
    rng: nextRng,
  };
}
