import { randomInt, randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { DEFAULT_CAMPAIGN_ID } from '../shared/ruleset.ts';
import type { Ruleset } from '../shared/state.ts';
import { buildEngineCatalog } from './content/catalog.ts';
import { loadBuiltinContent } from './content/pack-content.ts';
import { dnd2024Probes } from './rulesets/dnd2024/probes/index.ts';
import { startLocalRoom } from './local-room.ts';

interface CliOptions {
  mode: 'solo' | 'host' | 'client';
  port: number;
  bind: string;
  dataDir: string | null;
  packDir: string | null;
  headless: boolean;
  ruleset: Ruleset;
  seed: number | null;
  roomCode: string | null;
  connect: string | null;
  parentStdin: boolean;
  campaign: string | null;
  catalog: boolean;
}

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    mode: 'solo',
    port: 0,
    bind: '127.0.0.1',
    dataDir: null,
    packDir: null,
    headless: false,
    ruleset: '2024',
    seed: null,
    roomCode: null,
    connect: null,
    parentStdin: false,
    campaign: null,
    catalog: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    // Node 脚本入口、运行时 exe 或 SEA 可执行路径可能占据位置参数，统一跳过非 -- 前缀项。
    if (!arg || !arg.startsWith('--')) {
      continue;
    }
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
      case '--pack-dir':
        options.packDir = value() ?? null;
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
      case '--campaign':
        options.campaign = value() ?? null;
        break;
      case '--catalog':
        options.catalog = true;
        break;
      default:
        break;
    }
  }

  return options;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(1));
  const packDirectory = options.packDir ?? undefined;

  if (options.catalog) {
    try {
      const content = loadBuiltinContent({ probes: dnd2024Probes, packDirectory });
      console.log(JSON.stringify(buildEngineCatalog(content)));
      process.exit(0);
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    }
  }

  if (options.mode === 'client') {
    console.error('CLIENT_MODE_NOT_IMPLEMENTED: 出站客户端连接属于 §12.8，本轮未实现');
    process.exit(2);
  }

  if (options.ruleset !== '2024') {
    console.error(`RULESET_NOT_IMPLEMENTED: ${options.ruleset}（当前仅有 2024 演示数据）`);
    process.exit(2);
  }

  const seed = options.seed ?? randomInt(0, 2_147_483_647);
  const campaignId = options.campaign ?? DEFAULT_CAMPAIGN_ID;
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
          campaignId,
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

  let room: Awaited<ReturnType<typeof startLocalRoom>>;
  try {
    room = await startLocalRoom({
      seed,
      ruleset: options.ruleset,
      roomCode,
      mode: options.mode === 'solo' ? 'solo' : 'host',
      host: options.bind,
      port: Number.isInteger(options.port) ? options.port : 0,
      campaignId,
      packDirectory,
    });
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }

  // Shell 依赖这一行解析端口，格式不可随意更改。
  console.log(`READY ${room.url}`);
  console.log(`ROOM ${roomCode} SEED ${seed} RULESET ${options.ruleset}`);

  let closing = false;

  async function shutdown(): Promise<void> {
    if (closing) {
      return;
    }
    closing = true;
    await room.close();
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
}

void main();
