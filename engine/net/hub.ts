import { hashState } from '../../shared/hash.ts';
import {
  PROTOCOL_VERSION,
  type ClientMessageBody,
  type CommandLogEntry,
  type JoinPayload,
  type RejectedPayload,
  type ResultPayload,
  type ServerMessageBody,
} from '../../shared/protocol.ts';
import { contentHash } from '../../shared/ruleset.ts';
import type { Command, GameState, Ruleset, UnitState } from '../../shared/state.ts';
import { applyCommand, respondCommand, type CommandResult } from '../core/apply.ts';
import { derivedSheets } from '../core/derive/index.ts';
import { findUnit } from '../core/grid.ts';
import { legalActions } from '../core/legal.ts';
import { currentPrompt } from '../core/opportunity.ts';
import { createEncounter } from '../core/scenario.ts';

export interface HubOptions {
  seed: number;
  ruleset: Ruleset;
  roomCode: string;
  mode: 'solo' | 'host';
}

interface Peer {
  id: string;
  seatId: string;
  send: (message: ServerMessageBody) => void;
}

export type JoinOutcome =
  | { ok: true; seatId: string }
  | { ok: false; rejected: RejectedPayload };

/**
 * 传输无关的游戏会话：座位、命令结算、幂等、广播、重同步。
 * 不碰 socket、不读文件，便于用内存 peer 做 CI 测试。
 */
export class GameHub {
  private state: GameState;
  private stateHash: string;
  private readonly seed: number;
  private readonly ruleset: Ruleset;
  private readonly roomCode: string;
  private readonly mode: 'solo' | 'host';
  private readonly peers = new Map<string, Peer>();
  private readonly commandLog: CommandLogEntry[] = [];
  private readonly results = new Map<string, ResultPayload>();

  constructor(options: HubOptions) {
    this.seed = options.seed;
    this.ruleset = options.ruleset;
    this.roomCode = options.roomCode;
    this.mode = options.mode;
    this.state = createEncounter(options.seed, options.ruleset);
    this.stateHash = hashState(this.state);
  }

  getState(): GameState {
    return this.state;
  }

  getStateHash(): string {
    return this.stateHash;
  }

  getCommandLog(): CommandLogEntry[] {
    return [...this.commandLog];
  }

  join(peerId: string, send: (message: ServerMessageBody) => void, payload: JoinPayload): JoinOutcome {
    if (this.peers.has(peerId)) {
      return { ok: false, rejected: this.rejection('BAD_TOKEN', 'already joined') };
    }
    if (payload.protocolVersion !== PROTOCOL_VERSION) {
      return {
        ok: false,
        rejected: this.rejection('VERSION_MISMATCH', `host=${PROTOCOL_VERSION} client=${payload.protocolVersion}`),
      };
    }
    if (payload.ruleset !== this.ruleset) {
      return {
        ok: false,
        rejected: this.rejection('RULESET_MISMATCH', `host=${this.ruleset} client=${payload.ruleset}`),
      };
    }
    if (payload.contentHash !== contentHash(this.ruleset)) {
      return {
        ok: false,
        rejected: this.rejection('CONTENT_MISMATCH', 'content hash differs'),
      };
    }

    const seatId = this.allocateSeat();
    if (!seatId) {
      return { ok: false, rejected: this.rejection('ROOM_FULL') };
    }

    const peer: Peer = { id: peerId, seatId, send };
    this.peers.set(peerId, peer);
    send({
      kind: 'Welcome',
      payload: {
        protocolVersion: PROTOCOL_VERSION,
        seatId,
        snapshot: this.state,
        seed: this.seed,
        commandLog: [...this.commandLog],
        contentHash: contentHash(this.ruleset),
        roomCode: this.roomCode,
        ruleset: this.ruleset,
        pendingPrompt: currentPrompt(this.state),
        legal: legalActions(this.state),
        sheets: derivedSheets(this.state),
      },
    });

    return { ok: true, seatId };
  }

  removePeer(peerId: string): void {
    this.peers.delete(peerId);
  }

  handle(peerId: string, message: ClientMessageBody): void {
    const peer = this.peers.get(peerId);
    if (!peer) {
      return;
    }

    switch (message.kind) {
      case 'Command':
        this.handleCommand(peer, message.payload.commandId, message.payload.command);
        break;
      case 'Resync':
        peer.send({
          kind: 'Snapshot',
          payload: {
            snapshot: this.state,
            snapshotHash: this.stateHash,
            pendingPrompt: currentPrompt(this.state),
            legal: legalActions(this.state),
            sheets: derivedSheets(this.state),
          },
        });
        break;
      case 'Respond':
        this.handleRespond(peer, message.payload.promptId, message.payload.optionId);
        break;
      case 'Ping':
        peer.send({ kind: 'Pong', payload: message.payload });
        break;
      case 'Bye':
        this.removePeer(peerId);
        break;
      case 'Join':
        break;
    }
  }

  private handleCommand(peer: Peer, commandId: string, command: Command): void {
    const cached = this.results.get(commandId);
    if (cached) {
      peer.send({ kind: 'Result', payload: cached });
      return;
    }

    const unit = findUnit(this.state, command.unitId);
    if (!unit || !this.canControl(peer, unit)) {
      const payload = this.rejectedResult(commandId, 'NOT_YOUR_UNIT');
      this.results.set(commandId, payload);
      peer.send({ kind: 'Result', payload });
      return;
    }

    const result = applyCommand(this.state, command, this.state.rng);
    if (result.accepted) {
      this.state = result.state;
      this.stateHash = result.hash;
      this.commandLog.push({ kind: 'Command', commandId, seatId: peer.seatId, command });

      const payload = this.resultPayload(commandId, result);
      this.results.set(commandId, payload);
      this.broadcast({ kind: 'Result', payload });
      return;
    }

    const payload = this.resultPayload(commandId, result);
    this.results.set(commandId, payload);
    peer.send({ kind: 'Result', payload });
  }

  private handleRespond(peer: Peer, promptId: string, optionId: string): void {
    const prompt = currentPrompt(this.state);
    const commandId = `respond:${promptId}`;

    if (!prompt) {
      peer.send({ kind: 'Result', payload: this.rejectedResult(commandId, 'PROMPT_NONE') });
      return;
    }
    if (this.mode !== 'solo' && prompt.seat !== peer.seatId) {
      peer.send({ kind: 'Result', payload: this.rejectedResult(commandId, 'NOT_YOUR_PROMPT') });
      return;
    }

    const result = respondCommand(this.state, promptId, optionId, this.state.rng);
    if (!result.accepted) {
      peer.send({ kind: 'Result', payload: this.resultPayload(commandId, result) });
      return;
    }

    this.state = result.state;
    this.stateHash = result.hash;
    this.commandLog.push({ kind: 'Respond', promptId, optionId, seatId: peer.seatId });

    const payload = this.resultPayload(commandId, result);
    this.broadcast({ kind: 'Result', payload });
  }

  private resultPayload(commandId: string, result: CommandResult): ResultPayload {
    if (result.accepted) {
      return {
        commandId,
        accepted: true,
        snapshot: result.state,
        snapshotHash: result.hash,
        events: result.events,
        pendingPrompt: result.pendingPrompt,
        legal: legalActions(result.state),
        sheets: derivedSheets(result.state),
      };
    }

    return this.rejectedResult(commandId, result.reason);
  }

  private rejectedResult(commandId: string, reason: string): ResultPayload {
    return {
      commandId,
      accepted: false,
      reason,
      snapshotHash: this.stateHash,
      events: [],
      pendingPrompt: currentPrompt(this.state),
      legal: legalActions(this.state),
      sheets: derivedSheets(this.state),
    };
  }

  private canControl(peer: Peer, unit: UnitState): boolean {
    if (this.mode === 'solo') {
      return true;
    }
    return unit.control.seatId === peer.seatId;
  }

  private allocateSeat(): string | null {
    const capacity = this.mode === 'solo' ? 1 : 2;
    const taken = new Set([...this.peers.values()].map((peer) => peer.seatId));
    for (let index = 1; index <= capacity; index += 1) {
      const seatId = `seat-${index}`;
      if (!taken.has(seatId)) {
        return seatId;
      }
    }
    return null;
  }

  private broadcast(message: ServerMessageBody): void {
    for (const peer of this.peers.values()) {
      peer.send(message);
    }
  }

  private rejection(reason: RejectedPayload['reason'], detail?: string): RejectedPayload {
    return { reason, mismatches: [], ...(detail === undefined ? {} : { detail }) };
  }
}
