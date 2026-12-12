import { describe, expect, it } from 'vitest';

import { applyCommand } from '../../engine/core/apply.ts';
import { GOBLIN_ID, HERO_ID, createEncounter } from '../../engine/core/scenario.ts';
import { GameHub } from '../../engine/net/hub.ts';
import { PROTOCOL_VERSION, type JoinPayload, type ServerMessageBody } from '../../shared/protocol.ts';
import { contentHash } from '../../shared/ruleset.ts';
import type { Command, GameState } from '../../shared/state.ts';

const SEED = 20261212;

const commands: Command[] = [
  { kind: 'Move', unitId: HERO_ID, to: { x: 4, y: 4 } },
  { kind: 'Attack', unitId: HERO_ID, targetId: GOBLIN_ID },
  { kind: 'EndTurn', unitId: HERO_ID },
  { kind: 'Attack', unitId: GOBLIN_ID, targetId: HERO_ID },
  { kind: 'EndTurn', unitId: GOBLIN_ID },
  { kind: 'Attack', unitId: HERO_ID, targetId: GOBLIN_ID },
  { kind: 'EndTurn', unitId: HERO_ID },
];

function replay(): { state: GameState; hashes: string[] } {
  let state = createEncounter(SEED);
  const hashes: string[] = [];

  for (const command of commands) {
    const result = applyCommand(state, command, state.rng);
    expect(result.accepted).toBe(true);
    hashes.push(result.hash);
    if (result.accepted) {
      state = result.state;
    }
  }

  return { state, hashes };
}

const joinPayload: JoinPayload = {
  protocolVersion: PROTOCOL_VERSION,
  clientVersion: 'test',
  contentHash: contentHash('2024'),
  ruleset: '2024',
  playerName: 'Tester',
};

describe('in-memory multiplayer', () => {
  it('keeps two independent engines in lockstep (zero sockets)', () => {
    const first = replay();
    const second = replay();

    expect(first.hashes).toEqual(second.hashes);
    expect(first.state).toEqual(second.state);
  });

  it('delivers identical snapshots to both peers', () => {
    const hub = new GameHub({ seed: SEED, ruleset: '2024', roomCode: 'MEM', mode: 'host' });
    const messages: Record<string, ServerMessageBody[]> = { a: [], b: [] };

    hub.join('a', (message) => messages.a?.push(message), joinPayload);
    hub.join('b', (message) => messages.b?.push(message), joinPayload);

    hub.handle('a', {
      kind: 'Command',
      payload: {
        commandId: 'move-1',
        command: { kind: 'Move', unitId: HERO_ID, to: { x: 4, y: 4 } },
      },
    });

    const lastA = messages.a?.at(-1);
    const lastB = messages.b?.at(-1);

    expect(lastA?.kind).toBe('Result');
    expect(lastB?.kind).toBe('Result');
    if (lastA?.kind === 'Result' && lastB?.kind === 'Result') {
      expect(lastA.payload.snapshotHash).toBe(lastB.payload.snapshotHash);
      expect(lastA.payload.snapshot).toEqual(lastB.payload.snapshot);
    }
  });
});
