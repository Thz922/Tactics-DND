import type {
  Position,
  SpellOption,
  SpellSlotOption,
  UnitState,
} from '../../shared/state.ts';
import { PixelButton } from '../components/Pixel.tsx';
import {
  castingTimeLabel,
  componentsLabel,
  disabledReasonLabel,
  durationLabel,
  spellResolutionLabel,
  spellTargetLabel,
} from '../content/combatText.ts';

interface Props {
  options: SpellOption[];
  selectedIndex: number | null;
  selectedSlotIndex: number | null;
  targets: string[];
  areaOrigin: Position | null;
  axisDeg: number | null;
  units: UnitState[];
  busy: boolean;
  onSelectSlot: (slotIndex: number) => void;
  onAxisChange: (deg: number) => void;
  onToggleTarget: (unitId: string) => void;
  onConfirm: () => void;
  onCancel: () => void;
}

function unitName(units: UnitState[], id: string): string {
  return units.find((unit) => unit.id === id)?.name ?? id;
}

function shortPool(poolId: string): string {
  return poolId.replace(/^class\./, '');
}

function castLevelLabel(slot: SpellSlotOption | null): string {
  if (!slot) {
    return '未选择环位';
  }
  if (slot.slotLevel === 0) {
    return '戏法';
  }
  return slot.upcast > 0 ? `${slot.slotLevel} 环（升环 +${slot.upcast}）` : `${slot.slotLevel} 环`;
}

/** aimed 锥形的 UI 朝向调节步长（度）；引擎仍接受任意整数度。 */
export const SPELL_AXIS_STEP_DEG = 10;

function slotButtonLabel(slot: SpellSlotOption, showPool: boolean): string {
  if (slot.slotLevel === 0) {
    return '戏法';
  }
  const parts = [`${slot.slotLevel} 环`];
  if (slot.upcast > 0) {
    parts.push(`升环 +${slot.upcast}`);
  }
  if (slot.remaining > 0) {
    parts.push(`余 ${slot.remaining}`);
  }
  if (showPool && slot.poolId) {
    parts.push(shortPool(slot.poolId));
  }
  return parts.join(' · ');
}

/** 已选法术的环位/升环选择、目标/落点选择与确认阶段。 */
export function SpellPanel({
  options,
  selectedIndex,
  selectedSlotIndex,
  targets,
  areaOrigin,
  axisDeg,
  units,
  busy,
  onSelectSlot,
  onAxisChange,
  onToggleTarget,
  onConfirm,
  onCancel,
}: Props) {
  const selected = selectedIndex !== null ? (options[selectedIndex] ?? null) : null;
  const selectedSlot =
    selected && selectedSlotIndex !== null
      ? (selected.slotOptions[selectedSlotIndex] ?? null)
      : null;
  const selectedAvailable = selected?.available === true && selectedSlot?.available === true;
  const showPool =
    selected !== null &&
    new Set(
      selected.slotOptions
        .filter((slot) => slot.slotLevel > 0 && slot.poolId !== null)
        .map((slot) => slot.poolId),
    ).size > 1;

  let ready = false;
  if (selected && selectedAvailable && !busy) {
    if (selected.targeting.kind === 'self') {
      ready = true;
    } else if (selected.targeting.kind === 'unit') {
      ready = targets.length === 1 && targets.every((id) => selected.targets.includes(id));
    } else if (selected.targeting.kind === 'units') {
      ready =
        targets.length >= 1 &&
        targets.length <= (selected.targeting.maxTargets ?? 1) &&
        targets.every((id) => selected.targets.includes(id));
    } else if (selected.targeting.kind === 'area') {
      ready =
        areaOrigin !== null &&
        selected.areaOrigins.some((cell) => cell.x === areaOrigin.x && cell.y === areaOrigin.y);
    }
  }

  return (
    <div className="spell-panel" data-testid="spell-panel">
      {selected ? (
        <div className="spell-detail">
          <h4>
            {selected.name} · {castLevelLabel(selectedSlot)}
          </h4>
          <p className="spell-detail-constraints">
            {castingTimeLabel(selected)} · 成分 {componentsLabel(selected)} ·{' '}
            {spellTargetLabel(selected)} · {durationLabel(selected)}
            {selected.concentration ? ' · 专注' : ''} · {spellResolutionLabel(selected)}
          </p>
          {!selected.available || !selectedSlot?.available ? (
            <p className="pixel-error">
              不可用：
              {disabledReasonLabel(selected.disabledReason ?? selectedSlot?.disabledReason ?? null)}
            </p>
          ) : null}

          <div className="spell-slot-picker">
            <span className="spell-slot-picker-label">环位 / 升环</span>
            <div className="spell-slot-options" data-testid="spell-slot-options">
              {selected.slotOptions.map((slot, index) => {
                const active = index === selectedSlotIndex;
                return (
                  <button
                    key={`${slot.poolId ?? 'cantrip'}-${slot.slotLevel}-${index}`}
                    type="button"
                    className={`spell-slot-option${active ? ' is-selected' : ''}${
                      slot.available ? '' : ' is-disabled'
                    }`}
                    disabled={!slot.available}
                    data-testid={`spell-slot-option-${index}`}
                    title={
                      slot.available
                        ? slotButtonLabel(slot, showPool)
                        : disabledReasonLabel(slot.disabledReason)
                    }
                    onClick={() => onSelectSlot(index)}
                  >
                    {slotButtonLabel(slot, showPool)}
                  </button>
                );
              })}
            </div>
          </div>

          {selected.targeting.kind === 'self' ? (
            <p className="pixel-muted small">目标：自身，可直接施放。</p>
          ) : null}

          {selected.targeting.kind === 'unit' || selected.targeting.kind === 'units' ? (
            <div className="spell-targets">
              <p className="pixel-muted small">
                选择目标
                {selected.targeting.kind === 'units'
                  ? `（最多 ${selected.targeting.maxTargets ?? 1}）`
                  : ''}
                ：点击棋盘或列表
              </p>
              <div className="spell-target-list">
                {selected.targets.length === 0 ? (
                  <span className="pixel-muted small">无合法目标</span>
                ) : null}
                {selected.targets.map((targetId) => {
                  const chosen = targets.includes(targetId);
                  const multi = selected.targeting.kind === 'units';
                  return (
                    <button
                      key={targetId}
                      type="button"
                      className={`spell-target${chosen ? ' is-chosen' : ''}`}
                      onClick={() => onToggleTarget(targetId)}
                    >
                      {multi ? (chosen ? '☑' : '☐') : chosen ? '◉' : '○'}{' '}
                      {unitName(units, targetId)}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {selected.area?.shape === 'cone' && selected.area.axisMode === 'aimed' ? (
            <div
              className="spell-aim-controls"
              data-testid="spell-axis-controls"
              title={`鼠标滚轮向上逆时针、向下顺时针旋转 ${SPELL_AXIS_STEP_DEG}°`}
              onWheel={(event) => {
                if (event.deltaY === 0) {
                  return;
                }
                const delta = event.deltaY > 0 ? SPELL_AXIS_STEP_DEG : -SPELL_AXIS_STEP_DEG;
                onAxisChange((axisDeg ?? 0) + delta);
              }}
            >
              <span className="spell-slot-picker-label">
                锥形朝向 · {SPELL_AXIS_STEP_DEG}° 步进（滚轮/按钮）
              </span>
              <div className="spell-axis-stepper">
                <button
                  type="button"
                  className="spell-slot-option"
                  data-testid="spell-axis-dec"
                  title={`逆时针旋转 ${SPELL_AXIS_STEP_DEG}°（滚轮向上）`}
                  onClick={() => onAxisChange((axisDeg ?? 0) - SPELL_AXIS_STEP_DEG)}
                >
                  −{SPELL_AXIS_STEP_DEG}°
                </button>
                <strong className="spell-axis-value" data-testid="spell-axis-value">
                  {(axisDeg ?? 0) % 360}°
                </strong>
                <button
                  type="button"
                  className="spell-slot-option"
                  data-testid="spell-axis-inc"
                  title={`顺时针旋转 ${SPELL_AXIS_STEP_DEG}°（滚轮向下）`}
                  onClick={() => onAxisChange((axisDeg ?? 0) + SPELL_AXIS_STEP_DEG)}
                >
                  +{SPELL_AXIS_STEP_DEG}°
                </button>
              </div>
            </div>
          ) : null}

          {selected.targeting.kind === 'area' ? (
            <p className="pixel-muted small">
              在棋盘上点击淡灰合法落点，悬浮可预览范围
              {areaOrigin ? `：(${areaOrigin.x}, ${areaOrigin.y})` : '（尚未选择）'}
            </p>
          ) : null}

          <div className="pixel-button-row">
            <PixelButton
              variant="primary"
              disabled={!ready}
              data-testid="cast-confirm"
              onClick={onConfirm}
            >
              施放
            </PixelButton>
            <PixelButton variant="danger" onClick={onCancel}>
              返回
            </PixelButton>
          </div>
        </div>
      ) : (
        <p className="pixel-muted small">请先在右栏“选择法术”。</p>
      )}
    </div>
  );
}
