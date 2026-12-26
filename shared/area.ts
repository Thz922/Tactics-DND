import { z } from 'zod';

import { AimPointSchema } from './point.ts';

/**
 * 区域/范围的唯一数据 schema。
 *
 * shared/area.ts 定义数据；engine/core/area 只做纯几何与目标集合映射；
 * 规则集适配器负责把 ValueExpr/事件/地图解析成这里的数值输入。
 */

export const CellSchema = z
  .object({
    x: z.number().int().nonnegative(),
    y: z.number().int().nonnegative(),
    z: z.number().int().positive().default(1),
  })
  .strict();
export type Cell = z.infer<typeof CellSchema>;
/** 与 Cell 等价的通用 3D 格点位置。 */
export type Position = Cell;

export const CellOriginSchema = z
  .object({
    x: z.number().int().nonnegative(),
    y: z.number().int().nonnegative(),
    z: z.number().int().nonnegative().optional(),
  })
  .strict();

export const AreaRefSchema = z.object({ ref: z.string().min(1) }).strict();

export const AreaOriginSchema = z.union([
  z.object({ kind: z.literal('self') }).strict(),
  z.object({ kind: z.literal('unit'), unit: AreaRefSchema }).strict(),
  z.object({ kind: z.literal('cell'), cell: CellOriginSchema }).strict(),
  z.object({ kind: z.literal('selected'), selected: AreaRefSchema }).strict(),
]);
export type AreaOrigin = z.infer<typeof AreaOriginSchema>;

export const AreaAffectsSchema = z.enum(['all', 'allies', 'enemies']);
export type AreaAffects = z.infer<typeof AreaAffectsSchema>;

export const AreaMetricSchema = z.enum(['euclidean', 'chebyshev']);
export type AreaMetric = z.infer<typeof AreaMetricSchema>;

export const CubeDirectionSchema = z.enum(['N', 'E', 'S', 'W', 'aimed']);
export type CubeDirection = z.infer<typeof CubeDirectionSchema>;

export const ConeAxisSchema = z.union([
  z.number().int().min(0).max(359),
  z.enum(['aimed', 'towardTarget']),
]);
export type ConeAxis = z.infer<typeof ConeAxisSchema>;

const CommonAreaFields = {
  origin: AreaOriginSchema,
  affects: AreaAffectsSchema,
  rangeFt: z.number().int().min(0).max(300).multipleOf(5).optional(),
  movesWith: z.enum(['none', 'unit']).optional(),
};

const PointAreaSchema = z
  .object({
    shape: z.literal('point'),
    ...CommonAreaFields,
  })
  .strict();

const SphereAreaSchema = z
  .object({
    shape: z.literal('sphere'),
    ...CommonAreaFields,
    radiusFt: z.number().int().min(5).max(150).multipleOf(5),
    metric: AreaMetricSchema.optional(),
  })
  .strict();

const CubeAreaSchema = z
  .object({
    shape: z.literal('cube'),
    ...CommonAreaFields,
    sizeFt: z.number().int().min(5).max(100).multipleOf(5),
    direction: CubeDirectionSchema,
  })
  .strict();

const ConeAreaSchema = z
  .object({
    shape: z.literal('cone'),
    ...CommonAreaFields,
    lengthFt: z.number().int().min(5).max(150).multipleOf(5),
    axisDeg: ConeAxisSchema,
    /** 发射仰角：正值向上，0 为水平；预留字段，默认 0。 */
    elevationDeg: z.number().int().min(-89).max(89).optional(),
    spreadDeg: z.number().int().min(1).max(180),
    includeOrigin: z.boolean().optional(),
  })
  .strict();

const LineAreaSchema = z
  .object({
    shape: z.literal('line'),
    ...CommonAreaFields,
    lengthFt: z.number().int().min(5).max(200).multipleOf(5),
    widthFt: z.number().int().min(5).max(30).multipleOf(5).optional(),
    axisDeg: ConeAxisSchema,
    elevationDeg: z.number().int().min(-89).max(89).optional(),
    includeOrigin: z.boolean().optional(),
  })
  .strict();

const CylinderAreaSchema = z
  .object({
    shape: z.literal('cylinder'),
    ...CommonAreaFields,
    radiusFt: z.number().int().min(5).max(150).multipleOf(5),
    heightFt: z.number().int().min(5).max(200).multipleOf(5),
    metric: AreaMetricSchema.optional(),
  })
  .strict();

const EmanationAreaSchema = z
  .object({
    shape: z.literal('emanation'),
    ...CommonAreaFields,
    radiusFt: z.number().int().min(5).max(150).multipleOf(5),
    metric: AreaMetricSchema.optional(),
  })
  .strict();

export const AreaShapeSchema = z.enum([
  'point',
  'sphere',
  'cube',
  'cone',
  'line',
  'cylinder',
  'emanation',
]);
export type AreaShape = z.infer<typeof AreaShapeSchema>;

const AreaSpecUnion = z.union([
  PointAreaSchema,
  SphereAreaSchema,
  CubeAreaSchema,
  ConeAreaSchema,
  LineAreaSchema,
  CylinderAreaSchema,
  EmanationAreaSchema,
]);
export type AreaSpec = z.infer<typeof AreaSpecUnion>;

function addAreaIssue(
  ctx: z.RefinementCtx,
  path: (string | number)[],
  message: string,
): void {
  ctx.addIssue({ code: 'custom', path, message });
}

export const AreaSpecSchema = AreaSpecUnion.superRefine((spec, ctx) => {
  if (spec.origin.kind === 'selected') {
    if (spec.rangeFt === undefined) {
      addAreaIssue(ctx, ['rangeFt'], 'rangeFt is required when origin.kind is selected');
    }
  } else if (spec.rangeFt !== undefined) {
    addAreaIssue(ctx, ['rangeFt'], 'rangeFt is only allowed for selected origins');
  }
  if (spec.movesWith === 'unit' && spec.origin.kind !== 'unit') {
    addAreaIssue(ctx, ['movesWith'], 'movesWith=unit requires origin.kind=unit');
  }
});
export { AreaSpecSchema as EffectAreaSpecSchema };

/** 放置区域（地图触发器/持久地形）：绝对格坐标。 */
export const PlacementRectAreaSchema = z
  .object({
    shape: z.literal('rect'),
    x: z.number().int().nonnegative(),
    y: z.number().int().nonnegative(),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
  })
  .strict();

export const PlacementCircleAreaSchema = z
  .object({
    shape: z.literal('circle'),
    x: z.number().int().nonnegative(),
    y: z.number().int().nonnegative(),
    radiusFt: z.number().int().min(5).max(150).multipleOf(5),
    metric: AreaMetricSchema.optional(),
  })
  .strict();

export const PlacementAreaSchema = z.union([
  PlacementRectAreaSchema,
  PlacementCircleAreaSchema,
]);
export type PlacementArea = z.infer<typeof PlacementAreaSchema>;

export const AreaContextSchema = z
  .object({
    origin: AimPointSchema,
    cells: z.array(CellSchema),
    units: z.array(z.string().min(1)),
    shape: AreaShapeSchema,
    count: z.number().int().nonnegative(),
    effectInstanceId: z.string().min(1).nullable(),
    direction: z.enum(['N', 'E', 'S', 'W']).nullable(),
    axisDeg: z.number().int().min(0).max(359).nullable(),
    elevationDeg: z.number().int().min(-89).max(89).nullable(),
    spreadDeg: z.number().int().min(1).max(180).nullable(),
  })
  .strict();
export type AreaContext = z.infer<typeof AreaContextSchema>;

export const AreaSnapshotSchema = z
  .object({
    shape: AreaShapeSchema,
    direction: z.enum(['N', 'E', 'S', 'W']).nullable(),
    axisDeg: z.number().int().min(0).max(359).nullable(),
    elevationDeg: z.number().int().min(-89).max(89).nullable(),
    spreadDeg: z.number().int().min(1).max(180).nullable(),
    radiusFt: z.number().int().positive().nullable(),
    sizeFt: z.number().int().positive().nullable(),
    lengthFt: z.number().int().positive().nullable(),
    widthFt: z.number().int().positive().nullable().optional(),
    heightFt: z.number().int().positive().nullable().optional(),
    metric: AreaMetricSchema.nullable(),
    includeOrigin: z.boolean(),
    affects: AreaAffectsSchema,
  })
  .strict();
export type AreaSnapshot = z.infer<typeof AreaSnapshotSchema>;
