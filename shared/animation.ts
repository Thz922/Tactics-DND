import { z } from 'zod';

/**
 * 声明式战斗动画定义（资源包 assets/animations/*.json）。
 * 纯数据、严格 JSON、无脚本/表达式；播放器解释为 Phaser 绘制指令。
 * 格式说明与模板见 docs/frontend/ANIMATION_FORMAT.md。
 */

export const ANIMATION_FORMAT_VERSION = 1;

const HexColorSchema = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, 'color must be #RRGGBB');

const NormalizedProgressSchema = z.number().min(0).max(1);

export const ANIMATION_ANCHOR_KINDS = [
  'caster',
  'target',
  'targets',
  'impact',
  'requested',
  'poi',
  'cells',
  'cellCenter',
  'objects',
  'objectsCenter',
] as const;
export type AnimationAnchorKind = (typeof ANIMATION_ANCHOR_KINDS)[number];

export const AnimationAnchorSchema = z
  .object({
    at: z.enum(ANIMATION_ANCHOR_KINDS),
    index: z.number().int().nonnegative().optional(),
    offsetX: z.number().min(-2048).max(2048).optional(),
    offsetY: z.number().min(-2048).max(2048).optional(),
  })
  .strict();
export type AnimationAnchor = z.infer<typeof AnimationAnchorSchema>;

export const AnimationEasingSchema = z.enum([
  'linear',
  'easeIn',
  'easeOut',
  'easeInOut',
]);
export type AnimationEasing = z.infer<typeof AnimationEasingSchema>;

export const AnimationSourceKindSchema = z.enum([
  'spell',
  'effect',
  'item',
  'trait',
  'move',
  'tile',
  'area',
  'generic',
]);
export type AnimationSourceKind = z.infer<typeof AnimationSourceKindSchema>;

export const AnimationBindingSchema = z
  .object({
    kind: AnimationSourceKindSchema,
    id: z.string().min(1),
  })
  .strict();
export type AnimationBinding = z.infer<typeof AnimationBindingSchema>;

const ProjectileTrailSchema = z
  .object({
    lengthPx: z.number().min(1).max(256),
    widthPx: z.number().min(0.5).max(64),
    color: HexColorSchema.optional(),
    alpha: z.number().min(0).max(1).optional(),
  })
  .strict();

const ProjectileShardsSchema = z
  .object({
    count: z.number().int().min(1).max(64),
    colors: z.array(HexColorSchema).min(1).max(8),
    sizePx: z.number().min(1).max(32),
    lifeMs: z.number().int().min(20).max(3000),
    spreadPx: z.number().min(0).max(256),
  })
  .strict();

const AnimationProjectileLayerSchema = z
  .object({
    type: z.literal('projectile'),
    start: NormalizedProgressSchema,
    end: NormalizedProgressSchema,
    from: AnimationAnchorSchema,
    to: AnimationAnchorSchema,
    curvePx: z.number().min(-512).max(512).default(0),
    easing: AnimationEasingSchema.default('easeIn'),
    color: HexColorSchema,
    glowColor: HexColorSchema.optional(),
    radiusPx: z.number().min(1).max(64),
    trail: ProjectileTrailSchema.optional(),
    shards: ProjectileShardsSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.end <= value.start) {
      ctx.addIssue({
        code: 'custom',
        path: ['end'],
        message: 'layer end must be greater than start',
      });
    }
  });
export type AnimationProjectileLayer = z.infer<typeof AnimationProjectileLayerSchema>;

const AnimationBurstLayerSchema = z
  .object({
    type: z.literal('burst'),
    start: NormalizedProgressSchema,
    end: NormalizedProgressSchema,
    at: AnimationAnchorSchema,
    shape: z.enum(['triangle', 'circle', 'square']).default('triangle'),
    count: z.number().int().min(1).max(64),
    colors: z.array(HexColorSchema).min(1).max(8),
    sizePx: z.number().min(1).max(32),
    speedPx: z.number().min(0).max(1024),
    lifeMs: z.number().int().min(20).max(5000),
    gravityPx: z.number().min(-1024).max(1024).optional(),
    spreadDeg: z.number().min(1).max(360).default(360),
    directionDeg: z.number().min(0).max(359).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.end <= value.start) {
      ctx.addIssue({
        code: 'custom',
        path: ['end'],
        message: 'layer end must be greater than start',
      });
    }
  });
export type AnimationBurstLayer = z.infer<typeof AnimationBurstLayerSchema>;

const AnimationRingLayerSchema = z
  .object({
    type: z.literal('ring'),
    start: NormalizedProgressSchema,
    end: NormalizedProgressSchema,
    at: AnimationAnchorSchema,
    radiusFromPx: z.number().min(0).max(512),
    radiusToPx: z.number().min(0).max(512),
    color: HexColorSchema,
    widthPx: z.number().min(0.5).max(32),
    alpha: z.number().min(0).max(1).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.end <= value.start) {
      ctx.addIssue({
        code: 'custom',
        path: ['end'],
        message: 'layer end must be greater than start',
      });
    }
  });
export type AnimationRingLayer = z.infer<typeof AnimationRingLayerSchema>;

const AnimationFlashLayerSchema = z
  .object({
    type: z.literal('flash'),
    start: NormalizedProgressSchema,
    end: NormalizedProgressSchema,
    at: AnimationAnchorSchema,
    radiusPx: z.number().min(1).max(512),
    color: HexColorSchema,
    alpha: z.number().min(0).max(1).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.end <= value.start) {
      ctx.addIssue({
        code: 'custom',
        path: ['end'],
        message: 'layer end must be greater than start',
      });
    }
  });
export type AnimationFlashLayer = z.infer<typeof AnimationFlashLayerSchema>;

export const AnimationLayerSchema = z.union([
  AnimationProjectileLayerSchema,
  AnimationBurstLayerSchema,
  AnimationRingLayerSchema,
  AnimationFlashLayerSchema,
]);
export type AnimationLayer = z.infer<typeof AnimationLayerSchema>;

export const AnimationTriggerSchema = z
  .object({
    at: NormalizedProgressSchema,
    animation: z.string().min(1),
    anchor: AnimationAnchorSchema.optional(),
  })
  .strict();
export type AnimationTrigger = z.infer<typeof AnimationTriggerSchema>;

export const AnimationDefinitionSchema = z
  .object({
    formatVersion: z.literal(ANIMATION_FORMAT_VERSION),
    id: z
      .string()
      .regex(
        /^[a-z0-9_]+:animation\.[a-z][a-z0-9_]*$/,
        'animation id must be <packId>:animation.<snake_case>',
      ),
    name: z.string().min(1).optional(),
    durationMs: z.number().int().min(50).max(10000),
    resultAt: NormalizedProgressSchema.default(0.65),
    bindings: z.array(AnimationBindingSchema).max(32).optional(),
    layers: z.array(AnimationLayerSchema).min(1).max(32),
    triggers: z.array(AnimationTriggerSchema).max(16).optional(),
  })
  .strict();
export type AnimationDefinition = z.infer<typeof AnimationDefinitionSchema>;
