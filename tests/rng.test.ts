import { describe, expect, it } from 'vitest';

import { randomUint32, rollBetween, rollD20 } from '../shared/rng.ts';

describe('deterministic rng', () => {
  it('returns the same value for the same seed and counter', () => {
    const a = randomUint32({ seed: 42, counter: 0 });
    const b = randomUint32({ seed: 42, counter: 0 });

    expect(a.value).toBe(b.value);
    expect(a.rng.counter).toBe(1);
    expect(b.rng.counter).toBe(1);
  });

  it('diverges when the counter advances', () => {
    const first = randomUint32({ seed: 42, counter: 0 });
    const second = randomUint32(first.rng);

    expect(first.value).not.toBe(second.value);
  });

  it('keeps d20 results in range', () => {
    let rng = { seed: 7, counter: 0 };
    for (let i = 0; i < 1000; i += 1) {
      const roll = rollD20(rng);
      expect(roll.value).toBeGreaterThanOrEqual(1);
      expect(roll.value).toBeLessThanOrEqual(20);
      rng = roll.rng;
    }
  });

  it('keeps range rolls within bounds', () => {
    let rng = { seed: 99, counter: 0 };
    for (let i = 0; i < 200; i += 1) {
      const roll = rollBetween(rng, 3, 9);
      expect(roll.value).toBeGreaterThanOrEqual(3);
      expect(roll.value).toBeLessThanOrEqual(9);
      rng = roll.rng;
    }
  });
});
