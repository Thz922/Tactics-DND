import { dispatchProbes } from '../probes/bus.ts';
import type { EffectRuntimeContext } from '../effects/contract.ts';
import type { AdvanceResult, BattleState, PromptLike, Ruleset } from './contract.ts';

/** 事件链最大深度与单次结算的事件上限，防止内容/规则写出无限触发。 */
export const MAX_EVENT_DEPTH = 16;
export const MAX_EVENTS_PER_SETTLEMENT = 256;

/**
 * 有界 FIFO 事件管线：事实事件先产出，再按固定顺序交给：
 *   1. ProbeBus：更新 accumulator Probe 状态（不产生业务事件）；
 *   2. 规则集 onEvent：未来 Trigger/Effect 的入口。
 * 钩子可以改状态并追加事件；追加事件进入队尾，深度 +1。
 */
export function dispatchEvents<
  S extends BattleState<P, D>,
  C,
  E,
  L,
  P extends PromptLike,
  D,
>(
  ruleset: Ruleset<S, C, E, L, P, D>,
  initialState: S,
  initialEvents: readonly E[],
  runtime?: EffectRuntimeContext,
): AdvanceResult<S, E> {
  let state = initialState;
  const queue = initialEvents.map((event) => ({ event, depth: 0 }));
  const emitted: E[] = [];

  while (queue.length > 0 && emitted.length < MAX_EVENTS_PER_SETTLEMENT) {
    const item = queue.shift();
    if (!item) {
      break;
    }
    emitted.push(item.event);

    if (item.depth >= MAX_EVENT_DEPTH) {
      continue;
    }

    const probed = dispatchProbes(ruleset.probes, state, item.event);
    state = probed.state;
    for (const skip of probed.skipped) {
      if (emitted.length >= MAX_EVENTS_PER_SETTLEMENT) {
        break;
      }
      const skipEvent = ruleset.probeSkippedEvent?.(skip);
      if (skipEvent !== undefined) {
        emitted.push(skipEvent);
      }
    }

    if (!ruleset.onEvent) {
      continue;
    }

    const hook = ruleset.onEvent(state, item.event, item.depth, runtime);
    state = hook.state;
    for (const child of hook.events) {
      if (emitted.length + queue.length < MAX_EVENTS_PER_SETTLEMENT) {
        queue.push({ event: child, depth: item.depth + 1 });
      }
    }
  }

  return { state, events: emitted };
}
