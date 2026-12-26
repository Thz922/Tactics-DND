import type { GameEvent } from '../../shared/state.ts';

/** 战斗骰点交互动画时间轴（正常速度，ms）；加值阶段按条目数顺序累加。 */
export const DICE_ROLL_TIMING = {
  boxDelayMs: 600,
  scrambleDelayMs: 800,
  settleDelayMs: 2500,
  /** d20 定型后等待多久再开始逐个融入加值要素。 */
  bonusStartDelayMs: 500,
  /** 单个加值要素在上方淡入的时长。 */
  bonusFadeMs: 160,
  /** 单个加值要素加速落向主数字的时长。 */
  bonusMergeMs: 360,
  /** 全部加值融入后等待多久再显示判定结果。 */
  resultDelayMs: 800,
  resultSettleMs: 200,
  holdDelayMs: 2000,
  fadeOutMs: 160,
} as const;

export interface DiceBonusWindow {
  startMs: number;
  fadeEndMs: number;
  endMs: number;
}

export interface DiceRollSchedule {
  boxMs: number;
  scrambleStartMs: number;
  settleMs: number;
  bonusStartMs: number;
  bonuses: DiceBonusWindow[];
  bonusesDoneMs: number;
  resultMs: number;
  holdEndMs: number;
}

/** 按加值数量计算各阶段相对动画开始的偏移（正常速度，ms）。 */
export function diceRollSchedule(bonusCount: number): DiceRollSchedule {
  const count = Number.isFinite(bonusCount)
    ? Math.max(0, Math.trunc(bonusCount))
    : 0;
  const boxMs = DICE_ROLL_TIMING.boxDelayMs;
  const scrambleStartMs = boxMs + DICE_ROLL_TIMING.scrambleDelayMs;
  const settleMs = scrambleStartMs + DICE_ROLL_TIMING.settleDelayMs;
  const bonusStartMs = settleMs + DICE_ROLL_TIMING.bonusStartDelayMs;
  const perBonus =
    DICE_ROLL_TIMING.bonusFadeMs + DICE_ROLL_TIMING.bonusMergeMs;
  const bonuses: DiceBonusWindow[] = [];
  for (let index = 0; index < count; index += 1) {
    const startMs = bonusStartMs + index * perBonus;
    bonuses.push({
      startMs,
      fadeEndMs: startMs + DICE_ROLL_TIMING.bonusFadeMs,
      endMs: startMs + perBonus,
    });
  }
  const bonusesDoneMs = bonusStartMs + count * perBonus;
  const resultMs = bonusesDoneMs + DICE_ROLL_TIMING.resultDelayMs;
  const holdEndMs =
    resultMs + DICE_ROLL_TIMING.resultSettleMs + DICE_ROLL_TIMING.holdDelayMs;
  return {
    boxMs,
    scrambleStartMs,
    settleMs,
    bonusStartMs,
    bonuses,
    bonusesDoneMs,
    resultMs,
    holdEndMs,
  };
}

export const DICE_ROLL_COLORS = {
  neutral: '#ffffff',
  success: '#8fd08a',
  failure: '#e08a7a',
  criticalSuccess: '#f0c75e',
  criticalFailure: '#e0443e',
  bonusPositive: '#f0c75e',
  bonusNegative: '#e08a7a',
  bonusLabel: '#f1e3c6',
} as const;

export type DiceRollEvent = Extract<
  GameEvent,
  { kind: 'AttackRolled' | 'SpellAttackRolled' | 'SavingThrowRolled' }
>;

export type DiceRollResult =
  | 'success'
  | 'failure'
  | 'criticalSuccess'
  | 'criticalFailure';

export interface DiceRollUnitLookup {
  (unitId: string): { faction: string } | null | undefined;
}

export interface DiceRollBonus {
  sourceId: string;
  label: string;
  value: number;
  signedText: string;
}

export interface DiceRollPresentation {
  kind: DiceRollEvent['kind'];
  /** 投掷骰子的单位（攻击者/施法者/豁免者）。 */
  rollerId: string;
  /** 相关对方单位（攻击目标/法术来源），没有为 null。 */
  otherId: string | null;
  title: string;
  requiredLabel: 'AC' | 'DC';
  requiredValue: number | null;
  requiredText: string;
  d20: number;
  d20Text: string;
  total: number;
  /** 主数字最终值（两位补零，与 d20 展示一致）。 */
  totalText: string;
  modifier: number;
  /** 逐项融入主数字的加值要素；各项之和恒等于 total - d20。 */
  bonuses: DiceRollBonus[];
  result: DiceRollResult;
  resultText: string;
  resultColor: string;
  rollColor: string;
}

/** 主数字统一使用至少两位的数字。 */
export function diceRollValueText(value: number): string {
  return String(value).padStart(2, '0');
}

function signedNumberText(value: number): string {
  return value > 0 ? `+${value}` : String(value);
}

function normalizeBonuses(
  raw: readonly { sourceId: string; label: string; value: number }[] | undefined,
  modifier: number,
): DiceRollBonus[] {
  const source =
    raw && raw.length > 0
      ? raw
      : modifier !== 0
        ? [{ sourceId: 'bonus.total', label: '调整值', value: modifier }]
        : [];
  const bonuses: DiceRollBonus[] = [];
  for (const entry of source) {
    if (entry.value === 0) {
      continue;
    }
    const label = entry.label.trim() || entry.sourceId.trim() || '调整值';
    bonuses.push({
      sourceId: entry.sourceId,
      label,
      value: entry.value,
      signedText: signedNumberText(entry.value),
    });
  }
  const listed = bonuses.reduce((sum, entry) => sum + entry.value, 0);
  const remainder = modifier - listed;
  if (remainder !== 0) {
    bonuses.push({
      sourceId: 'bonus.other',
      label: bonuses.length === 0 ? '调整值' : '其他修正',
      value: remainder,
      signedText: signedNumberText(remainder),
    });
  }
  return bonuses;
}

export function isDiceRollEvent(event: GameEvent): event is DiceRollEvent {
  return (
    event.kind === 'AttackRolled' ||
    event.kind === 'SpellAttackRolled' ||
    event.kind === 'SavingThrowRolled'
  );
}

/** 按事件流顺序收集需要播放骰点动画的检定/豁免事件。 */
export function rollEventsOf(events: readonly GameEvent[]): DiceRollEvent[] {
  return events.filter(isDiceRollEvent);
}

function resultPresentation(result: DiceRollResult): {
  text: string;
  color: string;
} {
  switch (result) {
    case 'criticalSuccess':
      return { text: 'CRITICAL SUCCESS', color: DICE_ROLL_COLORS.criticalSuccess };
    case 'criticalFailure':
      return { text: 'CRITICAL FAILURE', color: DICE_ROLL_COLORS.criticalFailure };
    case 'success':
      return { text: 'SUCCESS', color: DICE_ROLL_COLORS.success };
    case 'failure':
      return { text: 'FAILURE', color: DICE_ROLL_COLORS.failure };
  }
}

function isPartyUnit(
  unitId: string,
  lookup: DiceRollUnitLookup | undefined,
): boolean {
  return lookup?.(unitId)?.faction === 'party';
}

/**
 * 生成骰点动画的展示投影（纯表现规则，不改变引擎结算）：
 * 敌方 AC / 法术豁免 DC 按现有信息遮蔽规则显示为 ?；队伍或未知/缺失值同样安全回退。
 */
export function diceRollPresentation(
  event: DiceRollEvent,
  lookup?: DiceRollUnitLookup,
): DiceRollPresentation {
  let rollerId: string;
  let otherId: string | null;
  let title: string;
  let requiredLabel: 'AC' | 'DC';
  let requiredValue: number | null;
  let result: DiceRollResult;

  if (event.kind === 'AttackRolled') {
    rollerId = event.attackerId;
    otherId = event.targetId;
    title = 'ATTACK ROLL';
    requiredLabel = 'AC';
    requiredValue = isPartyUnit(event.targetId, lookup) ? event.ac : null;
    result =
      event.d20 === 20 || event.critical
        ? 'criticalSuccess'
        : event.d20 === 1
          ? 'criticalFailure'
          : event.hit
            ? 'success'
            : 'failure';
  } else if (event.kind === 'SpellAttackRolled') {
    rollerId = event.casterId;
    otherId = event.targetId;
    title = 'SPELL ATTACK';
    requiredLabel = 'AC';
    requiredValue = isPartyUnit(event.targetId, lookup) ? event.ac : null;
    result =
      event.d20 === 20 || event.critical
        ? 'criticalSuccess'
        : event.d20 === 1
          ? 'criticalFailure'
          : event.hit
            ? 'success'
            : 'failure';
  } else {
    rollerId = event.targetId;
    otherId = event.casterId;
    title = `${event.ability.toUpperCase()} SAVE`;
    requiredLabel = 'DC';
    requiredValue = isPartyUnit(event.casterId, lookup) ? event.dc : null;
    // 自然 1 无论加值必定大失败；自然 20 不特殊处理（仅按总值判定成功/失败）。
    result =
      event.d20 === 1
        ? 'criticalFailure'
        : event.success
          ? 'success'
          : 'failure';
  }

  const modifier = event.total - event.d20;
  const presented = resultPresentation(result);
  return {
    kind: event.kind,
    rollerId,
    otherId,
    title,
    requiredLabel,
    requiredValue,
    requiredText: requiredValue === null ? '?' : String(requiredValue),
    d20: event.d20,
    d20Text: diceRollValueText(event.d20),
    total: event.total,
    totalText: diceRollValueText(event.total),
    modifier,
    bonuses: normalizeBonuses(event.bonusBreakdown, modifier),
    result,
    resultText: presented.text,
    resultColor: presented.color,
    rollColor:
      result === 'criticalSuccess' || result === 'criticalFailure'
        ? presented.color
        : DICE_ROLL_COLORS.neutral,
  };
}

export interface DicePanelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DicePanelPlacement {
  x: number;
  y: number;
}

function overlapArea(a: DicePanelRect, b: DicePanelRect): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * 选择骰点面板位置：优先顶部居中；若与目标/单位矩形相交，尝试左右避开或下移到
 * 目标下方（仍保持画面上半部），确保不遮挡目标单位且始终处于视口内。
 */
export function chooseDicePanelPlacement(
  viewport: { width: number; height: number },
  panelSize: { width: number; height: number },
  blockedRects: readonly DicePanelRect[] = [],
  options: { margin?: number; topMargin?: number; gap?: number } = {},
): DicePanelPlacement {
  const margin = options.margin ?? 12;
  // 顶部预留棋盘 DOM 模式提示条高度，避免提示条覆盖骰点面板标题。
  const topMargin = options.topMargin ?? 56;
  const gap = options.gap ?? 8;
  const width = Math.min(panelSize.width, Math.max(1, viewport.width - margin * 2));
  const height = Math.min(panelSize.height, Math.max(1, viewport.height - margin * 2));
  const minX = margin;
  const maxX = Math.max(minX, viewport.width - width - margin);
  const minY = Math.min(topMargin, Math.max(margin, viewport.height - height - margin));
  const maxY = Math.max(minY, viewport.height - height - margin);
  const centerX = (viewport.width - width) / 2;
  const lowerBound = viewport.height * 0.6 - height;

  const xs = new Set<number>([centerX, minX, maxX]);
  for (const rect of blockedRects) {
    xs.add(clamp(rect.x - gap - width, minX, maxX));
    xs.add(clamp(rect.x + rect.width + gap, minX, maxX));
  }
  const candidates: DicePanelPlacement[] = [];
  for (const x of xs) {
    candidates.push({ x: clamp(x, minX, maxX), y: minY });
  }
  const belowYs = new Set<number>();
  for (const rect of blockedRects) {
    const below = rect.y + rect.height + gap;
    if (below <= lowerBound) {
      belowYs.add(clamp(below, minY, maxY));
    }
  }
  for (const y of belowYs) {
    candidates.push({ x: clamp(centerX, minX, maxX), y });
    candidates.push({ x: minX, y });
    candidates.push({ x: maxX, y });
  }
  if (candidates.length === 0) {
    candidates.push({ x: clamp(centerX, minX, maxX), y: minY });
  }

  let best = candidates[0]!;
  let bestOverlap = Number.POSITIVE_INFINITY;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const candidate of candidates) {
    const panel: DicePanelRect = {
      x: candidate.x,
      y: candidate.y,
      width,
      height,
    };
    let overlap = 0;
    for (const rect of blockedRects) {
      overlap += overlapArea(panel, rect);
    }
    const centerDistance = Math.abs(candidate.x - centerX);
    const score = candidate.y * 4 + centerDistance;
    if (
      overlap < bestOverlap - 1e-6 ||
      (Math.abs(overlap - bestOverlap) <= 1e-6 && score < bestScore)
    ) {
      best = candidate;
      bestOverlap = overlap;
      bestScore = score;
    }
  }
  return best;
}

/** 悬浮区基准尺寸（未缩放）；覆盖层内部坐标以此为准。 */
export const DICE_FLOAT_BASE = {
  width: 280,
  height: 184,
  tagStartY: 18,
  mainY: 82,
  captionY: 134,
  resultY: 164,
} as const;

export interface DiceFloatPlacement {
  x: number;
  y: number;
  scale: number;
  width: number;
  height: number;
}

/**
 * 选择检定值/结果/最终值的悬浮区：位于投掷者单位上方且不遮挡单位；
 * 空间不足时等比缩小，并始终限制在视口安全边距内。
 */
export function chooseDiceFloatPlacement(
  rollerRect: DicePanelRect | null,
  viewport: { width: number; height: number },
  options: { margin?: number; topMargin?: number; gap?: number } = {},
): DiceFloatPlacement {
  const margin = options.margin ?? 12;
  const topMargin = options.topMargin ?? 56;
  const gap = options.gap ?? 14;
  const safeTop = Math.min(
    topMargin,
    Math.max(margin, viewport.height - DICE_FLOAT_BASE.height * 0.5),
  );
  const centerX = rollerRect
    ? rollerRect.x + rollerRect.width / 2
    : viewport.width / 2;
  const unitTop = rollerRect
    ? rollerRect.y
    : Math.max(safeTop, viewport.height * 0.75 - 24);
  const maxWidth = Math.max(1, viewport.width - margin * 2);
  const availableHeight = Math.max(40, unitTop - gap - safeTop);
  const scale = Math.min(
    1,
    maxWidth / DICE_FLOAT_BASE.width,
    availableHeight / DICE_FLOAT_BASE.height,
  );
  const width = DICE_FLOAT_BASE.width * scale;
  const height = DICE_FLOAT_BASE.height * scale;
  const maxX = Math.max(margin, viewport.width - width - margin);
  const maxY = Math.max(safeTop, viewport.height - height - margin);
  return {
    x: clamp(centerX - width / 2, margin, maxX),
    y: clamp(unitTop - gap - height, safeTop, maxY),
    scale,
    width,
    height,
  };
}
