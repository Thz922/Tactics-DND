import type { GameEvent } from '../../shared/state.ts';
import {
  FEEDBACK_COLORS,
  damageTypeColor,
} from '../render/combatFeedback.ts';
import {
  centroid,
  type AnimationContext,
  type AnimationPoint,
} from './geometry.ts';

/**
 * 未绑定专属动画的攻击默认射线：
 * 前 0.5s 由静止匀加速伸展到目标，命中后弹出结果；
 * 后 0.5s 以同一终端速度 v1 沿原路减速，将射线尾端从攻击者收缩至受击目标。
 */
export const DEFAULT_ATTACK_PHASE_MS = 500;
export const DEFAULT_ATTACK_DURATION_MS = DEFAULT_ATTACK_PHASE_MS * 2;
export const DEFAULT_ATTACK_RESULT_AT = 0.5;
/** 原 16px 的 1/3（对齐内置 Magic Missile 拖尾宽度的三分之一）。 */
export const DEFAULT_ATTACK_RAY_WIDTH_PX = 16 / 3;

/**
 * 整体归一化进度 t（0..1）下的射线可见长度比例（0..1）。
 * 前段 p = (2t)^2；后段 p = (2(1-t))^2。
 * 两段在 t=0.5 处的瞬时速度幅值同为 2L / 0.5s（v1）。
 */
export function defaultAttackRayProgress(t: number): number {
  const progress = Math.min(1, Math.max(0, t));
  if (progress <= DEFAULT_ATTACK_RESULT_AT) {
    const u = progress / DEFAULT_ATTACK_RESULT_AT;
    return u * u;
  }
  const u = (1 - progress) / (1 - DEFAULT_ATTACK_RESULT_AT);
  return u * u;
}

export interface DefaultAttackRaySegment {
  tail: AnimationPoint;
  head: AnimationPoint;
}

/**
 * 当前可见射线段的尾端与前端坐标：
 * 伸展段尾端固定在 source、前端向 target 推进；
 * 收回段前端固定在 target、尾端从 source 沿原路收缩至 target（没入受击对象）。
 */
export function defaultAttackRaySegment(
  source: AnimationPoint,
  target: AnimationPoint,
  t: number,
): DefaultAttackRaySegment {
  const progress = defaultAttackRayProgress(t);
  const clamped = Math.min(1, Math.max(0, t));
  if (clamped <= DEFAULT_ATTACK_RESULT_AT) {
    return {
      tail: { x: source.x, y: source.y },
      head: {
        x: source.x + (target.x - source.x) * progress,
        y: source.y + (target.y - source.y) * progress,
      },
    };
  }
  return {
    tail: {
      x: target.x + (source.x - target.x) * progress,
      y: target.y + (source.y - target.y) * progress,
    },
    head: { x: target.x, y: target.y },
  };
}

/**
 * 默认射线颜色：有伤害取首个伤害类型对应色；否则有治疗取绿色；
 * 否则（未命中/无伤害结果）取中性灰。
 */
export function defaultAttackColor(results: readonly GameEvent[]): string {
  const damage = results.find(
    (event): event is Extract<GameEvent, { kind: 'DamageDealt' }> =>
      event.kind === 'DamageDealt',
  );
  if (damage) {
    return damageTypeColor(damage.damageType);
  }
  if (results.some((event) => event.kind === 'HealingDone')) {
    return FEEDBACK_COLORS.heal;
  }
  return FEEDBACK_COLORS.miss;
}

/** 默认射线指向主目标；无目标时依次回退 POI → 覆盖格重心 → 来源。 */
export function resolveDefaultAttackTarget(
  context: AnimationContext,
): AnimationPoint | null {
  const target = context.targets[0];
  if (target) {
    return { x: target.x, y: target.y };
  }
  if (context.poi) {
    return { x: context.poi.x, y: context.poi.y };
  }
  const center = centroid(context.cells);
  if (center) {
    return center;
  }
  return context.source ? { x: context.source.x, y: context.source.y } : null;
}
