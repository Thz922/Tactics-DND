import { describe, expect, it } from 'vitest';

import {
  abilityMod,
  armorClass,
  attackBonus,
  derivedSheetFor,
  maxHp,
  proficiencyBonusNumber,
  saveBonus,
  speedFor,
  weaponAction,
} from '../../engine/core/derive/index.ts';
import { GOBLIN_ID, HERO_ID, createEncounter } from '../../engine/core/scenario.ts';
import type {
  ArmorProfile,
  CharacterCore,
  CreatureState,
  EntityCore,
  EquippedItem,
  Modifier,
} from '../../shared/state.ts';

function hero(): CharacterCore {
  const unit = createEncounter(20261212).units.find((candidate) => candidate.id === HERO_ID);
  if (!unit || unit.tier !== 'character') {
    throw new Error('demo hero missing');
  }
  return unit;
}

function goblin(): EntityCore {
  const unit = createEncounter(20261212).units.find((candidate) => candidate.id === GOBLIN_ID);
  if (!unit || unit.tier !== 'entity') {
    throw new Error('demo goblin missing');
  }
  return unit;
}

function armorItem(profile: ArmorProfile, name = 'Armor'): EquippedItem {
  return {
    slot: 'armor',
    itemId: `test.armor.${name.toLowerCase()}`,
    name,
    armor: profile,
    shield: null,
    weapon: null,
    modifiers: [],
  };
}

function shieldItem(bonus: number): EquippedItem {
  return {
    slot: 'shield',
    itemId: 'test.shield',
    name: 'Shield',
    armor: null,
    shield: { bonus },
    weapon: null,
    modifiers: [],
  };
}

function withArmor(unit: CreatureState, items: EquippedItem[]): CreatureState {
  return { ...unit, equipment: items };
}

function withEffect(unit: CreatureState, modifiers: Modifier[]): CreatureState {
  return {
    ...unit,
    effects: [...unit.effects, { id: 'effect.test', effectId: 'test', sourceId: null, modifiers }],
  };
}

function modifier(overrides: Partial<Modifier> & Pick<Modifier, 'id' | 'target' | 'value'>): Modifier {
  return {
    op: 'add',
    bonusType: 'untyped',
    appliesTo: null,
    ...overrides,
  };
}

describe('ability modifiers', () => {
  it('matches the 5E floor((score - 10) / 2) table', () => {
    expect(abilityMod(1)).toBe(-5);
    expect(abilityMod(10)).toBe(0);
    expect(abilityMod(11)).toBe(0);
    expect(abilityMod(20)).toBe(5);
  });
});

describe('proficiency bonus', () => {
  it('derives character PB from total class level', () => {
    const base = hero();
    expect(proficiencyBonusNumber(base)).toBe(2);
    expect(
      proficiencyBonusNumber({
        ...base,
        classes: [{ classId: 'test.class', subclassId: null, level: 5 }],
      }),
    ).toBe(3);
    expect(
      proficiencyBonusNumber({
        ...base,
        classes: [{ classId: 'test.class', subclassId: null, level: 9 }],
      }),
    ).toBe(4);
    expect(
      proficiencyBonusNumber({
        ...base,
        classes: [{ classId: 'test.class', subclassId: null, level: 17 }],
      }),
    ).toBe(6);
  });

  it('derives monster PB from CR unless explicitly overridden', () => {
    const base = goblin();
    expect(proficiencyBonusNumber(base)).toBe(2);
    expect(
      proficiencyBonusNumber({ ...base, challenge: { rating: 5, xp: 1800 } }),
    ).toBe(3);
    expect(
      proficiencyBonusNumber({ ...base, challenge: { rating: 17, xp: 18000 } }),
    ).toBe(6);
    expect(
      proficiencyBonusNumber({ ...base, proficiencyOverride: 4 }),
    ).toBe(4);
  });
});

describe('armor class', () => {
  it('keeps the demo values', () => {
    expect(armorClass(hero()).final).toBe(16);
    expect(armorClass(goblin()).final).toBe(15);
  });

  it('supports unarmored, light, medium and heavy armor', () => {
    expect(armorClass(withArmor(hero(), [])).final).toBe(12); // 10 + DEX 2
    expect(
      armorClass(
        withArmor(hero(), [armorItem({ baseAc: 11, dexCap: null, category: 'light' })]),
      ).final,
    ).toBe(13);
    expect(
      armorClass(
        withArmor(hero(), [armorItem({ baseAc: 14, dexCap: 2, category: 'medium' })]),
      ).final,
    ).toBe(16);
    expect(
      armorClass(
        withArmor(hero(), [armorItem({ baseAc: 18, dexCap: 0, category: 'heavy' })]),
      ).final,
    ).toBe(18);

    const weak = { ...hero(), abilities: { ...hero().abilities, dex: 8 } };
    expect(
      armorClass(withArmor(weak, [armorItem({ baseAc: 16, dexCap: 0, category: 'heavy' })])).final,
    ).toBe(16);
  });

  it('adds shields and picks the best base calculation only once', () => {
    const armored = withArmor(hero(), [
      armorItem({ baseAc: 16, dexCap: 0, category: 'heavy' }, 'Chain'),
      shieldItem(2),
    ]);
    expect(armorClass(armored).final).toBe(18);

    const natural = { ...armored, defenses: { ...armored.defenses, naturalAc: 20 } };
    expect(armorClass(natural).final).toBe(22); // 天生 20 + 盾 2；护甲 16 不叠加
  });

  it('does not change AC for a zero-value condition (prone)', () => {
    const prone = withEffect(hero(), [modifier({ id: 'condition.prone', target: 'ac', value: 0 })]);
    expect(armorClass(prone).final).toBe(16);
  });
});

describe('modifier stacking', () => {
  it('does not stack two bonuses of the same bonusType', () => {
    const unit = withEffect(hero(), [
      modifier({ id: 'a', target: 'ac', value: 1, bonusType: 'armor' }),
      modifier({ id: 'b', target: 'ac', value: 1, bonusType: 'armor' }),
    ]);
    expect(armorClass(unit).final).toBe(17);
  });

  it('stacks untyped bonuses', () => {
    const unit = withEffect(hero(), [
      modifier({ id: 'a', target: 'ac', value: 1 }),
      modifier({ id: 'b', target: 'ac', value: 1 }),
    ]);
    expect(armorClass(unit).final).toBe(18);
  });

  it('lets a set modifier replace the value', () => {
    const unit = withEffect(hero(), [
      modifier({ id: 'grappled', target: 'speed', value: 0, op: 'set', appliesTo: 'walk' }),
      modifier({ id: 'boots', target: 'speed', value: 10, appliesTo: 'walk' }),
    ]);
    expect(speedFor(unit, 'walk').final).toBe(0);
  });
});

describe('attack, saves, hp, speed', () => {
  it('derives attack bonuses from ability, proficiency and magic', () => {
    const base = hero();
    const action = weaponAction(base);
    expect(action).not.toBeNull();
    if (!action) return;

    expect(attackBonus(base, action).final).toBe(5);

    const notProficient = {
      ...action,
      attack: action.attack ? { ...action.attack, proficient: false } : null,
    };
    expect(attackBonus(base, notProficient).final).toBe(3);

    const magic = {
      ...action,
      attack: action.attack ? { ...action.attack, magicBonus: 1 } : null,
    };
    expect(attackBonus(base, magic).final).toBe(6);
  });

  it('derives save proficiency and untyped save bonuses', () => {
    const base = hero();
    expect(saveBonus(base, 'str').final).toBe(5); // CON/STR 熟练：+3 + 2
    expect(saveBonus(base, 'dex').final).toBe(2); // 未熟练：+2

    const buffed = withEffect(base, [modifier({ id: 'bless', target: 'save', value: 1, appliesTo: 'dex' })]);
    expect(saveBonus(buffed, 'dex').final).toBe(3);
  });

  it('derives max HP from baseMaxHp plus modifiers without changing the base', () => {
    const base = hero();
    expect(maxHp(base).final).toBe(12);

    const buffed = withEffect(base, [modifier({ id: 'aid', target: 'maxHp', value: 5 })]);
    expect(maxHp(buffed).final).toBe(17);
    expect(buffed.baseMaxHp).toBe(12);
  });

  it('derives walk speed', () => {
    expect(speedFor(hero(), 'walk').final).toBe(30);
  });
});

describe('derived sheet', () => {
  it('is consistent with the individual derive functions and does not mutate state', () => {
    const base = hero();
    const before = JSON.stringify(base);
    const sheet = derivedSheetFor(base);

    expect(JSON.stringify(base)).toBe(before);
    expect(sheet.ac.final).toBe(armorClass(base).final);
    expect(sheet.maxHp.final).toBe(maxHp(base).final);
    expect(sheet.proficiencyBonus.final).toBe(proficiencyBonusNumber(base));
    expect(sheet.speed.walk?.final).toBe(speedFor(base, 'walk').final);
  });
});
