import { describe, expect, it } from 'vitest';

import { applyCommand, respondCommand } from '../engine/core/apply.ts';
import { currentPrompt } from '../engine/core/opportunity.ts';
import { hashState } from '../shared/hash.ts';
import { GOBLIN_ID, HERO_ID, createEncounter } from '../engine/core/scenario.ts';
import { GameStateSchema, type Command, type GameState } from '../shared/state.ts';

function run(seed: number, commands: Command[]): { hashes: string[]; state: GameState } {
  let state = createEncounter(seed);
  const hashes: string[] = [];

  for (const command of commands) {
    const result = applyCommand(state, command, state.rng);
    hashes.push(result.hash);
    if (result.accepted) {
      state = result.state;
    }
  }

  return { hashes, state };
}

const sequence: Command[] = [
  { kind: 'Move', unitId: HERO_ID, to: { x: 4, y: 4 } },
  { kind: 'Attack', unitId: HERO_ID, targetId: GOBLIN_ID },
  { kind: 'EndTurn', unitId: HERO_ID },
  { kind: 'Attack', unitId: GOBLIN_ID, targetId: HERO_ID },
  { kind: 'EndTurn', unitId: GOBLIN_ID },
  { kind: 'Attack', unitId: HERO_ID, targetId: GOBLIN_ID },
  // 故意混入非法命令：状态与 hash 必须保持不变
  { kind: 'Move', unitId: GOBLIN_ID, to: { x: 99, y: 99 } },
  { kind: 'Move', unitId: HERO_ID, to: { x: 4, y: 4 } },
  { kind: 'EndTurn', unitId: HERO_ID },
];

describe('determinism', () => {
  it('produces identical hash sequences for the same seed and commands', () => {
    const first = run(20261212, sequence);
    const second = run(20261212, sequence);

    expect(first.hashes).toEqual(second.hashes);
    expect(first.state).toEqual(second.state);
  });

  it('round-trips the authoritative state through JSON and the schema', () => {
    const { state } = run(20261212, sequence);
    const decoded = GameStateSchema.parse(JSON.parse(JSON.stringify(state)));

    expect(decoded).toEqual(state);
  });

  it('does not change hash when a command is rejected', () => {
    const { state } = run(20261212, sequence.slice(0, 2));
    const before = state.units.find((unit) => unit.id === GOBLIN_ID);

    const rejected = applyCommand(
      state,
      { kind: 'Move', unitId: GOBLIN_ID, to: { x: -1, y: 0 } },
      state.rng,
    );

    expect(rejected.accepted).toBe(false);
    expect(rejected.hash).toBe(hashState(state));
    expect(state.units.find((unit) => unit.id === GOBLIN_ID)).toEqual(before);
  });

  it('replays a pending-prompt decision deterministically', () => {
    const replay = () => {
      let state = createEncounter(20261212);
      const hashes: string[] = [];

      for (const command of [
        { kind: 'Move', unitId: HERO_ID, to: { x: 4, y: 4 } },
        { kind: 'EndTurn', unitId: HERO_ID },
        { kind: 'Move', unitId: GOBLIN_ID, to: { x: 6, y: 6 } },
      ] as Command[]) {
        const result = applyCommand(state, command, state.rng);
        hashes.push(result.hash);
        expect(result.accepted).toBe(true);
        if (result.accepted) {
          state = result.state;
        }
      }

      const prompt = currentPrompt(state);
      expect(prompt).not.toBeNull();
      if (!prompt) return { hashes, state };

      const declined = respondCommand(state, prompt.id, 'decline', state.rng);
      expect(declined.accepted).toBe(true);
      hashes.push(declined.hash);
      if (declined.accepted) {
        state = declined.state;
      }

      return { hashes, state };
    };

    const first = replay();
    const second = replay();

    expect(first.hashes).toEqual(second.hashes);
    expect(first.state).toEqual(second.state);
    expect(first.state.pending).toBeNull();
  });
});
