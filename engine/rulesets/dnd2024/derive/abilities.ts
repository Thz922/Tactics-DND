import type {
  AbilityKey,
  CreatureState,
  DerivedValue,
} from '../../../../shared/state.ts';
import { combine, combineParts, modifiersFor, type BasePart } from './modifiers.ts';

/** 5E 能力调整值：floor((score - 10) / 2)。 */
export function abilityMod(score: number): number {
  return Math.floor((score - 10) / 2);
}

export function abilityModValue(unit: CreatureState, key: AbilityKey): number {
  return abilityMod(unit.abilities[key]);
}

export function totalLevel(unit: CreatureState): number {
  return unit.tier === 'character'
    ? unit.classes.reduce((sum, entry) => sum + entry.level, 0)
    : 0;
}

/** 怪物 CR → 熟练加值；CR < 1 一律 +2。 */
export function challengeProficiency(rating: number): number {
  if (rating < 1) {
    return 2;
  }
  return 2 + Math.floor((rating - 1) / 4);
}

export function proficiencyBonusNumber(unit: CreatureState): number {
  if (unit.tier === 'character') {
    const level = Math.max(1, totalLevel(unit));
    return 2 + Math.floor((level - 1) / 4);
  }
  if (unit.proficiencyOverride !== null) {
    return unit.proficiencyOverride;
  }
  return challengeProficiency(unit.challenge?.rating ?? 0);
}

export function proficiencyBonusValue(unit: CreatureState): DerivedValue {
  if (unit.tier === 'character') {
    const level = Math.max(1, totalLevel(unit));
    return combine(2 + Math.floor((level - 1) / 4), `角色等级 ${level}`, 'proficiency.level', []);
  }
  if (unit.proficiencyOverride !== null) {
    return combine(unit.proficiencyOverride, '内容显式熟练', 'proficiency.override', []);
  }
  const rating = unit.challenge?.rating ?? 0;
  return combine(challengeProficiency(rating), `CR ${rating}`, 'proficiency.cr', []);
}

export function saveBonus(unit: CreatureState, key: AbilityKey): DerivedValue {
  const parts: BasePart[] = [
    {
      sourceId: `ability.${key}`,
      label: `${key.toUpperCase()} 调整值`,
      value: abilityMod(unit.abilities[key]),
    },
  ];
  if (unit.saveProficiencies.includes(key)) {
    parts.push({ sourceId: 'proficiency.save', label: '豁免熟练', value: proficiencyBonusNumber(unit) });
  }
  return combineParts(parts, modifiersFor(unit, 'save', key));
}

export function initiativeBonus(unit: CreatureState): DerivedValue {
  const parts: BasePart[] = [
    {
      sourceId: 'ability.dex',
      label: 'DEX 调整值',
      value: abilityMod(unit.abilities.dex),
    },
  ];
  return combineParts(parts, modifiersFor(unit, 'initiative', null));
}

const SKILL_ABILITY: Record<string, AbilityKey> = {
  acrobatics: 'dex',
  animal_handling: 'wis',
  arcana: 'int',
  athletics: 'str',
  deception: 'cha',
  history: 'int',
  insight: 'wis',
  intimidation: 'cha',
  investigation: 'int',
  medicine: 'wis',
  nature: 'int',
  perception: 'wis',
  performance: 'cha',
  persuasion: 'cha',
  religion: 'int',
  sleight_of_hand: 'dex',
  stealth: 'dex',
  survival: 'wis',
};

export function skillAbility(skill: string): AbilityKey {
  return SKILL_ABILITY[skill] ?? 'int';
}

export function skillBonus(unit: CreatureState, skill: string): DerivedValue {
  const key = skillAbility(skill);
  const parts: BasePart[] = [
    {
      sourceId: `ability.${key}`,
      label: `${key.toUpperCase()} 调整值`,
      value: abilityMod(unit.abilities[key]),
    },
  ];

  const entry = unit.skillProficiencies.find((candidate) => candidate.skill === skill);
  if (entry?.proficient) {
    parts.push({ sourceId: 'proficiency.skill', label: '技能熟练', value: proficiencyBonusNumber(unit) });
  }
  if (entry?.expertise) {
    parts.push({ sourceId: 'proficiency.expertise', label: '专精', value: proficiencyBonusNumber(unit) });
  }

  return combineParts(parts, modifiersFor(unit, 'check', skill));
}

export function spellSaveDC(unit: CreatureState): DerivedValue | null {
  const ability =
    unit.tier === 'character'
      ? (unit.spellcasting?.sources[0]?.ability ?? null)
      : (unit.spellcasting?.ability ?? null);
  if (!ability) {
    return null;
  }
  const parts: BasePart[] = [
    { sourceId: 'base.dc', label: '基础 8', value: 8 },
    { sourceId: 'proficiency', label: '熟练', value: proficiencyBonusNumber(unit) },
    {
      sourceId: `ability.${ability}`,
      label: `${ability.toUpperCase()} 调整值`,
      value: abilityMod(unit.abilities[ability]),
    },
  ];
  return combineParts(parts, modifiersFor(unit, 'spellSaveDc', null));
}
