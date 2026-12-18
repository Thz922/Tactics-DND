import type { MapView } from '../shared/map.ts';
import type {
  Command,
  GameState,
  LegalActions,
  Prompt,
  SpellOption,
} from '../shared/state.ts';
import { BOARD_SIZE } from './constants.ts';

export type InputMode =
  | 'normal'
  | 'move'
  | 'attack'
  | 'respond'
  | 'spell'
  | 'spellTarget'
  | 'spellArea'
  | 'help';

export interface UiState {
  mode: InputMode;
  selectedUnitId: string | null;
  cursor: { x: number; y: number };
  attackIndex: number;
  optionIndex: number;
  spellIndex: number;
  spellTargetIndex: number;
  spellTargetSelection: string[];
  showRaw: boolean;
  rawScroll: number;
  logScroll: number;
}

export interface KeyInput {
  str?: string;
  name?: string;
  ctrl?: boolean;
}

export interface InputView {
  ready: boolean;
  busy: boolean;
  snapshot: GameState | null;
  map: MapView | null;
  legal: LegalActions | null;
  prompt: Prompt | null;
}

export type InputAction =
  | { type: 'send'; command: Command }
  | { type: 'respond'; promptId: string; optionId: string }
  | { type: 'resync' }
  | { type: 'quit' };

export interface KeyResult {
  state: UiState;
  action?: InputAction;
}

export function createUiState(): UiState {
  return {
    mode: 'normal',
    selectedUnitId: null,
    cursor: { x: 0, y: 0 },
    attackIndex: 0,
    optionIndex: 0,
    spellIndex: 0,
    spellTargetIndex: 0,
    spellTargetSelection: [],
    showRaw: false,
    rawScroll: 0,
    logScroll: 0,
  };
}

function isEnter(key: KeyInput): boolean {
  return key.name === 'return' || key.name === 'enter' || key.str === '\r';
}

function isEscape(key: KeyInput): boolean {
  return key.name === 'escape' || key.str === '\x1b';
}

function mapSize(view: InputView): { width: number; height: number } {
  return {
    width: view.map?.width ?? BOARD_SIZE,
    height: view.map?.height ?? BOARD_SIZE,
  };
}

function moveCursor(
  cursor: { x: number; y: number },
  key: KeyInput,
  size: { width: number; height: number },
): { x: number; y: number } {
  switch (key.name) {
    case 'up':
      return { x: cursor.x, y: Math.max(0, cursor.y - 1) };
    case 'down':
      return { x: cursor.x, y: Math.min(size.height - 1, cursor.y + 1) };
    case 'left':
      return { x: Math.max(0, cursor.x - 1), y: cursor.y };
    case 'right':
      return { x: Math.min(size.width - 1, cursor.x + 1), y: cursor.y };
    default:
      return cursor;
  }
}

function cycleUnit(state: UiState, view: InputView, delta: number): UiState {
  const units = view.snapshot?.units ?? [];
  if (units.length === 0) {
    return state;
  }
  const current = units.findIndex((unit) => unit.id === state.selectedUnitId);
  const base = current === -1 ? (delta > 0 ? -1 : 0) : current;
  const next = (base + delta + units.length) % units.length;
  const unit = units[next];
  if (!unit) {
    return state;
  }
  return { ...state, selectedUnitId: unit.id };
}

function cycleIndex(index: number, length: number, delta: number): number {
  if (length <= 0) {
    return 0;
  }
  return (index + delta + length) % length;
}

function castCommand(
  actorId: string,
  option: SpellOption,
  extra: { targets?: string[]; areaOrigin?: { x: number; y: number } },
): Extract<Command, { kind: 'CastSpell' }> {
  const command: Extract<Command, { kind: 'CastSpell' }> = {
    kind: 'CastSpell',
    unitId: actorId,
    spellId: option.spellId,
    slotLevel: option.slotLevel,
  };
  if (option.sourceId !== null) {
    command.sourceId = option.sourceId;
  }
  if (option.slotPoolId !== null) {
    command.slotPoolId = option.slotPoolId;
  }
  if (extra.targets && extra.targets.length > 0) {
    command.targets = extra.targets;
  }
  if (extra.areaOrigin) {
    command.areaAim = { origin: { x: extra.areaOrigin.x, y: extra.areaOrigin.y } };
  }
  return command;
}

/**
 * 把一次按键归约为新 UI 状态与可选动作。
 * 所有命令目标都必须来自引擎下发的 legal / pendingPrompt。
 */
export function reduceKey(state: UiState, view: InputView, key: KeyInput): KeyResult {
  if ((key.ctrl && key.name === 'c') || key.str === 'q') {
    return { state, action: { type: 'quit' } };
  }

  if (state.mode === 'help') {
    return { state: { ...state, mode: 'normal' } };
  }

  if (key.name === 'pageup' || key.name === 'pagedown') {
    const delta = key.name === 'pageup' ? -5 : 5;
    if (state.showRaw) {
      return {
        state: { ...state, rawScroll: Math.max(0, state.rawScroll + delta) },
      };
    }
    return {
      state: {
        ...state,
        logScroll: key.name === 'pageup'
          ? state.logScroll + 5
          : Math.max(0, state.logScroll - 5),
      },
    };
  }

  if (key.str === 'v') {
    return {
      state: {
        ...state,
        showRaw: !state.showRaw,
        rawScroll: 0,
        mode: 'normal',
      },
    };
  }

  if (key.str === '?') {
    return { state: { ...state, mode: 'help' } };
  }

  if (state.mode === 'normal') {
    if (key.name === 'up') {
      return { state: cycleUnit(state, view, -1) };
    }
    if (key.name === 'down') {
      return { state: cycleUnit(state, view, 1) };
    }
  }

  if (view.busy || !view.ready) {
    return { state };
  }

  if (state.mode === 'move') {
    if (isEscape(key)) {
      return { state: { ...state, mode: 'normal' } };
    }
    if (key.name === 'up' || key.name === 'down' || key.name === 'left' || key.name === 'right') {
      return { state: { ...state, cursor: moveCursor(state.cursor, key, mapSize(view)) } };
    }
    if (isEnter(key)) {
      const actorId = view.legal?.actorId;
      const legalCell = view.legal?.moveCells.some(
        (cell) => cell.x === state.cursor.x && cell.y === state.cursor.y,
      );
      if (actorId && legalCell) {
        return {
          state: { ...state, mode: 'normal' },
          action: {
            type: 'send',
            command: {
              kind: 'Move',
              unitId: actorId,
              to: { x: state.cursor.x, y: state.cursor.y },
            },
          },
        };
      }
    }
    return { state };
  }

  if (state.mode === 'attack') {
    if (isEscape(key)) {
      return { state: { ...state, mode: 'normal' } };
    }
    const targets = view.legal?.attackTargets ?? [];
    if (key.name === 'up' || key.name === 'down' || key.name === 'tab') {
      const delta = key.name === 'up' ? -1 : 1;
      return { state: { ...state, attackIndex: cycleIndex(state.attackIndex, targets.length, delta) } };
    }
    if (isEnter(key)) {
      const actorId = view.legal?.actorId;
      const targetId = targets[state.attackIndex];
      if (actorId && targetId) {
        return {
          state: { ...state, mode: 'normal' },
          action: {
            type: 'send',
            command: { kind: 'Attack', unitId: actorId, targetId },
          },
        };
      }
    }
    return { state };
  }

  if (state.mode === 'respond') {
    if (isEscape(key)) {
      return { state: { ...state, mode: 'normal' } };
    }
    const options = view.prompt?.options ?? [];
    if (key.name === 'up' || key.name === 'down' || key.name === 'tab') {
      const delta = key.name === 'up' ? -1 : 1;
      return { state: { ...state, optionIndex: cycleIndex(state.optionIndex, options.length, delta) } };
    }
    if (isEnter(key) && view.prompt) {
      const optionId = options[state.optionIndex];
      if (optionId) {
        return {
          state: { ...state, mode: 'normal' },
          action: {
            type: 'respond',
            promptId: view.prompt.id,
            optionId,
          },
        };
      }
    }
    return { state };
  }

  const spellOptions = view.legal?.spellOptions ?? [];

  if (state.mode === 'spell') {
    if (isEscape(key)) {
      return { state: { ...state, mode: 'normal' } };
    }
    if (key.name === 'up' || key.name === 'down' || key.name === 'tab') {
      const delta = key.name === 'up' ? -1 : 1;
      return {
        state: {
          ...state,
          spellIndex: cycleIndex(state.spellIndex, spellOptions.length, delta),
        },
      };
    }
    if (isEnter(key)) {
      const actorId = view.legal?.actorId;
      const option = spellOptions[state.spellIndex];
      if (!actorId || !option || !option.available) {
        return { state };
      }
      if (option.targeting.kind === 'self') {
        return {
          state: { ...state, mode: 'normal' },
          action: { type: 'send', command: castCommand(actorId, option, {}) },
        };
      }
      if (option.targeting.kind === 'unit' || option.targeting.kind === 'units') {
        return {
          state: {
            ...state,
            mode: 'spellTarget',
            spellTargetIndex: 0,
            spellTargetSelection: [],
          },
        };
      }
      const actor = view.snapshot?.units.find((unit) => unit.id === actorId);
      const origins = option.areaOrigins;
      const preferred = origins.find(
        (cell) => actor && cell.x === actor.position.x && cell.y === actor.position.y,
      );
      const cursor = preferred ?? origins[0] ?? actor?.position ?? { x: 0, y: 0 };
      return {
        state: {
          ...state,
          mode: 'spellArea',
          cursor: { x: cursor.x, y: cursor.y },
        },
      };
    }
    return { state };
  }

  if (state.mode === 'spellTarget') {
    if (isEscape(key)) {
      return { state: { ...state, mode: 'spell' } };
    }
    const actorId = view.legal?.actorId;
    const option = spellOptions[state.spellIndex];
    if (!actorId || !option) {
      return { state: { ...state, mode: 'normal' } };
    }
    const targets = option.targets;
    if (key.name === 'up' || key.name === 'down' || key.name === 'tab') {
      const delta = key.name === 'up' ? -1 : 1;
      return {
        state: {
          ...state,
          spellTargetIndex: cycleIndex(state.spellTargetIndex, targets.length, delta),
        },
      };
    }
    if (key.str === ' ' && option.targeting.kind === 'units') {
      const targetId = targets[state.spellTargetIndex];
      if (!targetId) {
        return { state };
      }
      const selected = state.spellTargetSelection.includes(targetId)
        ? state.spellTargetSelection.filter((id) => id !== targetId)
        : state.spellTargetSelection.length < (option.targeting.maxTargets ?? 1)
          ? [...state.spellTargetSelection, targetId]
          : state.spellTargetSelection;
      return { state: { ...state, spellTargetSelection: selected } };
    }
    if (isEnter(key)) {
      const current = targets[state.spellTargetIndex];
      let chosen: string[] = [];
      if (option.targeting.kind === 'units') {
        chosen =
          state.spellTargetSelection.length > 0
            ? state.spellTargetSelection
            : current
              ? [current]
              : [];
      } else if (current) {
        chosen = [current];
      }
      if (chosen.length > 0) {
        return {
          state: { ...state, mode: 'normal', spellTargetSelection: [] },
          action: {
            type: 'send',
            command: castCommand(actorId, option, { targets: chosen }),
          },
        };
      }
    }
    return { state };
  }

  if (state.mode === 'spellArea') {
    if (isEscape(key)) {
      return { state: { ...state, mode: 'spell' } };
    }
    if (key.name === 'up' || key.name === 'down' || key.name === 'left' || key.name === 'right') {
      return { state: { ...state, cursor: moveCursor(state.cursor, key, mapSize(view)) } };
    }
    if (isEnter(key)) {
      const actorId = view.legal?.actorId;
      const option = spellOptions[state.spellIndex];
      if (!actorId || !option) {
        return { state: { ...state, mode: 'normal' } };
      }
      const legalOrigin = option.areaOrigins.some(
        (cell) => cell.x === state.cursor.x && cell.y === state.cursor.y,
      );
      if (legalOrigin) {
        return {
          state: { ...state, mode: 'normal' },
          action: {
            type: 'send',
            command: castCommand(actorId, option, {
              areaOrigin: { x: state.cursor.x, y: state.cursor.y },
            }),
          },
        };
      }
    }
    return { state };
  }

  // normal mode actions
  if (key.str === 'c') {
    const actorId = view.legal?.actorId;
    if (!actorId || spellOptions.length === 0) {
      return { state };
    }
    const firstAvailable = spellOptions.findIndex((option) => option.available);
    return {
      state: {
        ...state,
        mode: 'spell',
        spellIndex: firstAvailable >= 0 ? firstAvailable : 0,
        spellTargetIndex: 0,
        spellTargetSelection: [],
      },
    };
  }

  if (key.str === 'm') {
    const actorId = view.legal?.actorId;
    const cells = view.legal?.moveCells ?? [];
    if (!actorId || cells.length === 0) {
      return { state };
    }
    const actor = view.snapshot?.units.find((unit) => unit.id === actorId);
    const start = actor?.position ?? cells[0];
    if (!start) {
      return { state };
    }
    const size = mapSize(view);
    return {
      state: {
        ...state,
        mode: 'move',
        cursor: {
          x: Math.max(0, Math.min(size.width - 1, start.x)),
          y: Math.max(0, Math.min(size.height - 1, start.y)),
        },
      },
    };
  }

  if (key.str === 'a') {
    if (view.legal?.actorId && (view.legal.attackTargets.length ?? 0) > 0) {
      return { state: { ...state, mode: 'attack', attackIndex: 0 } };
    }
    return { state };
  }

  if (key.str === 'e') {
    if (view.legal?.actorId && view.legal.canEndTurn) {
      return {
        state,
        action: {
          type: 'send',
          command: { kind: 'EndTurn', unitId: view.legal.actorId },
        },
      };
    }
    return { state };
  }

  if (key.str === 'r') {
    if (view.prompt) {
      return { state: { ...state, mode: 'respond', optionIndex: 0 } };
    }
    return { state };
  }

  if (key.str === 'R') {
    return { state, action: { type: 'resync' } };
  }

  return { state };
}
