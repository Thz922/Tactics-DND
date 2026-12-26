import type {
  ActionRef,
  CreatureState,
  DerivedEquipmentEffect,
  DerivedValue,
  DerivedWeapon,
} from '../../../../shared/state.ts';
import type { ItemRegistry } from '../../../core/actors/contract.ts';
import type { EffectRegistry } from '../../../core/effects/contract.ts';
import { abilityMod, proficiencyBonusNumber } from './abilities.ts';
import { combine, combineParts, modifiersFor, type BasePart } from './modifiers.ts';

/** 武器攻击方式：新状态显式 method；旧状态/测试缺省回退 kind。 */
export function weaponMethod(attack: { method?: 'melee' | 'ranged' | 'thrown'; kind: 'melee' | 'ranged' }): 'melee' | 'ranged' | 'thrown' {
  return attack.method ?? attack.kind;
}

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

export interface WeaponContentContext {
  items?: ItemRegistry;
  effects?: EffectRegistry;
}

function shortEffectName(effectId: string): string {
  return effectId.split('.').at(-1) ?? effectId;
}

/**
 * 将一条带 attack profile 的 ActionRef 投影为展示数据。
 * 物品定义存在时补充伤害类型、特性、精通与挂载效果；否则以 ActionRef 兜底。
 */
export function weaponProjection(
  unit: CreatureState,
  action: ActionRef,
  content: WeaponContentContext = {},
): DerivedWeapon | null {
  const attack = action.attack;
  if (!attack) {
    return null;
  }
  const equipped =
    unit.equipment.find(
      (entry) =>
        action.id === `action.${entry.itemId}` ||
        action.id === `action.${entry.itemId}.thrown`,
    ) ?? null;
  const itemId = equipped?.itemId ?? null;
  const definition = itemId ? content.items?.get(itemId) : undefined;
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
  } else if (itemId) {
    for (const instance of unit.effects) {
      if (instance.sourceId !== itemId) {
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
  const weaponDefinition = definition?.weapon ?? null;
  const method = attack.method ?? attack.kind;
  return {
    actionId: action.id,
    name: action.name,
    itemId,
    kind: attack.kind,
    method,
    ...(attack.parameters || weaponDefinition?.parameters
      ? { parameters: structuredClone(attack.parameters ?? weaponDefinition?.parameters) }
      : {}),
    attackBonus: attackBonus(unit, action),
    damage: {
      dice: { ...attack.damageDice },
      bonus: damageBonus(unit, action),
      type: attack.damageType,
    },
    rangeFt: attack.rangeFt,
    longRangeFt:
      method === 'thrown'
        ? (weaponDefinition?.thrown?.longFt ?? null)
        : (weaponDefinition?.longRangeFt ?? null),
    properties: weaponDefinition?.properties ? [...weaponDefinition.properties] : [],
    mastery: weaponDefinition?.mastery ?? null,
    effects,
  };
}

export function weaponRecord(
  unit: CreatureState,
  content: WeaponContentContext = {},
): DerivedWeapon[] {
  const weapons: DerivedWeapon[] = [];
  for (const action of unit.actions) {
    if (!action.attack) {
      continue;
    }
    const projection = weaponProjection(unit, action, content);
    if (projection) {
      weapons.push(projection);
    }
  }
  return weapons;
}
