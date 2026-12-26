import { z } from 'zod';

import { CellSchema } from './area.ts';
import { AimPointSchema } from './point.ts';

export { AimPointSchema } from './point.ts';
export type { AimPoint } from './point.ts';

/**
 * 统一瞄准/轨迹/落点修正契约。
 * 武器攻击（melee/ranged/thrown）与法术传播（ray/path/simultaneous）共用。
 */

export const AimMethodSchema = z.enum([
  'melee',
  'ranged',
  'thrown',
  'ray',
  'path',
  'simultaneous',
]);
export type AimMethod = z.infer<typeof AimMethodSchema>;

/** 轨迹参数：直线方式无需参数；thrown 可用 arcHeightRatio，path 可用寻路形状参数。 */
export const AimParametersSchema = z
  .object({
    arcHeightRatio: z.number().min(0).max(8).optional(),
    path: z
      .object({
        style: z.enum(['line', 'curve']).optional(),
        curveTension: z.number().min(0).max(1).optional(),
        sampleStepFt: z.number().positive().max(60).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type AimParameters = z.infer<typeof AimParametersSchema>;

export const ResolvedAimParametersSchema = z
  .object({
    arcHeightRatio: z.number().min(0).max(8),
    path: z
      .object({
        style: z.enum(['line', 'curve']),
        curveTension: z.number().min(0).max(1),
        sampleStepFt: z.number().positive(),
      })
      .strict(),
  })
  .strict();
export type ResolvedAimParameters = z.infer<typeof ResolvedAimParametersSchema>;

/** 与地图边界墙平面坐标一致：horizontal(x,yEdge) 位于 y=yEdge-0.5；vertical(xEdge,y) 位于 x=xEdge-0.5。 */
export const AimEdgeSchema = z
  .object({
    axis: z.enum(['horizontal', 'vertical']),
    x: z.number().int().nonnegative(),
    y: z.number().int().nonnegative(),
  })
  .strict();
export type AimEdge = z.infer<typeof AimEdgeSchema>;

export const AimBlockerKindSchema = z.enum([
  'wall',
  'terrain',
  'object',
  'unit',
  'boundary',
  'path',
]);
export type AimBlockerKind = z.infer<typeof AimBlockerKindSchema>;

export const AimBlockerSchema = z
  .object({
    kind: AimBlockerKindSchema,
    cell: CellSchema.nullable(),
    edge: AimEdgeSchema.nullable(),
    unitId: z.string().min(1).nullable().optional(),
    point: AimPointSchema.nullable().optional(),
  })
  .strict();
export type AimBlocker = z.infer<typeof AimBlockerSchema>;

export const AimCollisionSchema = z
  .object({
    point: AimPointSchema,
    blocker: AimBlockerSchema,
  })
  .strict();
export type AimCollision = z.infer<typeof AimCollisionSchema>;

export const AimResultSchema = z
  .object({
    method: AimMethodSchema,
    requested: AimPointSchema,
    /** 修正后的最终落点（连续坐标；射线/弧线为精确撞击交点）。 */
    impact: AimPointSchema,
    /** 边阻挡时对应的边坐标；仅用于阻挡描述/兼容。 */
    impactEdge: AimEdgeSchema.nullable(),
    blockedBy: AimBlockerSchema.nullable(),
    /** 连续轨迹采样点（来源→impact）；simultaneous 为空数组。 */
    trajectory: z.array(AimPointSchema),
    parameters: ResolvedAimParametersSchema.optional(),
    collision: AimCollisionSchema.nullable().optional(),
  })
  .strict();
export type AimResult = z.infer<typeof AimResultSchema>;

/** legal 预览：解析结果 + 最终落点空间内可被命中的存活生物。 */
export const AimOptionSchema = z
  .object({
    method: AimMethodSchema,
    requested: AimPointSchema,
    impact: AimPointSchema,
    impactEdge: AimEdgeSchema.nullable(),
    blockedBy: AimBlockerSchema.nullable(),
    trajectory: z.array(AimPointSchema),
    parameters: ResolvedAimParametersSchema.optional(),
    collision: AimCollisionSchema.nullable().optional(),
    targetIds: z.array(z.string()),
  })
  .strict();
export type AimOption = z.infer<typeof AimOptionSchema>;
