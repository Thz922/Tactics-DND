import { hashState } from '../shared/hash.ts';
import type { MapView } from '../shared/map.ts';
import type { ServerMessage } from '../shared/protocol.ts';
import type {
  DerivedSheet,
  GameState,
  LegalActions,
  Prompt,
} from '../shared/state.ts';
import { LOG_LIMIT } from './constants.ts';
import { formatEvent } from './format.ts';

export type ConnectionStatus = 'connecting' | 'ready' | 'rejected' | 'closed' | 'error';

export interface TuiLogEntry {
  id: number;
  kind: string;
  text: string;
}

export interface TuiSession {
  status: ConnectionStatus;
  detail: string;
  seatId: string | null;
  roomCode: string;
  ruleset: string;
  seed: number | null;
  snapshot: GameState | null;
  map: MapView | null;
  snapshotHash: string;
  legal: LegalActions | null;
  sheets: DerivedSheet[];
  prompt: Prompt | null;
  log: TuiLogEntry[];
  lastRaw: string;
  lastMessageKind: string;
  notice: string;
  busy: boolean;
  logSeq: number;
}

export function createSession(): TuiSession {
  return {
    status: 'connecting',
    detail: '',
    seatId: null,
    roomCode: '',
    ruleset: '',
    seed: null,
    snapshot: null,
    map: null,
    snapshotHash: '',
    legal: null,
    sheets: [],
    prompt: null,
    log: [],
    lastRaw: '',
    lastMessageKind: '',
    notice: '',
    busy: false,
    logSeq: 0,
  };
}

function appendLog(session: TuiSession, text: string, kind = 'info'): void {
  session.logSeq += 1;
  session.log.push({ id: session.logSeq, kind, text });
  if (session.log.length > LOG_LIMIT) {
    session.log.splice(0, session.log.length - LOG_LIMIT);
  }
}

/**
 * 把一个服务端消息应用到 TUI 视图模型。
 * 这里只复制引擎给出的 snapshot/legal/sheets/prompt 与事件，不推导规则。
 */
export function applyServerMessage(session: TuiSession, message: ServerMessage, raw: string): void {
  session.lastRaw = raw;
  session.lastMessageKind = message.kind;

  switch (message.kind) {
    case 'Welcome': {
      const payload = message.payload;
      session.status = 'ready';
      session.detail = '';
      session.seatId = payload.seatId;
      session.roomCode = payload.roomCode;
      session.ruleset = payload.ruleset;
      session.seed = payload.seed;
      session.snapshot = payload.snapshot;
      session.map = payload.map;
      session.snapshotHash = hashState(payload.snapshot);
      session.legal = payload.legal;
      session.sheets = payload.sheets;
      session.prompt = payload.pendingPrompt;
      session.busy = false;
      session.notice = '';
      appendLog(
        session,
        `已连接：seat=${payload.seatId} room=${payload.roomCode} seed=${payload.seed} ruleset=${payload.ruleset}`,
        'Welcome',
      );
      appendLog(session, `初始快照 hash=${session.snapshotHash}`, 'Snapshot');
      break;
    }
    case 'Result': {
      const payload = message.payload;
      session.busy = false;
      session.snapshotHash = payload.snapshotHash;
      session.map = payload.map;
      if (payload.accepted && payload.snapshot) {
        session.snapshot = payload.snapshot;
        session.notice = '';
      }
      session.legal = payload.legal;
      session.sheets = payload.sheets;
      session.prompt = payload.pendingPrompt;
      if (!payload.accepted) {
        session.notice = `命令被拒绝：${payload.reason ?? 'UNKNOWN'}`;
        appendLog(session, `拒绝 ${payload.commandId}：${payload.reason ?? 'UNKNOWN'}`, 'Rejected');
      }

      const units = session.snapshot?.units ?? [];
      for (const event of payload.events) {
        appendLog(session, formatEvent(event, units), event.kind);
      }
      if (payload.pendingPrompt) {
        appendLog(
          session,
          `等待响应：${payload.pendingPrompt.kind}（seat=${payload.pendingPrompt.seat}）`,
          'Prompt',
        );
      }
      break;
    }
    case 'Snapshot': {
      const payload = message.payload;
      session.snapshot = payload.snapshot;
      session.map = payload.map;
      session.snapshotHash = payload.snapshotHash;
      session.legal = payload.legal;
      session.sheets = payload.sheets;
      session.prompt = payload.pendingPrompt;
      session.busy = false;
      session.notice = '';
      appendLog(session, `重同步完成 hash=${payload.snapshotHash}`, 'Snapshot');
      break;
    }
    case 'Rejected': {
      session.status = 'rejected';
      session.busy = false;
      session.notice = `握手/请求被拒绝：${message.payload.reason}${
        message.payload.detail ? ` (${message.payload.detail})` : ''
      }`;
      appendLog(session, session.notice, 'Rejected');
      break;
    }
    case 'Bye': {
      session.status = 'closed';
      session.busy = false;
      session.notice = `连接关闭${message.payload.reason ? `：${message.payload.reason}` : ''}`;
      break;
    }
    case 'Pong':
      break;
  }
}

export function setSessionStatus(
  session: TuiSession,
  status: ConnectionStatus,
  detail = '',
): void {
  session.status = status;
  session.detail = detail;
  if (detail) {
    session.notice = detail;
  }
}
