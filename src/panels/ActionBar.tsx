import { PixelButton } from '../components/Pixel.tsx';
import type { InteractionMode } from '../state/useBattleSession.ts';

interface Props {
  mode: InteractionMode;
  canMove: boolean;
  /** 已选中蓝色可移动格并形成移动预览；仅此时可确认移动。 */
  movePending: boolean;
  canAttack: boolean;
  canCast: boolean;
  canEndTurn: boolean;
  busy: boolean;
  locked: boolean;
  showHints: boolean;
  onMove: () => void;
  onAttack: () => void;
  onCast: () => void;
  onEndTurn: () => void;
  onResync: () => void;
  onCancel: () => void;
}

/** 动作描述表驱动；后续新动作（Dash/Dodge/UseObject 等）在此扩展。 */
export function ActionBar({
  mode,
  canMove,
  movePending,
  canAttack,
  canCast,
  canEndTurn,
  busy,
  locked,
  showHints,
  onMove,
  onAttack,
  onCast,
  onEndTurn,
  onResync,
  onCancel,
}: Props) {
  const disabled = busy || locked;
  return (
    <section className="action-bar" data-testid="action-bar">
      <div className="action-main">
        <PixelButton
          variant="ghost"
          active={movePending}
          disabled={disabled || !canMove || !movePending}
          onClick={onMove}
          title={showHints ? '快捷键 M（先点击蓝色格预览目标）' : undefined}
        >
          移动{showHints ? ' [M]' : ''}
        </PixelButton>
        <PixelButton
          variant="ghost"
          active={mode === 'attack'}
          disabled={disabled || !canAttack}
          onClick={onAttack}
          title={showHints ? '快捷键 A' : undefined}
        >
          攻击{showHints ? ' [A]' : ''}
        </PixelButton>
        <PixelButton
          variant="ghost"
          active={mode === 'spell'}
          disabled={disabled || !canCast}
          onClick={onCast}
          title={showHints ? '快捷键 C' : undefined}
        >
          施法{showHints ? ' [C]' : ''}
        </PixelButton>
      </div>
      <div className="action-main">
        <PixelButton
          variant="primary"
          data-testid="end-turn"
          disabled={disabled || !canEndTurn}
          onClick={onEndTurn}
          title={showHints ? '快捷键 E' : undefined}
        >
          结束回合{showHints ? ' [E]' : ''}
        </PixelButton>
        <PixelButton variant="ghost" disabled={busy} onClick={onResync}>
          重同步
        </PixelButton>
        {mode !== 'inspect' || movePending ? (
          <PixelButton variant="danger" disabled={busy} onClick={onCancel}>
            取消
          </PixelButton>
        ) : null}
      </div>
    </section>
  );
}
