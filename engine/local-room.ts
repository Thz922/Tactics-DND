import type { Ruleset } from '../shared/state.ts';
import { buildMapView } from './core/map/contract.ts';
import { GameHub } from './net/hub.ts';
import { startWsServer, type RunningWsServer } from './net/ws-server.ts';
import { loadBuiltinContent } from './content/pack-content.ts';
import { dnd2024Probes } from './rulesets/dnd2024/probes/index.ts';
import { RULESET_BUNDLES } from './rulesets/index.ts';

export interface LocalRoomOptions {
  seed: number;
  ruleset: Ruleset;
  roomCode: string;
  mode: 'solo' | 'host';
  host: string;
  port: number;
}

export interface LocalRoom {
  hub: GameHub;
  server: RunningWsServer;
  url: string;
  roomCode: string;
  seed: number;
  ruleset: Ruleset;
  close(): Promise<void>;
}

/**
 * 在进程内启动一个本地房间（GameHub + WebSocket 服务）。
 * 组合根（engine/main.ts 与 TUI）共用，避免重复装配规则集与传输层。
 */
export async function startLocalRoom(options: LocalRoomOptions): Promise<LocalRoom> {
  if (options.ruleset !== '2024') {
    throw new Error(`RULESET_NOT_IMPLEMENTED: ${options.ruleset}`);
  }
  const bundle = RULESET_BUNDLES[options.ruleset];
  const content = loadBuiltinContent({ probes: dnd2024Probes });
  const hub = new GameHub({
    seed: options.seed,
    ruleset: options.ruleset,
    roomCode: options.roomCode,
    mode: options.mode,
    engine: bundle.createEngine(content),
    createEncounter: (seed, ruleset) => bundle.createEncounter(seed, ruleset, content),
    mapView: (state) => {
      const map = content.maps.get(state.map.id);
      return map ? buildMapView(map, state.map.layerZ) : null;
    },
  });

  const server = await startWsServer({
    host: options.host,
    port: options.port,
    hub,
  });

  return {
    hub,
    server,
    url: `ws://${options.host}:${server.port}`,
    roomCode: options.roomCode,
    seed: options.seed,
    ruleset: options.ruleset,
    close: () => server.close(),
  };
}
