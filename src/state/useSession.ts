import { useEffect, useRef, useState, type RefObject } from 'react';

import type {
  ResultPayload,
  SnapshotPayload,
  WelcomePayload,
} from '../../shared/protocol.ts';
import type {
  Command,
  DerivedSheet,
  GameState,
  LegalActions,
  Position,
  Prompt,
} from '../../shared/state.ts';
import { createBoardGame, type BoardController } from '../render/createGame.ts';
import { formatEvent } from '../sequencer/eventText.ts';
import { WsTransport, type TransportStatus } from '../transport/ws.ts';

export interface LogEntry {
  id: number;
  text: string;
}

export interface SessionState {
  status: TransportStatus;
  detail: string;
  snapshot: GameState | null;
  sheets: DerivedSheet[];
  legal: LegalActions | null;
  prompt: Prompt | null;
  seatId: string;
  roomCode: string;
  busy: boolean;
  notice: string;
  log: LogEntry[];
  selectedUnitId: string | null;
}

export interface SessionActions {
  moveTo(position: Position): void;
  attack(unitId: string): void;
  endTurn(): void;
  respond(optionId: string): void;
  selectUnit(unitId: string): void;
  resync(): void;
  reload(): void;
}

interface EngineStatus {
  url: string | null;
  error: string | null;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function resolveEngineUrl(): Promise<string> {
  const fromEnv = import.meta.env.VITE_ENGINE_WS as string | undefined;
  if (fromEnv) {
    return fromEnv;
  }

  const fromQuery = new URLSearchParams(window.location.search).get('ws');
  if (fromQuery) {
    return fromQuery;
  }

  if ('__TAURI_INTERNALS__' in window) {
    const { invoke } = await import('@tauri-apps/api/core');
    const deadline = Date.now() + 12000;

    while (Date.now() < deadline) {
      const status = await invoke<EngineStatus>('engine_status');
      if (status.url) {
        return status.url;
      }
      if (status.error) {
        throw new Error(status.error);
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }

    throw new Error('引擎启动超时');
  }

  return 'ws://127.0.0.1:5174';
}

const initialState: SessionState = {
  status: 'connecting',
  detail: '',
  snapshot: null,
  sheets: [],
  legal: null,
  prompt: null,
  seatId: '',
  roomCode: '',
  busy: true,
  notice: '',
  log: [],
  selectedUnitId: null,
};

export function useSession(
  parentRef: RefObject<HTMLDivElement | null>,
): SessionState & { actions: SessionActions } {
  const [state, setState] = useState<SessionState>(initialState);
  const stateRef = useRef<SessionState>(initialState);
  const actionsRef = useRef<SessionActions>({
    moveTo: () => {},
    attack: () => {},
    endTurn: () => {},
    respond: () => {},
    selectUnit: () => {},
    resync: () => {},
    reload: () => window.location.reload(),
  });

  useEffect(() => {
    const parent = parentRef.current;
    if (!parent) {
      return;
    }

    let disposed = false;
    let board: BoardController | null = null;
    let transport: WsTransport | null = null;
    let timeout: number | undefined;
    let chain: Promise<void> = Promise.resolve();
    let commandSeq = 0;
    let logSeq = 0;

    const commit = (patch: Partial<SessionState>): void => {
      const nextState = { ...stateRef.current, ...patch };
      stateRef.current = nextState;
      setState(nextState);
      board?.setEnabled(nextState.status === 'ready' && !nextState.busy && !nextState.prompt);
    };

    const clearTimeoutHandle = (): void => {
      if (timeout !== undefined) {
        window.clearTimeout(timeout);
        timeout = undefined;
      }
    };

    const enqueue = (task: () => Promise<void>): void => {
      chain = chain
        .then(task)
        .catch((error: unknown) => {
          if (!disposed) {
            commit({ busy: false, notice: messageOf(error) });
          }
        });
    };

    const appendLog = (text: string): void => {
      logSeq += 1;
      const entry: LogEntry = { id: logSeq, text };
      commit({ log: [...stateRef.current.log, entry].slice(-80) });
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
      const session = stateRef.current;
      if (!transport || session.status !== 'ready' || session.busy || session.prompt) {
        return;
      }
      commandSeq += 1;
      commit({ busy: true, notice: '' });
      transport.sendCommand(`cmd-${commandSeq}`, command);
      armTimeout();
    };

    const processResult = (payload: ResultPayload): void => {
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
        });
        return;
      }

      const snapshot = payload.snapshot;
      if (!snapshot) {
        commit({ busy: false, notice: '结果缺少快照' });
        return;
      }

      enqueue(async () => {
        commit({ busy: true });
        for (const event of payload.events) {
          appendLog(formatEvent(event, snapshot.units));
          await board?.playEvent(event);
        }
        const frame = {
          snapshot,
          legal: payload.legal,
          prompt: payload.pendingPrompt,
          sheets: payload.sheets,
        };
        board?.applyFrame(frame);
        commit({
          snapshot,
          sheets: payload.sheets,
          legal: payload.legal,
          prompt: payload.pendingPrompt,
          busy: false,
          notice: '',
        });
      });
    };

    const applyWelcome = (payload: WelcomePayload): void => {
      const frame = {
        snapshot: payload.snapshot,
        legal: payload.legal,
        prompt: payload.pendingPrompt,
        sheets: payload.sheets,
      };
      board?.applyFrame(frame);
      commit({
        status: 'ready',
        detail: '',
        snapshot: payload.snapshot,
        sheets: payload.sheets,
        legal: payload.legal,
        prompt: payload.pendingPrompt,
        seatId: payload.seatId,
        roomCode: payload.roomCode,
        busy: false,
        notice: '',
      });
    };

    const applySnapshot = (payload: SnapshotPayload): void => {
      const frame = {
        snapshot: payload.snapshot,
        legal: payload.legal,
        prompt: payload.pendingPrompt,
        sheets: payload.sheets,
      };
      board?.applyFrame(frame);
      commit({
        snapshot: payload.snapshot,
        sheets: payload.sheets,
        legal: payload.legal,
        prompt: payload.pendingPrompt,
        busy: false,
      });
    };

    const handleCellClick = (position: Position): void => {
      const session = stateRef.current;
      if (!session.legal || session.prompt || session.busy || session.status !== 'ready') {
        return;
      }
      const reachable = session.legal.moveCells.some(
        (cell) => cell.x === position.x && cell.y === position.y,
      );
      if (reachable && session.legal.actorId) {
        send({ kind: 'Move', unitId: session.legal.actorId, to: position });
      }
    };

    const handleUnitClick = (unitId: string): void => {
      const session = stateRef.current;
      commit({ selectedUnitId: unitId });
      if (!session.legal || session.prompt || session.busy || session.status !== 'ready') {
        return;
      }
      if (session.legal.attackTargets.includes(unitId) && session.legal.actorId) {
        send({ kind: 'Attack', unitId: session.legal.actorId, targetId: unitId });
      }
    };

    actionsRef.current.moveTo = handleCellClick;
    actionsRef.current.attack = handleUnitClick;
    actionsRef.current.selectUnit = (unitId) => commit({ selectedUnitId: unitId });
    actionsRef.current.endTurn = () => {
      const session = stateRef.current;
      if (session.legal?.canEndTurn && session.legal.actorId) {
        send({ kind: 'EndTurn', unitId: session.legal.actorId });
      }
    };
    actionsRef.current.respond = (optionId) => {
      const session = stateRef.current;
      if (!session.prompt || session.busy || session.status !== 'ready') {
        return;
      }
      commit({ busy: true, notice: '' });
      transport?.respond(session.prompt.id, optionId);
      armTimeout();
    };
    actionsRef.current.resync = () => transport?.resync();

    board = createBoardGame(parent, {
      onCellClick: handleCellClick,
      onUnitClick: handleUnitClick,
    });
    board.setEnabled(false);

    void (async () => {
      try {
        const url = await resolveEngineUrl();
        if (disposed) {
          return;
        }

        transport = new WsTransport();
        transport.onStatus = (status, detail) => {
          commit({
            status,
            detail: detail ?? '',
            busy: status === 'connecting' ? true : stateRef.current.busy,
          });
        };
        transport.onWelcome = applyWelcome;
        transport.onResult = processResult;
        transport.onSnapshot = applySnapshot;
        transport.onRejected = (payload) => {
          commit({ notice: `握手被拒绝：${payload.reason}`, busy: false });
        };
        transport.connect(url);
      } catch (error) {
        if (!disposed) {
          commit({ status: 'closed', detail: messageOf(error), busy: false });
        }
      }
    })();

    return () => {
      disposed = true;
      clearTimeoutHandle();
      transport?.close();
      board?.destroy();
    };
    // parentRef 是稳定的 ref；effect 只在挂载时执行一次。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { ...state, actions: actionsRef.current };
}
