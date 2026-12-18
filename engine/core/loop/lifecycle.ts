import type {
  AdvanceResult,
  BattleState,
  LifecycleEvent,
  PromptLike,
  Ruleset,
} from './contract.ts';

export interface TurnAdvance<S, E> {
  accepted: true;
  state: S;
  events: E[];
}

export type TurnAdvanceResult<S, E> = TurnAdvance<S, E> | { accepted: false; reason: string };

function nextEligibleIndex<
  S extends BattleState<P, D>,
  C,
  E,
  L,
  P extends PromptLike,
  D,
>(
  ruleset: Ruleset<S, C, E, L, P, D>,
  state: S,
  fromIndex: number,
): { index: number; wrapped: boolean } | null {
  const length = state.order.length;
  if (length === 0) {
    return null;
  }

  for (let step = 1; step <= length; step += 1) {
    const index = (fromIndex + step) % length;
    const unitId = state.order[index];
    if (unitId === undefined) {
      continue;
    }
    if (ruleset.isEligible(state, unitId)) {
      return { index, wrapped: fromIndex + step >= length };
    }
  }

  return null;
}

function firstEligibleIndex<
  S extends BattleState<P, D>,
  C,
  E,
  L,
  P extends PromptLike,
  D,
>(ruleset: Ruleset<S, C, E, L, P, D>, state: S): number | null {
  for (let index = 0; index < state.order.length; index += 1) {
    const unitId = state.order[index];
    if (unitId !== undefined && ruleset.isEligible(state, unitId)) {
      return index;
    }
  }
  return null;
}

/**
 * 开始一场遭遇：投先攻 → 写 order/round → RoundStarted → 第一个单位 TurnStart。
 * 顺序由通用层固定；怎么掷先攻、怎么重置经济由规则集钩子决定。
 */
export function beginEncounter<
  S extends BattleState<P, D>,
  C,
  E,
  L,
  P extends PromptLike,
  D,
>(
  ruleset: Ruleset<S, C, E, L, P, D>,
  state: S,
): AdvanceResult<S, E> {
  const lc = (event: LifecycleEvent): E => ruleset.lifecycleEvent(event);
  const events: E[] = [lc({ kind: 'EncounterStarted' })];
  const initial = ruleset.rollInitiative(state);
  events.push(...initial.events);

  let nextState: S = {
    ...initial.state,
    order: initial.order,
    phase: 'turn',
    outcome: null,
    round: 1,
    activeIndex: 0,
    pending: [],
  };
  events.push(lc({ kind: 'RoundStarted', round: 1 }));

  const first = firstEligibleIndex(ruleset, nextState);
  if (first !== null) {
    const unitId = nextState.order[first];
    if (unitId !== undefined) {
      nextState = { ...nextState, activeIndex: first };
      const started = ruleset.onTurnStart(nextState, unitId, 1);
      nextState = started.state;
      events.push(...started.events, lc({ kind: 'TurnStarted', unitId, round: 1 }));
    }
  }

  return { state: nextState, events };
}

/**
 * 显式结束当前行动者回合并推进到下一个可行动单位；顺序回绕则推进轮数。
 * 规则集负责 onTurnEnd/onTurnStart 钩子，通用层固定事件顺序与轮转规则。
 */
export function advanceTurn<
  S extends BattleState<P, D>,
  C,
  E,
  L,
  P extends PromptLike,
  D,
>(
  ruleset: Ruleset<S, C, E, L, P, D>,
  state: S,
): TurnAdvanceResult<S, E> {
  const actorId = state.order[state.activeIndex];
  if (actorId === undefined) {
    return { accepted: false, reason: 'NO_ACTIVE_UNIT' };
  }

  const lc = (event: LifecycleEvent): E => ruleset.lifecycleEvent(event);
  const ended = ruleset.onTurnEnd(state, actorId, state.round);
  let nextState = ended.state;
  const events: E[] = [...ended.events, lc({ kind: 'TurnEnded', unitId: actorId })];

  const next = nextEligibleIndex(ruleset, nextState, state.activeIndex);
  if (!next) {
    return { accepted: false, reason: 'NO_ALIVE_UNITS' };
  }

  let round = state.round;
  if (next.wrapped) {
    events.push(lc({ kind: 'RoundEnded', round }));
    round += 1;
    events.push(lc({ kind: 'RoundStarted', round }));
  }

  const nextUnitId = nextState.order[next.index];
  if (nextUnitId === undefined) {
    return { accepted: false, reason: 'NO_ALIVE_UNITS' };
  }

  nextState = { ...nextState, activeIndex: next.index, round };
  const started = ruleset.onTurnStart(nextState, nextUnitId, round);
  nextState = started.state;
  events.push(...started.events, lc({ kind: 'TurnStarted', unitId: nextUnitId, round }));

  return { accepted: true, state: nextState, events };
}

