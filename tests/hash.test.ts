import { describe, expect, it } from 'vitest';

import { canonicalJson, hashState } from '../shared/hash.ts';

describe('state hash', () => {
  it('is independent of object key order', () => {
    const a = { turn: 2, units: [{ id: 'pc.hero', hp: 12 }], rng: { seed: 1, counter: 3 } };
    const b = { rng: { counter: 3, seed: 1 }, units: [{ hp: 12, id: 'pc.hero' }], turn: 2 };

    expect(canonicalJson(a)).toBe(canonicalJson(b));
    expect(hashState(a)).toBe(hashState(b));
  });

  it('keeps array order significant', () => {
    expect(hashState([1, 2])).not.toBe(hashState([2, 1]));
  });

  it('changes when a value changes', () => {
    expect(hashState({ hp: 12 })).not.toBe(hashState({ hp: 11 }));
  });

  it('produces a stable 8-character hex digest', () => {
    expect(hashState({ a: 1 })).toMatch(/^[0-9a-f]{8}$/);
  });
});
