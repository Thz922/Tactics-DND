import type {
  DerivedSheet,
  GameState,
  UnitState,
} from '../shared/state.ts';
import { isCreature } from '../shared/state.ts';
import { BOARD_SIZE } from './constants.ts';
import type { UiState } from './input.ts';
import type { TuiSession } from './session.ts';
import {
  displayWidth,
  padEndDisplay,
  sliceDisplay,
  truncateDisplay,
  wrapPlain,
} from './width.ts';

const RESET = '\x1b[0m';
const BOLD = '\x1b[1m';
const DIM = '\x1b[2m';
const RED = '\x1b[31m';
const GREEN = '\x1b[32m';
const YELLOW = '\x1b[33m';
const CYAN = '\x1b[36m';
const MAGENTA = '\x1b[35m';
const REVERSE = '\x1b[7m';

function paint(text: string, color: string): string {
  return `${color}${text}${RESET}`;
}

function box(title: string, lines: string[], width: number, height: number): string[] {
  if (width < 4 || height < 2) {
    return [];
  }
  const inner = width - 2;
  const titleText = sliceDisplay(`─ ${title} `, inner);
  const top = `┌${titleText}${'─'.repeat(Math.max(0, inner - displayWidth(titleText)))}┐`;
  const body: string[] = [];
  for (let index = 0; index < height - 2; index += 1) {
    const line = lines[index] ?? '';
    body.push(`│${padEndDisplay(sliceDisplay(line, inner), inner)}│`);
  }
  return [top, ...body, `└${'─'.repeat(inner)}┘`];
}

function joinColumns(columns: string[][], widths: number[]): string[] {
  const height = Math.max(0, ...columns.map((column) => column.length));
  const lines: string[] = [];
  for (let row = 0; row < height; row += 1) {
    const parts = columns.map((column, index) =>
      padEndDisplay(column[row] ?? '', widths[index] ?? 0),
    );
    lines.push(parts.join(' '));
  }
  return lines;
}

function activeUnit(state: GameState | null): UnitState | null {
  if (!state) {
    return null;
  }
  const id = state.order[state.activeIndex];
  return state.units.find((unit) => unit.id === id) ?? null;
}

function resolveSelectedUnit(session: TuiSession, ui: UiState): UnitState | null {
  const units = session.snapshot?.units ?? [];
  return (
    units.find((unit) => unit.id === ui.selectedUnitId) ??
    units.find((unit) => unit.id === session.legal?.actorId) ??
    activeUnit(session.snapshot) ??
    units[0] ??
    null
  );
}

function unitName(units: UnitState[], id: string | null | undefined): string {
  if (!id) {
    return '—';
  }
  return units.find((unit) => unit.id === id)?.name ?? id;
}

function positionKey(position: { x: number; y: number }): string {
  return `${position.x},${position.y}`;
}

function headerLines(session: TuiSession, ui: UiState, columns: number): string[] {
  const snapshot = session.snapshot;
  const status =
    session.status === 'ready'
      ? paint('● ready', GREEN)
      : session.status === 'connecting'
        ? paint('○ connecting', YELLOW)
        : paint(`● ${session.status}`, RED);
  const first = [
    paint('Tactics 5e TUI', BOLD),
    status,
    `seat=${session.seatId ?? '—'}`,
    `room=${session.roomCode || '—'}`,
    `ruleset=${session.ruleset || '—'}`,
    `seed=${session.seed ?? '—'}`,
  ].join(' │ ');

  const current = activeUnit(snapshot);
  const promptLabel = session.prompt
    ? `${session.prompt.kind}（seat=${session.prompt.seat}）`
    : '—';
  const rawLabel = ui.showRaw ? ' raw' : '';
  const second = [
    `phase=${snapshot?.phase ?? '—'}`,
    `outcome=${snapshot?.outcome ?? '—'}`,
    `round=${snapshot?.round ?? '—'}`,
    `行动者=${current ? current.name : '—'}`,
    `hash=${session.snapshotHash ? session.snapshotHash.slice(0, 8) : '—'}`,
    `prompt=${promptLabel}${rawLabel}`,
    session.busy ? paint('⏳ 等待引擎', YELLOW) : '',
  ]
    .filter(Boolean)
    .join(' │ ');

  return [
    truncateDisplay(first, columns),
    truncateDisplay(second, columns),
  ];
}

function initiativeLines(session: TuiSession, ui: UiState): string[] {
  const snapshot = session.snapshot;
  if (!snapshot) {
    return ['等待快照…'];
  }
  if (snapshot.order.length === 0) {
    return ['（无单位）'];
  }
  const selected = resolveSelectedUnit(session, ui);
  return snapshot.order.map((unitId, index) => {
    const unit = snapshot.units.find((candidate) => candidate.id === unitId);
    if (!unit) {
      return `${index + 1}. ${unitId}（缺失）`;
    }
    const active = index === snapshot.activeIndex;
    const marker = active ? '▶' : selected?.id === unit.id ? '>' : ' ';
    const status = unit.status === 'active' ? '' : ` [${unit.status}]`;
    const line = `${marker}${index + 1}. ${unit.name}  HP ${unit.hp}/${unit.baseMaxHp}${status}`;
    return active ? paint(line, CYAN) : line;
  });
}

function unitLines(session: TuiSession, ui: UiState): string[] {
  const unit = resolveSelectedUnit(session, ui);
  if (!unit) {
    return ['无单位'];
  }
  const sheet: DerivedSheet | undefined = session.sheets.find(
    (candidate) => candidate.unitId === unit.id,
  );
  const lines: string[] = [
    paint(unit.name, BOLD) + `  (${unit.tier})`,
    `id: ${unit.id}`,
    `HP ${unit.hp}/${unit.baseMaxHp}${unit.tempHp > 0 ? ` (+${unit.tempHp})` : ''} · ${unit.status} · (${unit.position.x},${unit.position.y})`,
  ];

  if (sheet) {
    const speeds = Object.entries(sheet.speed)
      .filter(([, value]) => value.final > 0)
      .map(([mode, value]) => `${mode} ${value.final}ft`)
      .join(' / ');
    lines.push(`AC ${sheet.ac.final} · 速度 ${speeds || '—'}`);
    const attacks = Object.entries(sheet.attacks)
      .map(([id, value]) => `${id.split('.').at(-1)} ${value.final >= 0 ? '+' : ''}${value.final}`)
      .join('，');
    lines.push(`攻击: ${attacks || '—'}`);
  }

  if (isCreature(unit)) {
    const eco = unit.economy;
    lines.push(`动作 ${eco.action ? '✓' : '—'} 附赠 ${eco.bonusAction ? '✓' : '—'} 反应 ${eco.reaction ? '✓' : '—'}${eco.spellSlotUsed ? ' · 已用环位' : ''}`);
    lines.push(`移动 ${eco.movementFt}ft · 效果 ${unit.effects.length} · 条件 ${unit.conditions.length}`);
    const equipment = unit.equipment.map((item) => `${item.name}(${item.hands}手)`).join('，');
    if (equipment) {
      lines.push(`装备: ${equipment}`);
    }
    if (unit.actions.length > 0) {
      lines.push(`动作列表: ${unit.actions.map((action) => action.name).join('，')}`);
    }
    if (unit.effects.length > 0) {
      lines.push(`效果: ${unit.effects.map((effect) => effect.effectId.split('.').at(-1)).join('，')}`);
    }
    if (unit.tier === 'character' && unit.spellcasting) {
      const sources = unit.spellcasting.sources
        .map((source) => `${source.classId}/${source.ability}`)
        .join('，');
      const dc = sheet?.spellSaveDC ? ` · DC ${sheet.spellSaveDC.final}` : '';
      lines.push(`施法: ${sources}${dc}`);
      const slots = unit.spellcasting.slots
        .map(
          (pool) =>
            `${pool.id.replace(/^class\./, '')}: ${pool.levels.map((entry) => `${entry.level}环${entry.used}/${entry.max}`).join(' ')}`,
        )
        .join('；');
      lines.push(`环位: ${slots || '—'}`);
    }
  }
  return lines;
}

function boardLines(session: TuiSession, ui: UiState): string[] {
  const snapshot = session.snapshot;
  const legal = session.legal;
  const map = session.map;
  const units = snapshot?.units ?? [];
  const width = map?.width ?? BOARD_SIZE;
  const height = map?.height ?? BOARD_SIZE;
  const actorId = legal?.actorId ?? null;
  const active = activeUnit(snapshot);
  const movable = new Set((legal?.moveCells ?? []).map(positionKey));
  const attackTargets = new Set(legal?.attackTargets ?? []);
  const targetCells = new Set(
    units
      .filter((unit) => attackTargets.has(unit.id))
      .map((unit) => positionKey(unit.position)),
  );
  const unitAt = new Map<string, UnitState>();
  for (const unit of units) {
    unitAt.set(positionKey(unit.position), unit);
  }
  const objectAt = new Map<string, string>();
  for (const object of snapshot?.map.objects ?? []) {
    const glyph = object.objectId.includes('door')
      ? 'D'
      : object.objectId.includes('chest')
        ? 'C'
        : 'O';
    objectAt.set(positionKey(object), glyph);
  }
  const spellOption =
    ui.mode === 'spellArea' ? session.legal?.spellOptions[ui.spellIndex] : undefined;
  const areaOrigins = new Set(
    (spellOption?.areaOrigins ?? []).map((cell) => positionKey(cell)),
  );

  const header =
    '   ' +
    Array.from({ length: width }, (_, x) =>
      ` ${x < 16 ? x.toString(16).toUpperCase() : '·'}`,
    ).join('');
  const rows: string[] = [paint(header, DIM)];

  for (let y = 0; y < height; y += 1) {
    let row = ` ${y.toString(16).toUpperCase()} `;
    for (let x = 0; x < width; x += 1) {
      const key = `${x},${y}`;
      const unit = unitAt.get(key);
      let cell: string;
      if (unit) {
        const firstChar = [...unit.name.toUpperCase()][0] ?? '?';
        const token = padEndDisplay(sliceDisplay(firstChar, 2), 2);
        if (unit.id === actorId || (active && unit.id === active.id)) {
          cell = paint(token, CYAN);
        } else if (attackTargets.has(unit.id) || targetCells.has(key)) {
          cell = paint(token, RED);
        } else {
          cell = token;
        }
        if (unit.status !== 'active') {
          cell = paint(token, DIM);
        }
      } else if (objectAt.has(key)) {
        cell = paint(padEndDisplay(objectAt.get(key) ?? 'O', 2), YELLOW);
      } else if (ui.mode === 'spellArea' && areaOrigins.has(key)) {
        cell = paint('* ', GREEN);
      } else if (movable.has(key)) {
        cell = paint('+ ', GREEN);
      } else {
        const tileIndex = map?.layer.ground[y * width + x];
        const tile =
          map && tileIndex !== undefined ? map.groundTiles[tileIndex] : undefined;
        if (tile && !tile.walkable) {
          cell = paint('# ', DIM);
        } else if (tile?.tags?.includes('difficult')) {
          cell = paint('~ ', YELLOW);
        } else {
          cell = paint('· ', DIM);
        }
      }

      if (
        (ui.mode === 'move' || ui.mode === 'spellArea') &&
        ui.cursor.x === x &&
        ui.cursor.y === y
      ) {
        cell = `${REVERSE}${cell}${RESET}`;
      }
      row += cell;
    }
    rows.push(row);
  }

  return rows;
}

function actionLines(session: TuiSession, ui: UiState): string[] {
  const lines: string[] = [];
  const units = session.snapshot?.units ?? [];
  const legal = session.legal;

  if (session.busy) {
    lines.push(paint('⏳ 等待引擎结果…', YELLOW));
  }

  if (session.prompt) {
    const prompt = session.prompt;
    lines.push(paint('⚠ 待决 Prompt', YELLOW));
    lines.push(`${prompt.kind} · seat=${prompt.seat}`);
    lines.push(`reactor: ${unitName(units, prompt.reactorId)} → target: ${unitName(units, prompt.targetId)}`);
    const options = prompt.options
      .map((option, index) => {
        const marked = ui.mode === 'respond' && index === ui.optionIndex ? '▶' : ' ';
        return `${marked}${option}`;
      })
      .join('  ');
    lines.push(`选项: ${options}`);
    lines.push(ui.mode === 'respond' ? '↑↓ 选择，Enter 发送 Respond，Esc 取消' : '按 r 选择响应');
    return lines;
  }

  if (session.snapshot?.phase === 'ended') {
    lines.push(paint(`战斗结束：outcome=${session.snapshot.outcome ?? '—'}`, MAGENTA));
    lines.push('没有可发送的命令；q 退出');
    return lines;
  }

  if (!legal) {
    lines.push('等待合法动作投影…');
    return lines;
  }

  const spellOptions = legal.spellOptions ?? [];
  const selectedSpell = spellOptions[ui.spellIndex];
  if (ui.mode === 'spell') {
    lines.push(paint('施法：选择法术 / 环位', BOLD));
    if (spellOptions.length === 0) {
      lines.push('当前没有可用法术');
      return lines;
    }
    const maxRows = 4;
    const start = Math.max(
      0,
      Math.min(ui.spellIndex - Math.floor(maxRows / 2), spellOptions.length - maxRows),
    );
    for (let index = start; index < Math.min(spellOptions.length, start + maxRows); index += 1) {
      const option = spellOptions[index];
      if (!option) {
        continue;
      }
      const marker = index === ui.spellIndex ? '▶' : ' ';
      const ring = option.slotLevel === 0 ? '戏法' : `${option.slotLevel}环`;
      const status = option.available
        ? option.slotPoolId
          ? `(${option.slotPoolId.replace(/^class\./, '')})`
          : ''
        : paint(`✗ ${option.disabledReason ?? '不可用'}`, RED);
      lines.push(`${marker}${option.name} [${ring}] ${status}`);
    }
    lines.push('↑↓ 选择，Enter 确认目标，Esc 取消');
    return lines;
  }

  if (ui.mode === 'spellTarget' && selectedSpell) {
    const targets = selectedSpell.targets;
    lines.push(paint(`施法目标：${selectedSpell.name}`, BOLD));
    if (targets.length === 0) {
      lines.push('没有合法目标');
      return lines;
    }
    const maxRows = 4;
    const start = Math.max(
      0,
      Math.min(ui.spellTargetIndex - Math.floor(maxRows / 2), targets.length - maxRows),
    );
    for (let index = start; index < Math.min(targets.length, start + maxRows); index += 1) {
      const targetId = targets[index];
      if (!targetId) {
        continue;
      }
      const marker = index === ui.spellTargetIndex ? '▶' : ' ';
      const toggled = ui.spellTargetSelection.includes(targetId) ? '✓' : ' ';
      const toggle = selectedSpell.targeting.kind === 'units' ? `[${toggled}] ` : '';
      lines.push(`${marker}${toggle}${unitName(units, targetId)}`);
    }
    lines.push(
      selectedSpell.targeting.kind === 'units'
        ? '↑↓ 选择，Space 多选，Enter 发送，Esc 返回'
        : '↑↓ 选择，Enter 发送，Esc 返回',
    );
    return lines;
  }

  if (ui.mode === 'spellArea' && selectedSpell) {
    const legalOrigin = selectedSpell.areaOrigins.some(
      (cell) => cell.x === ui.cursor.x && cell.y === ui.cursor.y,
    );
    lines.push(paint(`区域施法：${selectedSpell.name}`, BOLD));
    lines.push(
      `光标 (${ui.cursor.x},${ui.cursor.y}) ${legalOrigin ? paint('✓ 合法', GREEN) : paint('✗ 非法', RED)}`,
    );
    lines.push('方向键移动光标，Enter 施放，Esc 返回');
    return lines;
  }

  lines.push(`行动者: ${unitName(units, legal.actorId)}`);
  if (ui.mode === 'move') {
    const legalCell = legal.moveCells.some(
      (cell) => cell.x === ui.cursor.x && cell.y === ui.cursor.y,
    );
    lines.push(
      `移动模式: 光标 (${ui.cursor.x},${ui.cursor.y}) ${legalCell ? paint('✓ 合法', GREEN) : paint('✗ 非法', RED)}`,
    );
  } else {
    lines.push(`移动: ${legal.moveCells.length} 个合法格 [m]`);
  }

  const target = legal.attackTargets[ui.attackIndex];
  lines.push(
    ui.mode === 'attack'
      ? `攻击目标: ${legal.attackTargets.map((id) => unitName(units, id)).join(', ') || '—'}（选中: ${unitName(units, target)}）`
      : `攻击目标: ${legal.attackTargets.map((id) => unitName(units, id)).join(', ') || '—'} [a]`,
  );
  const availableSpells = spellOptions.filter((option) => option.available).length;
  lines.push(`法术: ${availableSpells > 0 ? `${availableSpells} 项可用 [c]` : '—'}`);
  lines.push(`结束回合: ${legal.canEndTurn ? '可用 [e]' : '不可用'}`);
  return lines;
}

function sheetDetailLines(session: TuiSession, ui: UiState): string[] {
  const unit = resolveSelectedUnit(session, ui);
  if (!unit) {
    return ['无选中单位'];
  }
  const sheet = session.sheets.find((candidate) => candidate.unitId === unit.id);
  if (!sheet) {
    return ['暂无 DerivedSheet；按 v 查看原始消息'];
  }
  const lines: string[] = [];
  const attacks = Object.entries(sheet.attacks);
  lines.push('攻击:');
  if (attacks.length === 0) {
    lines.push('  —');
  }
  for (const [id, value] of attacks) {
    lines.push(`  ${id}: ${value.final >= 0 ? '+' : ''}${value.final}`);
  }
  if (sheet.spellSaveDC) {
    lines.push(`施法 DC: ${sheet.spellSaveDC.final}`);
  }
  const saves = Object.entries(sheet.saves);
  if (saves.length > 0) {
    lines.push(
      '豁免: ' + saves.map(([key, value]) => `${key}${value.final >= 0 ? '+' : ''}${value.final}`).join(' '),
    );
  }
  const probes = session.snapshot?.probes ?? [];
  const owned = probes.filter((probe) => probe.ownerId === unit.id);
  if (owned.length > 0) {
    lines.push(`probes (${owned.length}):`);
    for (const probe of owned) {
      lines.push(
        ` ${probe.id} ${probe.definitionId.replace('engine.probe.', '')} state=${JSON.stringify(probe.state)}`,
      );
    }
  } else if (probes.length > 0) {
    lines.push(`probes: ${probes.length} 个（其他 owner；v 查看原始数据）`);
  }
  lines.push('按 v 查看原始消息 / 快照 JSON');
  return lines;
}

function rawDetailLines(session: TuiSession, ui: UiState, innerWidth: number, availableRows: number): string[] {
  if (!session.lastRaw) {
    return ['尚无消息'];
  }
  let pretty = session.lastRaw;
  try {
    pretty = JSON.stringify(JSON.parse(session.lastRaw), null, 2);
  } catch {
    // keep original raw
  }
  const wrapped = wrapPlain(pretty, innerWidth);
  const maxStart = Math.max(0, wrapped.length - availableRows);
  const start = Math.min(Math.max(0, ui.rawScroll), maxStart);
  return wrapped.slice(start, start + availableRows);
}

function logLines(session: TuiSession, ui: UiState, width: number, height: number): string[] {
  const visible = Math.max(1, height - 2);
  const inner = Math.max(1, width - 4);
  const entries = session.log;
  if (entries.length === 0) {
    return ['暂无事件'];
  }
  const maxScroll = Math.max(0, entries.length - visible);
  const scroll = Math.min(Math.max(0, ui.logScroll), maxScroll);
  const end = entries.length - scroll;
  const start = Math.max(0, end - visible);
  return entries.slice(start, end).map((entry) => {
    const text = truncateDisplay(`#${entry.id} ${entry.text}`, inner);
    switch (entry.kind) {
      case 'UnitDied':
      case 'DamageDealt':
      case 'Rejected':
      case 'ProbeSkipped':
      case 'EffectSkipped':
        return paint(text, RED);
      case 'Moved':
      case 'Snapshot':
      case 'HealingDone':
        return paint(text, GREEN);
      case 'Prompt':
      case 'Welcome':
        return paint(text, YELLOW);
      default:
        return text;
    }
  });
}

const HELP_LINES = [
  '↑/↓          在单位之间切换查看',
  'm            移动模式：方向键移动棋盘光标，Enter 发送 Move，Esc 取消（只允许 legal.moveCells）',
  'a            攻击模式：↑/↓ 或 Tab 选择目标，Enter 发送 Attack，Esc 取消（只允许 legal.attackTargets）',
  'c            施法模式：↑/↓ 选择 legal.spellOptions，Enter 进入目标/区域选择；区域模式方向键移动光标，Enter 发送 CastSpell',
  'e            结束当前行动者回合（仅 legal.canEndTurn 为真时）',
  'r            存在 pendingPrompt 时进入响应模式：↑/↓ 选择 options，Enter 发送 Respond',
  'R            请求 Resync 全量快照',
  'v            切换右下角面板：DerivedSheet ↔ 最近一条原始协议消息 JSON（PgUp/PgDn 滚动）',
  'PgUp/PgDn    滚动事件日志；原始数据面板打开时滚动 JSON',
  '?            打开/关闭本帮助',
  'q / Ctrl-C   退出',
  '',
  'TUI 是协议客户端：只展示并提交引擎给出的 snapshot / legal / sheets / prompt / events，不推导规则。',
];

function footerLine(session: TuiSession, ui: UiState, columns: number): string {
  const prefix = session.notice ? paint(`! ${session.notice}  `, YELLOW) : '';
  const modeText =
    ui.mode === 'move'
      ? '[移动: 方向键 + Enter, Esc 取消] '
      : ui.mode === 'attack'
        ? '[攻击: ↑↓ 选择, Enter 确认, Esc 取消] '
        : ui.mode === 'respond'
          ? '[响应: ↑↓ 选择, Enter 确认, Esc 取消] '
          : ui.mode === 'spell'
            ? '[施法: ↑↓ 选择, Enter 确认, Esc 取消] '
            : ui.mode === 'spellTarget'
              ? '[施法目标: ↑↓ 选择, Enter 发送, Esc 返回] '
              : ui.mode === 'spellArea'
                ? '[施法区域: 方向键移动, Enter 施放, Esc 返回] '
                : '';
  const help = '? 帮助  m 移动  a 攻击  c 施法  e 结束回合  r 响应  R 重同步  v 原始数据  ↑↓ 单位  PgUp/PgDn 滚动  q 退出';
  return truncateDisplay(prefix + modeText + help, columns);
}

export interface TerminalSize {
  columns: number;
  rows: number;
}

export function renderScreen(session: TuiSession, ui: UiState, size: TerminalSize): string {
  const columns = Math.max(20, size.columns);
  const rows = Math.max(6, size.rows);

  if (columns < 80 || rows < 24) {
    const lines = [
      paint('Tactics 5e TUI', BOLD),
      `终端尺寸过小：需要至少 80×24，当前 ${columns}×${rows}`,
      '请放大终端窗口；按 q 退出。',
      session.notice ? paint(`! ${session.notice}`, YELLOW) : '',
    ];
    return lines.slice(0, rows).join('\n');
  }

  const header = headerLines(session, ui, columns);
  const footer = footerLine(session, ui, columns);

  if (ui.mode === 'help') {
    const bodyHeight = Math.max(4, rows - header.length - 1);
    const helpBox = box('帮助', HELP_LINES, columns, bodyHeight);
    return [...header, ...helpBox, footer].slice(0, rows).join('\n');
  }

  const bodyHeight = Math.max(1, rows - header.length - 1);
  const logHeight = Math.min(10, Math.max(5, Math.floor(rows * 0.27)));
  const mainHeight = Math.max(4, bodyHeight - logHeight);

  const leftWidth = Math.max(20, Math.min(34, Math.floor(columns * 0.27)));
  const rightWidth = Math.max(24, Math.min(38, Math.floor(columns * 0.3)));
  const boardWidth = columns - leftWidth - rightWidth - 2;
  const widths = [leftWidth, boardWidth, rightWidth];

  const orderLength = session.snapshot?.order.length ?? 0;
  const initHeight = Math.min(mainHeight, Math.max(5, Math.min(8, orderLength + 2)));
  const unitHeight = Math.max(2, mainHeight - initHeight);
  const leftColumn = [
    ...box('先攻顺序', initiativeLines(session, ui), leftWidth, initHeight),
    ...box('选中单位', unitLines(session, ui), leftWidth, unitHeight),
  ];

  const boardWidthCells = session.map?.width ?? BOARD_SIZE;
  const boardHeightCells = session.map?.height ?? BOARD_SIZE;
  const board = box(
    `棋盘 ${boardWidthCells}×${boardHeightCells}`,
    boardLines(session, ui),
    boardWidth,
    mainHeight,
  );

  const actionHeight = Math.max(5, Math.min(8, mainHeight - 5));
  const detailHeight = Math.max(2, mainHeight - actionHeight);
  const action = box('动作 / Prompt', actionLines(session, ui), rightWidth, actionHeight);
  const detailTitle = ui.showRaw
    ? `原始消息：${session.lastMessageKind || '—'}（v 切换）`
    : '派生详情（v 查看原始数据）';
  const detailContent = ui.showRaw
    ? rawDetailLines(session, ui, Math.max(1, rightWidth - 2), Math.max(1, detailHeight - 2))
    : sheetDetailLines(session, ui);
  const detail = box(detailTitle, detailContent, rightWidth, detailHeight);
  const rightColumn = [...action, ...detail];

  const main = joinColumns([leftColumn, board, rightColumn], widths);
  const log = box(
    '事件日志',
    logLines(session, ui, columns, logHeight),
    columns,
    logHeight,
  );

  const lines = [...header, ...main, ...log, footer];
  if (lines.length < rows) {
    lines.push(...Array.from({ length: rows - lines.length }, () => ''));
  }
  return lines.slice(0, rows).join('\n');
}
