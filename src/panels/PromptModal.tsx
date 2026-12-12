import type { Prompt, UnitState } from '../../shared/state.ts';

interface Props {
  prompt: Prompt;
  units: UnitState[];
  busy: boolean;
  onRespond: (optionId: string) => void;
}

export function PromptModal({ prompt, units, busy, onRespond }: Props) {
  const reactor = units.find((unit) => unit.id === prompt.reactorId);
  const target = units.find((unit) => unit.id === prompt.targetId);

  return (
    <div className="modal-backdrop" data-testid="prompt">
      <div className="modal">
        <h2>借机攻击</h2>
        <p>
          {reactor?.name ?? prompt.reactorId} 可以用反应攻击离开触及的{' '}
          {target?.name ?? prompt.targetId}。
        </p>
        <p className="muted small">消耗反应；拒绝不会消耗反应。</p>
        <div className="modal-actions">
          <button
            type="button"
            className="primary"
            disabled={busy}
            data-testid="prompt-accept"
            onClick={() => onRespond('accept')}
          >
            接受
          </button>
          <button
            type="button"
            className="ghost"
            disabled={busy}
            data-testid="prompt-decline"
            onClick={() => onRespond('decline')}
          >
            放弃
          </button>
        </div>
      </div>
    </div>
  );
}
