import { randomUUID } from 'node:crypto';
import readline from 'node:readline';

import { startLocalRoom, type LocalRoom } from '../engine/local-room.ts';
import type { Ruleset } from '../shared/state.ts';
import { TuiClient, type ClientStatus } from './client.ts';
import { createUiState, reduceKey, type InputView } from './input.ts';
import { PlainMode } from './plain.ts';
import { renderScreen } from './render.ts';
import {
  applyServerMessage,
  createSession,
  setSessionStatus,
  type TuiSession,
} from './session.ts';

interface TuiOptions {
  ws: string | null;
  seed: number | null;
  ruleset: Ruleset;
  plain: boolean;
  playerName: string;
}

function printUsage(): void {
  console.log(`Tactics 5e TUI

用法：
  npm run tui -- [选项]

选项：
  --ws <url>        连接到已运行的引擎（如 ws://127.0.0.1:5174）；省略则启动本地 solo 房间
  --seed <number>   本地房间种子（默认 TACTICAL5E_SEED，否则 20261212）
  --ruleset <id>    规则集（当前仅 2024；默认 2024）
  --plain           强制逐行 JSON 输出模式（非 TTY 自动启用）
  --player-name <s> 加入房间时显示的名字（默认 TUI）
  -h, --help        显示帮助

plain 模式 stdin 每行接受：
  {"kind":"Command","command":{"kind":"Move","unitId":"pc.hero","to":{"x":4,"y":4}}}
  {"kind":"Command","command":{"kind":"CastSpell","unitId":"pc.mage","spellId":"dnd_5e.spell.fire_bolt","targets":["npc.goblin"]}}
  {"kind":"Respond","optionId":"decline"}
  {"kind":"Resync"}`);
}

function parseArgs(argv: string[]): TuiOptions | null {
  const options: TuiOptions = {
    ws: null,
    seed: null,
    ruleset: '2024',
    plain: false,
    playerName: 'TUI',
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const value = (): string | undefined => argv[++index];

    switch (arg) {
      case '--ws':
        options.ws = value() ?? null;
        break;
      case '--seed': {
        const parsed = Number(value());
        options.seed = Number.isInteger(parsed) ? parsed : null;
        break;
      }
      case '--ruleset': {
        const ruleset = value();
        if (ruleset === '2014' || ruleset === '2024') {
          options.ruleset = ruleset;
        }
        break;
      }
      case '--plain':
        options.plain = true;
        break;
      case '--player-name':
        options.playerName = value() ?? options.playerName;
        break;
      case '-h':
      case '--help':
        printUsage();
        return null;
      default:
        break;
    }
  }

  return options;
}

function seedFromEnv(): number | null {
  const raw = process.env.TACTICAL5E_SEED;
  if (!raw) {
    return null;
  }
  const parsed = Number(raw);
  return Number.isInteger(parsed) ? parsed : null;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (!options) {
    return;
  }

  const plain = options.plain || !process.stdin.isTTY || !process.stdout.isTTY;
  if (!options.ws && options.ruleset !== '2024') {
    console.error(`RULESET_NOT_IMPLEMENTED: ${options.ruleset}（当前仅 2024）`);
    process.exit(2);
  }

  let room: LocalRoom | null = null;
  let url = options.ws;
  if (!url) {
    const seed = options.seed ?? seedFromEnv() ?? 20261212;
    const roomCode = randomUUID().replaceAll('-', '').slice(0, 4).toUpperCase();
    room = await startLocalRoom({
      seed,
      ruleset: options.ruleset,
      roomCode,
      mode: 'solo',
      host: '127.0.0.1',
      port: 0,
    });
    url = room.url;
  }

  const session: TuiSession = createSession();
  let ui = createUiState();
  let plainMode: PlainMode | null = null;
  let closing = false;
  let rawModeActive = false;
  let altScreenActive = false;

  const shutdown = async (code: number): Promise<void> => {
    if (closing) {
      return;
    }
    closing = true;
    plainMode?.close();
    if (rawModeActive && process.stdin.isTTY) {
      process.stdin.setRawMode(false);
    }
    process.stdin.pause();
    if (altScreenActive) {
      process.stdout.write('\x1b[?25h\x1b[?1049l');
      altScreenActive = false;
    }
    client.close();
    if (room) {
      await room.close().catch(() => undefined);
    }
    process.exit(code);
  };

  const view = (): InputView => ({
    ready: session.status === 'ready',
    busy: session.busy,
    snapshot: session.snapshot,
    map: session.map,
    legal: session.legal,
    prompt: session.prompt,
  });

  let render = (): void => {};

  const handleAction = (action: ReturnType<typeof reduceKey>['action']): void => {
    if (!action) {
      render();
      return;
    }
    switch (action.type) {
      case 'send':
        session.busy = true;
        session.notice = '';
        client.sendCommand(action.command);
        render();
        break;
      case 'respond':
        session.busy = true;
        session.notice = '';
        client.respond(action.promptId, action.optionId);
        render();
        break;
      case 'resync':
        session.busy = true;
        client.resync();
        render();
        break;
      case 'quit':
        void shutdown(0);
        break;
    }
  };

  const onServerMessage = (message: Parameters<typeof applyServerMessage>[1], raw: string): void => {
    if (closing) {
      return;
    }
    if (plainMode) {
      plainMode.onServerMessage(message, raw);
      return;
    }
    applyServerMessage(session, message, raw);
    render();
  };

  const onClientStatus = (status: ClientStatus, detail?: string): void => {
    if (closing) {
      return;
    }
    if (plainMode) {
      plainMode.onClientStatus(status, detail);
      return;
    }
    if (status === 'error') {
      setSessionStatus(session, 'error', detail ?? '连接错误');
    } else if (status === 'closed') {
      setSessionStatus(session, 'closed', detail ?? '连接已关闭');
    } else if (status === 'connecting') {
      setSessionStatus(session, 'connecting', detail ?? '');
    }
    render();
  };

  const client = new TuiClient(
    url,
    { ruleset: options.ruleset, playerName: options.playerName },
    { onMessage: onServerMessage, onStatus: onClientStatus },
  );

  process.on('SIGINT', () => {
    void shutdown(0);
  });
  process.on('SIGTERM', () => {
    void shutdown(0);
  });
  process.on('exit', () => {
    if (altScreenActive) {
      process.stdout.write('\x1b[?25h\x1b[?1049l');
    }
  });
  process.on('uncaughtException', (error) => {
    console.error(error);
    void shutdown(1);
  });
  process.on('unhandledRejection', (reason) => {
    console.error(reason);
    void shutdown(1);
  });

  if (plain) {
    plainMode = new PlainMode(
      client,
      session,
      (line) => process.stdout.write(`${line}\n`),
      (code) => {
        void shutdown(code);
      },
    );
    plainMode.start();
    client.connect();
    return;
  }

  process.stdout.write('\x1b[?1049h\x1b[?25l');
  altScreenActive = true;
  readline.emitKeypressEvents(process.stdin);
  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
    rawModeActive = true;
  }
  process.stdin.resume();

  render = (): void => {
    const size = {
      columns: process.stdout.columns ?? 80,
      rows: process.stdout.rows ?? 24,
    };
    process.stdout.write(`\x1b[H\x1b[2J${renderScreen(session, ui, size)}`);
  };

  process.stdin.on('keypress', (str: string | undefined, key: { name?: string; ctrl?: boolean }) => {
    if (closing) {
      return;
    }
    const result = reduceKey(ui, view(), {
      str: str ?? '',
      name: key.name,
      ctrl: key.ctrl,
    });
    ui = result.state;
    handleAction(result.action);
  });
  process.stdout.on('resize', render);

  render();
  client.connect();
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`TUI 启动失败：${message}`);
  process.exit(1);
});
