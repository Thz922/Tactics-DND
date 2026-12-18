import type {
  AbilityKey,
  CreatureState,
  DerivedSheet,
  DerivedValue,
  GameState,
  SpeedMode,
  UnitState,
} from '../../../../shared/state.ts';
import { isCreature } from '../../../../shared/state.ts';
import {
  abilityMod,
  abilityModValue,
  challengeProficiency,
  initiativeBonus,
  proficiencyBonusNumber,
  proficiencyBonusValue,
  saveBonus,
  skillBonus,
  skillAbility,
  spellSaveDC,
  totalLevel,
} from './abilities.ts';
import { armorClass } from './armor.ts';
import { attackBonus, damageBonus, weaponAction } from './attack.ts';
import { maxHp } from './hp.ts';
import { combine, collectModifiers, combineParts, modifiersFor, type BasePart, type ModifierTarget } from './modifiers.ts';
import { speedFor } from './speed.ts';

export {
  abilityMod,
  abilityModValue,
  challengeProficiency,
  initiativeBonus,
  proficiencyBonusNumber,
  proficiencyBonusValue,
  saveBonus,
  skillAbility,
  skillBonus,
  spellSaveDC,
  totalLevel,
};
export { armorClass };
export { attackBonus, damageBonus, weaponAction };
export { maxHp };
export { speedFor };
export {
  collectModifiers,
  combine,
  combineParts,
  modifiersFor,
  type BasePart,
  type ModifierTarget,
};

const SPEED_MODES: SpeedMode[] = ['walk', 'fly', 'swim', 'climb', 'burrow'];
const ABILITY_KEYS: AbilityKey[] = ['str', 'dex', 'con', 'int', 'wis', 'cha'];

export function speedRecord(unit: CreatureState): Record<string, DerivedValue> {
  const record: Record<string, DerivedValue> = {};
  for (const mode of SPEED_MODES) {
    const value = speedFor(unit, mode);
    if (mode === 'walk' || value.final > 0) {
      record[mode] = value;
    }
  }
  return record;
}

export function attackRecord(unit: CreatureState): Record<string, DerivedValue> {
  const record: Record<string, DerivedValue> = {};
  for (const action of unit.actions) {
    if (action.attack) {
      record[action.id] = attackBonus(unit, action);
    }
  }
  return record;
}

export function saveRecord(unit: CreatureState): Record<string, DerivedValue> {
  const record: Record<string, DerivedValue> = {};
  for (const key of ABILITY_KEYS) {
    record[key] = saveBonus(unit, key);
  }
  return record;
}

export function skillRecord(unit: CreatureState): Record<string, DerivedValue> {
  const keys = new Set<string>([
    ...unit.skillProficiencies.map((entry) => entry.skill),
    ...(unit.tier === 'character' ? unit.expertise : []),
  ]);
  const record: Record<string, DerivedValue> = {};
  for (const skill of [...keys].sort()) {
    record[skill] = skillBonus(unit, skill);
  }
  return record;
}

/** 为一个实例生成派生投影；生物含全套字段，物件的记录为空。 */
export function derivedSheetFor(unit: UnitState): DerivedSheet {
  if (!isCreature(unit)) {
    return {
      unitId: unit.id,
      ac: armorClass(unit),
      maxHp: maxHp(unit),
      initiative: { final: 0, breakdown: [] },
      proficiencyBonus: { final: 0, breakdown: [] },
      speed: {},
      attacks: {},
      saves: {},
      skills: {},
      spellSaveDC: null,
    };
  }

  return {
    unitId: unit.id,
    ac: armorClass(unit),
    maxHp: maxHp(unit),
    initiative: initiativeBonus(unit),
    proficiencyBonus: proficiencyBonusValue(unit),
    speed: speedRecord(unit),
    attacks: attackRecord(unit),
    saves: saveRecord(unit),
    skills: skillRecord(unit),
    spellSaveDC: spellSaveDC(unit),
  };
}

export function derivedSheets(state: GameState): DerivedSheet[] {
  return state.units.map(derivedSheetFor);
}
