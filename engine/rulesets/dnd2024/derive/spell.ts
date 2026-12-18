import type { AbilityKey, CreatureState, DerivedValue } from '../../../../shared/state.ts';
import { abilityModValue, proficiencyBonusNumber } from './abilities.ts';
import { combineParts, modifiersFor, type BasePart } from './modifiers.ts';

/** 2024 法术攻击加值：施法属性调整值 + 熟练加值（+ 适用 modifiers）。 */
export function spellAttackBonus(
  caster: CreatureState,
  ability: AbilityKey,
): DerivedValue {
  const parts: BasePart[] = [
    {
      sourceId: `ability.${ability}`,
      label: `${ability.toUpperCase()} 调整值`,
      value: abilityModValue(caster, ability),
    },
    {
      sourceId: 'proficiency.spell',
      label: '施法熟练',
      value: proficiencyBonusNumber(caster),
    },
  ];
  return combineParts(parts, modifiersFor(caster, 'attack', null));
}

/** 2024 施法豁免 DC：8 + 熟练加值 + 施法属性调整值（+ 适用 modifiers）。 */
export function spellSaveDcFor(
  caster: CreatureState,
  ability: AbilityKey,
): DerivedValue {
  const parts: BasePart[] = [
    { sourceId: 'base.dc', label: '基础 8', value: 8 },
    { sourceId: 'proficiency.spell', label: '施法熟练', value: proficiencyBonusNumber(caster) },
    {
      sourceId: `ability.${ability}`,
      label: `${ability.toUpperCase()} 调整值`,
      value: abilityModValue(caster, ability),
    },
  ];
  return combineParts(parts, modifiersFor(caster, 'spellSaveDc', null));
}
