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

/**
 * 默认射线指回原来的目标：主目标 → POI → 覆盖格重心 → 瞄准落点 → 来源。
 * 射线本身始终直接连接来源与目标（原默认攻击动画），不沿格点路径折行。
 */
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
  if (context.aim?.impact) {
    return { x: context.aim.impact.x, y: context.aim.impact.y };
  }
  return context.source ? { x: context.source.x, y: context.source.y } : null;
}

/** 默认范围动画的格点覆盖最大透明度（与区域效果云施加时的格点闪光一致）。 */
export const DEFAULT_AREA_ATTACK_ALPHA = 0.42;
/** 锥形范围从 POI 放射覆盖的波前前置量：t=resultAt 时最远格点也已完全覆盖。 */
const DEFAULT_AREA_RADIAL_WAVE_OVERSCAN = 1.25;
const DEFAULT_AREA_RADIAL_EDGE = 0.2;

/** 范围法术（非 point 且有覆盖格）使用区域覆盖默认动画；否则使用射线模板。 */
export function isDefaultAreaAttack(context: AnimationContext): boolean {
  return Boolean(
    context.area &&
      context.area.shape !== 'point' &&
      context.cells.length > 0,
  );
}

/**
 * 默认射线目标列表：多目标时同时返回全部目标（各一条同款射线）；
 * 无目标单位时回退到 POI → 覆盖格重心 → 瞄准落点 → 来源。
 */
export function resolveDefaultAttackTargets(context: AnimationContext): AnimationPoint[] {
  if (context.targets.length > 0) {
    return context.targets.map((target) => ({ x: target.x, y: target.y }));
  }
  const target = resolveDefaultAttackTarget(context);
  return target ? [target] : [];
}

/**
 * 默认范围动画中各覆盖格相对 POI 的归一化距离。
 * 仅锥形范围按 POI 放射；其他形状全部为 0（同时显现）。
 */
export function defaultAreaAttackCellRatios(context: AnimationContext): number[] {
  const cells = context.cells;
  if (cells.length === 0) {
    return [];
  }
  const origin = context.poi;
  if (context.area?.shape !== 'cone' || !origin) {
    return cells.map(() => 0);
  }
  const distances = cells.map((cell) => Math.hypot(cell.x - origin.x, cell.y - origin.y));
  const max = Math.max(...distances);
  if (max <= 1e-6) {
    return cells.map(() => 0);
  }
  return distances.map((distance) => Math.min(1, Math.max(0, distance / max)));
}

/**
 * 默认范围动画中单格覆盖透明度：
 * - 非锥形：快速显现 → resultAt 前保持 → 后半段淡出（参考区域云施加闪光）；
 * - 锥形（radial=true）：前半段以 POI 为圆心按距离波前放射式逐格覆盖，
 *   后半段整体淡出；t=resultAt 时最远格点已完成覆盖。
 */
export function defaultAreaAttackCellAlpha(
  t: number,
  distanceRatio: number,
  radial: boolean,
): number {
  const progress = Math.min(1, Math.max(0, t));
  if (progress <= 0) {
    return 0;
  }
  if (radial) {
    if (progress <= DEFAULT_ATTACK_RESULT_AT) {
      const wave =
        (progress / DEFAULT_ATTACK_RESULT_AT) * DEFAULT_AREA_RADIAL_WAVE_OVERSCAN;
      const local = Math.min(
        1,
        Math.max(0, (wave - distanceRatio) / DEFAULT_AREA_RADIAL_EDGE),
      );
      return DEFAULT_AREA_ATTACK_ALPHA * local;
    }
    const fade = Math.max(
      0,
      1 - (progress - DEFAULT_ATTACK_RESULT_AT) / (1 - DEFAULT_ATTACK_RESULT_AT),
    );
    return DEFAULT_AREA_ATTACK_ALPHA * fade;
  }
  let envelope = 1;
  const fadeInEnd = 0.12;
  if (progress < fadeInEnd) {
    envelope = progress / fadeInEnd;
  } else if (progress > DEFAULT_ATTACK_RESULT_AT) {
    envelope = Math.max(
      0,
      1 - (progress - DEFAULT_ATTACK_RESULT_AT) / (1 - DEFAULT_ATTACK_RESULT_AT),
    );
  }
  return DEFAULT_AREA_ATTACK_ALPHA * envelope;
}
