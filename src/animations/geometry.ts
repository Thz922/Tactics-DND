import type {
  AnimationAnchor,
  AnimationEasing,
} from '../../shared/animation.ts';

/** 棋盘局部像素坐标（与 BoardScene.localCenter 一致）。 */
export interface AnimationPoint {
  x: number;
  y: number;
}

export interface AnimationUnitPoint extends AnimationPoint {
  unitId: string;
}

export interface AnimationObjectPoint extends AnimationPoint {
  id: string;
  objectId: string;
}

/**
 * 战斗动画统一上下文。坐标为棋盘局部像素；后续移动、tile 交互、场地效果
 * 可直接构造同一结构调用 playAnimation。
 */
export interface AnimationContext {
  /** 施法者 / 攻击者 / 效果持有来源。 */
  source: AnimationUnitPoint | null;
  /** 受击对象 / 目标单位（可多个）。 */
  targets: AnimationUnitPoint[];
  /** 区域落点 POI（区域法术原点；无区域法术时为 null）。 */
  poi: AnimationPoint | null;
  /** 覆盖格点中心（区域法术 cells；无区域法术时为空）。 */
  cells: AnimationPoint[];
  /** 场景物件（map.objects）坐标。 */
  objects: AnimationObjectPoint[];
  /** 来源到主目标/POI 的朝向（度；0=+x 向右，顺时针；无目标时为 null）。 */
  orientationDeg: number | null;
  grid: {
    width: number;
    height: number;
    tileFt: number;
    cellPx: number;
  };
}

export function centroid(points: readonly AnimationPoint[]): AnimationPoint | null {
  if (points.length === 0) {
    return null;
  }
  let sx = 0;
  let sy = 0;
  for (const point of points) {
    sx += point.x;
    sy += point.y;
  }
  return { x: sx / points.length, y: sy / points.length };
}

function applyOffset(
  points: AnimationPoint[],
  anchor: AnimationAnchor,
): AnimationPoint[] {
  const ox = anchor.offsetX ?? 0;
  const oy = anchor.offsetY ?? 0;
  if (anchor.index !== undefined) {
    const picked = points[anchor.index];
    if (!picked) {
      return [];
    }
    return [{ x: picked.x + ox, y: picked.y + oy }];
  }
  return points.map((point) => ({ x: point.x + ox, y: point.y + oy }));
}

/**
 * 解析锚点到棋盘局部像素坐标列表。
 * `targets/cells/objects` 等复数锚点返回多个点；空目标列表按 target(s) → poi → caster 回退。
 */
export function resolveAnchorPoints(
  anchor: AnimationAnchor,
  context: AnimationContext,
): AnimationPoint[] {
  const caster = context.source
    ? { x: context.source.x, y: context.source.y }
    : null;
  const targets = context.targets.map((point) => ({ x: point.x, y: point.y }));
  let points: AnimationPoint[];

  switch (anchor.at) {
    case 'caster':
      points = caster ? [caster] : [];
      break;
    case 'target':
      points =
        targets.length > 0
          ? targets
          : context.poi
            ? [{ x: context.poi.x, y: context.poi.y }]
            : caster
              ? [caster]
              : [];
      break;
    case 'targets':
      points =
        targets.length > 0
          ? targets
          : context.poi
            ? [{ x: context.poi.x, y: context.poi.y }]
            : caster
              ? [caster]
              : [];
      break;
    case 'poi': {
      const picked = context.poi ?? targets[0] ?? caster;
      points = picked ? [{ x: picked.x, y: picked.y }] : [];
      break;
    }
    case 'cells':
      points =
        context.cells.length > 0
          ? context.cells.map((point) => ({ x: point.x, y: point.y }))
          : context.poi
            ? [{ x: context.poi.x, y: context.poi.y }]
            : [];
      break;
    case 'cellCenter': {
      const center =
        centroid(context.cells) ??
        (context.poi ? { x: context.poi.x, y: context.poi.y } : null);
      points = center ? [center] : [];
      break;
    }
    case 'objects':
      points = context.objects.map((point) => ({ x: point.x, y: point.y }));
      break;
    case 'objectsCenter': {
      const center = centroid(context.objects);
      points = center ? [center] : [];
      break;
    }
  }
  return applyOffset(points, anchor);
}

export function resolveAnchorPrimary(
  anchor: AnimationAnchor,
  context: AnimationContext,
): AnimationPoint | null {
  const points = resolveAnchorPoints(anchor, context);
  return points[0] ?? null;
}

export function applyEasing(easing: AnimationEasing, t: number): number {
  const p = Math.min(1, Math.max(0, t));
  switch (easing) {
    case 'linear':
      return p;
    case 'easeIn':
      return p * p;
    case 'easeOut':
      return 1 - (1 - p) * (1 - p);
    case 'easeInOut':
      return p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2;
  }
}

/**
 * 二次曲线弹道：控制点取中点 + 飞行方向右法线 * curvePx * 2，
 * 使曲线在 t=0.5 处偏离直线的距离正好为 curvePx（signed）。
 */
export function quadraticCurvePoint(
  from: AnimationPoint,
  to: AnimationPoint,
  curvePx: number,
  progress: number,
): AnimationPoint {
  const t = Math.min(1, Math.max(0, progress));
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy) || 1;
  const nx = -dy / length;
  const ny = dx / length;
  const cx = (from.x + to.x) / 2 + nx * curvePx * 2;
  const cy = (from.y + to.y) / 2 + ny * curvePx * 2;
  const u = 1 - t;
  return {
    x: u * u * from.x + 2 * u * t * cx + t * t * to.x,
    y: u * u * from.y + 2 * u * t * cy + t * t * to.y,
  };
}

/** 归一化进度经缓动后采样弹道位置。 */
export function sampleProjectilePoint(
  from: AnimationPoint,
  to: AnimationPoint,
  curvePx: number,
  easing: AnimationEasing,
  progress: number,
): AnimationPoint {
  return quadraticCurvePoint(from, to, curvePx, applyEasing(easing, progress));
}
