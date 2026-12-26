import { hashState } from '../../../shared/hash.ts';
import type { EffectRegistry } from '../effects/contract.ts';
import type {
  AdvanceResult,
  BattleResult,
  BattleState,
  PendingFrame,
  PromptLike,
  RulesOutcome,
  Ruleset,
  Suspension,
} from './contract.ts';
import { dispatchEvents } from './events.ts';
import { advanceTurn, beginEncounter } from './lifecycle.ts';
import { topFrame, topPrompt } from './pending.ts';

export type { BattleResult } from './contract.ts';

export interface BattleEngineOptions {
  effects?: EffectRegistry;
}

export interface BattleEngine<
  S extends BattleState<P, D>,
  C,
  E,
  L,
  P extends PromptLike,
  D,
> {
  readonly ruleset: Ruleset<S, C, E, L, P, D>;
  start(state: S): AdvanceResult<S, E>;
  applyCommand(state: S, command: C): BattleResult<S, E, P>;
  respond(state: S, promptId: string, optionId: string): BattleResult<S, E, P>;
  preview(state: S, command: C): BattleResult<S, E, P>;
  legal(state: S): L;
  sheets(state: S): unknown;
  prompt(state: S): P | null;
}

function rejected<S extends BattleState<P, D>, E, P extends PromptLike, D>(
  state: S,
  reason: string,
): BattleResult<S, E, P> {
  return { accepted: false, state, reason, hash: hashState(state) };
}

function accepted<S extends BattleState<P, D>, E, P extends PromptLike, D>(
  state: S,
  events: E[],
): BattleResult<S, E, P> {
  return {
    accepted: true,
    state,
    events,
    pendingPrompt: topPrompt(state),
    hash: hashState(state),
  };
}

/**
 * 绑定一个规则集，得到纯函数战斗引擎。
 * 单机、联机、回放与测试都只通过这个入口结算。
 */
export function createBattleEngine<
  S extends BattleState<P, D>,
  C,
  E,
  L,
  P extends PromptLike,
  D,
>(
  ruleset: Ruleset<S, C, E, L, P, D>,
  options: BattleEngineOptions = {},
): BattleEngine<S, C, E, L, P, D> {
  const runtime = { effects: options.effects };
  function attachFrame(
    state: S,
    restPending: PendingFrame<D, P>[],
    suspension: Suspension<D, P>,
  ): S {
    const promptSeq = state.promptSeq + 1;
    const id = `prompt:${promptSeq}`;
    const prompt = { ...suspension.prompt, id } as P;
    const frame: PendingFrame<D, P> = {
      id,
      kind: suspension.kind,
      prompt,
      resume: suspension.resume,
    };
    return {
      ...state,
      promptSeq,
      pending: [...restPending, frame],
    } as S;
  }

  function commit(
    previousState: S,
    restPending: PendingFrame<D, P>[],
    outcome: Extract<RulesOutcome<S, E, P, D>, { accepted: true }>,
  ): { state: S; events: E[] } {
    let nextState = { ...outcome.state, pending: restPending } as S;
    const dispatched = dispatchEvents(ruleset, nextState, outcome.events, runtime);
    nextState = dispatched.state;
    const events = dispatched.events;

    if (outcome.suspend) {
      nextState = attachFrame(nextState, restPending, outcome.suspend);
    }

    if (nextState.phase !== 'ended') {
      const outcomeValue = ruleset.checkOutcome(nextState);
      if (outcomeValue) {
        nextState = { ...nextState, phase: 'ended', outcome: outcomeValue } as S;
        const ended = dispatchEvents(
          ruleset,
          nextState,
          [ruleset.lifecycleEvent({ kind: 'EncounterEnded', outcome: outcomeValue })],
          runtime,
        );
        nextState = ended.state;
        events.push(...ended.events);
      }
    }

    // 当前行动者在自己的回合中死亡/失能：自动推进，避免 NOT_ACTIVE 死锁。
    if (nextState.phase === 'turn' && nextState.pending.length === 0) {
      const activeId = nextState.order[nextState.activeIndex];
      if (activeId !== undefined && !ruleset.isEligible(nextState, activeId)) {
        const advanced = advanceTurn(ruleset, nextState);
        if (advanced.accepted) {
          const dispatchedNext = dispatchEvents(ruleset, advanced.state, advanced.events, runtime);
          nextState = dispatchedNext.state;
          events.push(...dispatchedNext.events);
          if (nextState.phase !== 'ended') {
            const outcomeValue = ruleset.checkOutcome(nextState);
            if (outcomeValue) {
              nextState = { ...nextState, phase: 'ended', outcome: outcomeValue } as S;
              const ended = dispatchEvents(
                ruleset,
                nextState,
                [ruleset.lifecycleEvent({ kind: 'EncounterEnded', outcome: outcomeValue })],
                runtime,
              );
              nextState = ended.state;
              events.push(...ended.events);
            }
          }
        }
      }
    }

    if (ruleset.afterCommit) {
      nextState = ruleset.afterCommit(previousState, nextState, events);
    }

    return { state: nextState, events };
  }

  function start(state: S): AdvanceResult<S, E> {
    const begun = beginEncounter(ruleset, state);
    const dispatched = dispatchEvents(ruleset, begun.state, begun.events, runtime);
    let nextState = dispatched.state;
    const events = dispatched.events;

    if (nextState.phase !== 'ended') {
      const outcomeValue = ruleset.checkOutcome(nextState);
      if (outcomeValue) {
        nextState = { ...nextState, phase: 'ended', outcome: outcomeValue } as S;
        const ended = dispatchEvents(
          ruleset,
          nextState,
          [ruleset.lifecycleEvent({ kind: 'EncounterEnded', outcome: outcomeValue })],
          runtime,
        );
        nextState = ended.state;
        events.push(...ended.events);
      }
    }

    if (ruleset.afterCommit) {
      nextState = ruleset.afterCommit(state, nextState, events);
    }

    return { state: nextState, events };
  }

  function applyCommand(state: S, command: C): BattleResult<S, E, P> {
    if (state.phase === 'ended') {
      return rejected(state, 'ENCOUNTER_ENDED');
    }
    if (state.pending.length > 0) {
      return rejected(state, 'PENDING_PROMPT');
    }

    const outcome = ruleset.handleCommand(state, command);
    if (!outcome.accepted) {
      return rejected(state, outcome.reason);
    }
    const committed = commit(state, state.pending, outcome);
    return accepted(committed.state, committed.events);
  }

  function respond(state: S, promptId: string, optionId: string): BattleResult<S, E, P> {
    const frame = topFrame(state.pending);
    if (!frame) {
      return rejected(state, 'PROMPT_NONE');
    }
    if (frame.id !== promptId) {
      return rejected(state, 'INVALID_PROMPT');
    }

    const restPending = state.pending.slice(0, -1);
    const base = { ...state, pending: restPending } as S;
    const outcome = ruleset.respond(base, frame, { promptId, optionId });
    if (!outcome.accepted) {
      return rejected(state, outcome.reason);
    }
    const committed = commit(state, restPending, outcome);
    return accepted(committed.state, committed.events);
  }

  return {
    ruleset,
    start,
    applyCommand,
    respond,
    preview: applyCommand,
    legal: (state) => ruleset.legal(state),
    sheets: (state) => ruleset.sheets(state),
    prompt: (state) => topPrompt(state),
  };
}
