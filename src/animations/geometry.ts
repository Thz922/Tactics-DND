import type {
  AnimationAnchor,
  AnimationEasing,
} from '../../shared/animation.ts';
import type { AimBlocker, AimEdge, AimMethod } from '../../shared/aim.ts';
import type { AreaSnapshot } from '../../shared/area.ts';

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

export interface AnimationAimContext {
  method: AimMethod;
  /** 请求落点（像素） */
  requested: AnimationPoint;
  /** 修正后的最终落点（像素；边阻挡时为边中点） */
  impact: AnimationPoint;
  impactEdge: AimEdge | null;
  blockedBy: AimBlocker | null;
  /** 从来源到最终落点的动画路径像素点：直线方式直接连接来源与 impact，寻路/投掷为平滑曲线 */
  trajectory: AnimationPoint[];
}

/**
 * 战斗动画统一上下文。坐标为棋盘局部像素；后续移动、tile 交互、场地效果
 * 可直接构造同一结构调用 playAnimation。
 */
export interface AnimationContext {
  /** 施法者 / 攻击者 / 效果持有来源。 */
  source: AnimationUnitPoint | null;
  /** 统一瞄准解析结果（攻击/法术事件携带；无瞄准的旧动画可为 null/省略）。 */
  aim?: AnimationAimContext | null;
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
  /** 动效所在 Z 轴层；渲染时据此选择对应楼层的 vfx 容器（未提供时使用顶层/聚焦层）。 */
  layerZ?: number;
  /** 区域快照（范围法术施放；默认范围动画据此判定形状与锥形放射覆盖）。 */
  area?: AreaSnapshot | null;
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
    case 'impact': {
      const picked = context.aim?.impact ?? targets[0] ?? context.poi ?? caster;
      points = picked ? [{ x: picked.x, y: picked.y }] : [];
      break;
    }
    case 'requested': {
      const picked =
        context.aim?.requested ??
        context.aim?.impact ??
        targets[0] ??
        context.poi ??
        caster;
      points = picked ? [{ x: picked.x, y: picked.y }] : [];
      break;
    }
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

/** 去除连续重复点，保留路径端点。 */
function dedupePathPoints(points: readonly AnimationPoint[]): AnimationPoint[] {
  const result: AnimationPoint[] = [];
  for (const point of points) {
    const last = result[result.length - 1];
    if (!last || Math.hypot(point.x - last.x, point.y - last.y) > 1e-6) {
      result.push({ x: point.x, y: point.y });
    }
  }
  return result;
}

/**
 * 均匀 Catmull-Rom 平滑路径：经过全部控制点，每段插入 segmentsPerSpan 个采样点。
 * 用于寻路/投掷动画，避免严格沿格点中心连线产生硬折角。
 */
export function smoothPolyline(
  points: readonly AnimationPoint[],
  segmentsPerSpan = 8,
): AnimationPoint[] {
  const control = dedupePathPoints(points);
  if (control.length <= 2) {
    return control;
  }
  const segments = Math.max(2, Math.floor(segmentsPerSpan));
  const result: AnimationPoint[] = [];
  for (let i = 0; i < control.length - 1; i += 1) {
    const p0 = control[Math.max(0, i - 1)]!;
    const p1 = control[i]!;
    const p2 = control[i + 1]!;
    const p3 = control[Math.min(control.length - 1, i + 2)]!;
    for (let step = 0; step <= segments; step += 1) {
      if (i > 0 && step === 0) {
        continue;
      }
      const t = step / segments;
      const t2 = t * t;
      const t3 = t2 * t;
      result.push({
        x:
          0.5 *
          (2 * p1.x +
            (-p0.x + p2.x) * t +
            (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
            (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
        y:
          0.5 *
          (2 * p1.y +
            (-p0.y + p2.y) * t +
            (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
            (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
      });
    }
  }
  const last = control[control.length - 1]!;
  result[result.length - 1] = { x: last.x, y: last.y };
  return result;
}

/** 沿折线按归一化弧长位置采样（0=起点，1=终点）。 */
export function polylinePointAt(
  points: readonly AnimationPoint[],
  progress: number,
): AnimationPoint | null {
  if (points.length === 0) {
    return null;
  }
  const first = points[0];
  if (!first) {
    return null;
  }
  const t = Math.min(1, Math.max(0, progress));
  if (points.length === 1 || t <= 0) {
    return { x: first.x, y: first.y };
  }
  const last = points[points.length - 1];
  if (!last) {
    return { x: first.x, y: first.y };
  }
  if (t >= 1) {
    return { x: last.x, y: last.y };
  }
  let total = 0;
  const lengths: number[] = [];
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    const length = a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 0;
    lengths.push(length);
    total += length;
  }
  if (total <= 0) {
    return { x: last.x, y: last.y };
  }
  let remaining = total * t;
  for (let i = 1; i < points.length; i += 1) {
    const length = lengths[i - 1] ?? 0;
    const a = points[i - 1];
    const b = points[i];
    if (!a || !b) {
      continue;
    }
    if (remaining <= length || i === points.length - 1) {
      const ratio = length > 0 ? Math.min(1, remaining / length) : 1;
      return {
        x: a.x + (b.x - a.x) * ratio,
        y: a.y + (b.y - a.y) * ratio,
      };
    }
    remaining -= length;
  }
  return { x: last.x, y: last.y };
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
