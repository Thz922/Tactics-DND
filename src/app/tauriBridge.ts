import { EngineCatalogSchema, type EngineCatalog } from '../../shared/catalog.ts';
import {
  PlayerStateSchema,
  defaultPlayerState,
  normalizePlayerState,
  type PlayerState,
  type RuleOptionValue,
} from '../../shared/player-state.ts';
import type { RoomCode } from '../../shared/room.ts';
import {
  DEFAULT_CAMPAIGN_ID,
  RULESET,
  RULES_VERSION,
  SCENARIO_VERSION,
} from '../../shared/ruleset.ts';
import type { Ruleset } from '../../shared/state.ts';

export interface EngineStatus {
  url: string | null;
  error: string | null;
  roomCode?: string | null;
  seed?: number | null;
}

export interface EngineStartConfig {
  mode: 'solo' | 'host';
  campaignId: string;
  seed?: number;
  ruleset?: Ruleset;
  port?: number;
  bind?: string;
  roomCode?: string;
}

export type CatalogResult = { catalog: EngineCatalog; fallback: boolean };

export function isTauriEnvironment(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke: invokeCore } = await import('@tauri-apps/api/core');
  return invokeCore<T>(command, args);
}

function fallbackCatalog(): EngineCatalog {
  return EngineCatalogSchema.parse({
    schemaVersion: 4,
    defaultCampaignId: DEFAULT_CAMPAIGN_ID,
    rulesets: [
      {
        id: RULESET,
        label: '2024 规则（浏览器开发回退）',
        rulesVersion: RULES_VERSION,
        scenarioVersion: SCENARIO_VERSION,
      },
    ],
    campaigns: [
      {
        id: DEFAULT_CAMPAIGN_ID,
        name: 'Goblin Warren',
        description: '浏览器开发模式回退条目；Tauri 中由引擎 --catalog 读取真实内容。',
        author: 'Tactics DND',
        ruleset: RULESET,
        tags: ['fallback'],
        map: {
          id: 'dnd_5e.map.goblin_warren',
          name: 'Goblin Warren',
          width: 12,
          height: 12,
          tileFt: 5,
        },
        playerCount: 2,
        enemyCount: 3,
        hideEnemyCount: false,
        victoryObjective: { kind: 'defeat_all', text: null },
        resources: {
          allLoaded: true,
          packs: [
            {
              id: 'dnd_5e',
              name: 'D&D 5E 2024 Sample',
              version: '0.5.0',
              status: 'loaded',
              source: 'builtin',
            },
          ],
        },
      },
    ],
  });
}

export type ResolvedRoom = {
  roomCode: string;
  url: string;
};

export async function resolveRoom(roomCode: RoomCode | string): Promise<ResolvedRoom> {
  if (!isTauriEnvironment()) {
    throw new Error('浏览器开发模式无法进行局域网房间号发现；请使用 Tauri 桌面版。');
  }
  return invoke<ResolvedRoom>('resolve_room', { roomCode });
}

const BROWSER_PLAYER_STATE_KEY = 'tactical5e.playerState.v1';

function readBrowserPlayerState(): PlayerState {
  try {
    const raw = window.localStorage.getItem(BROWSER_PLAYER_STATE_KEY);
    if (!raw) {
      return defaultPlayerState();
    }
    return normalizePlayerState(JSON.parse(raw));
  } catch {
    return defaultPlayerState();
  }
}

function writeBrowserPlayerState(state: PlayerState): PlayerState {
  const normalized = normalizePlayerState(state);
  try {
    window.localStorage.setItem(BROWSER_PLAYER_STATE_KEY, JSON.stringify(normalized));
  } catch {
    // ignore storage failures in browser dev mode
  }
  return normalized;
}

export async function loadPlayerState(): Promise<PlayerState> {
  if (isTauriEnvironment()) {
    return normalizePlayerState(await invoke<unknown>('load_player_state'));
  }
  return readBrowserPlayerState();
}

export async function markCampaignCompleted(campaignId: string): Promise<PlayerState> {
  if (isTauriEnvironment()) {
    return PlayerStateSchema.parse(
      await invoke<unknown>('mark_campaign_completed', { campaignId }),
    );
  }
  const current = readBrowserPlayerState();
  return writeBrowserPlayerState({
    ...current,
    completedCampaigns: {
      ...current.completedCampaigns,
      [campaignId]: { completedAt: new Date().toISOString() },
    },
  });
}

export async function resetCampaignCompletion(campaignId: string): Promise<PlayerState> {
  if (isTauriEnvironment()) {
    return PlayerStateSchema.parse(
      await invoke<unknown>('reset_campaign_completion', { campaignId }),
    );
  }
  const current = readBrowserPlayerState();
  const completedCampaigns = { ...current.completedCampaigns };
  delete completedCampaigns[campaignId];
  return writeBrowserPlayerState({ ...current, completedCampaigns });
}

export async function setRuleOption(
  ruleset: string,
  optionId: string,
  value: RuleOptionValue,
): Promise<PlayerState> {
  if (isTauriEnvironment()) {
    return PlayerStateSchema.parse(
      await invoke<unknown>('set_rule_option', { ruleset, optionId, value }),
    );
  }
  const current = readBrowserPlayerState();
  return writeBrowserPlayerState({
    ...current,
    ruleOptions: {
      ...current.ruleOptions,
      [ruleset]: {
        ...(current.ruleOptions[ruleset] ?? {}),
        [optionId]: value,
      },
    },
  });
}

export async function getEngineCatalog(): Promise<CatalogResult> {
  if (!isTauriEnvironment()) {
    return { catalog: fallbackCatalog(), fallback: true };
  }
  const raw = await invoke<unknown>('engine_catalog');
  return { catalog: EngineCatalogSchema.parse(raw), fallback: false };
}

export async function getEngineStatus(): Promise<EngineStatus> {
  if (!isTauriEnvironment()) {
    return { url: null, error: null, roomCode: null, seed: null };
  }
  return invoke<EngineStatus>('engine_status');
}

export async function startEngine(config: EngineStartConfig): Promise<EngineStatus> {
  if (!isTauriEnvironment()) {
    if (config.mode === 'host') {
      throw new Error('浏览器开发模式无法创建主机房间；请使用 Tauri 或直接加入已有房间。');
    }
    return {
      url: 'ws://127.0.0.1:5174',
      error: null,
      roomCode: 'DEV',
      seed: config.seed ?? 0,
    };
  }
  return invoke<EngineStatus>('start_engine', { config });
}

export async function stopEngine(): Promise<void> {
  if (!isTauriEnvironment()) {
    return;
  }
  await invoke<void>('stop_engine');
}

export async function getLocalIp(): Promise<string> {
  if (!isTauriEnvironment()) {
    return '127.0.0.1';
  }
  try {
    return await invoke<string>('local_ip');
  } catch {
    return '127.0.0.1';
  }
}

function isEngineReady(status: EngineStatus): boolean {
  return Boolean(
    status.url &&
      status.roomCode !== null &&
      status.roomCode !== undefined &&
      status.seed !== null &&
      status.seed !== undefined,
  );
}

export async function waitForEngineReady(
  initial: EngineStatus,
  timeoutMs = 20000,
): Promise<EngineStatus> {
  if (initial.error) {
    throw new Error(initial.error);
  }
  if (isEngineReady(initial)) {
    return initial;
  }
  if (!isTauriEnvironment()) {
    throw new Error('引擎未就绪');
  }
  const deadline = Date.now() + timeoutMs;
  let last = initial;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 150));
    last = await getEngineStatus();
    if (last.error) {
      throw new Error(last.error);
    }
    if (isEngineReady(last)) {
      return last;
    }
  }
  throw new Error('引擎启动超时');
}

export async function saveReplayFile(fileName: string, contents: string): Promise<string> {
  if (isTauriEnvironment()) {
    return invoke<string>('save_replay', { fileName, contents });
  }
  const blob = new Blob([contents], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
  return `浏览器下载：${fileName}`;
}

/** host 面板展示用地址；0.0.0.0 监听时本机连接使用 127.0.0.1。 */
export function localConnectUrl(url: string): string {
  return url.replace('://0.0.0.0:', '://127.0.0.1:').replace('://[::]:', '://127.0.0.1:');
}

export function lanUrlFor(url: string, localIp: string): string {
  try {
    const parsed = new URL(url);
    return `ws://${localIp}:${parsed.port || '80'}`;
  } catch {
    return url;
  }
}
