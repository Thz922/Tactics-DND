import {
  PROTOCOL_VERSION,
  ServerMessageSchema,
  type ClientMessageBody,
  type RejectedPayload,
  type ReplayPayload,
  type ResultPayload,
  type SnapshotPayload,
  type WelcomePayload,
} from '../../shared/protocol.ts';
import { CLIENT_VERSION, RULESET, contentHash } from '../../shared/ruleset.ts';
import type { Command, Ruleset } from '../../shared/state.ts';

export type TransportStatus = 'connecting' | 'ready' | 'rejected' | 'closed';

/**
 * UI 唯一出口。只负责连接、信封、序号与消息分发；
 * 规则、合法动作、状态修改全部由引擎决定。
 */
export interface WsTransportOptions {
  playerName?: string;
  ruleset?: Ruleset;
}

export class WsTransport {
  private socket: WebSocket | null = null;
  private seq = 0;
  private readonly options: WsTransportOptions;

  onStatus: (status: TransportStatus, detail?: string) => void = () => {};
  onWelcome: (payload: WelcomePayload) => void = () => {};
  onResult: (payload: ResultPayload) => void = () => {};
  onSnapshot: (payload: SnapshotPayload) => void = () => {};
  onRejected: (payload: RejectedPayload) => void = () => {};
  onReplay: (payload: ReplayPayload) => void = () => {};

  constructor(options: WsTransportOptions = {}) {
    this.options = options;
  }

  private ruleset(): Ruleset {
    return this.options.ruleset ?? RULESET;
  }

  connect(url: string): void {
    const socket = new WebSocket(url);
    this.socket = socket;
    this.onStatus('connecting');

    socket.addEventListener('open', () => {
      this.send({
        kind: 'Join',
        payload: {
          protocolVersion: PROTOCOL_VERSION,
          clientVersion: CLIENT_VERSION,
          contentHash: contentHash(this.ruleset()),
          ruleset: this.ruleset(),
          playerName: this.options.playerName?.trim() || 'Hotseat',
        },
      });
    });

    socket.addEventListener('message', (event) => {
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(String(event.data));
      } catch {
        this.onStatus('rejected', 'malformed json');
        return;
      }

      const parsed = ServerMessageSchema.safeParse(parsedJson);
      if (!parsed.success) {
        this.onStatus('rejected', 'malformed server message');
        return;
      }

      const message = parsed.data;
      switch (message.kind) {
        case 'Welcome':
          this.onStatus('ready');
          this.onWelcome(message.payload);
          break;
        case 'Result':
          this.onResult(message.payload);
          break;
        case 'Snapshot':
          this.onSnapshot(message.payload);
          break;
        case 'Replay':
          this.onReplay(message.payload);
          break;
        case 'Rejected':
          this.onStatus('rejected', message.payload.reason);
          this.onRejected(message.payload);
          break;
        case 'Pong':
          break;
        case 'Bye':
          this.onStatus('closed', message.payload.reason);
          break;
      }
    });

    socket.addEventListener('close', () => this.onStatus('closed'));
    socket.addEventListener('error', () => this.onStatus('closed', 'socket error'));
  }

  sendCommand(commandId: string, command: Command): void {
    this.send({ kind: 'Command', payload: { commandId, command } });
  }

  respond(promptId: string, optionId: string): void {
    this.send({ kind: 'Respond', payload: { promptId, optionId } });
  }

  resync(): void {
    this.send({ kind: 'Resync', payload: {} });
  }

  requestReplay(): void {
    this.send({ kind: 'GetReplay', payload: {} });
  }

  close(): void {
    this.socket?.close();
    this.socket = null;
  }

  private send(body: ClientMessageBody): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return;
    }
    this.seq += 1;
    this.socket.send(
      JSON.stringify({
        v: PROTOCOL_VERSION,
        kind: body.kind,
        seq: this.seq,
        ackSeq: 0,
        payload: body.payload,
      }),
    );
  }
}
