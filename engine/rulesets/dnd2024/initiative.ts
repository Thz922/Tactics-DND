import { rollD20, type RngState } from '../../../shared/rng.ts';
import type { CreatureState } from '../../../shared/state.ts';
import { initiativeBonus } from './derive/index.ts';

export interface InitiativeRoll {
  unitId: string;
  d20: number;
  modifier: number;
  total: number;
}

export interface InitiativeResult {
  order: string[];
  rolls: InitiativeRoll[];
  rng: RngState;
}

/**
 * 2024 先攻：d20 + DEX 调整值；同值先比 DEX 调整值，再按 id 字典序稳定排序。
 */
export function rollInitiative(units: CreatureState[], rng: RngState): InitiativeResult {
  let current = rng;
  const rolls: InitiativeRoll[] = [];

  for (const unit of units) {
    const roll = rollD20(current);
    current = roll.rng;
    const modifier = initiativeBonus(unit).final;
    rolls.push({ unitId: unit.id, d20: roll.value, modifier, total: roll.value + modifier });
  }

  const sorted = [...rolls].sort((a, b) => {
    if (b.total !== a.total) {
      return b.total - a.total;
    }
    if (b.modifier !== a.modifier) {
      return b.modifier - a.modifier;
    }
    return a.unitId < b.unitId ? -1 : a.unitId > b.unitId ? 1 : 0;
  });

  return { order: sorted.map((roll) => roll.unitId), rolls, rng: current };
}
