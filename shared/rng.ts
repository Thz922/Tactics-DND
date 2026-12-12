/**
 * 确定性随机源：counter-based splitmix32。
 *
 * 状态只有 seed + counter，counter 每次抽取后 +1 并写回快照，
 * 因此回放只需要 seed 与命令日志。禁止使用 Math.random。
 */

export interface RngState {
  readonly seed: number;
  readonly counter: number;
}

const GOLDEN = 0x9e3779b9;

function mix32(input: number): number {
  let z = (input + GOLDEN) | 0;
  z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
  z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
  return (z ^ (z >>> 16)) >>> 0;
}

/** 抽取一个 32 位无符号整数，同时返回推进后的随机源状态。 */
export function randomUint32(rng: RngState): { value: number; rng: RngState } {
  const counter = (rng.counter + 1) >>> 0;
  const value = mix32((rng.seed ^ Math.imul(counter, GOLDEN)) | 0);
  return { value, rng: { seed: rng.seed, counter } };
}

/** 掷 d20（取模分布，骨架阶段够用；正式规则需评估偏差）。 */
export function rollD20(rng: RngState): { value: number; rng: RngState } {
  const next = randomUint32(rng);
  return { value: 1 + (next.value % 20), rng: next.rng };
}

/** 从 [min, max] 闭区间取整数。 */
export function rollBetween(
  rng: RngState,
  min: number,
  max: number,
): { value: number; rng: RngState } {
  if (max < min) {
    throw new RangeError('max must be >= min');
  }
  const next = randomUint32(rng);
  return { value: min + (next.value % (max - min + 1)), rng: next.rng };
}
