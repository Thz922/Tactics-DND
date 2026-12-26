import { z } from 'zod';

import { AimParametersSchema } from './aim.ts';

import { EquipmentSlotSchema, ModifierSchema } from './state.ts';

/**
 * item 内容 schema（schemaVersion 9）。
 * 物品只描述静态定义；运行时装备 profile/动作由规则集实例化生成。
 */

export const ItemCategorySchema = z.enum([
  'weapon',
  'armor',
  'shield',
  'consumable',
  'trinket',
  'tool',
  'ammunition',
  'container',
  'gem',
  'other',
]);
export type ItemCategory = z.infer<typeof ItemCategorySchema>;

export const ItemRaritySchema = z.enum([
  'common',
  'uncommon',
  'rare',
  'very_rare',
  'legendary',
  'artifact',
]);

export const ItemCostSchema = z
  .object({
    amount: z.number().int().nonnegative(),
    unit: z.enum(['cp', 'sp', 'ep', 'gp', 'pp']),
  })
  .strict();

export const ItemEquipSchema = z
  .object({
    slots: z.array(EquipmentSlotSchema).min(1),
    hands: z.union([z.literal(0), z.literal(1), z.literal(2)]),
    attunement: z
      .object({
        required: z.boolean(),
        by: z.string().min(1).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export const ItemWeaponSchema = z
  .object({
    kind: z.enum(['melee', 'ranged']),
    category: z.enum(['simple', 'martial']),
    ability: z.enum(['str', 'dex', 'finesse']),
    damage: z
      .object({
        dice: z.string().regex(/^\d+d\d+$/),
        type: z.string().min(1),
      })
      .strict(),
    versatile: z
      .object({
        dice: z.string().regex(/^\d+d\d+$/),
      })
      .strict()
      .optional(),
    rangeFt: z.number().int().positive(),
    longRangeFt: z.number().int().positive().optional(),
    thrown: z
      .object({
        normalFt: z.number().int().positive(),
        longFt: z.number().int().positive(),
      })
      .strict()
      .optional(),
    /** 攻击轨迹参数（投掷弧高、寻路形状等）；缺省用方式默认值。 */
    parameters: AimParametersSchema.optional(),
    magicBonus: z.number().int().optional(),
    properties: z.array(z.string().min(1)).optional(),
    mastery: z.string().min(1).optional(),
    extraDamage: z.array(z.record(z.string(), z.unknown())).optional(),
  })
  .strict();

export const ItemArmorSchema = z
  .object({
    category: z.enum(['light', 'medium', 'heavy']),
    baseAc: z.number().int().positive(),
    dexCap: z.number().int().nonnegative().nullable(),
    strengthRequirement: z.number().int().positive().optional(),
    stealthDisadvantage: z.boolean().optional(),
    donDoff: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

export const ItemShieldSchema = z
  .object({
    bonus: z.number().int().positive(),
  })
  .strict();

export const ItemContainerSchema = z
  .object({
    capacityLb: z.number().positive(),
    capacityCuFt: z.number().positive().optional(),
    extradimensional: z.boolean().optional(),
    preserves: z.boolean().optional(),
  })
  .strict();

export const ItemUsesSchema = z
  .object({
    max: z.number().int().positive(),
    recharge: z.enum(['never', 'dawn', 'shortRest', 'longRest', 'turn', 'round']),
  })
  .strict();

export const ItemEffectEntrySchema = z.union([
  z.object({ effectId: z.string().min(1) }).strict(),
  z
    .object({
      actions: z.array(z.record(z.string(), z.unknown())).min(1),
    })
    .strict(),
]);
export type ItemEffectEntry = z.infer<typeof ItemEffectEntrySchema>;

export const ItemDefinitionSchema = z
  .object({
    kind: z.literal('item'),
    schemaVersion: z.literal(9),
    id: z.string().min(1),
    version: z.number().int().positive(),
    ruleset: z.enum(['2014', '2024']).optional(),
    name: z.string().min(1),
    description: z.string().optional(),
    category: ItemCategorySchema,
    rarity: ItemRaritySchema.optional(),
    cost: ItemCostSchema.optional(),
    weight: z.number().nonnegative().optional(),
    tags: z.array(z.string().min(1)).optional(),
    equip: ItemEquipSchema.nullable().optional(),
    weapon: ItemWeaponSchema.nullable().optional(),
    armor: ItemArmorSchema.nullable().optional(),
    shield: ItemShieldSchema.nullable().optional(),
    container: ItemContainerSchema.nullable().optional(),
    modifiers: z.array(ModifierSchema).optional(),
    effects: z.array(ItemEffectEntrySchema).optional(),
    uses: ItemUsesSchema.nullable().optional(),
    destroyOnUse: z.boolean().optional(),
    presentation: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
export type ItemDefinition = z.infer<typeof ItemDefinitionSchema>;
