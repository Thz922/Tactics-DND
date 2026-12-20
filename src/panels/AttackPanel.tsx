import type { AttackOption, UnitState } from '../../shared/state.ts';
import { WeaponCard } from '../components/WeaponCard.tsx';
import { disabledReasonLabel } from '../content/combatText.ts';
import { PixelButton } from '../components/Pixel.tsx';

interface Props {
  option: AttackOption | null;
  targetId: string | null;
  units: UnitState[];
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

function unitName(units: UnitState[], id: string): string {
  return units.find((unit) => unit.id === id)?.name ?? id;
}

/** 已选武器的目标确认卡片：覆盖“行动”卡片，确认后才发送 Attack。 */
export function AttackPanel({ option, targetId, units, busy, onConfirm, onCancel }: Props) {
  if (!option) {
    return (
      <div className="attack-panel" data-testid="attack-panel">
        <p className="pixel-muted small">请先在右栏“选择武器”。</p>
      </div>
    );
  }
  const validTarget =
    targetId !== null && option.available && option.targets.includes(targetId);
  const ready = validTarget && !busy;
  return (
    <div className="attack-panel" data-testid="attack-panel">
      <div className="spell-detail">
        <h4>{option.name} · 武器攻击</h4>
        <p className="spell-detail-constraints">
          范围 {option.rangeFt}
          {option.longRangeFt !== null && option.longRangeFt !== option.rangeFt
            ? `/${option.longRangeFt}`
            : ''}{' '}
          尺 · 点击棋盘上的淡红目标后确认
        </p>
        {!option.available ? (
          <p className="pixel-error">
            不可用：{disabledReasonLabel(option.disabledReason)}
          </p>
        ) : null}
        <WeaponCard weapon={option} />
        <p className="pixel-muted small" data-testid="attack-target">
          {validTarget
            ? `已选目标：${unitName(units, targetId)}`
            : option.targets.length === 0
              ? '范围内没有合法目标'
              : '尚未选择目标'}
        </p>
        <div className="pixel-button-row">
          <PixelButton
            variant="primary"
            disabled={!ready}
            data-testid="attack-confirm"
            onClick={onConfirm}
          >
            执行攻击
          </PixelButton>
          <PixelButton variant="danger" onClick={onCancel}>
            返回
          </PixelButton>
        </div>
      </div>
    </div>
  );
}
