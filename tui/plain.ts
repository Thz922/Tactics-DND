import readline from 'node:readline';

import { CommandSchema } from '../shared/state.ts';
import type { ServerMessage } from '../shared/protocol.ts';
import type { TuiClient, ClientStatus } from './client.ts';
import { applyServerMessage, type TuiSession } from './session.ts';

/**
 * 非 TTY / --plain 模式：逐行输出协议结果，stdin 每行接受一个 JSON 输入。
 * 输入：
 *   {"kind":"Command","command":{...}}（Move/Attack/EndTurn/CastSpell）
 *   {"kind":"Respond","optionId":"decline"}（promptId 可省略）
 *   {"kind":"Resync"}
 */
export class PlainMode {
  private queue: string[] = [];
  private stdinEnded = false;
  private busy = false;
  private ready = false;
  private stopped = false;
  private readonly readline: readline.Interface;
  private readonly client: TuiClient;
  private readonly session: TuiSession;
  private readonly out: (line: string) => void;
  private readonly onDone: (code: number) => void;

  constructor(
    client: TuiClient,
    session: TuiSession,
    out: (line: string) => void,
    onDone: (code: number) => void,
  ) {
    this.client = client;
    this.session = session;
    this.out = out;
    this.onDone = onDone;
    this.readline = readline.createInterface({ input: process.stdin });
  }

  start(): void {
    this.readline.on('line', (line) => {
      const trimmed = line.trim();
      if (trimmed) {
        this.queue.push(trimmed);
      }
      this.pump();
    });
    this.readline.on('close', () => {
      this.stdinEnded = true;
      this.pump();
    });
  }

  onServerMessage(message: ServerMessage, raw: string): void {
    applyServerMessage(this.session, message, raw);

    switch (message.kind) {
      case 'Welcome': {
        this.ready = true;
        this.busy = false;
        this.out(
          JSON.stringify({
            type: 'Welcome',
            seatId: this.session.seatId,
            roomCode: this.session.roomCode,
            seed: this.session.seed,
            ruleset: this.session.ruleset,
            snapshotHash: this.session.snapshotHash,
            map: message.payload.map,
            pendingPrompt: message.payload.pendingPrompt,
            legal: message.payload.legal,
            snapshot: message.payload.snapshot,
          }),
        );
        break;
      }
      case 'Result': {
        this.busy = false;
        this.out(
          JSON.stringify({
            type: 'Result',
            commandId: message.payload.commandId,
            accepted: message.payload.accepted,
            reason: message.payload.reason,
            snapshotHash: message.payload.snapshotHash,
            map: message.payload.map,
            events: message.payload.events,
            pendingPrompt: message.payload.pendingPrompt,
            legal: message.payload.legal,
            snapshot: this.session.snapshot,
          }),
        );
        break;
      }
      case 'Snapshot': {
        this.busy = false;
        this.out(
          JSON.stringify({
            type: 'Snapshot',
            snapshotHash: message.payload.snapshotHash,
            map: message.payload.map,
            pendingPrompt: message.payload.pendingPrompt,
            legal: message.payload.legal,
            snapshot: message.payload.snapshot,
          }),
        );
        break;
      }
      case 'Rejected': {
        this.out(JSON.stringify({ type: 'Rejected', ...message.payload }));
        this.finish(1);
        return;
      }
      case 'Bye': {
        this.out(JSON.stringify({ type: 'Bye', ...message.payload }));
        this.finish(0);
        return;
      }
      case 'Pong':
        break;
    }

    this.pump();
  }

  onClientStatus(status: ClientStatus, detail?: string): void {
    if (this.stopped) {
      return;
    }
    if (status === 'error') {
      this.out(`[error] ${detail ?? '连接错误'}`);
      this.finish(1);
    } else if (status === 'closed') {
      this.out(`[closed] ${detail ?? '连接已关闭'}`);
      this.finish(0);
    }
  }

  close(): void {
    this.stopped = true;
    this.readline.close();
  }

  private finish(code: number): void {
    if (this.stopped) {
      return;
    }
    this.stopped = true;
    this.readline.close();
    this.onDone(code);
  }

  private pump(): void {
    if (this.stopped) {
      return;
    }

    while (this.ready && !this.busy && this.queue.length > 0) {
      const line = this.queue.shift();
      if (!line) {
        break;
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        this.out(`[error] 输入不是合法 JSON：${line}`);
        continue;
      }

      if (typeof parsed !== 'object' || parsed === null) {
        this.out('[error] 输入必须是 JSON 对象');
        continue;
      }
      const input = parsed as {
        kind?: string;
        command?: unknown;
        promptId?: string;
        optionId?: string;
      };

      if (input.kind === 'Command') {
        const command = CommandSchema.safeParse(input.command);
        if (!command.success) {
          this.out(`[error] 非法 Command：${command.error.message}`);
          continue;
        }
        this.busy = true;
        this.client.sendCommand(command.data);
        break;
      }

      if (input.kind === 'Respond') {
        if (!this.session.prompt) {
          this.out('[error] 当前没有 pendingPrompt，忽略 Respond');
          continue;
        }
        if (typeof input.optionId !== 'string' || input.optionId.length === 0) {
          this.out('[error] Respond 需要字符串 optionId');
          continue;
        }
        const promptId =
          typeof input.promptId === 'string' && input.promptId.length > 0
            ? input.promptId
            : this.session.prompt.id;
        this.busy = true;
        this.client.respond(promptId, input.optionId);
        break;
      }

      if (input.kind === 'Resync') {
        this.busy = true;
        this.client.resync();
        break;
      }

      this.out('[error] 不支持的输入 kind（可用 Command / Respond / Resync）');
    }

    if (this.ready && this.stdinEnded && !this.busy && this.queue.length === 0) {
      this.finish(0);
    }
  }
}
