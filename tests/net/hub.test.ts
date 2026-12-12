import { describe, expect, it } from 'vitest';

import { GOBLIN_ID, HERO_ID } from '../../engine/core/scenario.ts';
import { GameHub } from '../../engine/net/hub.ts';
import {
  PROTOCOL_VERSION,
  type JoinPayload,
  type ResultPayload,
  type ServerMessageBody,
} from '../../shared/protocol.ts';
import { contentHash } from '../../shared/ruleset.ts';

interface FakePeer {
  messages: ServerMessageBody[];
  send: (message: ServerMessageBody) => void;
}

function createPeer(): FakePeer {
  const messages: ServerMessageBody[] = [];
  return { messages, send: (message) => messages.push(message) };
}

function joinPayload(overrides: Partial<JoinPayload> = {}): JoinPayload {
  return {
    protocolVersion: PROTOCOL_VERSION,
    clientVersion: 'test',
    contentHash: contentHash('2024'),
    ruleset: '2024',
    playerName: 'Tester',
    ...overrides,
  };
}

function latestResult(peer: FakePeer): ResultPayload | undefined {
  const message = peer.messages.at(-1);
  return message?.kind === 'Result' ? message.payload : undefined;
}

function createHub(mode: 'solo' | 'host' = 'host'): GameHub {
  return new GameHub({ seed: 20261212, ruleset: '2024', roomCode: 'TEST', mode });
}

describe('GameHub', () => {
  it('assigns seats and rejects a third host peer', () => {
    const hub = createHub();
    const a = createPeer();
    const b = createPeer();
    const c = createPeer();

    expect(hub.join('a', a.send, joinPayload())).toEqual({ ok: true, seatId: 'seat-1' });
    expect(hub.join('b', b.send, joinPayload())).toEqual({ ok: true, seatId: 'seat-2' });

    const third = hub.join('c', c.send, joinPayload());
    expect(third.ok).toBe(false);
    if (!third.ok) {
      expect(third.rejected.reason).toBe('ROOM_FULL');
    }
  });

  it('broadcasts an accepted command to every peer with the same hash', () => {
    const hub = createHub();
    const a = createPeer();
    const b = createPeer();
    hub.join('a', a.send, joinPayload());
    hub.join('b', b.send, joinPayload());

    hub.handle('a', {
      kind: 'Command',
      payload: {
        commandId: 'cmd-1',
        command: { kind: 'Move', unitId: HERO_ID, to: { x: 4, y: 4 } },
      },
    });

    const resultA = latestResult(a);
    const resultB = latestResult(b);

    expect(resultA?.accepted).toBe(true);
    expect(resultB?.accepted).toBe(true);
    expect(resultA?.snapshotHash).toBe(resultB?.snapshotHash);
    expect(resultA?.snapshotHash).toBe(hub.getStateHash());
    expect(resultA?.events.map((event) => event.kind)).toEqual(['Moved']);
  });

  it('returns the cached result for a duplicate commandId without resettling', () => {
    const hub = createHub();
    const a = createPeer();
    hub.join('a', a.send, joinPayload());

    const command = {
      kind: 'Command' as const,
      payload: {
        commandId: 'cmd-1',
        command: { kind: 'Move' as const, unitId: HERO_ID, to: { x: 4, y: 4 } },
      },
    };

    hub.handle('a', command);
    const afterFirst = hub.getStateHash();
    const count = a.messages.length;

    hub.handle('a', command);

    expect(a.messages.length).toBe(count + 1);
    expect(hub.getStateHash()).toBe(afterFirst);
    expect(latestResult(a)?.snapshotHash).toBe(afterFirst);
  });

  it('rejects commands for units owned by another seat', () => {
    const hub = createHub();
    const a = createPeer();
    const b = createPeer();
    hub.join('a', a.send, joinPayload());
    hub.join('b', b.send, joinPayload());
    const before = hub.getStateHash();

    hub.handle('b', {
      kind: 'Command',
      payload: {
        commandId: 'cmd-x',
        command: { kind: 'Move', unitId: HERO_ID, to: { x: 4, y: 4 } },
      },
    });

    expect(latestResult(b)?.accepted).toBe(false);
    expect(latestResult(b)?.reason).toBe('NOT_YOUR_UNIT');
    expect(hub.getStateHash()).toBe(before);
  });

  it('answers Resync with a full snapshot', () => {
    const hub = createHub();
    const a = createPeer();
    hub.join('a', a.send, joinPayload());

    hub.handle('a', { kind: 'Resync', payload: {} });

    const message = a.messages.at(-1);
    expect(message?.kind).toBe('Snapshot');
    if (message?.kind === 'Snapshot') {
      expect(message.payload.snapshotHash).toBe(hub.getStateHash());
      expect(message.payload.snapshot).toEqual(hub.getState());
    }
  });

  it('returns PROMPT_NONE when Respond arrives with no pending prompt', () => {
    const hub = createHub();
    const a = createPeer();
    hub.join('a', a.send, joinPayload());

    hub.handle('a', { kind: 'Respond', payload: { promptId: 'p1', optionId: 'yes' } });

    expect(latestResult(a)?.reason).toBe('PROMPT_NONE');
  });

  it('validates protocol version, content hash, and ruleset', () => {
    const versionHub = createHub();
    const versionPeer = createPeer();
    const version = versionHub.join(
      'v',
      versionPeer.send,
      joinPayload({ protocolVersion: PROTOCOL_VERSION + 1 }),
    );
    expect(version.ok).toBe(false);
    if (!version.ok) {
      expect(version.rejected.reason).toBe('VERSION_MISMATCH');
    }

    const contentHub = createHub();
    const contentPeer = createPeer();
    const content = contentHub.join('c', contentPeer.send, joinPayload({ contentHash: 'deadbeef' }));
    expect(content.ok).toBe(false);
    if (!content.ok) {
      expect(content.rejected.reason).toBe('CONTENT_MISMATCH');
    }

    const rulesetHub = createHub();
    const rulesetPeer = createPeer();
    const ruleset = rulesetHub.join('r', rulesetPeer.send, joinPayload({ ruleset: '2014' }));
    expect(ruleset.ok).toBe(false);
    if (!ruleset.ok) {
      expect(ruleset.rejected.reason).toBe('RULESET_MISMATCH');
    }
  });

  it('lets a solo peer control both sides', () => {
    const hub = createHub('solo');
    const a = createPeer();
    hub.join('a', a.send, joinPayload());

    hub.handle('a', { kind: 'Command', payload: { commandId: 'e1', command: { kind: 'EndTurn', unitId: HERO_ID } } });
    expect(latestResult(a)?.accepted).toBe(true);

    hub.handle('a', { kind: 'Command', payload: { commandId: 'e2', command: { kind: 'EndTurn', unitId: GOBLIN_ID } } });
    expect(latestResult(a)?.accepted).toBe(true);
  });

  it('routes an opportunity prompt to the reactor seat and applies the response', () => {
    const hub = createHub();
    const a = createPeer();
    const b = createPeer();
    hub.join('a', a.send, joinPayload());
    hub.join('b', b.send, joinPayload());

    hub.handle('a', {
      kind: 'Command',
      payload: { commandId: 'm1', command: { kind: 'Move', unitId: HERO_ID, to: { x: 4, y: 4 } } },
    });
    hub.handle('a', {
      kind: 'Command',
      payload: { commandId: 'e1', command: { kind: 'EndTurn', unitId: HERO_ID } },
    });
    hub.handle('b', {
      kind: 'Command',
      payload: { commandId: 'm2', command: { kind: 'Move', unitId: GOBLIN_ID, to: { x: 6, y: 6 } } },
    });

    const pending = latestResult(b)?.pendingPrompt;
    expect(pending?.seat).toBe('seat-1');
    expect(pending?.reactorId).toBe(HERO_ID);
    expect(latestResult(a)?.pendingPrompt?.id).toBe(pending?.id);

    hub.handle('b', {
      kind: 'Respond',
      payload: { promptId: pending?.id ?? '', optionId: 'decline' },
    });
    expect(latestResult(b)?.reason).toBe('NOT_YOUR_PROMPT');

    hub.handle('a', {
      kind: 'Respond',
      payload: { promptId: pending?.id ?? '', optionId: 'decline' },
    });

    const declinedA = latestResult(a);
    const declinedB = latestResult(b);
    expect(declinedA?.accepted).toBe(true);
    expect(declinedB?.accepted).toBe(true);
    expect(declinedA?.events.map((event) => event.kind)).toEqual(['Moved']);
    expect(declinedA?.pendingPrompt).toBeNull();
    expect(declinedA?.snapshot?.units.find((unit) => unit.id === GOBLIN_ID)?.position).toEqual({
      x: 6,
      y: 6,
    });
  });

  it('rejects normal commands while a prompt is pending', () => {
    const hub = createHub();
    const a = createPeer();
    const b = createPeer();
    hub.join('a', a.send, joinPayload());
    hub.join('b', b.send, joinPayload());

    hub.handle('a', {
      kind: 'Command',
      payload: { commandId: 'm1', command: { kind: 'Move', unitId: HERO_ID, to: { x: 4, y: 4 } } },
    });
    hub.handle('a', {
      kind: 'Command',
      payload: { commandId: 'e1', command: { kind: 'EndTurn', unitId: HERO_ID } },
    });
    hub.handle('b', {
      kind: 'Command',
      payload: { commandId: 'm2', command: { kind: 'Move', unitId: GOBLIN_ID, to: { x: 6, y: 6 } } },
    });

    hub.handle('b', {
      kind: 'Command',
      payload: { commandId: 'e2', command: { kind: 'EndTurn', unitId: GOBLIN_ID } },
    });

    expect(latestResult(b)?.accepted).toBe(false);
    expect(latestResult(b)?.reason).toBe('PENDING_PROMPT');
    expect(latestResult(b)?.pendingPrompt?.kind).toBe('OpportunityAttack');
  });

  it('includes the pending prompt in Welcome for a reconnecting peer', () => {
    const hub = createHub();
    const a = createPeer();
    const b = createPeer();
    hub.join('a', a.send, joinPayload());
    hub.join('b', b.send, joinPayload());

    hub.handle('a', {
      kind: 'Command',
      payload: { commandId: 'm1', command: { kind: 'Move', unitId: HERO_ID, to: { x: 4, y: 4 } } },
    });
    hub.handle('a', {
      kind: 'Command',
      payload: { commandId: 'e1', command: { kind: 'EndTurn', unitId: HERO_ID } },
    });
    hub.handle('b', {
      kind: 'Command',
      payload: { commandId: 'm2', command: { kind: 'Move', unitId: GOBLIN_ID, to: { x: 6, y: 6 } } },
    });

    hub.removePeer('b');
    const reconnected = createPeer();
    expect(hub.join('b2', reconnected.send, joinPayload())).toEqual({ ok: true, seatId: 'seat-2' });

    const welcome = reconnected.messages[0];
    expect(welcome?.kind).toBe('Welcome');
    if (welcome?.kind === 'Welcome') {
      expect(welcome.payload.pendingPrompt?.reactorId).toBe(HERO_ID);
      expect(welcome.payload.legal.canEndTurn).toBe(false);
    }
  });
});
