import type {
  AbilityKey,
  CreatureState,
  DerivedBackpackEntry,
  DerivedCondition,
  DerivedEquipment,
  DerivedEquipmentEffect,
  DerivedSheet,
  DerivedValue,
  GameState,
  SpeedMode,
  UnitState,
} from '../../../../shared/state.ts';
import { isCreature } from '../../../../shared/state.ts';
import type {
  CharacterRegistry,
  ItemRegistry,
} from '../../../core/actors/contract.ts';
import type { ConditionRegistry } from '../../../core/conditions/contract.ts';
import type { EffectRegistry } from '../../../core/effects/contract.ts';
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
import {
  attackBonus,
  damageBonus,
  weaponAction,
  weaponMethod,
  weaponProjection,
  weaponRecord,
  type WeaponContentContext,
} from './attack.ts';
import { maxHp } from './hp.ts';
import { combine, collectModifiers, combineParts, modifiersFor, rollBonusEntries, type BasePart, type ModifierTarget } from './modifiers.ts';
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
export { attackBonus, damageBonus, weaponAction, weaponMethod, weaponProjection, weaponRecord };
export type { WeaponContentContext };
export { maxHp };
export { speedFor };
export {
  collectModifiers,
  combine,
  combineParts,
  modifiersFor,
  rollBonusEntries,
  type BasePart,
  type ModifierTarget,
};

const SPEED_MODES: SpeedMode[] = ['walk', 'fly', 'swim', 'climb', 'burrow'];
const ABILITY_KEYS: AbilityKey[] = ['str', 'dex', 'con', 'int', 'wis', 'cha'];

export interface DeriveContentContext extends WeaponContentContext {
  items?: ItemRegistry;
  effects?: EffectRegistry;
  characters?: CharacterRegistry;
  conditions?: ConditionRegistry;
}

export function conditionRecords(
  unit: CreatureState,
  content: DeriveContentContext = {},
): DerivedCondition[] {
  return unit.conditions.map((instance) => {
    const definition = content.conditions?.get(instance.conditionId);
    const level = definition?.levels.find((entry) => entry.level === instance.level);
    return {
      instanceId: instance.id,
      conditionId: instance.conditionId,
      name: definition?.name ?? instance.conditionId,
      level: instance.level,
      maxLevel: definition?.levels.length ?? Math.max(instance.level, 1),
      levelName: level?.name ?? null,
      description: level?.description ?? definition?.description ?? null,
      modifiers: instance.modifiers.map((modifier) => ({ ...modifier })),
      duration: { ...instance.duration },
      color: definition?.presentation?.color ?? null,
      icon: definition?.presentation?.icon ?? null,
    };
  });
}

function shortEffectName(effectId: string): string {
  return effectId.split('.').at(-1) ?? effectId;
}

function shortContentId(contentId: string): string {
  return contentId.split('.').at(-1) ?? contentId;
}

export function abilityModRecord(unit: CreatureState): Record<string, DerivedValue> {
  const record: Record<string, DerivedValue> = {};
  for (const key of ABILITY_KEYS) {
    record[key] = combine(
      abilityMod(unit.abilities[key]),
      `${key.toUpperCase()} 调整值`,
      `ability.${key}`,
      [],
    );
  }
  return record;
}

export function equipmentRecord(
  unit: CreatureState,
  content: DeriveContentContext = {},
): DerivedEquipment[] {
  return unit.equipment.map((equipped) => {
    const definition = content.items?.get(equipped.itemId);
    const effects: DerivedEquipmentEffect[] = [];
    if (definition) {
      for (const entry of definition.effects ?? []) {
        if (!('effectId' in entry)) {
          continue;
        }
        const effectDefinition = content.effects?.get(entry.effectId);
        effects.push({
          id: entry.effectId,
          name: effectDefinition?.name ?? shortEffectName(entry.effectId),
          description: effectDefinition?.description ?? null,
        });
      }
    } else {
      for (const instance of unit.effects) {
        if (instance.sourceId !== equipped.itemId) {
          continue;
        }
        const effectDefinition = content.effects?.get(instance.effectId);
        effects.push({
          id: instance.effectId,
          name: effectDefinition?.name ?? shortEffectName(instance.effectId),
          description: effectDefinition?.description ?? null,
        });
      }
    }
    return {
      slot: equipped.slot,
      itemId: equipped.itemId,
      name: definition?.name ?? equipped.name,
      description: definition?.description ?? null,
      category: definition?.category ?? null,
      rarity: definition?.rarity ?? null,
      hands: equipped.hands,
      effects,
      modifiers: equipped.modifiers,
    };
  });
}

/**
 * 角色内容初始背包的只读展示投影；运行期背包（拾取/放入）尚未实现。
 * 背包条目与嵌套容器按深度递归展开，物品名来自注入的 ItemRegistry。
 */
export function backpackRecord(
  unit: UnitState,
  content: DeriveContentContext = {},
): DerivedBackpackEntry[] {
  if (unit.tier !== 'character') {
    return [];
  }
  const definition = content.characters?.get(unit.contentId);
  const backpack = definition?.backpack;
  if (!backpack) {
    return [];
  }
  const entries: DerivedBackpackEntry[] = [];
  const visit = (
    current: NonNullable<typeof backpack>,
    depth: number,
  ): void => {
    if (depth > 4) {
      return;
    }
    for (const entry of current.entries) {
      const item = content.items?.get(entry.itemId);
      entries.push({
        itemId: entry.itemId,
        name: item?.name ?? shortContentId(entry.itemId),
        description: item?.description ?? null,
        quantity: entry.quantity,
        depth,
      });
      if (entry.container) {
        visit(entry.container, depth + 1);
      }
    }
  };
  visit(backpack, 0);
  return entries;
}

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
export function derivedSheetFor(
  unit: UnitState,
  content: DeriveContentContext = {},
): DerivedSheet {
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
      abilityMods: {},
      equipment: [],
      weapons: [],
      backpack: [],
      conditions: [],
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
    abilityMods: abilityModRecord(unit),
    equipment: equipmentRecord(unit, content),
    weapons: weaponRecord(unit, content),
    backpack: backpackRecord(unit, content),
    conditions: conditionRecords(unit, content),
  };
}

export function derivedSheets(
  state: GameState,
  content: DeriveContentContext = {},
): DerivedSheet[] {
  return state.units.map((unit) => derivedSheetFor(unit, content));
}
