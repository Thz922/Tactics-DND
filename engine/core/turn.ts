import type {
  ActionEconomy,
  CreatureState,
  GameEvent,
  GameState,
  UnitState,
} from '../../shared/state.ts';
import { isCreature } from '../../shared/state.ts';
import { speedFor } from './derive/index.ts';
import { findUnit } from './grid.ts';

export function fullEconomy(unit: CreatureState): ActionEconomy {
  return {
    action: true,
    bonusAction: true,
    reaction: true,
    movementFt: speedFor(unit, 'walk').final,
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

/**
 * 从 fromIndex 之后找下一个存活单位；绕回时 wrapped = true。
 * 若只剩当前单位存活，返回自身且 wrapped = true（进入下一轮）。
 */
export function nextAliveIndex(
  order: string[],
  units: UnitState[],
  fromIndex: number,
): { index: number; wrapped: boolean } | null {
  if (order.length === 0) {
    return null;
  }

  for (let step = 1; step <= order.length; step += 1) {
    const index = (fromIndex + step) % order.length;
    const unitId = order[index];
    if (unitId === undefined) {
      continue;
    }
    const unit = units.find((candidate) => candidate.id === unitId);
    if (unit?.status === 'active') {
      return { index, wrapped: fromIndex + step >= order.length };
    }
  }

  return null;
}

/** 开始某单位的回合：重置行动经济并产出 TurnStarted。 */
export function beginTurn(
  state: GameState,
  index: number,
  round: number,
): { state: GameState; events: GameEvent[] } {
  const unitId = state.order[index];
  if (unitId === undefined) {
    return { state, events: [] };
  }

  const units = state.units.map((unit) => (unit.id === unitId ? resetEconomy(unit) : unit));
  const next: GameState = { ...state, activeIndex: index, round, units };

  return {
    state: next,
    events: [{ kind: 'TurnStarted', unitId, round }],
  };
}
