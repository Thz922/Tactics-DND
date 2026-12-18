import { WebSocket } from 'ws';

import {
  PROTOCOL_VERSION,
  ServerMessageSchema,
  type ServerMessage,
} from '../shared/protocol.ts';
import { CLIENT_VERSION, contentHash } from '../shared/ruleset.ts';
import type { Command, Ruleset } from '../shared/state.ts';

export type ClientStatus = 'connecting' | 'closed' | 'error';

export interface TuiClientHandlers {
  onMessage(message: ServerMessage, raw: string): void;
  onStatus(status: ClientStatus, detail?: string): void;
}

export interface TuiClientOptions {
  ruleset: Ruleset;
  playerName?: string;
}

/** 最小协议客户端：只收发信封与校验消息，不理解规则。 */
export class TuiClient {
  private socket: WebSocket | null = null;
  private seq = 0;
  private ackSeq = 0;
  private commandSeq = 0;
  private closedByUser = false;

  private readonly url: string;
  private readonly options: TuiClientOptions;
  private readonly handlers: TuiClientHandlers;

  constructor(url: string, options: TuiClientOptions, handlers: TuiClientHandlers) {
    this.url = url;
    this.options = options;
    this.handlers = handlers;
  }

  connect(): void {
    this.handlers.onStatus('connecting', this.url);
    const socket = new WebSocket(this.url);
    this.socket = socket;

    socket.on('open', () => {
      this.send('Join', {
        protocolVersion: PROTOCOL_VERSION,
        clientVersion: CLIENT_VERSION,
        contentHash: contentHash(this.options.ruleset),
        ruleset: this.options.ruleset,
        playerName: this.options.playerName ?? 'TUI',
      });
    });

    socket.on('message', (raw) => {
      this.receive(raw.toString());
    });

    socket.on('close', () => {
      if (!this.closedByUser) {
        this.handlers.onStatus('closed', '连接已关闭');
      }
    });

    socket.on('error', (error: Error) => {
      if (!this.closedByUser) {
        this.handlers.onStatus('error', error.message);
      }
    });
  }

  sendCommand(command: Command): string {
    this.commandSeq += 1;
    const commandId = `tui-${this.commandSeq}`;
    this.send('Command', { commandId, command });
    return commandId;
  }

  respond(promptId: string, optionId: string): void {
    this.send('Respond', { promptId, optionId });
  }

  resync(): void {
    this.send('Resync', {});
  }

  close(): void {
    this.closedByUser = true;
    this.socket?.close();
    this.socket = null;
  }

  private send(kind: string, payload: unknown): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      this.handlers.onStatus('error', '尚未连接，无法发送消息');
      return;
    }
    this.seq += 1;
    this.socket.send(
      JSON.stringify({
        v: PROTOCOL_VERSION,
        kind,
        seq: this.seq,
        ackSeq: this.ackSeq,
        payload,
      }),
    );
  }

  private receive(raw: string): void {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw);
    } catch {
      this.handlers.onStatus('error', '收到非法 JSON');
      return;
    }
    const parsed = ServerMessageSchema.safeParse(parsedJson);
    if (!parsed.success) {
      this.handlers.onStatus('error', '收到不符合协议的服务器消息');
      return;
    }
    this.ackSeq = parsed.data.seq;
    this.handlers.onMessage(parsed.data, raw);
  }
}
