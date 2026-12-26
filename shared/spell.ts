import { z } from 'zod';

import { AimParametersSchema } from './aim.ts';
import { AreaSpecSchema } from './area.ts';
import { AbilityKeySchema } from './state.ts';
import {
  AmountExprSchema,
  ExtendedActionSchemas,
  ValueExprSchema,
  type AmountExpr,
  type ApplyConditionAction,
  type ChangeConditionLevelAction,
  type CreateAreaEffectAction,
  type DamageObjectAction,
  type MoveAreaEffectAction,
  type PushUnitAction,
  type RemoveAreaEffectAction,
  type RemoveConditionAction,
  type ValueExpr,
} from './effect.ts';
import { DurationSchema, type DurationSpec } from './duration.ts';

/**
 * 法术内容 schemaVersion 9。
 * 只定义内容结构与引用；VSM/环位/施法命令运行期契约见 docs/data_format/SPELL_FORMAT.md。
 */

export const SpellSchoolSchema = z.enum([
  'abjuration',
  'conjuration',
  'divination',
  'enchantment',
  'evocation',
  'illusion',
  'necromancy',
  'transmutation',
]);
export type SpellSchool = z.infer<typeof SpellSchoolSchema>;

export const SpellCastingTimeSchema = z
  .object({
    kind: z.enum(['action', 'bonusAction', 'reaction', 'minute', 'hour']),
    count: z.number().int().positive(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (
      (value.kind === 'action' || value.kind === 'bonusAction' || value.kind === 'reaction') &&
      value.count !== 1
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'combat casting time count must be 1',
      });
    }
  });
export type SpellCastingTime = z.infer<typeof SpellCastingTimeSchema>;

export const SpellMaterialSchema = z
  .object({
    text: z.string().min(1),
    costGp: z.number().int().nonnegative(),
    consumed: z.boolean(),
    itemId: z.string().min(1).nullable().optional(),
    tags: z.array(z.string().min(1)).min(1).max(8).optional(),
  })
  .strict();
export type SpellMaterial = z.infer<typeof SpellMaterialSchema>;

export const SpellComponentsSchema = z
  .object({
    verbal: z.boolean(),
    somatic: z.boolean(),
    material: SpellMaterialSchema.nullable(),
  })
  .strict();
export type SpellComponents = z.infer<typeof SpellComponentsSchema>;

const SpellTargetSelfSchema = z.object({ kind: z.literal('self') }).strict();
const SpellTargetUnitSchema = z
  .object({
    kind: z.literal('unit'),
    rangeFt: z.number().int().min(0).max(300).multipleOf(5),
  })
  .strict();
const SpellTargetUnitsSchema = z
  .object({
    kind: z.literal('units'),
    rangeFt: z.number().int().min(0).max(300).multipleOf(5),
    maxTargets: z.number().int().min(1).max(16),
  })
  .strict();
const SpellTargetAreaSchema = z
  .object({
    kind: z.literal('area'),
    area: AreaSpecSchema,
  })
  .strict();

export const SpellTargetingSchema = z.union([
  SpellTargetSelfSchema,
  SpellTargetUnitSchema,
  SpellTargetUnitsSchema,
  SpellTargetAreaSchema,
]);
export type SpellTargeting = z.infer<typeof SpellTargetingSchema>;

export const SpellDurationSchema = DurationSchema;
export type SpellDuration = DurationSpec;

export const ScaledAmountSchema = z
  .object({
    base: z.string().min(1),
    bonus: ValueExprSchema.optional(),
    scaling: z
      .union([
        z
          .object({
            metric: z.literal('slotLevel'),
            perStep: z.string().min(1),
          })
          .strict(),
        z
          .object({
            metric: z.literal('characterLevel'),
            thresholds: z.array(z.number().int().positive()).min(1).max(4),
            perStep: z.string().min(1),
          })
          .strict(),
      ])
      .optional(),
  })
  .strict();
export type ScaledAmount = z.infer<typeof ScaledAmountSchema>;

export type SpellAmountExpr = AmountExpr | ScaledAmount;

export const SpellAmountExprSchema: z.ZodType<SpellAmountExpr> = z.union([
  AmountExprSchema,
  ScaledAmountSchema,
]);

export type SpellDamagePart = {
  damageType: string;
  amount: SpellAmountExpr;
};

/** 伤害动作的解析方式；缺省为自动命中/无需豁免。仅 spell 作用域可用。 */
export type SpellResolution =
  | { kind: 'attack' }
  | { kind: 'save'; ability: 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha'; onSuccess: 'none' | 'half' };

export const SpellResolutionSchema: z.ZodType<SpellResolution> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('attack') }).strict(),
  z
    .object({
      kind: z.literal('save'),
      ability: AbilityKeySchema,
      onSuccess: z.enum(['none', 'half']),
    })
    .strict(),
]);

export type SpellDamageAction = {
  op: 'damage';
  target: ValueExpr;
  parts: SpellDamagePart[];
  resolution?: SpellResolution;
};

export type SpellHealAction = {
  op: 'heal';
  target: ValueExpr;
  amount: SpellAmountExpr;
};

export type SpellForEachAction = {
  op: 'forEach';
  over: ValueExpr;
  as: string;
  max: number;
  actions: SpellAction[];
};

export type SpellAction =
  | SpellDamageAction
  | SpellHealAction
  | SpellForEachAction
  | ApplyConditionAction
  | ChangeConditionLevelAction
  | RemoveConditionAction
  | CreateAreaEffectAction
  | MoveAreaEffectAction
  | RemoveAreaEffectAction
  | PushUnitAction
  | DamageObjectAction;

export const SpellDamagePartSchema: z.ZodType<SpellDamagePart> = z
  .object({
    damageType: z.string().min(1),
    amount: SpellAmountExprSchema,
  })
  .strict();

export const SpellDamageActionSchema: z.ZodType<SpellDamageAction> = z
  .object({
    op: z.literal('damage'),
    target: ValueExprSchema,
    parts: z.array(SpellDamagePartSchema).min(1).max(16),
    resolution: SpellResolutionSchema.optional(),
  })
  .strict();

export const SpellHealActionSchema: z.ZodType<SpellHealAction> = z
  .object({
    op: z.literal('heal'),
    target: ValueExprSchema,
    amount: SpellAmountExprSchema,
  })
  .strict();

export const SpellForEachActionSchema: z.ZodType<SpellForEachAction> = z.lazy(() =>
  z
    .object({
      op: z.literal('forEach'),
      over: ValueExprSchema,
      as: z.string().regex(/^[a-z][a-z0-9_]*$/),
      max: z.number().int().min(1).max(64),
      actions: z.array(SpellActionSchema).min(1).max(64),
    })
    .strict(),
);

export const SpellActionSchema: z.ZodType<SpellAction> = z.lazy(() =>
  z.union([
    SpellDamageActionSchema,
    SpellHealActionSchema,
    SpellForEachActionSchema,
    ...ExtendedActionSchemas,
  ]),
);

/** 施法距离/传播方式：ray=直线射线（墙阻挡）；path=固定步长寻路；simultaneous=仅距离检查。 */
export const SpellPropagationModeSchema = z.enum(['path', 'ray', 'simultaneous']);
export type SpellPropagationMode = z.infer<typeof SpellPropagationModeSchema>;

export const SpellPropagationSchema = z
  .object({
    mode: SpellPropagationModeSchema,
    /** 高度低于该值的墙不阻挡（缺省 0：所有标记阻挡的墙均生效）。 */
    ignoreWallsBelowFt: z.number().int().min(0).max(300).optional(),
    /** 轨迹参数（弧高/寻路形状）；缺省用各方式默认值。 */
    parameters: AimParametersSchema.optional(),
  })
  .strict();
export type SpellPropagation = z.infer<typeof SpellPropagationSchema>;

export const SpellEffectClauseSchema = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9_]*$/),
    condition: ValueExprSchema.optional(),
    actions: z.array(SpellActionSchema).min(1).max(64).optional(),
    effectId: z.string().min(1).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const hasActions = value.actions !== undefined;
    const hasEffect = value.effectId !== undefined;
    if (hasActions === hasEffect) {
      ctx.addIssue({
        code: 'custom',
        message: 'spell effect clause requires exactly one of actions or effectId',
      });
    }
  });
export type SpellEffectClause = z.infer<typeof SpellEffectClauseSchema>;

export const SpellDefinitionSchema = z
  .object({
    kind: z.literal('spell'),
    schemaVersion: z.literal(9),
    id: z.string().min(1),
    version: z.number().int().positive(),
    ruleset: z.enum(['2014', '2024']).optional(),
    name: z.string().min(1),
    description: z.string().optional(),
    level: z.number().int().min(0).max(9),
    school: SpellSchoolSchema,
    castingTime: SpellCastingTimeSchema,
    components: SpellComponentsSchema,
    targeting: SpellTargetingSchema,
    duration: SpellDurationSchema,
    concentration: z.boolean().optional(),
    ritual: z.boolean().optional(),
    /** 距离传播限制；缺省视为 simultaneous（仅射程检查，不检查墙体）。 */
    propagation: SpellPropagationSchema.optional(),
    effects: z.array(SpellEffectClauseSchema).min(1).max(32),
    presentation: z.record(z.string(), z.unknown()).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.concentration === true && value.duration.kind === 'instant') {
      ctx.addIssue({
        code: 'custom',
        path: ['concentration'],
        message: 'concentration spell cannot have instant duration',
      });
    }
  });
export type SpellDefinition = z.infer<typeof SpellDefinitionSchema>;
