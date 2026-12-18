import type {
  ActionEconomy,
  CreatureState,
  GameState,
  UnitState,
} from '../../../shared/state.ts';
import { isCreature } from '../../../shared/state.ts';
import { speedFor } from './derive/index.ts';
import { findUnit } from './grid.ts';

export function fullEconomy(unit: CreatureState): ActionEconomy {
  return {
    action: true,
    bonusAction: true,
    reaction: true,
    movementFt: speedFor(unit, 'walk').final,
    spellSlotUsed: false,
  };
}

export function resetEconomy(unit: UnitState): UnitState {
  if (!isCreature(unit)) {
    return unit;
  }
  return { ...unit, economy: fullEconomy(unit) };
}

export function activeUnit(state: GameState): CreatureState | undefined {
  const unitId = state.order[state.activeIndex];
  if (unitId === undefined) {
    return undefined;
  }
  const unit = findUnit(state, unitId);
  return unit && isCreature(unit) ? unit : undefined;
}

/** 2024：只有仍处于 active 的生物能接受自己回合内的命令。 */
export function isEligible(state: GameState, unitId: string): boolean {
  const unit = findUnit(state, unitId);
  return unit !== undefined && isCreature(unit) && unit.status === 'active';
}

/** 回合开始：重置行动经济；通用循环负责触发时机与事件顺序。 */
export function onTurnStart(
  state: GameState,
  unitId: string,
): { state: GameState; events: [] } {
  const units = state.units.map((unit) => (unit.id === unitId ? resetEconomy(unit) : unit));
  return { state: { ...state, units }, events: [] };
}

/** 回合结束钩子；持续效果/状态到期在后续阶段接入。 */
export function onTurnEnd(
  state: GameState,
): { state: GameState; events: [] } {
  return { state, events: [] };
}
