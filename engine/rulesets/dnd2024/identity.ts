import type { UnitState } from '../../../shared/state.ts';
import { isCreature } from '../../../shared/state.ts';

/** 5E 敌对判定：faction 不同即敌对；相同即友方。 */
export function isHostile(a: UnitState, b: UnitState): boolean {
  return a.faction !== b.faction;
}

/** 仍在场景中且未倒下/未破坏。 */
export function isActive(unit: UnitState): boolean {
  return unit.status === 'active';
}

export function isActiveCreature(unit: UnitState): boolean {
  return isCreature(unit) && unit.status === 'active';
}
