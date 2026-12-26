import type { AttackOption } from '../../shared/state.ts';
import { WeaponCard } from '../components/WeaponCard.tsx';
import { disabledReasonLabel } from '../content/combatText.ts';
import type { ChoicePreview } from '../state/useBattleSession.ts';

interface Props {
  options: AttackOption[];
  onSelect: (actionId: string) => void;
  onHover: (preview: ChoicePreview | null) => void;
}

/** 点击“攻击”后的第一阶段：选择武器/攻击动作，完成后才进入目标选择。 */
export function WeaponSelectPanel({ options, onSelect, onHover }: Props) {
  return (
    <div className="choice-select-panel" data-testid="weapon-select-panel">
      <p className="choice-select-hint">
        选择本次攻击使用的武器；确认后返回“选中对象”，在棋盘淡黄范围内点击任意格点作为请求落点（Esc 取消）。
      </p>
      {options.length === 0 ? (
        <p className="pixel-muted small">当前没有可用的攻击动作。</p>
      ) : null}
      <div className="choice-card-list">
        {options.map((option) => {
          const usable = option.available && option.aims.length > 0;
          const preview: ChoicePreview = {
            kind: 'attack',
            actionId: option.actionId,
          };
          return (
            <button
              key={option.actionId}
              type="button"
              className={`choice-card${usable ? '' : ' is-disabled'}`}
              disabled={!usable}
              data-testid={`weapon-choice-${option.actionId}`}
              onClick={() => onSelect(option.actionId)}
              onMouseEnter={() => onHover(preview)}
              onMouseLeave={() => onHover(null)}
              onFocus={() => onHover(preview)}
              onBlur={() => onHover(null)}
            >
              <WeaponCard weapon={option} />
              {!usable ? (
                <span className="choice-disabled-reason">
                  {disabledReasonLabel(option.disabledReason)}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
