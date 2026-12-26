import { useCallback, useEffect, useRef, useState } from 'react';

import type { CampaignSummary, EngineCatalog } from '../../shared/catalog.ts';
import {
  defaultPlayerState,
  type PlayerState,
  type RuleOptionValue,
} from '../../shared/player-state.ts';
import { normalizeRoomCode } from '../../shared/room.ts';
import { DEFAULT_CAMPAIGN_ID, RULESET } from '../../shared/ruleset.ts';
import type { ScreenId } from './screens.ts';
import { transitionTimings } from './transitionTiming.ts';
import {
  getEngineCatalog,
  getLocalIp,
  isTauriEnvironment,
  lanUrlFor,
  loadPlayerState,
  localConnectUrl,
  markCampaignCompleted,
  resetCampaignCompletion as resetCampaignCompletionApi,
  resolveRoom,
  setRuleOption as setRuleOptionApi,
  startEngine,
  stopEngine,
  waitForEngineReady,
} from './tauriBridge.ts';
import { useSettings, type UiSettings } from '../state/settings.ts';
import { readFogRules, type FogRuleOptions } from '../fog/view.ts';
import {
  useBattleSession,
  type BattleConnection,
  type BattleSessionActions,
  type BattleSessionState,
} from '../state/useBattleSession.ts';

export interface HostRoom {
  url: string;
  lanUrl: string;
  roomCode: string;
  seed: number;
  campaignId: string;
  campaign: CampaignSummary;
}

export interface JoinedRoom {
  roomCode: string;
  seed: number | null;
  campaign: CampaignSummary;
}

export interface TransitionOrigin {
  left: number;
  top: number;
  width: number;
  height: number;
}

export type BattleStartStage = 'card' | 'awaiting-map' | 'card-fade' | 'curtain-open';

export interface BattleTransition {
  id: number;
  mode: 'solo' | 'host' | 'join';
  campaign: CampaignSummary;
  seed: number | null;
  origin: TransitionOrigin | null;
  animationDone: boolean;
  connectionReady: boolean;
  boardReady: boolean;
  stage: BattleStartStage;
}

export type ResultTransitionStage = 'settling' | 'closing' | 'covered' | 'revealing';

export interface ResultTransition {
  id: number;
  stage: ResultTransitionStage;
}

export interface AppFlow {
  screen: ScreenId;
  settings: UiSettings;
  updateSetting: <K extends keyof UiSettings>(key: K, value: UiSettings[K]) => void;
  catalog: EngineCatalog | null;
  catalogLoading: boolean;
  playerStateLoading: boolean;
  /** 启动 Loading 遮罩是否可以淡出（目录与玩家状态均已完成加载/失败回退）。 */
  bootReady: boolean;
  catalogError: string;
  catalogFallback: boolean;
  reloadCatalog: () => void;
  playerState: PlayerState;
  fogRules: FogRuleOptions;
  menuBusy: boolean;
  menuError: string;
  hostRoom: HostRoom | null;
  joinedRoom: JoinedRoom | null;
  battleTransition: BattleTransition | null;
  resultTransition: ResultTransition | null;
  resultContentVisible: boolean;
  connection: BattleConnection | null;
  session: BattleSessionState;
  sessionActions: BattleSessionActions;
  campaignName: (campaignId: string) => string;
  actions: {
    startSolo: (campaignId: string, seed?: number) => Promise<void>;
    createHost: (campaignId: string, seed?: number) => Promise<void>;
    enterHostRoom: () => void;
    joinRoomByCode: (roomCode: string, playerName?: string) => Promise<void>;
    enterJoinedBattle: () => void;
    leaveRoom: () => void;
    stopHostRoom: () => Promise<void>;
    backToMenu: () => Promise<void>;
    rematch: () => Promise<void>;
    setTransitionOrigin: (origin: TransitionOrigin | null) => void;
    markTransitionAnimationDone: (transitionId: number) => void;
    markBoardReady: () => void;
    resetCampaignCompletion: (campaignId: string) => Promise<void>;
    setRuleOption: (
      ruleset: string,
      optionId: string,
      value: RuleOptionValue,
    ) => Promise<void>;
  };
}

export function randomSeed(): number {
  return Math.floor(Math.random() * 2_147_483_647);
}

export function useAppFlow(): AppFlow {
  const { settings, updateSetting } = useSettings();
  const [screen, setScreen] = useState<ScreenId>('menu');
  const [catalog, setCatalog] = useState<EngineCatalog | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [playerStateLoading, setPlayerStateLoading] = useState(true);
  const [catalogError, setCatalogError] = useState('');
  const [catalogFallback, setCatalogFallback] = useState(false);
  const [playerState, setPlayerState] = useState<PlayerState>(() => defaultPlayerState());
  const [menuBusy, setMenuBusy] = useState(false);
  const [menuError, setMenuError] = useState('');
  const [hostRoom, setHostRoom] = useState<HostRoom | null>(null);
  const [battleTransition, setBattleTransition] = useState<BattleTransition | null>(null);
  const [resultTransition, setResultTransition] = useState<ResultTransition | null>(null);
  const [connection, setConnection] = useState<BattleConnection | null>(null);
  const transitionSeq = useRef(0);
  const resultTransitionSeq = useRef(0);
  const transitionOriginRef = useRef<TransitionOrigin | null>(null);
  const fogRules = readFogRules(playerState.ruleOptions, '2024');
  const { state: session, actions: sessionActions } = useBattleSession(connection, {
    fullVision: fogRules.fullVision,
  });

  const reloadCatalog = useCallback(() => {
    setCatalogLoading(true);
    setCatalogError('');
    void getEngineCatalog()
      .then((result) => {
        setCatalog(result.catalog);
        setCatalogFallback(result.fallback);
      })
      .catch((error: unknown) => {
        setCatalogError(error instanceof Error ? error.message : String(error));
      })
      .finally(() => setCatalogLoading(false));
  }, []);

  useEffect(() => {
    reloadCatalog();
  }, [reloadCatalog]);

  useEffect(() => {
    let cancelled = false;
    setPlayerStateLoading(true);
    void loadPlayerState()
      .then((state) => {
        if (!cancelled) {
          setPlayerState(state);
        }
      })
      .catch(() => {
        // 后端不可用时保留默认状态。
      })
      .finally(() => {
        if (!cancelled) {
          setPlayerStateLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // 开始过场：准备卡片动画与连接均就绪后，先在幕后挂载战斗界面，等待地图真正绘制。
  useEffect(() => {
    const transition = battleTransition;
    if (screen !== 'menu' || !transition || transition.stage !== 'card') {
      return;
    }
    if (!transition.animationDone || !transition.connectionReady) {
      return;
    }
    setScreen('battle');
    setBattleTransition((previous) =>
      previous && previous.id === transition.id && previous.stage === 'card'
        ? { ...previous, stage: 'awaiting-map' }
        : previous,
    );
  }, [battleTransition, screen]);

  // 地图与首帧绘制完成后才允许开始卡片淡出。
  useEffect(() => {
    const transition = battleTransition;
    if (screen !== 'battle' || !transition) {
      return;
    }
    if (transition.stage === 'awaiting-map' && transition.boardReady) {
      setBattleTransition((previous) =>
        previous && previous.id === transition.id && previous.stage === 'awaiting-map'
          ? { ...previous, stage: 'card-fade' }
          : previous,
      );
    }
  }, [battleTransition, screen]);

  // 开始过场定时器：卡片淡出 → 幕布分开 → 结束并解除锁定。
  useEffect(() => {
    const transition = battleTransition;
    if (screen !== 'battle' || !transition) {
      return;
    }
    const timings = transitionTimings(settings.reducedMotion);
    let timer: number | undefined;
    if (transition.stage === 'card-fade') {
      timer = window.setTimeout(() => {
        setBattleTransition((previous) =>
          previous && previous.id === transition.id && previous.stage === 'card-fade'
            ? { ...previous, stage: 'curtain-open' }
            : previous,
        );
      }, timings.cardFade);
    } else if (transition.stage === 'curtain-open') {
      timer = window.setTimeout(() => {
        setBattleTransition((previous) =>
          previous && previous.id === transition.id ? null : previous,
        );
        transitionOriginRef.current = null;
        setMenuBusy(false);
      }, timings.curtainOpen);
    }
    return () => {
      if (timer !== undefined) {
        window.clearTimeout(timer);
      }
    };
  }, [battleTransition, screen, settings.reducedMotion]);

  // 战斗结束：快照在动画队列结束后才提交，再短暂停顿后闭合幕布切到结算。
  useEffect(() => {
    if (screen !== 'battle' || resultTransition) {
      return;
    }
    const snapshot = session.snapshot;
    if (!snapshot || snapshot.phase !== 'ended' || session.busy) {
      return;
    }
    resultTransitionSeq.current += 1;
    setResultTransition({ id: resultTransitionSeq.current, stage: 'settling' });
  }, [resultTransition, screen, session.busy, session.snapshot]);

  // 结束过场定时器：停顿 → 幕布合上 → 切结算页 → 短暂停留 → 揭示淡入。
  useEffect(() => {
    const transition = resultTransition;
    if (!transition) {
      return;
    }
    const timings = transitionTimings(settings.reducedMotion);
    let timer: number | undefined;
    if (transition.stage === 'settling') {
      timer = window.setTimeout(() => {
        setResultTransition((previous) =>
          previous && previous.id === transition.id && previous.stage === 'settling'
            ? { ...previous, stage: 'closing' }
            : previous,
        );
      }, timings.resultSettle);
    } else if (transition.stage === 'closing') {
      timer = window.setTimeout(() => {
        setScreen('result');
        setResultTransition((previous) =>
          previous && previous.id === transition.id && previous.stage === 'closing'
            ? { ...previous, stage: 'covered' }
            : previous,
        );
      }, timings.curtainClose);
    } else if (transition.stage === 'covered') {
      timer = window.setTimeout(() => {
        setResultTransition((previous) =>
          previous && previous.id === transition.id && previous.stage === 'covered'
            ? { ...previous, stage: 'revealing' }
            : previous,
        );
      }, timings.resultCovered);
    } else if (transition.stage === 'revealing') {
      timer = window.setTimeout(() => {
        setResultTransition((previous) =>
          previous && previous.id === transition.id ? null : previous,
        );
      }, Math.max(timings.curtainFadeOut, timings.resultContentFade));
    }
    return () => {
      if (timer !== undefined) {
        window.clearTimeout(timer);
      }
    };
  }, [resultTransition, settings.reducedMotion]);

  // 过渡期间连接被拒绝/断开时回滚到主界面。
  useEffect(() => {
    if (!battleTransition || !connection) {
      return;
    }
    if (session.status === 'rejected' || session.status === 'closed') {
      setBattleTransition(null);
      transitionOriginRef.current = null;
      setMenuBusy(false);
      setMenuError(
        session.notice ||
          (session.detail ? `连接失败：${session.detail}` : '战斗连接已断开'),
      );
      setConnection(null);
      setScreen('menu');
      if (isTauriEnvironment()) {
        void stopEngine().catch(() => undefined);
      }
    }
  }, [battleTransition, connection, session.detail, session.notice, session.status]);

  // 在联机页等待加入房间时处理握手失败。
  useEffect(() => {
    if (
      screen !== 'menu' ||
      battleTransition ||
      !connection ||
      connection.mode !== 'join'
    ) {
      return;
    }
    if (session.status === 'rejected' || session.status === 'closed') {
      setMenuError(
        session.notice ||
          (session.detail ? `连接失败：${session.detail}` : '房间连接已断开'),
      );
      setConnection(null);
      setMenuBusy(false);
    }
  }, [battleTransition, connection, screen, session.detail, session.notice, session.status]);

  // 胜利结算时记录通关状态（幂等）。
  useEffect(() => {
    const snapshot = session.snapshot;
    if (!snapshot || snapshot.phase !== 'ended' || snapshot.outcome !== 'victory') {
      return;
    }
    const campaignId = connection?.campaignId || session.campaign?.id || '';
    if (!campaignId || playerState.completedCampaigns[campaignId]) {
      return;
    }
    let cancelled = false;
    void markCampaignCompleted(campaignId)
      .then((next) => {
        if (!cancelled) {
          setPlayerState(next);
        }
      })
      .catch(() => {
        // 通关记录失败不阻断结算界面。
      });
    return () => {
      cancelled = true;
    };
  }, [
    connection?.campaignId,
    playerState.completedCampaigns,
    session.campaign?.id,
    session.snapshot,
  ]);

  const campaignSummary = useCallback(
    (campaignId: string): CampaignSummary | null =>
      catalog?.campaigns.find((campaign) => campaign.id === campaignId) ?? null,
    [catalog],
  );

  const campaignName = useCallback(
    (campaignId: string): string => {
      const found = catalog?.campaigns.find((campaign) => campaign.id === campaignId);
      if (found) {
        return found.name;
      }
      if (campaignId === connection?.campaignId && connection.campaignName) {
        return connection.campaignName;
      }
      if (session.campaign) {
        return session.campaign.name;
      }
      return campaignId || '未知战役';
    },
    [catalog, connection, session.campaign],
  );

  const beginTransition = useCallback(
    (
      mode: BattleTransition['mode'],
      campaign: CampaignSummary,
      seed: number | null,
      connectionReady: boolean,
    ): number => {
      transitionSeq.current += 1;
      const id = transitionSeq.current;
      setMenuError('');
      setMenuBusy(true);
      setResultTransition(null);
      setBattleTransition({
        id,
        mode,
        campaign,
        seed,
        origin: transitionOriginRef.current,
        animationDone: false,
        connectionReady,
        boardReady: false,
        stage: 'card',
      });
      return id;
    },
    [],
  );

  const setTransitionOrigin = useCallback((origin: TransitionOrigin | null): void => {
    transitionOriginRef.current = origin;
  }, []);

  const markTransitionAnimationDone = useCallback((transitionId: number): void => {
    setBattleTransition((previous) => {
      if (!previous || previous.id !== transitionId || previous.animationDone) {
        return previous;
      }
      return { ...previous, animationDone: true };
    });
  }, []);

  const markBoardReady = useCallback((): void => {
    setBattleTransition((previous) => {
      if (!previous || previous.stage !== 'awaiting-map' || previous.boardReady) {
        return previous;
      }
      return { ...previous, boardReady: true };
    });
  }, []);

  const startSolo = useCallback(
    async (campaignId: string, seed?: number): Promise<void> => {
      const campaign = campaignSummary(campaignId);
      if (!campaign) {
        setMenuError(`未找到战役：${campaignId}`);
        return;
      }
      const transitionId = beginTransition('solo', campaign, seed ?? null, false);
      setMenuError('');
      setConnection(null);
      try {
        const status = await startEngine({
          mode: 'solo',
          campaignId,
          seed,
          ruleset: RULESET,
        });
        const ready = await waitForEngineReady(status);
        if (!ready.url) {
          throw new Error('引擎未返回连接地址');
        }
        const actualSeed = ready.seed ?? seed ?? null;
        setHostRoom(null);
        setConnection({
          url: ready.url,
          ruleset: RULESET,
          playerName: settings.playerName,
          mode: 'solo',
          campaignId,
          campaignName: campaign.name,
          seed: actualSeed ?? undefined,
          roomCode: ready.roomCode ?? '',
        });
        setBattleTransition((previous) =>
          previous && previous.id === transitionId
            ? { ...previous, connectionReady: true, seed: actualSeed }
            : previous,
        );
      } catch (error) {
        setBattleTransition((previous) =>
          previous && previous.id === transitionId ? null : previous,
        );
        setMenuBusy(false);
        setMenuError(error instanceof Error ? error.message : String(error));
        if (isTauriEnvironment()) {
          await stopEngine().catch(() => undefined);
        }
      }
    },
    [beginTransition, campaignSummary, settings.playerName],
  );

  const createHost = useCallback(
    async (campaignId: string, seed?: number): Promise<void> => {
      const campaign = campaignSummary(campaignId);
      if (!campaign) {
        setMenuError(`未找到战役：${campaignId}`);
        return;
      }
      setMenuBusy(true);
      setMenuError('');
      setConnection(null);
      try {
        const status = await startEngine({
          mode: 'host',
          campaignId,
          seed,
          ruleset: RULESET,
          bind: '0.0.0.0',
          port: 0,
        });
        const ready = await waitForEngineReady(status);
        if (!ready.url) {
          throw new Error('引擎未返回房间地址');
        }
        const localUrl = localConnectUrl(ready.url);
        const ip = await getLocalIp();
        setHostRoom({
          url: localUrl,
          lanUrl: lanUrlFor(localUrl, ip),
          roomCode: ready.roomCode ?? '',
          seed: ready.seed ?? seed ?? 0,
          campaignId,
          campaign,
        });
      } catch (error) {
        setMenuError(error instanceof Error ? error.message : String(error));
        if (isTauriEnvironment()) {
          await stopEngine().catch(() => undefined);
        }
      } finally {
        setMenuBusy(false);
      }
    },
    [campaignSummary],
  );

  const enterHostRoom = useCallback((): void => {
    if (!hostRoom) {
      return;
    }
    beginTransition('host', hostRoom.campaign, hostRoom.seed, true);
    setConnection({
      url: hostRoom.url,
      ruleset: RULESET,
      playerName: settings.playerName,
      mode: 'host',
      campaignId: hostRoom.campaignId,
      campaignName: hostRoom.campaign.name,
      seed: hostRoom.seed,
      roomCode: hostRoom.roomCode,
      lanUrl: hostRoom.lanUrl,
    });
  }, [beginTransition, hostRoom, settings.playerName]);

  const joinRoomByCode = useCallback(
    async (roomCode: string, playerName?: string): Promise<void> => {
      setMenuBusy(true);
      setMenuError('');
      const normalized = normalizeRoomCode(roomCode);
      if (normalized.length !== 4) {
        setMenuError('请输入 4 位房间号');
        setMenuBusy(false);
        return;
      }
      try {
        const resolved = await resolveRoom(normalized);
        if (isTauriEnvironment()) {
          await stopEngine().catch(() => undefined);
        }
        setHostRoom(null);
        setBattleTransition(null);
        setConnection({
          url: resolved.url,
          ruleset: RULESET,
          playerName: playerName?.trim() || settings.playerName,
          mode: 'join',
          campaignId: '',
          roomCode: resolved.roomCode,
        });
      } catch (error) {
        setMenuError(error instanceof Error ? error.message : String(error));
      } finally {
        setMenuBusy(false);
      }
    },
    [settings.playerName],
  );

  const enterJoinedBattle = useCallback((): void => {
    if (!connection || connection.mode !== 'join') {
      return;
    }
    const campaign = session.campaign;
    if (!campaign || session.status !== 'ready') {
      setMenuError('房间尚未就绪');
      return;
    }
    beginTransition('join', campaign, session.seed, true);
  }, [beginTransition, connection, session.campaign, session.seed, session.status]);

  const leaveRoom = useCallback((): void => {
    if (connection?.mode === 'join') {
      setConnection(null);
      setMenuBusy(false);
      setMenuError('');
    }
  }, [connection]);

  const stopHostRoom = useCallback(async (): Promise<void> => {
    if (isTauriEnvironment()) {
      await stopEngine().catch(() => undefined);
    }
    setHostRoom(null);
  }, []);

  const backToMenu = useCallback(async (): Promise<void> => {
    setConnection(null);
    setHostRoom(null);
    setBattleTransition(null);
    setResultTransition(null);
    transitionOriginRef.current = null;
    setMenuBusy(false);
    setScreen('menu');
    setMenuError('');
    if (isTauriEnvironment()) {
      await stopEngine().catch(() => undefined);
    }
  }, []);

  const rematch = useCallback(async (): Promise<void> => {
    const campaignId =
      connection?.campaignId ||
      session.campaign?.id ||
      catalog?.defaultCampaignId ||
      DEFAULT_CAMPAIGN_ID;
    setConnection(null);
    setBattleTransition(null);
    setResultTransition(null);
    transitionOriginRef.current = null;
    setScreen('menu');
    await new Promise((resolve) => window.setTimeout(resolve, 0));
    await startSolo(campaignId);
  }, [catalog?.defaultCampaignId, connection?.campaignId, session.campaign?.id, startSolo]);

  const resetCampaignCompletion = useCallback(
    async (campaignId: string): Promise<void> => {
      try {
        const next = await resetCampaignCompletionApi(campaignId);
        setPlayerState(next);
      } catch (error) {
        setMenuError(error instanceof Error ? error.message : String(error));
      }
    },
    [],
  );

  const updateRuleOption = useCallback(
    async (
      ruleset: string,
      optionId: string,
      value: RuleOptionValue,
    ): Promise<void> => {
      setPlayerState((previous) => ({
        ...previous,
        ruleOptions: {
          ...previous.ruleOptions,
          [ruleset]: {
            ...(previous.ruleOptions[ruleset] ?? {}),
            [optionId]: value,
          },
        },
      }));
      try {
        const next = await setRuleOptionApi(ruleset, optionId, value);
        setPlayerState(next);
      } catch (error) {
        setMenuError(error instanceof Error ? error.message : String(error));
      }
    },
    [],
  );

  const joinedRoom: JoinedRoom | null =
    connection?.mode === 'join' && session.status === 'ready' && session.campaign
      ? {
          roomCode: session.roomCode || connection.roomCode || '',
          seed: session.seed,
          campaign: session.campaign,
        }
      : null;

  const resultContentVisible =
    !resultTransition || resultTransition.stage === 'revealing';
  const bootReady = !catalogLoading && !playerStateLoading;

  return {
    screen,
    settings,
    updateSetting,
    catalog,
    catalogLoading,
    playerStateLoading,
    bootReady,
    catalogError,
    catalogFallback,
    reloadCatalog,
    playerState,
    fogRules,
    menuBusy,
    menuError,
    hostRoom,
    joinedRoom,
    battleTransition,
    resultTransition,
    resultContentVisible,
    connection,
    session,
    sessionActions,
    campaignName,
    actions: {
      startSolo,
      createHost,
      enterHostRoom,
      joinRoomByCode,
      enterJoinedBattle,
      leaveRoom,
      stopHostRoom,
      backToMenu,
      rematch,
      setTransitionOrigin,
      markTransitionAnimationDone,
      markBoardReady,
      resetCampaignCompletion,
      setRuleOption: updateRuleOption,
    },
  };
}
