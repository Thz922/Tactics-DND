// 生成/检查金标回放。
//   node scripts/gen-golden.mjs run 20261212
//   node scripts/gen-golden.mjs write 20261212
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { applyCommand, respondCommand } from '../engine/core/apply.ts';
import { currentPrompt } from '../engine/core/opportunity.ts';
import { GOBLIN_ID, HERO_ID, createEncounter } from '../engine/core/scenario.ts';

const command = (value) => ({ kind: 'Command', command: value });
const respond = (optionId) => ({ kind: 'Respond', optionId });

const SEQUENCES = {
  'move-and-end': [
    command({ kind: 'Move', unitId: HERO_ID, to: { x: 4, y: 4 } }),
    command({ kind: 'EndTurn', unitId: HERO_ID }),
    command({ kind: 'EndTurn', unitId: GOBLIN_ID }),
  ],
  'goblin-miss': [
    command({ kind: 'Move', unitId: HERO_ID, to: { x: 4, y: 4 } }),
    command({ kind: 'EndTurn', unitId: HERO_ID }),
    command({ kind: 'Attack', unitId: GOBLIN_ID, targetId: HERO_ID }),
    command({ kind: 'EndTurn', unitId: GOBLIN_ID }),
  ],
  'hero-kills': [
    command({ kind: 'Move', unitId: HERO_ID, to: { x: 4, y: 4 } }),
    command({ kind: 'Attack', unitId: HERO_ID, targetId: GOBLIN_ID }),
    command({ kind: 'EndTurn', unitId: HERO_ID }),
    command({ kind: 'Attack', unitId: GOBLIN_ID, targetId: HERO_ID }),
    command({ kind: 'EndTurn', unitId: GOBLIN_ID }),
    command({ kind: 'Attack', unitId: HERO_ID, targetId: GOBLIN_ID }),
    command({ kind: 'EndTurn', unitId: HERO_ID }),
  ],
  'opportunity-decline': [
    command({ kind: 'Move', unitId: HERO_ID, to: { x: 4, y: 4 } }),
    command({ kind: 'EndTurn', unitId: HERO_ID }),
    command({ kind: 'Move', unitId: GOBLIN_ID, to: { x: 6, y: 6 } }),
    respond('decline'),
  ],
};

function runSequence(seed, actions) {
  let state = createEncounter(seed);
  const hashes = [];
  const steps = [];
  const resolved = [];

  for (const action of actions) {
    let result;
    let normalized = action;

    if (action.kind === 'Respond') {
      const prompt = currentPrompt(state);
      if (!prompt) {
        steps.push({ accepted: false, reason: 'NO_PROMPT' });
        break;
      }
      normalized = { ...action, promptId: action.promptId ?? prompt.id };
      result = respondCommand(state, normalized.promptId, normalized.optionId, state.rng);
    } else {
      result = applyCommand(state, action.command, state.rng);
    }

    resolved.push(normalized);
    steps.push({
      accepted: result.accepted,
      reason: result.accepted ? undefined : result.reason,
      events: result.events ? result.events.map((event) => event.kind) : [],
      hash: result.hash,
    });
    hashes.push(result.hash);

    if (!result.accepted) {
      break;
    }
    state = result.state;
  }

  return { state, hashes, steps, actions: resolved };
}

const mode = process.argv[2] ?? 'run';
const seed = Number(process.argv[3] ?? 20261212);

if (mode === 'write') {
  const dir = join(process.cwd(), 'tests', 'fixtures', 'replays');
  mkdirSync(dir, { recursive: true });

  for (const [name, actions] of Object.entries(SEQUENCES)) {
    const result = runSequence(seed, actions);
    const replay = { name, seed, actions: result.actions, expectedHashes: result.hashes };
    writeFileSync(join(dir, `${name}.json`), JSON.stringify(replay, null, 2) + '\n', 'utf8');
    console.log(`${name}: ${result.hashes.join(', ')}`);
  }
} else {
  for (const [name, actions] of Object.entries(SEQUENCES)) {
    const result = runSequence(seed, actions);
    console.log(`\n== ${name} ==`);
    console.log('hashes', result.hashes);
    console.log('steps', result.steps);
    console.log(
      'units',
      result.state.units.map((unit) => ({ id: unit.id, hp: unit.hp, pos: unit.position, status: unit.status })),
    );
  }
}
