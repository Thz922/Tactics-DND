import type {
  ActionRef,
  CreatureState,
  DerivedValue,
} from '../../../../shared/state.ts';
import { abilityMod, proficiencyBonusNumber } from './abilities.ts';
import { combine, combineParts, modifiersFor, type BasePart } from './modifiers.ts';

/** 当前用于攻击的动作：优先武器动作，其次第一个带攻击概况的动作。 */
export function weaponAction(unit: CreatureState): ActionRef | null {
  return (
    unit.actions.find((action) => action.kind === 'weapon' && action.attack !== null) ??
    unit.actions.find((action) => action.attack !== null) ??
    null
  );
}

export function attackBonus(unit: CreatureState, action: ActionRef): DerivedValue {
  const attack = action.attack;
  if (!attack) {
    return { final: 0, breakdown: [] };
  }

  const parts: BasePart[] = [
    {
      sourceId: `ability.${attack.ability}`,
      label: `${attack.ability.toUpperCase()} 调整值`,
      value: abilityMod(unit.abilities[attack.ability]),
    },
  ];

  if (attack.proficient) {
    parts.push({
      sourceId: 'proficiency.weapon',
      label: '武器熟练',
      value: proficiencyBonusNumber(unit),
    });
  }

  if (attack.magicBonus !== 0) {
    parts.push({
      sourceId: 'weapon.magic',
      label: '武器魔法加值',
      value: attack.magicBonus,
    });
  }

  return combineParts(parts, modifiersFor(unit, 'attack', action.id));
}

export function damageBonus(unit: CreatureState, action: ActionRef): number {
  const attack = action.attack;
  if (!attack) {
    return 0;
  }
  const modifiers = modifiersFor(unit, 'damage', action.id);
  const extra = combine(0, '基础', 'damage.base', modifiers).final;
  return abilityMod(unit.abilities[attack.ability]) + attack.extraDamageBonus + extra;
}
