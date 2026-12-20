import type { Prompt, UnitState } from '../../shared/state.ts';
import { PixelButton, PixelModal } from '../components/Pixel.tsx';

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
    <PixelModal title="借机攻击" testId="prompt">
      <p>
        {reactor?.name ?? prompt.reactorId} 可以用反应攻击离开触及的{' '}
        {target?.name ?? prompt.targetId}。
      </p>
      <p className="pixel-muted small">消耗反应；拒绝不会消耗反应。</p>
      <div className="pixel-button-row modal-actions">
        <PixelButton
          variant="primary"
          disabled={busy}
          data-testid="prompt-accept"
          onClick={() => onRespond('accept')}
        >
          接受
        </PixelButton>
        <PixelButton
          variant="ghost"
          disabled={busy}
          data-testid="prompt-decline"
          onClick={() => onRespond('decline')}
        >
          放弃
        </PixelButton>
      </div>
    </PixelModal>
  );
}
