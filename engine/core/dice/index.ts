export {
  diceCountOfTerms,
  parseDiceExpression,
  type DiceParseResult,
  type DiceTerm,
} from './expression.ts';
export {
  evaluateDiceExpression,
  evaluateDicePool,
  rollDiceCount,
  rollDiceTerms,
  type DicePool,
  type DiceRollResult,
} from './roll.ts';
export {
  evaluateScaledAmount,
  resolveScalingSteps,
  type ScaledAmountRoll,
  type ScaledRollResult,
  type ScalingContext,
  type ScalingSpec,
  type StepResult,
} from './scaled.ts';
