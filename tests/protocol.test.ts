import { describe, expect, it } from 'vitest';

import {
  ClientMessageSchema,
  CommandLogEntrySchema,
  PROTOCOL_VERSION,
  RejectedPayloadSchema,
  ResultPayloadSchema,
  ServerMessageSchema,
  type JoinPayload,
} from '../shared/protocol.ts';
import { contentHash } from '../shared/ruleset.ts';
import { hashState } from '../shared/hash.ts';
import { derivedSheets } from '../engine/core/derive/index.ts';
import { legalActions } from '../engine/core/legal.ts';
import { createEncounter } from '../engine/core/scenario.ts';
import { PromptSchema } from '../shared/state.ts';

const joinPayload: JoinPayload = {
  protocolVersion: PROTOCOL_VERSION,
  clientVersion: 'test',
  contentHash: contentHash('2024'),
  ruleset: '2024',
  playerName: 'Tester',
};

const joinEnvelope = {
  v: PROTOCOL_VERSION,
  kind: 'Join',
  seq: 1,
  ackSeq: 0,
  payload: joinPayload,
};

describe('protocol schemas', () => {
  it('round-trips a Join message', () => {
    const parsed = ClientMessageSchema.parse(JSON.parse(JSON.stringify(joinEnvelope)));
    expect(parsed).toEqual(joinEnvelope);
  });

  it('rejects zero or negative sequence numbers', () => {
    expect(ClientMessageSchema.safeParse({ ...joinEnvelope, seq: 0 }).success).toBe(false);
    expect(ClientMessageSchema.safeParse({ ...joinEnvelope, seq: -1 }).success).toBe(false);
  });

  it('lets old versions through the envelope so Join can answer VERSION_MISMATCH', () => {
    expect(ClientMessageSchema.safeParse({ ...joinEnvelope, v: 1 }).success).toBe(true);
  });

  it('round-trips a Result carrying a full snapshot', () => {
    const snapshot = createEncounter(20261212);
    const result = {
      commandId: 'cmd-1',
      accepted: true,
      snapshot,
      snapshotHash: hashState(snapshot),
      events: [],
      pendingPrompt: null,
      legal: legalActions(snapshot),
      sheets: derivedSheets(snapshot),
    };

    expect(ResultPayloadSchema.safeParse(JSON.parse(JSON.stringify(result))).success).toBe(true);

    const message = {
      v: PROTOCOL_VERSION,
      kind: 'Result',
      seq: 1,
      ackSeq: 1,
      payload: result,
    };
    expect(ServerMessageSchema.safeParse(message).success).toBe(true);
  });

  it('defaults mismatches to an empty array', () => {
    const parsed = RejectedPayloadSchema.parse({ reason: 'ROOM_FULL' });
    expect(parsed.mismatches).toEqual([]);
  });

  it('rejects unknown message kinds', () => {
    expect(ClientMessageSchema.safeParse({ ...joinEnvelope, kind: 'Nope' }).success).toBe(false);
  });

  it('parses opportunity prompts and both command-log variants', () => {
    const prompt = {
      id: 'opportunity:npc.goblin:pc.hero',
      kind: 'OpportunityAttack',
      seat: 'seat-1',
      reactorId: 'pc.hero',
      targetId: 'npc.goblin',
      options: ['accept', 'decline'],
    };
    expect(PromptSchema.safeParse(prompt).success).toBe(true);

    expect(
      CommandLogEntrySchema.safeParse({
        kind: 'Command',
        commandId: 'c1',
        seatId: 'seat-1',
        command: { kind: 'EndTurn', unitId: 'pc.hero' },
      }).success,
    ).toBe(true);

    expect(
      CommandLogEntrySchema.safeParse({
        kind: 'Respond',
        promptId: prompt.id,
        optionId: 'decline',
        seatId: 'seat-1',
      }).success,
    ).toBe(true);
  });
});
