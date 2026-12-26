import { DEFAULT_CAMPAIGN_ID } from '../shared/ruleset.ts';
import type { Ruleset } from '../shared/state.ts';
import { buildEngineCatalog } from './content/catalog.ts';
import { buildMapView } from './core/map/contract.ts';
import { startRoomDiscoveryResponder, type RoomDiscoveryResponder } from './net/discovery.ts';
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
  campaignId?: string;
  /** 外置资源包目录；缺省使用 TACTICS_DND_PACK_DIR 或仓库内置示例包。 */
  packDirectory?: string;
}

export interface LocalRoom {
  hub: GameHub;
  server: RunningWsServer;
  url: string;
  roomCode: string;
  seed: number;
  ruleset: Ruleset;
  campaignId: string;
  close(): Promise<void>;
}

/**
 * 在进程内启动一个本地房间（GameHub + WebSocket 服务）。
 * 组合根（engine/main.ts 与桌面 UI 的本地/房间引擎）共用，避免重复装配规则集与传输层。
 */
export async function startLocalRoom(options: LocalRoomOptions): Promise<LocalRoom> {
  if (options.ruleset !== '2024') {
    throw new Error(`RULESET_NOT_IMPLEMENTED: ${options.ruleset}`);
  }
  const bundle = RULESET_BUNDLES[options.ruleset];
  const content = loadBuiltinContent({
    probes: dnd2024Probes,
    packDirectory: options.packDirectory,
  });
  const campaignId = options.campaignId ?? DEFAULT_CAMPAIGN_ID;
  const catalog = buildEngineCatalog(content);
  const campaign = catalog.campaigns.find((entry) => entry.id === campaignId);
  if (!campaign) {
    throw new Error(`UNKNOWN_CAMPAIGN: ${campaignId}`);
  }
  const hub = new GameHub({
    seed: options.seed,
    ruleset: options.ruleset,
    roomCode: options.roomCode,
    mode: options.mode,
    campaign,
    engine: bundle.createEngine(content),
    createEncounter: (seed, ruleset) =>
      bundle.createEncounterStart(seed, ruleset, content, campaignId),
    mapView: (state) => {
      const map = content.maps.get(state.map.id);
      return map ? buildMapView(map) : null;
    },
    animations: content.animations,
    conditions: content.conditions,
    areaEffects: content.areaEffects,
  });

  const server = await startWsServer({
    host: options.host,
    port: options.port,
    hub,
  });

  let discovery: RoomDiscoveryResponder | null = null;
  if (options.mode === 'host') {
    try {
      discovery = await startRoomDiscoveryResponder({
        roomCode: options.roomCode,
        wsPort: server.port,
      });
    } catch (error) {
      console.warn(
        `[room] 无法启动房间号发现响应器：${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  return {
    hub,
    server,
    url: `ws://${options.host}:${server.port}`,
    roomCode: options.roomCode,
    seed: options.seed,
    ruleset: options.ruleset,
    campaignId,
    close: async () => {
      await discovery?.close();
      await server.close();
    },
  };
}
