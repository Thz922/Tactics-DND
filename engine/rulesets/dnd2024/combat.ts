import { rollD20, type RngState } from '../../../shared/rng.ts';
import { evaluateDicePool } from '../../core/dice/index.ts';
import type { ActionRef, CreatureState, GameEvent, UnitState } from '../../../shared/state.ts';
import { isCreature } from '../../../shared/state.ts';
import {
  armorClass,
  attackBonus as deriveAttackBonus,
  damageBonus as deriveDamageBonus,
  rollBonusEntries,
  weaponAction,
} from './derive/index.ts';

export interface AttackResolution {
  target: UnitState;
  rng: RngState;
  events: GameEvent[];
  hit: boolean;
  critical: boolean;
}

/** 兼容调用方的数值形式：当前武器动作的派生攻击加值。 */
export function attackBonus(unit: CreatureState): number {
  const action = weaponAction(unit);
  return action ? deriveAttackBonus(unit, action).final : 0;
}

export function damageBonus(unit: CreatureState): number {
  const action = weaponAction(unit);
  return action ? deriveDamageBonus(unit, action) : 0;
}

/**
 * 2024 攻击结算：自然 1 必失，自然 20 必中且暴击。
 * 暴击把伤害骰数量翻倍，能力调整值只加一次。
 */
export function resolveAttack(
  attacker: CreatureState,
  target: UnitState,
  rng: RngState,
  selectedAction: ActionRef | null = weaponAction(attacker),
): AttackResolution {
  const action = selectedAction;
  if (!action || !action.attack) {
    return { target, rng, events: [], hit: false, critical: false };
  }

  const attackRoll = rollD20(rng);
  let current = attackRoll.rng;

  const bonus = deriveAttackBonus(attacker, action);
  const total = attackRoll.value + bonus.final;
  const critical = attackRoll.value === 20;
  const targetAc = armorClass(target).final;
  const hit = critical || (attackRoll.value !== 1 && total >= targetAc);

  const events: GameEvent[] = [
    {
      kind: 'AttackRolled',
      attackerId: attacker.id,
      targetId: target.id,
      d20: attackRoll.value,
      total,
      ac: targetAc,
      hit,
      critical,
      bonusBreakdown: rollBonusEntries(bonus),
    },
  ];

  let nextTarget = target;

  if (hit) {
    const diceRoll = evaluateDicePool(
      {
        count: action.attack.damageDice.count,
        faces: action.attack.damageDice.faces,
        bonus: deriveDamageBonus(attacker, action),
      },
      current,
      { critical },
    );
    current = diceRoll.rng;

    const amount = Math.max(0, diceRoll.ok ? diceRoll.total : 0);
    const hpAfter = Math.max(0, target.hp - amount);
    const status: UnitState['status'] =
      hpAfter > 0 ? 'active' : isCreature(target) ? 'dead' : 'destroyed';

    nextTarget = { ...target, hp: hpAfter, status };
    events.push({
      kind: 'DamageDealt',
      sourceId: attacker.id,
      targetId: target.id,
      amount,
      hpAfter,
      critical,
      damageType: action.attack.damageType,
    });

    if (hpAfter === 0) {
      events.push({ kind: 'UnitDied', unitId: target.id });
    }
  }

  return { target: nextTarget, rng: current, events, hit, critical };
}
