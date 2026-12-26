import { z } from 'zod';

import { ActionSchema, TriggerNodeSchema } from './effect.ts';
import { DurationSchema } from './duration.ts';
import { ModifierSchema } from './modifier.ts';

export const ConditionRuleSchema = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9_]*$/),
    trigger: TriggerNodeSchema,
    actions: z.array(ActionSchema).min(1).max(64),
  })
  .strict();
export type ConditionRule = z.infer<typeof ConditionRuleSchema>;

export const ConditionVisionSchema = z
  .object({
    blind: z.boolean().optional(),
  })
  .strict();
export type ConditionVision = z.infer<typeof ConditionVisionSchema>;

export const ConditionLevelSchema = z
  .object({
    level: z.number().int().min(1).max(16),
    name: z.string().min(1).optional(),
    description: z.string().optional(),
    modifiers: z.array(ModifierSchema).max(32).default([]),
    rules: z.array(ConditionRuleSchema).max(16).default([]),
    vision: ConditionVisionSchema.optional(),
  })
  .strict();
export type ConditionLevel = z.infer<typeof ConditionLevelSchema>;

export const ConditionStackingSchema = z
  .object({
    mode: z.enum(['replace', 'max', 'add', 'ignore']).default('replace'),
  })
  .strict();
export type ConditionStacking = z.infer<typeof ConditionStackingSchema>;

export const ConditionPresentationSchema = z
  .object({
    color: z.string().min(1).max(32).optional(),
    icon: z.string().min(1).optional(),
  })
  .strict();
export type ConditionPresentation = z.infer<typeof ConditionPresentationSchema>;

export const ConditionDefinitionSchema = z
  .object({
    kind: z.literal('condition'),
    schemaVersion: z.literal(9),
    id: z.string().min(1),
    version: z.number().int().positive(),
    ruleset: z.enum(['2014', '2024']),
    name: z.string().min(1),
    description: z.string().optional(),
    levels: z.array(ConditionLevelSchema).min(1).max(16),
    stacking: ConditionStackingSchema.default({ mode: 'replace' }),
    defaultLevel: z.number().int().min(1).max(16).default(1),
    defaultDuration: DurationSchema.default({ kind: 'permanent' }),
    presentation: ConditionPresentationSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    value.levels.forEach((entry, index) => {
      if (entry.level !== index + 1) {
        ctx.addIssue({
          code: 'custom',
          path: ['levels', index, 'level'],
          message: 'condition levels must be consecutive starting at 1',
        });
      }
    });
    if (value.defaultLevel > value.levels.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['defaultLevel'],
        message: 'defaultLevel exceeds maxLevel',
      });
    }
    if (value.defaultDuration.kind === 'instant') {
      ctx.addIssue({
        code: 'custom',
        path: ['defaultDuration'],
        message: 'condition defaultDuration cannot be instant',
      });
    }
  });
export type ConditionDefinition = z.infer<typeof ConditionDefinitionSchema>;

/** Welcome 下发的只读展示投影（不含规则/动作）。 */
export const ConditionViewSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    description: z.string().nullable(),
    color: z.string().nullable(),
    icon: z.string().nullable(),
    maxLevel: z.number().int().min(1).max(16),
    levelNames: z.array(z.string().nullable()),
  })
  .strict();
export type ConditionView = z.infer<typeof ConditionViewSchema>;

export function conditionViewOf(definition: ConditionDefinition): ConditionView {
  return {
    id: definition.id,
    name: definition.name,
    description: definition.description ?? null,
    color: definition.presentation?.color ?? null,
    icon: definition.presentation?.icon ?? null,
    maxLevel: definition.levels.length,
    levelNames: definition.levels.map((level) => level.name ?? null),
  };
}
