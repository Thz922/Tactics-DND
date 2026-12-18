import type { GameEvent, GameState, UnitState } from '../../../../shared/state.ts';
import { isCreature } from '../../../../shared/state.ts';
import { maxHp } from '../derive/index.ts';

export interface DamageParams {
  targetId: string;
  amount: number;
  sourceId: string;
  critical: boolean;
  damageType?: string;
}

export type DamageResult =
  | { ok: true; state: GameState; killed: boolean }
  | { ok: false; reason: string };

/** 对单个 active 单位结算一次伤害并产出 DamageDealt / UnitDied。 */
export function dealDamageToUnit(
  state: GameState,
  params: DamageParams,
  events: GameEvent[],
): DamageResult {
  const target = state.units.find((unit) => unit.id === params.targetId);
  if (!target || target.status !== 'active') {
    return { ok: false, reason: `EFFECT_TARGET_NOT_ACTIVE:${params.targetId}` };
  }
  const amount = Math.max(0, params.amount);
  if (amount === 0) {
    return { ok: true, state, killed: false };
  }
  const hpAfter = Math.max(0, target.hp - amount);
  const status: UnitState['status'] =
    hpAfter > 0 ? 'active' : isCreature(target) ? 'dead' : 'destroyed';
  const updated: UnitState = { ...target, hp: hpAfter, status };
  const nextState: GameState = {
    ...state,
    units: state.units.map((candidate) => (candidate.id === updated.id ? updated : candidate)),
  };
  events.push({
    kind: 'DamageDealt',
    sourceId: params.sourceId,
    targetId: target.id,
    amount,
    hpAfter,
    critical: params.critical,
    ...(params.damageType !== undefined ? { damageType: params.damageType } : {}),
  });
  if (hpAfter === 0) {
    events.push({ kind: 'UnitDied', unitId: target.id });
  }
  return { ok: true, state: nextState, killed: hpAfter === 0 };
}

export interface HealParams {
  targetId: string;
  amount: number;
  sourceId: string;
}

export type HealResult =
  | { ok: true; state: GameState }
  | { ok: false; reason: string };

/** 对单个 active 单位结算一次治疗并产出 HealingDone。 */
export function healUnit(
  state: GameState,
  params: HealParams,
  events: GameEvent[],
): HealResult {
  const target = state.units.find((unit) => unit.id === params.targetId);
  if (!target || target.status !== 'active') {
    return { ok: false, reason: `EFFECT_TARGET_NOT_ACTIVE:${params.targetId}` };
  }
  const amount = Math.max(0, params.amount);
  if (amount === 0) {
    return { ok: true, state };
  }
  const max = maxHp(target).final;
  const hpAfter = Math.min(max, target.hp + amount);
  const healed = hpAfter - target.hp;
  if (healed <= 0) {
    return { ok: true, state };
  }
  const updated: UnitState = { ...target, hp: hpAfter };
  events.push({
    kind: 'HealingDone',
    sourceId: params.sourceId,
    targetId: target.id,
    amount: healed,
    hpAfter,
  });
  return {
    ok: true,
    state: {
      ...state,
      units: state.units.map((candidate) => (candidate.id === updated.id ? updated : candidate)),
    },
  };
}
