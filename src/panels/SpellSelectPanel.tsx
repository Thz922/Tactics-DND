import type { SpellOption } from '../../shared/state.ts';
import {
  castingTimeLabel,
  componentsLabel,
  disabledReasonLabel,
  durationLabel,
  spellResolutionLabel,
  spellSchoolLabel,
  spellTargetLabel,
} from '../content/combatText.ts';
import type { ChoicePreview } from '../state/useBattleSession.ts';

interface Props {
  options: SpellOption[];
  onSelect: (index: number) => void;
  onHover: (preview: ChoicePreview | null) => void;
}

function ringLabel(option: SpellOption): string {
  if (option.baseLevel === 0) {
    return '戏法';
  }
  return `${option.baseLevel} 环`;
}

function availableLevelsLabel(option: SpellOption): string | null {
  const levels = [
    ...new Set(
      option.slotOptions
        .filter((slot) => slot.available && slot.slotLevel > 0)
        .map((slot) => slot.slotLevel),
    ),
  ].sort((a, b) => a - b);
  if (levels.length === 0) {
    return null;
  }
  return `可选 ${levels.map((level) => `${level} 环`).join(' / ')}`;
}

/** 点击“施法”后的第一阶段：选择要施放的法术与环位，完成后才进入目标/落点选择。 */
export function SpellSelectPanel({ options, onSelect, onHover }: Props) {
  return (
    <div className="choice-select-panel" data-testid="spell-select-panel">
      <p className="choice-select-hint">
        选择要施放的法术；确认后返回“选中对象”并选择目标或落点（Esc 取消）。
      </p>
      {options.length === 0 ? (
        <p className="pixel-muted small">当前没有可用的施法选项。</p>
      ) : null}
      <div className="choice-card-list">
        {options.map((option, index) => {
          const usable = option.available;
          const levelSummary = availableLevelsLabel(option);
          const preview: ChoicePreview = {
            kind: 'spell',
            optionIndex: index,
          };
          return (
            <button
              key={`${option.spellId}-${option.sourceId ?? ''}-${index}`}
              type="button"
              className={`choice-card spell-choice-card${usable ? '' : ' is-disabled'}`}
              disabled={!usable}
              data-testid={`spell-choice-${index}`}
              data-spell-id={option.spellId}
              onClick={() => onSelect(index)}
              onMouseEnter={() => onHover(preview)}
              onMouseLeave={() => onHover(null)}
              onFocus={() => onHover(preview)}
              onBlur={() => onHover(null)}
            >
              <span className="spell-choice-head">
                <strong>{option.name}</strong>
                <span className="spell-choice-ring">
                  {ringLabel(option)}
                  {levelSummary ? ` · ${levelSummary}` : ''}
                </span>
              </span>
              <span className="spell-choice-sub">
                {spellSchoolLabel(option.school)} · 施法时间 {castingTimeLabel(option)}
              </span>
              {option.description ? (
                <span className="spell-choice-desc">{option.description}</span>
              ) : null}
              <dl className="spell-choice-stats">
                <div>
                  <dt>目标</dt>
                  <dd>{spellTargetLabel(option)}</dd>
                </div>
                <div>
                  <dt>约束</dt>
                  <dd>
                    成分 {componentsLabel(option)} · {spellResolutionLabel(option)}
                  </dd>
                </div>
                <div>
                  <dt>持续</dt>
                  <dd>
                    {durationLabel(option)}
                    {option.concentration ? ' · 专注' : ''}
                    {option.ritual ? ' · 仪式' : ''}
                  </dd>
                </div>
              </dl>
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
