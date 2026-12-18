import type { DerivedValue, UnitState } from '../../../../shared/state.ts';
import { combine, modifiersFor } from './modifiers.ts';

/** 最大 HP = baseMaxHp + 修正；baseMaxHp 是显式写入的构成值。 */
export function maxHp(unit: UnitState): DerivedValue {
  const value = combine(unit.baseMaxHp, '基础最大 HP', 'hp.base', modifiersFor(unit, 'maxHp', null));
  return { ...value, final: Math.max(1, value.final) };
}
