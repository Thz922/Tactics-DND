import { z } from 'zod';

import { AreaSpecSchema, type AreaSpec } from './area.ts';

/** 当前运行时事件 + 文档规划事件（未来事件可用于内容定义，但在事件出现前不会触发）。 */
export const KNOWN_EVENT_KINDS = [
  'EncounterStarted',
  'InitiativeRolled',
  'RoundStarted',
  'RoundEnded',
  'TurnStarted',
  'TurnEnded',
  'EncounterEnded',
  'Moved',
  'AttackRolled',
  'DamageDealt',
  'HealingDone',
  'UnitDied',
  'ProbeSkipped',
  'EffectSkipped',
  'EffectTriggered',
  'ItemUsed',
  'ItemEquipped',
  'ItemUnequipped',
  'ConditionApplied',
  'ConditionRemoved',
  'AreaEntered',
  'AreaLeft',
  'PromptResolved',
  'SpellCast',
  'SpellAttackRolled',
  'SavingThrowRolled',
] as const;

export type ArithmeticOp = 'add' | 'sub' | 'mul' | 'div' | 'min' | 'max';
export type CompareOp = 'eq' | 'neq' | 'lt' | 'lte' | 'gt' | 'gte';

export type ProbeRef =
  | string
  | { id: string; args?: Record<string, ValueExpr> };

export type ValueExpr =
  | number
  | boolean
  | string
  | null
  | { ref: string }
  | { probe: ProbeRef }
  | { op: ArithmeticOp; args: ValueExpr[] };

/** 骰子表达式字符串（如 "1d6 + 2"）或只读数值表达式。 */
export type AmountExpr = string | ValueExpr;

export const ValueExprSchema: z.ZodType<ValueExpr> = z.lazy(() =>
  z.union([
    z.number().int(),
    z.boolean(),
    z.string(),
    z.null(),
    z.object({ ref: z.string().min(2) }).strict(),
    z.object({ probe: z.lazy(() => ProbeRefSchema) }).strict(),
    z
      .object({
        op: z.enum(['add', 'sub', 'mul', 'div', 'min', 'max']),
        args: z.array(ValueExprSchema).min(1).max(16),
      })
      .strict(),
  ]),
);

export const ProbeRefSchema: z.ZodType<ProbeRef> = z.lazy(() =>
  z.union([
    z.string().min(1),
    z
      .object({
        id: z.string().min(1),
        args: z.record(z.string(), ValueExprSchema).optional(),
      })
      .strict(),
  ]),
);

export const AmountExprSchema: z.ZodType<AmountExpr> = z.union([
  z.string().min(1),
  ValueExprSchema,
]);

export type TriggerLeaf = {
  event: string | string[];
  probe?: ProbeRef;
  left?: ValueExpr;
  cmp?: CompareOp;
  right?: ValueExpr;
};

export type TriggerGroup =
  | { op: 'all' | 'any'; args: TriggerNode[] }
  | { op: 'not'; arg: TriggerNode };

export type TriggerNode = TriggerGroup | TriggerLeaf;

export const TriggerLeafSchema: z.ZodType<TriggerLeaf> = z
  .object({
    event: z.union([z.string().min(1), z.array(z.string().min(1)).min(1).max(16)]),
    probe: ProbeRefSchema.optional(),
    left: ValueExprSchema.optional(),
    cmp: z.enum(['eq', 'neq', 'lt', 'lte', 'gt', 'gte']).optional(),
    right: ValueExprSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const hasComparison = value.cmp !== undefined || value.left !== undefined || value.right !== undefined;
    if (hasComparison) {
      if (value.cmp === undefined || value.left === undefined || value.right === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'trigger leaf comparison requires cmp/left/right together',
        });
      }
      if (value.probe !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'trigger leaf cannot have both probe and comparison',
        });
      }
    }
  });

export const TriggerNodeSchema: z.ZodType<TriggerNode> = z.lazy(() =>
  z.union([
    z
      .object({
        op: z.enum(['all', 'any']),
        args: z.array(TriggerNodeSchema).min(1).max(64),
      })
      .strict(),
    z.object({ op: z.literal('not'), arg: TriggerNodeSchema }).strict(),
    TriggerLeafSchema,
  ]),
);

export type DamagePart = {
  damageType: string;
  amount: AmountExpr;
};

export type DamageAction = {
  op: 'damage';
  target: ValueExpr;
  parts: DamagePart[];
};

export type HealAction = {
  op: 'heal';
  target: ValueExpr;
  amount: AmountExpr;
};

export type ForEachAction = {
  op: 'forEach';
  over: ValueExpr;
  as: string;
  max: number;
  actions: Action[];
};

export type Action = DamageAction | HealAction | ForEachAction;

export const DamagePartSchema: z.ZodType<DamagePart> = z
  .object({
    damageType: z.string().min(1),
    amount: AmountExprSchema,
  })
  .strict();

export const DamageActionSchema: z.ZodType<DamageAction> = z
  .object({
    op: z.literal('damage'),
    target: ValueExprSchema,
    parts: z.array(DamagePartSchema).min(1).max(16),
  })
  .strict();

export const HealActionSchema: z.ZodType<HealAction> = z
  .object({
    op: z.literal('heal'),
    target: ValueExprSchema,
    amount: AmountExprSchema,
  })
  .strict();

export const ForEachActionSchema: z.ZodType<ForEachAction> = z.lazy(() =>
  z
    .object({
      op: z.literal('forEach'),
      over: ValueExprSchema,
      as: z.string().regex(/^[a-z][a-z0-9_]*$/),
      max: z.number().int().min(1).max(64),
      actions: z.array(ActionSchema).min(1).max(64),
    })
    .strict(),
);

export const ActionSchema: z.ZodType<Action> = z.lazy(() =>
  z.union([DamageActionSchema, HealActionSchema, ForEachActionSchema]),
);

export type EffectDefinition = {
  kind: 'effect';
  schemaVersion: 8;
  id: string;
  version: number;
  ruleset: '2014' | '2024';
  name: string;
  description?: string;
  trigger: TriggerNode;
  actions: Action[];
  priority?: number;
  /** 区域/持续字段暂由后续阶段消费；此阶段允许保留以便示例包结构稳定。 */
  target?: string;
  area?: AreaSpec;
  duration?: Record<string, unknown>;
  stacking?: Record<string, unknown>;
  uses?: unknown;
};

export const EffectDefinitionSchema: z.ZodType<EffectDefinition> = z
  .object({
    kind: z.literal('effect'),
    schemaVersion: z.literal(8),
    id: z.string().min(1),
    version: z.number().int().positive(),
    ruleset: z.enum(['2014', '2024']),
    name: z.string().min(1),
    description: z.string().optional(),
    trigger: TriggerNodeSchema,
    actions: z.array(ActionSchema).min(1).max(500),
    priority: z.number().int().optional(),
    target: z.string().min(1).optional(),
    area: AreaSpecSchema.optional(),
    duration: z.record(z.string(), z.unknown()).optional(),
    stacking: z.record(z.string(), z.unknown()).optional(),
    uses: z.unknown().optional(),
  })
  .strict();
