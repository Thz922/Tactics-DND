import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { applyCommand, respondCommand } from '../engine/core/apply.ts';
import { createEncounter } from '../engine/core/scenario.ts';
import { CommandSchema, type Command } from '../shared/state.ts';

type ReplayAction =
  | { kind: 'Command'; command: Command }
  | { kind: 'Respond'; promptId: string; optionId: string };

interface Replay {
  name: string;
  seed: number;
  actions: ReplayAction[];
  expectedHashes: string[];
}

const replayNames = ['move-and-end', 'goblin-miss', 'hero-kills', 'opportunity-decline'];

function loadReplay(name: string): Replay {
  const raw = readFileSync(new URL(`./fixtures/replays/${name}.json`, import.meta.url), 'utf8');
  const parsed = JSON.parse(raw) as Replay;
  parsed.actions = parsed.actions.map((action) =>
    action.kind === 'Command'
      ? { ...action, command: CommandSchema.parse(action.command) }
      : action,
  );
  return parsed;
}

describe('golden replays', () => {
  for (const name of replayNames) {
    it(`reproduces ${name} hash-for-hash`, () => {
      const replay = loadReplay(name);
      let state = createEncounter(replay.seed);
      const actual: string[] = [];

      for (const action of replay.actions) {
        const result =
          action.kind === 'Command'
            ? applyCommand(state, action.command, state.rng)
            : respondCommand(state, action.promptId, action.optionId, state.rng);

        expect(
          result.accepted,
          `${name}: ${JSON.stringify(action)} -> ${result.accepted ? '' : result.reason}`,
        ).toBe(true);
        actual.push(result.hash);
        if (result.accepted) {
          state = result.state;
        }
      }

      expect(actual).toEqual(replay.expectedHashes);
    });
  }
});
