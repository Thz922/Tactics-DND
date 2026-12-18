export type DiceTerm =
  | { kind: 'dice'; sign: 1 | -1; count: number; faces: number }
  | { kind: 'const'; sign: 1 | -1; value: number };

export type DiceParseResult =
  | { ok: true; terms: DiceTerm[] }
  | { ok: false; reason: string };

export const MAX_DICE_TERMS = 16;
export const MAX_DICE_COUNT = 100;
export const MAX_TOTAL_DICE = 200;
export const MAX_DICE_FACES = 1000;
export const MAX_DICE_CONSTANT = 1_000_000;

/** 受控骰子表达式解析：仅支持整数项、NdM 骰子项与 + / -，不使用 eval。 */
export function parseDiceExpression(input: string): DiceParseResult {
  const text = input.trim();
  if (text.length === 0) {
    return { ok: false, reason: 'EMPTY_DICE_EXPRESSION' };
  }

  const terms: DiceTerm[] = [];
  let position = 0;
  let totalDice = 0;
  let hasPrevious = false;

  const skipSpaces = (): void => {
    while (position < text.length && /\s/.test(text[position] ?? '')) {
      position += 1;
    }
  };

  while (position < text.length) {
    skipSpaces();
    let sign: 1 | -1 = 1;
    const operator = text[position];
    if (hasPrevious) {
      if (operator !== '+' && operator !== '-') {
        return { ok: false, reason: 'INVALID_DICE_OPERATOR' };
      }
      sign = operator === '-' ? -1 : 1;
      position += 1;
      skipSpaces();
    } else if (operator === '+' || operator === '-') {
      sign = operator === '-' ? -1 : 1;
      position += 1;
      skipSpaces();
    }

    const rest = text.slice(position);
    const diceMatch = /^(\d*)d(\d+)/i.exec(rest);
    if (diceMatch) {
      const count = diceMatch[1] ? Number.parseInt(diceMatch[1], 10) : 1;
      const faces = Number.parseInt(diceMatch[2] ?? '', 10);
      if (!Number.isInteger(count) || count < 1 || count > MAX_DICE_COUNT) {
        return { ok: false, reason: 'DICE_COUNT_OUT_OF_RANGE' };
      }
      if (!Number.isInteger(faces) || faces < 2 || faces > MAX_DICE_FACES) {
        return { ok: false, reason: 'DICE_FACES_OUT_OF_RANGE' };
      }
      totalDice += count;
      if (totalDice > MAX_TOTAL_DICE) {
        return { ok: false, reason: 'TOO_MANY_DICE' };
      }
      terms.push({ kind: 'dice', sign, count, faces });
      position += diceMatch[0].length;
    } else {
      const intMatch = /^(\d+)/.exec(rest);
      if (!intMatch) {
        return { ok: false, reason: 'INVALID_DICE_TERM' };
      }
      const value = Number.parseInt(intMatch[1] ?? '', 10);
      if (!Number.isInteger(value) || value > MAX_DICE_CONSTANT) {
        return { ok: false, reason: 'DICE_CONSTANT_OUT_OF_RANGE' };
      }
      terms.push({ kind: 'const', sign, value });
      position += intMatch[0].length;
    }

    if (terms.length > MAX_DICE_TERMS) {
      return { ok: false, reason: 'TOO_MANY_DICE_TERMS' };
    }
    hasPrevious = true;
  }

  if (terms.length === 0) {
    return { ok: false, reason: 'EMPTY_DICE_EXPRESSION' };
  }
  return { ok: true, terms };
}

export function diceCountOfTerms(terms: DiceTerm[]): number {
  let total = 0;
  for (const term of terms) {
    if (term.kind === 'dice') {
      total += term.count;
    }
  }
  return total;
}
