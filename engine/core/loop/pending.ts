import type { PendingFrame, PromptLike } from './contract.ts';

/** 栈顶 Prompt；没有挂起时返回 null。通用层不解释 Prompt 的内容。 */
export function topPrompt<P extends PromptLike>(
  state: { pending: readonly { prompt: P }[] },
): P | null {
  const frame = state.pending[state.pending.length - 1];
  return frame ? frame.prompt : null;
}

export function topFrame<D, P extends PromptLike>(
  pending: readonly PendingFrame<D, P>[],
): PendingFrame<D, P> | null {
  return pending[pending.length - 1] ?? null;
}
