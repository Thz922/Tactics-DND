import { useEffect, useRef, useState } from 'react';

import type { AnimationDefinition } from '../../shared/animation.ts';
import type { AreaEffectView } from '../../shared/area-effect.ts';
import type { ConditionView } from '../../shared/condition.ts';
import type { CampaignSummary } from '../../shared/catalog.ts';
import type { FogView } from '../../shared/fog.ts';
import type { MapView } from '../../shared/map.ts';
import type { ReplayFile } from '../../shared/replay.ts';
import type {
  Command,
  DerivedSheet,
  GameEvent,
  GameState,
  LegalActions,
  Position,
  Prompt,
  Ruleset,
} from '../../shared/state.ts';
import { hashState } from '../../shared/hash.ts';
import { playerTag } from '../app/players.ts';
import { actorVisibleUnderFog } from '../fog/view.ts';
import { formatEvent } from '../sequencer/eventText.ts';
import { WsTransport, type TransportStatus } from '../transport/ws.ts';

export type ConnectionMode = 'solo' | 'host' | 'join';

export interface BattleConnection {
  url: string;
  ruleset: Ruleset;
  playerName: string;
  mode: ConnectionMode;
  campaignId: string;
  campaignName?: string;
  seed?: number;
  roomCode?: string;
  lanUrl?: string;
}

export type Selection =
  | { kind: 'unit'; unitId: string }
  | { kind: 'tile'; x: number; y: number; z: number }
  | null;

export type InteractionMode = 'inspect' | 'attack' | 'spell';

/** 悬停“选择武器/选择法术”卡片时的预览来源；棋盘按 legal 选项构建视觉遮罩。 */
export type ChoicePreview =
  | { kind: 'attack'; actionId: string }
  | { kind: 'spell'; optionIndex: number };

export interface LogEntry {
  id: number;
  kind: string;
  text: string;
}

export interface BattleSessionState {
  status: 'idle' | TransportStatus;
  detail: string;
  snapshot: GameState | null;
  map: MapView | null;
  sheets: DerivedSheet[];
  animations: AnimationDefinition[];
  conditionViews: ConditionView[];
  areaEffectViews: AreaEffectView[];
  legal: LegalActions | null;
  prompt: Prompt | null;
  seatId: string;
  roomCode: string;
  campaign: CampaignSummary | null;
  seed: number | null;
  busy: boolean;
  notice: string;
  log: LogEntry[];
  snapshotHash: string;
  selected: Selection;
  interactionMode: InteractionMode;
  /** 点击蓝色可移动格后的移动目标预览；按“移动”/M 确认后发送 Move。 */
  movePreview: Position | null;
  /** 攻击模式下已选武器动作；null 表示正在“选择武器”阶段。 */
  attackOptionId: string | null;
  /** 攻击目标选择阶段锁定的请求落点格；null 表示尚未选择。 */
  attackTarget: Position | null;
  /** 施法模式下已选法术选项；null 表示正在“选择法术”阶段。 */
  spellOptionIndex: number | null;
  /** 当前法术附增的环位/升环选项下标（slotOptions）；null 表示未选择。 */
  spellSlotIndex: number | null;
  /** unit/units 法术已选请求目标点。 */
  spellAims: Position[];
  /** area 法术已选请求 POI。 */
  spellAreaOrigin: Position | null;
  /** aimed 锥形区域的当前朝向角（0..359；战斗 UI 以 10° 步进，引擎接受任意整数度）；非 aimed 锥形为 null。 */
  spellAreaAxisDeg: number | null;
  replay: ReplayFile | null;
  /** 引擎计算的最新战争迷雾观察者视图。 */
  fog: FogView | null;
}

export type BattleEventHandler = (events: GameEvent[]) => Promise<void>;

export interface BattleSessionActions {
  handleCellClick(position: Position): void;
  handleUnitClick(unitId: string): void;
  selectUnit(unitId: string): void;
  selectTile(position: Position): void;
  /** 确认预览的移动目标并发送 Move 命令。 */
  confirmMove(): void;
  enterMode(mode: 'attack' | 'spell'): void;
  /** 攻击模式第一阶段：选择武器/攻击动作后进入选择目标。 */
  selectAttackOption(actionId: string): void;
  /** 确认已选目标并发送 Attack。 */
  confirmAttack(): void;
  cancelMode(): void;
  endTurn(): void;
  respond(optionId: string): void;
  resync(): void;
  selectSpellOption(index: number): void;
  /** 在已选法术的附增环位/升环选项中选择施放环位。 */
  selectSpellSlotOption(slotIndex: number): void;
  setSpellAreaAxisDeg(deg: number): void;
  toggleSpellAim(position: Position): void;
  confirmSpell(): void;
  fetchReplay(): Promise<ReplayFile>;
  setEventHandler(handler: BattleEventHandler | null): void;
}

function initialState(): BattleSessionState {
  return {
    status: 'idle',
    detail: '',
    snapshot: null,
    map: null,
    sheets: [],
    animations: [],
    conditionViews: [],
    areaEffectViews: [],
    legal: null,
    prompt: null,
    seatId: '',
    roomCode: '',
    campaign: null,
    seed: null,
    busy: false,
    notice: '',
    log: [],
    snapshotHash: '',
    selected: null,
    interactionMode: 'inspect',
    movePreview: null,
    attackOptionId: null,
    attackTarget: null,
    spellOptionIndex: null,
    spellSlotIndex: null,
    spellAims: [],
    spellAreaOrigin: null,
    spellAreaAxisDeg: null,
    replay: null,
    fog: null,
  };
}

function noopActions(): BattleSessionActions {
  return {
    handleCellClick: () => {},
    handleUnitClick: () => {},
    selectUnit: () => {},
    selectTile: () => {},
    confirmMove: () => {},
    enterMode: () => {},
    selectAttackOption: () => {},
    confirmAttack: () => {},
    cancelMode: () => {},
    endTurn: () => {},
    respond: () => {},
    resync: () => {},
    selectSpellOption: () => {},
    selectSpellSlotOption: () => {},
    setSpellAreaAxisDeg: () => {},
    toggleSpellAim: () => {},
    confirmSpell: () => {},
    fetchReplay: () => Promise.reject(new Error('尚未连接')),
    setEventHandler: () => {},
  };
}

function samePosition(a: Position, b: Position): boolean {
  return a.x === b.x && a.y === b.y && (a.z ?? 1) === (b.z ?? 1);
}

function normalizePosition(position: Position): Position {
  return { x: position.x, y: position.y, z: position.z ?? 1 };
}

function buildCastCommand(
  actorId: string,
  option: NonNullable<LegalActions['spellOptions']>[number],
  slot: NonNullable<LegalActions['spellOptions']>[number]['slotOptions'][number],
  aims: Position[],
  areaOrigin: Position | null,
  areaAxisDeg: number | null,
): Extract<Command, { kind: 'CastSpell' }> | null {
  if (!slot.available) {
    return null;
  }
  const command: Extract<Command, { kind: 'CastSpell' }> = {
    kind: 'CastSpell',
    unitId: actorId,
    spellId: option.spellId,
    slotLevel: slot.slotLevel,
  };
  if (option.sourceId !== null) {
    command.sourceId = option.sourceId;
  }
  if (slot.poolId !== null) {
    command.slotPoolId = slot.poolId;
  }
  if (option.targeting.kind === 'unit' || option.targeting.kind === 'units') {
    const legalAims = new Set(option.aims.map((aim) => `${aim.requested.x},${aim.requested.y},${aim.requested.z ?? 1}`));
    const chosen = aims
      .filter((cell) => legalAims.has(`${cell.x},${cell.y},${cell.z ?? 1}`))
      .map(normalizePosition);
    if (chosen.length === 0) {
      return null;
    }
    if (option.targeting.kind === 'unit' && chosen.length !== 1) {
      return null;
    }
    if (option.targeting.kind === 'units' && chosen.length > (option.targeting.maxTargets ?? 1)) {
      return null;
    }
    command.aims = chosen;
  } else if (option.targeting.kind === 'area') {
    const needsOrigin = option.area?.originKind === 'selected';
    const areaAim: NonNullable<Extract<Command, { kind: 'CastSpell' }>['areaAim']> = {};
    if (needsOrigin) {
      if (!areaOrigin) {
        return null;
      }
      const legalOrigin = option.areaOrigins.some((cell) => samePosition(cell, areaOrigin));
      if (!legalOrigin) {
        return null;
      }
      areaAim.origin = normalizePosition(areaOrigin);
    }
    if (option.area?.axisMode === 'aimed') {
      if (areaAxisDeg === null) {
        return null;
      }
      areaAim.axisDeg = ((Math.round(areaAxisDeg) % 360) + 360) % 360;
    }
    if (Object.keys(areaAim).length > 0) {
      command.areaAim = areaAim;
    }
  }
  return command;
}

export interface BattleViewOptions {
  /** 规则“显示全图视野”：仅切换本地展示，不影响引擎迷雾记忆。 */
  fullVision: boolean;
}

export function useBattleSession(
  connection: BattleConnection | null,
  viewOptions: BattleViewOptions = { fullVision: true },
): {
  state: BattleSessionState;
  actions: BattleSessionActions;
} {
  const [state, setState] = useState<BattleSessionState>(() => initialState());
  const stateRef = useRef<BattleSessionState>(state);
  const actionsRef = useRef<BattleSessionActions>(noopActions());
  const eventHandlerRef = useRef<BattleEventHandler | null>(null);
  const replayWaitersRef = useRef<
    Array<{ resolve: (replay: ReplayFile) => void; reject: (error: Error) => void; timer: number }>
  >([]);
  const transportRef = useRef<WsTransport | null>(null);
  const viewOptionsRef = useRef(viewOptions);
  viewOptionsRef.current = viewOptions;

  useEffect(() => {
    const commit = (patch: Partial<BattleSessionState>): void => {
      const next = { ...stateRef.current, ...patch };
      stateRef.current = next;
      setState(next);
    };

    if (!connection) {
      for (const waiter of replayWaitersRef.current) {
        window.clearTimeout(waiter.timer);
        waiter.reject(new Error('连接已关闭'));
      }
      replayWaitersRef.current = [];
      commit(initialState());
      actionsRef.current = noopActions();
      return;
    }

    commit({ ...initialState(), status: 'connecting', busy: true });
    let disposed = false;
    let timeout: number | undefined;
    let chain: Promise<void> = Promise.resolve();
    let commandSeq = 0;
    let logSeq = 0;

    const clearTimeoutHandle = (): void => {
      if (timeout !== undefined) {
        window.clearTimeout(timeout);
        timeout = undefined;
      }
    };

    const enqueue = (task: () => Promise<void>): void => {
      chain = chain.then(task).catch((error: unknown) => {
        if (!disposed) {
          commit({ busy: false, notice: error instanceof Error ? error.message : String(error) });
        }
      });
    };

    const appendLog = (text: string, kind = 'info'): void => {
      logSeq += 1;
      const entry: LogEntry = { id: logSeq, kind, text };
      commit({ log: [...stateRef.current.log, entry].slice(-240) });
    };

    const armTimeout = (): void => {
      clearTimeoutHandle();
      timeout = window.setTimeout(() => {
        if (!disposed) {
          commit({ busy: false, notice: '引擎响应超时' });
        }
      }, 8000);
    };

    const send = (command: Command): void => {
      const current = stateRef.current;
      if (
        !transportRef.current ||
        current.status !== 'ready' ||
        current.busy ||
        current.prompt
      ) {
        return;
      }
      commandSeq += 1;
      commit({ busy: true, notice: '' });
      transportRef.current.sendCommand(`cmd-${commandSeq}`, command);
      armTimeout();
    };

    const transport = new WsTransport({
      playerName: connection.playerName,
      ruleset: connection.ruleset,
    });
    transportRef.current = transport;

    const resetInteraction = {
      interactionMode: 'inspect' as const,
      movePreview: null,
      attackOptionId: null,
      attackTarget: null,
      spellOptionIndex: null,
      spellSlotIndex: null,
      spellAims: [],
      spellAreaOrigin: null,
      spellAreaAxisDeg: null,
    };

    const processResult = (payload: Parameters<WsTransport['onResult']>[0]): void => {
      if (disposed) {
        return;
      }
      clearTimeoutHandle();
      if (!payload.accepted) {
        commit({
          busy: false,
          notice: payload.reason ? `命令被拒绝：${payload.reason}` : '命令被拒绝',
          legal: payload.legal,
          prompt: payload.pendingPrompt,
          sheets: payload.sheets,
          ...(payload.fog ? { fog: payload.fog } : {}),
        });
        return;
      }
      const snapshot = payload.snapshot;
      if (!snapshot) {
        commit({ busy: false, notice: '结果缺少快照' });
        return;
      }
      const fogEvents = payload.fogEvents ?? payload.events;
      const events = viewOptionsRef.current.fullVision ? payload.events : fogEvents;
      for (const event of events) {
        if (event.kind === 'AttackAimed' && event.targetId !== null) {
          continue;
        }
        appendLog(formatEvent(event, snapshot.units), event.kind);
      }
      commit({ busy: true, snapshotHash: payload.snapshotHash });
      if (payload.fog) {
        commit({ fog: payload.fog });
      }
      enqueue(async () => {
        commit({ busy: true });
        const handler = eventHandlerRef.current;
        if (handler) {
          await handler(events);
        }
        if (disposed) {
          return;
        }
        commit({
          snapshot,
          map: payload.map,
          sheets: payload.sheets,
          legal: payload.legal,
          prompt: payload.pendingPrompt,
          busy: false,
          notice: '',
          snapshotHash: payload.snapshotHash,
          ...(payload.fog ? { fog: payload.fog } : {}),
          ...resetInteraction,
        });
      });
    };

    transport.onStatus = (status, detail) => {
      if (disposed) {
        return;
      }
      commit({
        status,
        detail: detail ?? '',
        busy: status === 'connecting' ? true : status === 'ready' ? stateRef.current.busy : false,
      });
    };

    transport.onWelcome = (payload) => {
      if (disposed) {
        return;
      }
      const activeId = payload.snapshot.order[payload.snapshot.activeIndex] ?? null;
      commit({
        ...resetInteraction,
        status: 'ready',
        detail: '',
        snapshot: payload.snapshot,
        map: payload.map,
        sheets: payload.sheets,
        animations: payload.animations,
        conditionViews: payload.conditions ?? [],
        areaEffectViews: payload.areaEffects ?? [],
        legal: payload.legal,
        prompt: payload.pendingPrompt,
        seatId: payload.seatId,
        roomCode: payload.roomCode,
        campaign: payload.campaign,
        seed: payload.seed,
        busy: false,
        notice: '',
        snapshotHash: hashState(payload.snapshot),
        selected: activeId ? { kind: 'unit', unitId: activeId } : null,
        replay: null,
        fog: payload.fog,
      });
      appendLog(`已连接：房间 ${payload.roomCode} · ${playerTag(payload.seatId)}`, 'Welcome');
    };

    transport.onResult = processResult;

    transport.onSnapshot = (payload) => {
      if (disposed) {
        return;
      }
      commit({
        snapshot: payload.snapshot,
        map: payload.map,
        sheets: payload.sheets,
        legal: payload.legal,
        prompt: payload.pendingPrompt,
        busy: false,
        snapshotHash: payload.snapshotHash,
        fog: payload.fog,
      });
      appendLog(`重同步完成 hash=${payload.snapshotHash}`, 'Snapshot');
    };

    transport.onRejected = (payload) => {
      if (disposed) {
        return;
      }
      commit({
        status: 'rejected',
        busy: false,
        notice: `握手被拒绝：${payload.reason}${payload.detail ? `（${payload.detail}）` : ''}`,
      });
    };

    transport.onReplay = (payload) => {
      if (disposed) {
        return;
      }
      commit({ replay: payload.replay });
      const waiters = replayWaitersRef.current;
      replayWaitersRef.current = [];
      for (const waiter of waiters) {
        window.clearTimeout(waiter.timer);
        waiter.resolve(payload.replay);
      }
    };

    const selectAttackOption = (actionId: string): void => {
      const current = stateRef.current;
      const option = current.legal?.attackOptions.find((entry) => entry.actionId === actionId);
      if (
        current.interactionMode !== 'attack' ||
        !option ||
        !option.available ||
        option.aims.length === 0
      ) {
        return;
      }
      commit({
        attackOptionId: option.actionId,
        attackTarget: null,
        spellOptionIndex: null,
        spellSlotIndex: null,
        spellAims: [],
        spellAreaOrigin: null,
        spellAreaAxisDeg: null,
      });
    };

    const confirmAttack = (): void => {
      const current = stateRef.current;
      if (
        current.status !== 'ready' ||
        current.busy ||
        current.prompt ||
        current.interactionMode !== 'attack' ||
        !current.legal?.actorId ||
        current.attackOptionId === null ||
        current.attackTarget === null
      ) {
        return;
      }
      const option = current.legal.attackOptions.find(
        (entry) => entry.actionId === current.attackOptionId,
      );
      const validAim =
        option?.available === true &&
        option.aims.some((aim) => samePosition(aim.requested, current.attackTarget as Position));
      if (!option || !validAim) {
        return;
      }
      send({
        kind: 'Attack',
        unitId: current.legal.actorId,
        target: normalizePosition(current.attackTarget),
        actionId: option.actionId,
      });
    };

    const selectSpellOption = (index: number): void => {
      const current = stateRef.current;
      const option = current.legal?.spellOptions[index];
      if (!option || !option.available) {
        return;
      }
      const defaultSlotIndex = option.slotOptions.findIndex((slot) => slot.available);
      if (defaultSlotIndex < 0) {
        return;
      }
      const aimedCone =
        option.targeting.kind === 'area' &&
        (option.area?.shape === 'cone' || option.area?.shape === 'line') &&
        option.area.axisMode === 'aimed';
      commit({
        interactionMode: 'spell',
        attackOptionId: null,
        attackTarget: null,
        spellOptionIndex: index,
        spellSlotIndex: defaultSlotIndex,
        spellAims: [],
        spellAreaOrigin: null,
        spellAreaAxisDeg: aimedCone ? 0 : null,
      });
    };

    const selectSpellSlotOption = (slotIndex: number): void => {
      const current = stateRef.current;
      if (current.interactionMode !== 'spell' || current.spellOptionIndex === null) {
        return;
      }
      const option = current.legal?.spellOptions[current.spellOptionIndex];
      const slot = option?.slotOptions[slotIndex];
      if (!option || !slot || !slot.available) {
        return;
      }
      // 当前目标/区域几何不随环位变化，保留已选目标/落点。
      commit({ spellSlotIndex: slotIndex });
    };

    const setSpellAreaAxisDeg = (deg: number): void => {
      const current = stateRef.current;
      if (
        current.interactionMode !== 'spell' ||
        current.spellOptionIndex === null ||
        !Number.isFinite(deg)
      ) {
        return;
      }
      const option = current.legal?.spellOptions[current.spellOptionIndex];
      if (!option || option.area?.axisMode !== 'aimed') {
        return;
      }
      const normalized = ((Math.round(deg) % 360) + 360) % 360;
      commit({ spellAreaAxisDeg: normalized });
    };

    const toggleSpellAim = (position: Position): void => {
      const current = stateRef.current;
      const option =
        current.spellOptionIndex !== null
          ? current.legal?.spellOptions[current.spellOptionIndex]
          : undefined;
      if (
        !option ||
        (option.targeting.kind !== 'unit' && option.targeting.kind !== 'units') ||
        !option.rangeCells.some((cell) => samePosition(cell, position))
      ) {
        return;
      }
      const normalized = normalizePosition(position);
      if (option.targeting.kind === 'unit') {
        commit({ spellAims: [normalized] });
        return;
      }
      const selected = current.spellAims;
      if (selected.some((cell) => samePosition(cell, normalized))) {
        commit({ spellAims: selected.filter((cell) => !samePosition(cell, normalized)) });
        return;
      }
      if (selected.length < (option.targeting.maxTargets ?? 1)) {
        commit({ spellAims: [...selected, normalized] });
      }
    };

    const handleCellClick = (position: Position): void => {
      const current = stateRef.current;
      if (current.status !== 'ready' || current.busy || current.prompt || !current.legal) {
        return;
      }
      const awaitingChoice =
        (current.interactionMode === 'attack' && current.attackOptionId === null) ||
        (current.interactionMode === 'spell' && current.spellOptionIndex === null);
      if (awaitingChoice) {
        return;
      }
      if (current.interactionMode === 'attack' && current.attackOptionId !== null) {
        const option = current.legal.attackOptions.find(
          (entry) => entry.actionId === current.attackOptionId,
        );
        if (option?.available && option.aims.some((aim) => samePosition(aim.requested, position))) {
          commit({ attackTarget: normalizePosition(position) });
        }
        return;
      }
      if (current.interactionMode === 'spell') {
        const option =
          current.spellOptionIndex !== null
            ? current.legal.spellOptions[current.spellOptionIndex]
            : undefined;
        if (option?.targeting.kind === 'area') {
          if (option.area?.originKind !== 'selected') {
            return;
          }
          const legalOrigin = option.areaOrigins.some((cell) => samePosition(cell, position));
          if (legalOrigin) {
            commit({ spellAreaOrigin: normalizePosition(position) });
          }
          return;
        }
        if (option?.targeting.kind === 'unit' || option?.targeting.kind === 'units') {
          toggleSpellAim(position);
          return;
        }
        commit({ selected: { kind: 'tile', x: position.x, y: position.y, z: position.z } });
        return;
      }
      const legalMove = current.legal.moveCells.some((cell) => samePosition(cell, position));
      const actorAvailable = actorVisibleUnderFog(
        current.legal.actorId,
        current.fog,
        viewOptionsRef.current.fullVision,
      );
      if (legalMove && actorAvailable && current.interactionMode === 'inspect' && current.legal.actorId) {
        const normalized = normalizePosition(position);
        commit({
          movePreview: normalized,
          selected: { kind: 'tile', x: normalized.x, y: normalized.y, z: normalized.z },
        });
        return;
      }
      commit({
        movePreview: null,
        selected: { kind: 'tile', x: position.x, y: position.y, z: position.z },
      });
    };

    const handleUnitClick = (unitId: string): void => {
      const current = stateRef.current;
      if (current.status !== 'ready' || current.busy || current.prompt || !current.legal) {
        return;
      }
      const awaitingChoice =
        (current.interactionMode === 'attack' && current.attackOptionId === null) ||
        (current.interactionMode === 'spell' && current.spellOptionIndex === null);
      if (awaitingChoice) {
        return;
      }
      commit({ selected: { kind: 'unit', unitId }, movePreview: null });
      const remembered = current.fog?.units.find(
        (entry) => entry.unitId === unitId && entry.knowledge === 'remembered',
      );
      const clicked = remembered
        ? remembered.profile.position
        : (current.snapshot?.units.find((unit) => unit.id === unitId)?.position ?? null);
      if (current.interactionMode === 'attack' && current.attackOptionId !== null) {
        if (!clicked) {
          return;
        }
        const option = current.legal.attackOptions.find(
          (entry) => entry.actionId === current.attackOptionId,
        );
        if (option?.available && option.aims.some((aim) => samePosition(aim.requested, clicked))) {
          commit({ attackTarget: normalizePosition(clicked) });
        }
        return;
      }
      if (current.interactionMode === 'spell' && clicked) {
        const option =
          current.spellOptionIndex !== null
            ? current.legal.spellOptions[current.spellOptionIndex]
            : undefined;
        if (option?.targeting.kind === 'area') {
          if (
            option.area?.originKind === 'selected' &&
            option.areaOrigins.some((cell) => samePosition(cell, clicked))
          ) {
            commit({ spellAreaOrigin: normalizePosition(clicked) });
          }
          return;
        }
        if (option?.targeting.kind === 'unit' || option?.targeting.kind === 'units') {
          toggleSpellAim(clicked);
        }
      }
    };

    const confirmMove = (): void => {
      const current = stateRef.current;
      if (
        current.status !== 'ready' ||
        current.busy ||
        current.prompt ||
        current.interactionMode !== 'inspect' ||
        !current.legal?.actorId ||
        !current.movePreview
      ) {
        return;
      }
      const actorAvailable = actorVisibleUnderFog(
        current.legal.actorId,
        current.fog,
        viewOptionsRef.current.fullVision,
      );
      const legalMove =
        actorAvailable &&
        current.legal.moveCells.some((cell) => samePosition(cell, current.movePreview!));
      if (!legalMove) {
        commit({ movePreview: null });
        return;
      }
      send({
        kind: 'Move',
        unitId: current.legal.actorId,
        to: normalizePosition(current.movePreview),
      });
    };

    const enterMode = (mode: 'attack' | 'spell'): void => {
      const current = stateRef.current;
      if (
        current.status !== 'ready' ||
        current.busy ||
        current.prompt ||
        !current.legal ||
        !current.legal.actorId
      ) {
        return;
      }
      if (current.interactionMode === mode) {
        commit(resetInteraction);
        return;
      }
      if (
        mode === 'attack' &&
        !current.legal.attackOptions.some(
          (option) => option.available && option.aims.length > 0,
        )
      ) {
        return;
      }
      if (mode === 'spell') {
        const hasAvailable = current.legal.spellOptions.some((option) => option.available);
        if (!hasAvailable) {
          return;
        }
        // 先进入“选择法术”阶段（spellOptionIndex = null），选完才进入目标选择。
        commit({
          ...resetInteraction,
          interactionMode: 'spell',
        });
        return;
      }
      commit({ ...resetInteraction, interactionMode: mode });
    };

    const confirmSpell = (): void => {
      const current = stateRef.current;
      if (
        current.status !== 'ready' ||
        current.busy ||
        current.prompt ||
        !current.legal?.actorId ||
        current.spellOptionIndex === null ||
        current.spellSlotIndex === null
      ) {
        return;
      }
      const option = current.legal.spellOptions[current.spellOptionIndex];
      const slot = option?.slotOptions[current.spellSlotIndex];
      if (!option || !option.available || !slot || !slot.available) {
        return;
      }
      const command = buildCastCommand(
        current.legal.actorId,
        option,
        slot,
        current.spellAims,
        current.spellAreaOrigin,
        current.spellAreaAxisDeg,
      );
      if (command) {
        send(command);
      }
    };

    const fetchReplay = (): Promise<ReplayFile> => {
      const cached = stateRef.current.replay;
      if (cached) {
        return Promise.resolve(cached);
      }
      if (!transportRef.current || stateRef.current.status !== 'ready') {
        return Promise.reject(new Error('尚未连接引擎，无法获取回放'));
      }
      return new Promise<ReplayFile>((resolve, reject) => {
        const timer = window.setTimeout(() => {
          replayWaitersRef.current = replayWaitersRef.current.filter((w) => w.timer !== timer);
          reject(new Error('回放请求超时'));
        }, 8000);
        replayWaitersRef.current.push({ resolve, reject, timer });
        transportRef.current?.requestReplay();
      });
    };

    actionsRef.current = {
      handleCellClick,
      handleUnitClick,
      selectUnit: (unitId) =>
        commit({ selected: { kind: 'unit', unitId }, movePreview: null }),
      selectTile: (position) =>
        commit({
          selected: { kind: 'tile', x: position.x, y: position.y, z: position.z },
          movePreview: null,
        }),
      confirmMove,
      enterMode,
      selectAttackOption,
      confirmAttack,
      cancelMode: () => commit(resetInteraction),
      endTurn: () => {
        const current = stateRef.current;
        if (current.legal?.canEndTurn && current.legal.actorId) {
          commit({ movePreview: null });
          send({ kind: 'EndTurn', unitId: current.legal.actorId });
        }
      },
      respond: (optionId) => {
        const current = stateRef.current;
        if (!current.prompt || current.busy || current.status !== 'ready') {
          return;
        }
        commit({ busy: true, notice: '' });
        transport.respond(current.prompt.id, optionId);
        armTimeout();
      },
      resync: () => transport.resync(),
      selectSpellOption,
      selectSpellSlotOption,
      setSpellAreaAxisDeg,
      toggleSpellAim,
      confirmSpell,
      fetchReplay,
      setEventHandler: (handler) => {
        eventHandlerRef.current = handler;
      },
    };

    transport.connect(connection.url);

    return () => {
      disposed = true;
      clearTimeoutHandle();
      for (const waiter of replayWaitersRef.current) {
        window.clearTimeout(waiter.timer);
        waiter.reject(new Error('连接已关闭'));
      }
      replayWaitersRef.current = [];
      transport.close();
      if (transportRef.current === transport) {
        transportRef.current = null;
      }
      actionsRef.current = noopActions();
    };
  }, [connection]);

  return { state, actions: actionsRef.current };
}
