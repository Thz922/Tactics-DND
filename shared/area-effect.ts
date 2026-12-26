import { z } from 'zod';

import { CellSchema } from './area.ts';
import { DurationSchema, RuntimeDurationSchema } from './duration.ts';
import { ActionSchema, TriggerNodeSchema } from './effect.ts';
import { LightingLevelSchema } from './fog.ts';
import { AimPointSchema } from './point.ts';

export const AreaRuleSchema = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9_]*$/),
    trigger: TriggerNodeSchema,
    actions: z.array(ActionSchema).min(1).max(64),
  })
  .strict();
export type AreaRule = z.infer<typeof AreaRuleSchema>;

export const AreaEffectVisionSchema = z
  .object({
    lighting: LightingLevelSchema.optional(),
    blocksSight: z.boolean().optional(),
    priority: z.number().int().min(-1000).max(1000).optional(),
  })
  .strict();
export type AreaEffectVision = z.infer<typeof AreaEffectVisionSchema>;

export const AreaEffectPresentationSchema = z
  .object({
    label: z.string().min(1).optional(),
    color: z.string().min(1).max(32).optional(),
    accent: z.string().min(1).max(32).optional(),
    alpha: z.number().min(0).max(1).optional(),
    pattern: z.enum(['darkness', 'fire', 'wind', 'fog', 'generic']).optional(),
    icon: z.string().min(1).optional(),
    texture: z.string().min(1).optional(),
  })
  .strict();
export type AreaEffectPresentation = z.infer<typeof AreaEffectPresentationSchema>;

export const AreaEffectDefinitionSchema = z
  .object({
    kind: z.literal('area_effect'),
    schemaVersion: z.literal(9),
    id: z.string().min(1),
    version: z.number().int().positive(),
    ruleset: z.enum(['2014', '2024']),
    name: z.string().min(1),
    description: z.string().optional(),
    tags: z.array(z.string().min(1)).max(16).default([]),
    defaultDuration: DurationSchema.default({ kind: 'permanent' }),
    vision: AreaEffectVisionSchema.optional(),
    rules: z.array(AreaRuleSchema).max(16).default([]),
    presentation: AreaEffectPresentationSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.defaultDuration.kind === 'instant') {
      ctx.addIssue({
        code: 'custom',
        path: ['defaultDuration'],
        message: 'area effect defaultDuration cannot be instant',
      });
    }
  });
export type AreaEffectDefinition = z.infer<typeof AreaEffectDefinitionSchema>;

/** 运行时区域云状态（进入 GameState.map.areas 与哈希）。 */
export const AreaEffectStateSchema = z
  .object({
    id: z.string().min(1),
    areaId: z.string().min(1),
    contentVersion: z.number().int().positive(),
    sourceId: z.string().min(1).nullable(),
    origin: AimPointSchema,
    cells: z.array(CellSchema).max(4096),
    tags: z.array(z.string().min(1)).max(16),
    duration: RuntimeDurationSchema,
  })
  .strict();
export type AreaEffectState = z.infer<typeof AreaEffectStateSchema>;

/** Welcome 下发的只读定义投影（不含规则/触发器）。 */
export const AreaEffectViewSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    description: z.string().nullable(),
    tags: z.array(z.string()),
    vision: AreaEffectVisionSchema.nullable(),
    presentation: AreaEffectPresentationSchema.nullable(),
  })
  .strict();
export type AreaEffectView = z.infer<typeof AreaEffectViewSchema>;

export function areaEffectViewOf(definition: AreaEffectDefinition): AreaEffectView {
  return {
    id: definition.id,
    name: definition.name,
    description: definition.description ?? null,
    tags: [...definition.tags],
    vision: definition.vision ? { ...definition.vision } : null,
    presentation: definition.presentation ? { ...definition.presentation } : null,
  };
}
