import type { RngState } from '../../../shared/rng.ts';
import {
  diceCountOfTerms,
  parseDiceExpression,
  type DiceTerm,
} from './expression.ts';
import { rollDiceTerms } from './roll.ts';

export interface ScalingContext {
  spellLevel: number;
  slotLevel: number;
  casterLevel: number;
  /** 升环数目（slotLevel - spellLevel）；缺省时由 slotLevel/spellLevel 推导。 */
  upcast?: number;
}

export type ScalingSpec =
  | { metric: 'slotLevel'; perStep: string }
  | { metric: 'characterLevel'; thresholds: number[]; perStep: string };

export type StepResult =
  | { ok: true; steps: number }
  | { ok: false; reason: string };

export function resolveScalingSteps(
  scaling: ScalingSpec,
  ctx: ScalingContext,
): StepResult {
  if (scaling.metric === 'slotLevel') {
    if (ctx.spellLevel < 1) {
      return { ok: false, reason: 'SCALING_LEVEL_MISMATCH' };
    }
    if (ctx.slotLevel < ctx.spellLevel) {
      return { ok: false, reason: 'SLOT_LEVEL_INVALID' };
    }
    const derived = ctx.slotLevel - ctx.spellLevel;
    const steps = ctx.upcast ?? derived;
    if (!Number.isInteger(steps) || steps < 0) {
      return { ok: false, reason: 'SLOT_LEVEL_INVALID' };
    }
    if (steps > 9 || steps > 16) {
      return { ok: false, reason: 'SCALING_STEPS_OUT_OF_RANGE' };
    }
    return { ok: true, steps };
  }

  if (ctx.spellLevel !== 0) {
    return { ok: false, reason: 'SCALING_LEVEL_MISMATCH' };
  }
  let steps = 0;
  for (const threshold of scaling.thresholds) {
    if (ctx.casterLevel >= threshold) {
      steps += 1;
    }
  }
  return { ok: true, steps };
}

export interface ScaledAmountRoll {
  base: string;
  perStep: string | null;
  steps: number;
  bonus: number;
}

export type ScaledRollResult =
  | { ok: true; total: number; rng: RngState }
  | { ok: false; reason: string };

const MAX_SCALED_STEPS = 16;
const MAX_SCALED_TOTAL_DICE = 400;

/**
 * 升环/戏法缩放投点：base → 每步 perStep（按步数重复）→ 整数 bonus。
 * 全部按固定顺序消耗同一个 rng；任何解析/上限失败返回 ok:false 不抛异常。
 */
export function evaluateScaledAmount(
  amount: ScaledAmountRoll,
  rng: RngState,
  options: { critical?: boolean } = {},
): ScaledRollResult {
  if (!Number.isInteger(amount.steps) || amount.steps < 0 || amount.steps > MAX_SCALED_STEPS) {
    return { ok: false, reason: 'SCALING_STEPS_OUT_OF_RANGE' };
  }
  if (!Number.isInteger(amount.bonus)) {
    return { ok: false, reason: 'SCALING_BONUS_NOT_INTEGER' };
  }
  const parsedBase = parseDiceExpression(amount.base);
  if (!parsedBase.ok) {
    return { ok: false, reason: parsedBase.reason };
  }
  let totalDice = diceCountOfTerms(parsedBase.terms);
  const stepTerms = [];
  if (amount.steps > 0) {
    if (!amount.perStep) {
      return { ok: false, reason: 'SCALING_PER_STEP_MISSING' };
    }
    const parsedStep = parseDiceExpression(amount.perStep);
    if (!parsedStep.ok) {
      return { ok: false, reason: parsedStep.reason };
    }
    totalDice += diceCountOfTerms(parsedStep.terms) * amount.steps;
    if (totalDice > MAX_SCALED_TOTAL_DICE) {
      return { ok: false, reason: 'TOO_MANY_DICE' };
    }
    stepTerms.push(parsedStep.terms);
  } else if (amount.perStep !== null) {
    const parsedStep = parseDiceExpression(amount.perStep);
    if (!parsedStep.ok) {
      return { ok: false, reason: parsedStep.reason };
    }
  }
  if (totalDice > MAX_SCALED_TOTAL_DICE) {
    return { ok: false, reason: 'TOO_MANY_DICE' };
  }

  const critical = options.critical === true;
  // 暴击只翻倍骰子数量，不翻倍表达式中的固定常数项。
  const doubleDice = (terms: DiceTerm[]): DiceTerm[] =>
    critical
      ? terms.map((term) =>
          term.kind === 'dice' ? { ...term, count: term.count * 2 } : term,
        )
      : terms;

  let current = rng;
  let total = 0;
  const baseTerms = doubleDice(parsedBase.terms);
  const baseRoll = rollDiceTerms(baseTerms, current);
  if (!baseRoll.ok) {
    return { ok: false, reason: baseRoll.reason ?? 'DICE_ROLL_FAILED' };
  }
  current = baseRoll.rng;
  total += baseRoll.total;

  const step = stepTerms[0];
  if (step) {
    const stepTermsCritical = doubleDice(step);
    for (let index = 0; index < amount.steps; index += 1) {
      const rolled = rollDiceTerms(stepTermsCritical, current);
      if (!rolled.ok) {
        return { ok: false, reason: rolled.reason ?? 'DICE_ROLL_FAILED' };
      }
      total += rolled.total;
      current = rolled.rng;
    }
  }
  total += amount.bonus;
  return { ok: true, total, rng: current };
}
