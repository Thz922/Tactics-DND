import type { AimOption } from '../../shared/aim.ts';
import type {
  Position,
  SpellOption,
  SpellSlotOption,
  UnitState,
} from '../../shared/state.ts';
import { PixelButton } from '../components/Pixel.tsx';
import {
  aimBlockerLabel,
  disabledReasonLabel,
  formatAimPoint,
} from '../content/combatText.ts';
import { SpellCard } from '../components/SpellCard.tsx';

interface Props {
  options: SpellOption[];
  selectedIndex: number | null;
  selectedSlotIndex: number | null;
  aims: Position[];
  areaOrigin: Position | null;
  axisDeg: number | null;
  units: UnitState[];
  busy: boolean;
  onSelectSlot: (slotIndex: number) => void;
  onAxisChange: (deg: number) => void;
  onToggleAim: (position: Position) => void;
  onConfirm: () => void;
  onCancel: () => void;
}

function unitNames(units: UnitState[], ids: readonly string[]): string {
  if (ids.length === 0) {
    return '无目标';
  }
  return ids
    .map((id) => units.find((unit) => unit.id === id)?.name ?? id)
    .join('、');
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

function samePosition(a: Position, b: Position): boolean {
  return a.x === b.x && a.y === b.y && (a.z ?? 1) === (b.z ?? 1);
}

function posLabel(position: Position): string {
  return formatAimPoint(position);
}

function aimFor(option: SpellOption, position: Position): AimOption | null {
  return option.aims.find((aim) => samePosition(aim.requested, position)) ?? null;
}

function aimSummary(option: SpellOption, aim: AimOption, units: UnitState[]): string {
  const corrected =
    aim.impact.x !== aim.requested.x ||
    aim.impact.y !== aim.requested.y ||
    (aim.impact.z ?? 1) !== (aim.requested.z ?? 1) ||
    aim.blockedBy !== null;
  const impact = corrected
    ? ` → 实际落点 ${posLabel(aim.impact)}（${aim.blockedBy ? aimBlockerLabel(aim.blockedBy) : '落点修正'}）`
    : '（可达）';
  if (option.area) {
    return `请求落点 ${posLabel(aim.requested)}${impact}`;
  }
  return `请求目标点 ${posLabel(aim.requested)}${impact} · 目标：${unitNames(units, aim.targetIds)}`;
}

/** 已选法术的环位/升环选择、请求目标点/落点选择与确认阶段。 */
export function SpellPanel({
  options,
  selectedIndex,
  selectedSlotIndex,
  aims,
  areaOrigin,
  axisDeg,
  units,
  busy,
  onSelectSlot,
  onAxisChange,
  onToggleAim,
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
      ready = aims.length === 1 && aims.every((cell) => aimFor(selected, cell) !== null);
    } else if (selected.targeting.kind === 'units') {
      ready =
        aims.length >= 1 &&
        aims.length <= (selected.targeting.maxTargets ?? 1) &&
        aims.every((cell) => aimFor(selected, cell) !== null);
    } else if (selected.targeting.kind === 'area') {
      const needsOrigin = selected.area?.originKind === 'selected';
      const originOk =
        !needsOrigin ||
        (areaOrigin !== null &&
          selected.areaOrigins.some((cell) => samePosition(cell, areaOrigin)));
      const axisOk =
        selected.area?.axisMode !== 'aimed' || axisDeg !== null;
      ready = originOk && axisOk;
    }
  }

  const selectedAims =
    selected && selected.targeting.kind !== 'area'
      ? aims.map((cell) => ({ cell, aim: aimFor(selected, cell) }))
      : [];

  return (
    <div className="spell-panel" data-testid="spell-panel">
      {selected ? (
        <div className="spell-detail">
          <SpellCard
            spell={selected}
            heading="h4"
            title={`${selected.name} · ${castLevelLabel(selectedSlot)}`}
          />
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
                点击任意淡黄色实线/虚线方格选取目标点；
                {selected.targeting.kind === 'unit'
                  ? '可选取 1 个目标'
                  : `至多选取 ${selected.targeting.maxTargets ?? 1} 个目标`}
              </p>
              {selectedAims.length > 0 ? (
                <div className="spell-target-list">
                  {selectedAims.map(({ cell, aim }) => (
                    <button
                      key={`${cell.x},${cell.y},${cell.z ?? 1}`}
                      type="button"
                      className="spell-target is-chosen"
                      onClick={() => onToggleAim(cell)}
                    >
                      ◉ {aim ? aimSummary(selected, aim, units) : posLabel(cell)}（点击移除）
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          {(selected.area?.shape === 'cone' || selected.area?.shape === 'line') &&
          selected.area.axisMode === 'aimed' ? (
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
                锥形/直线朝向 · {SPELL_AXIS_STEP_DEG}° 步进（滚轮/按钮）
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
              点击任意淡黄色实线/虚线方格选取目标点
              {selected.area?.originKind === 'selected' ? '' : '（区域原点由法术决定）'}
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
