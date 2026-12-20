import { rollBetween, type RngState } from '../../../shared/rng.ts';
import {
  MAX_DICE_FACES,
  parseDiceExpression,
  type DiceTerm,
} from './expression.ts';

export interface DiceRollResult {
  ok: boolean;
  total: number;
  rng: RngState;
  reason?: string;
}

export interface DicePool {
  count: number;
  faces: number;
  /** 固定加值；暴击只翻倍骰子数量，不加倍该值。 */
  bonus?: number;
}

function fail(rng: RngState, reason: string): DiceRollResult {
  return { ok: false, total: 0, rng, reason };
}

export function rollDiceCount(
  count: number,
  faces: number,
  rng: RngState,
): DiceRollResult {
  if (!Number.isInteger(count) || count < 1 || count > 200) {
    return fail(rng, 'DICE_COUNT_OUT_OF_RANGE');
  }
  if (!Number.isInteger(faces) || faces < 1 || faces > MAX_DICE_FACES) {
    return fail(rng, 'DICE_FACES_OUT_OF_RANGE');
  }
  if (faces === 1) {
    return { ok: true, total: count, rng };
  }
  let current = rng;
  let total = 0;
  for (let die = 0; die < count; die += 1) {
    const roll = rollBetween(current, 1, faces);
    total += roll.value;
    current = roll.rng;
  }
  return { ok: true, total, rng: current };
}

export function rollDiceTerms(terms: DiceTerm[], rng: RngState): DiceRollResult {
  let current = rng;
  let total = 0;
  for (const term of terms) {
    if (term.kind === 'const') {
      total += term.sign * term.value;
      continue;
    }
    for (let die = 0; die < term.count; die += 1) {
      const roll = rollBetween(current, 1, term.faces);
      total += term.sign * roll.value;
      current = roll.rng;
    }
  }
  return { ok: true, total, rng: current };
}

export function evaluateDiceExpression(
  input: string,
  rng: RngState,
): DiceRollResult {
  const parsed = parseDiceExpression(input);
  if (!parsed.ok) {
    return fail(rng, parsed.reason);
  }
  return rollDiceTerms(parsed.terms, rng);
}

/** 规则无关的骰池：武器伤害等直接给 count/faces；暴击可翻倍骰子数。 */
export function evaluateDicePool(
  pool: DicePool,
  rng: RngState,
  options: { critical?: boolean } = {},
): DiceRollResult {
  const count = options.critical ? pool.count * 2 : pool.count;
  const rolled = rollDiceCount(count, pool.faces, rng);
  if (!rolled.ok) {
    return rolled;
  }
  return {
    ok: true,
    total: rolled.total + (pool.bonus ?? 0),
    rng: rolled.rng,
  };
}
