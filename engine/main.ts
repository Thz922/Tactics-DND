import { randomInt, randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { Ruleset } from '../shared/state.ts';
import { GameHub } from './net/hub.ts';
import { startWsServer } from './net/ws-server.ts';

interface CliOptions {
  mode: 'solo' | 'host' | 'client';
  port: number;
  bind: string;
  dataDir: string | null;
  headless: boolean;
  ruleset: Ruleset;
  seed: number | null;
  roomCode: string | null;
  connect: string | null;
  parentStdin: boolean;
}

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    mode: 'solo',
    port: 0,
    bind: '127.0.0.1',
    dataDir: null,
    headless: false,
    ruleset: '2024',
    seed: null,
    roomCode: null,
    connect: null,
    parentStdin: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = (): string | undefined => argv[++i];

    switch (arg) {
      case '--mode': {
        const mode = value();
        if (mode === 'solo' || mode === 'host' || mode === 'client') {
          options.mode = mode;
        }
        break;
      }
      case '--port':
        options.port = Number(value() ?? 0);
        break;
      case '--bind':
        options.bind = value() ?? options.bind;
        break;
      case '--data-dir':
        options.dataDir = value() ?? null;
        break;
      case '--headless':
        options.headless = true;
        break;
      case '--ruleset': {
        const ruleset = value();
        if (ruleset === '2014' || ruleset === '2024') {
          options.ruleset = ruleset;
        }
        break;
      }
      case '--seed': {
        const parsed = Number(value());
        options.seed = Number.isInteger(parsed) ? parsed : null;
        break;
      }
      case '--room-code':
        options.roomCode = value() ?? null;
        break;
      case '--connect':
        options.connect = value() ?? null;
        break;
      case '--parent-stdin':
        options.parentStdin = true;
        break;
      default:
        break;
    }
  }

  return options;
}

const options = parseArgs(process.argv.slice(2));

if (options.mode === 'client') {
  console.error('CLIENT_MODE_NOT_IMPLEMENTED: 出站客户端连接属于 §12.8，本轮未实现');
  process.exit(2);
}

if (options.ruleset !== '2024') {
  console.error(`RULESET_NOT_IMPLEMENTED: ${options.ruleset}（当前仅有 2024 演示数据）`);
  process.exit(2);
}

const seed = options.seed ?? randomInt(0, 2_147_483_647);
const roomCode =
  options.roomCode ?? randomUUID().replaceAll('-', '').slice(0, 4).toUpperCase();

if (options.dataDir) {
  mkdirSync(options.dataDir, { recursive: true });
  writeFileSync(
    join(options.dataDir, 'engine.json'),
    JSON.stringify(
      {
        seed,
        roomCode,
        ruleset: options.ruleset,
        mode: options.mode,
        pid: process.pid,
        startedAt: new Date().toISOString(),
      },
      null,
      2,
    ),
    'utf8',
  );
}

const hub = new GameHub({
  seed,
  ruleset: options.ruleset,
  roomCode,
  mode: options.mode === 'solo' ? 'solo' : 'host',
});

const running = await startWsServer({
  host: options.bind,
  port: Number.isInteger(options.port) ? options.port : 0,
  hub,
});

// Shell 依赖这一行解析端口，格式不可随意更改。
console.log(`READY ws://${options.bind}:${running.port}`);
console.log(`ROOM ${roomCode} SEED ${seed} RULESET ${options.ruleset}`);

let closing = false;

async function shutdown(): Promise<void> {
  if (closing) {
    return;
  }
  closing = true;
  await running.close();
  process.exit(0);
}

process.on('SIGINT', () => {
  void shutdown();
});
process.on('SIGTERM', () => {
  void shutdown();
});

if (options.parentStdin) {
  // Tauri 退出或崩溃时 stdin 管道关闭，引擎随之退出，避免孤儿进程。
  process.stdin.resume();
  process.stdin.on('end', () => {
    void shutdown();
  });
  process.stdin.on('close', () => {
    void shutdown();
  });
}
