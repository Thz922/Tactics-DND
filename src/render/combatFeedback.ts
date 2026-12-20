/**
 * 战斗反馈文本的纯表现规则：颜色、文本段、弹跳方向与可参数化运动。
 * 只依赖事件里的数值/类型，不推导任何战斗规则，也不依赖 Phaser。
 */

export interface PopupRun {
  text: string;
  color: string;
}

export const FEEDBACK_COLORS = {
  crit: '#f0c75e',
  miss: '#9c9890',
  saveSuccess: '#8fd08a',
  saveFailed: '#e08a7a',
  heal: '#8fd08a',
  effect: '#c7b8ff',
  cast: '#e8d5a8',
  fallbackDamage: '#ff7b7b',
} as const;

/** 伤害类别 → 伤害数字颜色。 */
export const DAMAGE_TYPE_COLORS: Record<string, string> = {
  slashing: '#e6e2d6',
  piercing: '#f2cf78',
  bludgeoning: '#d9a777',
  fire: '#ff8a3d',
  cold: '#7fd6ff',
  lightning: '#ffe65c',
  acid: '#b9e35a',
  poison: '#6fd67a',
  necrotic: '#b07ad8',
  radiant: '#fff0b8',
  force: '#78a8ff',
  psychic: '#ff7ad0',
  thunder: '#9da8ff',
};

export function damageTypeColor(damageType: string | null | undefined): string {
  if (!damageType) {
    return FEEDBACK_COLORS.fallbackDamage;
  }
  return DAMAGE_TYPE_COLORS[damageType] ?? FEEDBACK_COLORS.fallbackDamage;
}

export function damagePopup(input: {
  amount: number;
  damageType: string;
  critical: boolean;
}): PopupRun[] {
  const runs: PopupRun[] = [];
  if (input.critical) {
    runs.push({ text: 'CRIT ', color: FEEDBACK_COLORS.crit });
  }
  runs.push({ text: String(input.amount), color: damageTypeColor(input.damageType) });
  return runs;
}

export function missPopup(): PopupRun[] {
  return [{ text: 'MISS', color: FEEDBACK_COLORS.miss }];
}

export function savingThrowPopup(success: boolean): PopupRun[] {
  return [
    {
      text: success ? 'SV success' : 'SV failed',
      color: success ? FEEDBACK_COLORS.saveSuccess : FEEDBACK_COLORS.saveFailed,
    },
  ];
}

export function healPopup(amount: number): PopupRun[] {
  return [{ text: `+${amount}`, color: FEEDBACK_COLORS.heal }];
}

/** 法术 / 物品效果 / 特性名称演出文本（英文内容名）。 */
export function sourceNamePopup(name: string): PopupRun[] {
  return [{ text: name, color: FEEDBACK_COLORS.cast }];
}

/** 预留效果文本（如 paralyzed）；颜色可由调用方覆盖。 */
export function effectPopup(label: string, color?: string): PopupRun[] {
  return [{ text: label, color: color ?? FEEDBACK_COLORS.effect }];
}

/**
 * 与攻击方向相反的水平弹跳方向：-1 向左、+1 向右。
 * 只比较横坐标；同列时使用固定向左回退，保证竖直攻击也有稳定方向。
 */
export function horizontalBounceDirection(
  source: { x: number },
  target: { x: number },
): -1 | 1 {
  if (source.x <= target.x) {
    return -1;
  }
  return 1;
}

/**
 * 战斗弹窗运动参数（UI 内部可调）。
 * 弹跳与滑行共用同一水平方向；slideSpeedPxPerSec 为滑行速度参数（px/秒）。
 */
export interface PopupMotionConfig {
  bounce1End: number;
  bounce2End: number;
  slideEnd: number;
  bounce1Px: number;
  bounce2Px: number;
  bounce1LiftPx: number;
  bounce2LiftPx: number;
  slideSpeedPxPerSec: number;
  slideReferenceMs: number;
  popScaleFrom: number;
  popScaleOvershoot: number;
  popLiftPx: number;
}

export const POPUP_MOTION: PopupMotionConfig = {
  bounce1End: 0.28,
  bounce2End: 0.54,
  slideEnd: 0.78,
  bounce1Px: 10,
  bounce2Px: 6,
  bounce1LiftPx: 10,
  bounce2LiftPx: 6,
  slideSpeedPxPerSec: 24,
  slideReferenceMs: 168,
  popScaleFrom: 0.45,
  popScaleOvershoot: 1.16,
  popLiftPx: 6,
};

export interface PopupMotionSample {
  /** 水平偏移，正为右、负为左。 */
  offsetX: number;
  /** 垂直偏移，正为向上（调用方以 baseY - offsetY 应用）。 */
  offsetY: number;
  scale: number;
  alpha: number;
}

/** 按归一化进度 t（0..1）采样弹窗运动；motion 可覆盖默认配置（含滑动速度）。 */
export function samplePopupMotion(
  t: number,
  direction: -1 | 1,
  motion: PopupMotionConfig = POPUP_MOTION,
): PopupMotionSample {
  const progress = Math.min(1, Math.max(0, t));
  let scale = 1;
  if (progress < 0.06) {
    scale = motion.popScaleFrom + (motion.popScaleOvershoot - motion.popScaleFrom) * (progress / 0.06);
  } else if (progress < 0.14) {
    scale = motion.popScaleOvershoot - (motion.popScaleOvershoot - 1) * ((progress - 0.06) / 0.08);
  }
  const pop = progress < 0.14 ? motion.popLiftPx * (1 - (1 - progress / 0.14) ** 3) : 0;

  const slidePx =
    Math.max(0, motion.slideSpeedPxPerSec) * (Math.max(0, motion.slideReferenceMs) / 1000);
  let offsetX = 0;
  let offsetY = pop;
  let alpha = 1;

  if (progress < motion.bounce1End) {
    const u = progress / motion.bounce1End;
    offsetX = direction * motion.bounce1Px * u;
    offsetY += motion.bounce1LiftPx * Math.sin(Math.PI * u);
  } else if (progress < motion.bounce2End) {
    const u = (progress - motion.bounce1End) / (motion.bounce2End - motion.bounce1End);
    offsetX = direction * (motion.bounce1Px + motion.bounce2Px * u);
    offsetY += motion.bounce2LiftPx * Math.sin(Math.PI * u);
  } else if (progress < motion.slideEnd) {
    const u = (progress - motion.bounce2End) / (motion.slideEnd - motion.bounce2End);
    const eased = 1 - (1 - u) ** 2;
    offsetX = direction * (motion.bounce1Px + motion.bounce2Px + slidePx * eased);
    offsetY = 0;
  } else {
    offsetX = direction * (motion.bounce1Px + motion.bounce2Px + slidePx);
    offsetY = 0;
    alpha = 1 - Math.min(1, (progress - motion.slideEnd) / Math.max(0.0001, 1 - motion.slideEnd));
  }

  return { offsetX, offsetY, scale, alpha };
}
