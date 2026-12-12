import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { applyCommand } from '../engine/core/apply.ts';
import { derivedSheetFor } from '../engine/core/derive/index.ts';
import { GOBLIN_ID, HERO_ID, createEncounter } from '../engine/core/scenario.ts';
import { hashState } from '../shared/hash.ts';
import { GameStateSchema, type Command, type GameState } from '../shared/state.ts';

const unitId = fc.constantFrom(HERO_ID, GOBLIN_ID);

const commandArbitrary = fc
  .oneof(
    fc.record({
      kind: fc.constant('Move' as const),
      unitId,
      to: fc.record({
        x: fc.integer({ min: -1, max: 12 }),
        y: fc.integer({ min: -1, max: 12 }),
      }),
    }),
    fc.record({
      kind: fc.constant('Attack' as const),
      unitId,
      targetId: unitId,
    }),
    fc.record({
      kind: fc.constant('EndTurn' as const),
      unitId,
    }),
  ) as unknown as fc.Arbitrary<Command>;

function applyAll(seed: number, commands: Command[]): { state: GameState; hashes: string[] } {
  let state = createEncounter(seed);
  const hashes: string[] = [];

  for (const command of commands) {
    const before = state;
    const result = applyCommand(state, command, state.rng);
    hashes.push(result.hash);

    if (result.accepted) {
      state = result.state;
    } else {
      expect(result.hash).toBe(hashState(before));
    }
  }

  return { state, hashes };
}

describe('property-based invariants', () => {
  it('never violates hp bounds, determinism, or snapshot schema', () => {
    fc.assert(
      fc.property(fc.array(commandArbitrary, { maxLength: 20 }), (commands) => {
        const first = applyAll(20261212, commands);
        const second = applyAll(20261212, commands);

        expect(first.hashes).toEqual(second.hashes);
        expect(first.state).toEqual(second.state);

        for (const unit of first.state.units) {
          expect(unit.hp).toBeGreaterThanOrEqual(0);
          expect(unit.hp).toBeLessThanOrEqual(derivedSheetFor(unit).maxHp.final);
        }

        expect(() => GameStateSchema.parse(first.state)).not.toThrow();
      }),
      { numRuns: 40 },
    );
  });
});
