import type { AimOption } from '../../shared/aim.ts';
import type { AttackOption } from '../../shared/state.ts';
import { WeaponCard } from '../components/WeaponCard.tsx';
import { disabledReasonLabel, formatAimPoint, weaponKindLabel } from '../content/combatText.ts';
import { PixelButton } from '../components/Pixel.tsx';

interface Props {
  option: AttackOption | null;
  aim: AimOption | null;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/** 已选武器的目标确认卡片：保留武器卡片与统一选取提示，仅标记所选目标点坐标。 */
export function AttackPanel({ option, aim, busy, onConfirm, onCancel }: Props) {
  if (!option) {
    return (
      <div className="attack-panel" data-testid="attack-panel">
        <p className="pixel-muted small">请先在右栏“选择武器”。</p>
      </div>
    );
  }
  const validAim = aim !== null && option.available;
  const ready = validAim && !busy;
  return (
    <div className="attack-panel" data-testid="attack-panel">
      <div className="spell-detail">
        <h4>
          {option.name} · {weaponKindLabel(option.kind, option.method)}攻击
        </h4>
        <p className="spell-detail-constraints">
          点击任意淡黄色实线/虚线方格选取目标点
        </p>
        {aim ? (
          <p
            className="pixel-muted small attack-aim-coordinate"
            data-testid="attack-aim-coordinate"
          >
            目标点 {formatAimPoint(aim.requested)}
          </p>
        ) : null}
        {!option.available ? (
          <p className="pixel-error">
            不可用：{disabledReasonLabel(option.disabledReason)}
          </p>
        ) : null}
        <WeaponCard weapon={option} />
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
