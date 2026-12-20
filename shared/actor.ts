import { z } from 'zod';

import { BackpackContentSchema } from './object.ts';
import {
  AbilitiesSchema,
  AbilityKeySchema,
  ChallengeSchema,
  ClassLevelSchema,
  DefenseSchema,
  EquipmentSlotSchema,
  SenseSchema,
  SizeSchema,
  SkillProficiencySchema,
  SpeedSchema,
} from './state.ts';

/**
 * unit（敌人/NPC/基础身体）与 character（玩家角色模板）内容 schema。
 * schemaVersion 8；运行时实例化在 engine/rulesets/dnd2024/actors.ts。
 */

export const EquipmentEntrySchema = z
  .object({
    slot: EquipmentSlotSchema,
    itemId: z.string().min(1),
  })
  .strict();
export type EquipmentEntry = z.infer<typeof EquipmentEntrySchema>;

/** character 内容中的施法模板；运行时补 `used: 0`。 */
export const CharacterSpellcastingSourceSchema = z
  .object({
    classId: z.string().min(1),
    ability: AbilityKeySchema,
    known: z.array(z.string().min(1)),
    prepared: z.array(z.string().min(1)),
  })
  .strict();

export const CharacterSpellSlotLevelSchema = z
  .object({
    level: z.number().int().min(1).max(9),
    max: z.number().int().positive(),
  })
  .strict();

export const CharacterSpellSlotPoolSchema = z
  .object({
    id: z.string().min(1),
    classId: z.string().min(1).nullable(),
    recharge: z.enum(['shortRest', 'longRest', 'dawn', 'never']),
    levels: z.array(CharacterSpellSlotLevelSchema),
  })
  .strict();

export const CharacterSpellcastingSchema = z
  .object({
    sources: z.array(CharacterSpellcastingSourceSchema).min(1),
    slots: z.array(CharacterSpellSlotPoolSchema),
  })
  .strict();
export type CharacterSpellcasting = z.infer<typeof CharacterSpellcastingSchema>;

const ActorBaseFields = {
  schemaVersion: z.literal(8),
  version: z.number().int().positive(),
  ruleset: z.enum(['2014', '2024']).optional(),
  name: z.string().min(1),
  description: z.string().optional(),
  presentation: z.record(z.string(), z.unknown()).optional(),
};

export const UnitDefinitionSchema = z
  .object({
    kind: z.literal('unit'),
    ...ActorBaseFields,
    id: z.string().min(1),
    size: SizeSchema,
    creatureType: z.string().min(1),
    tags: z.array(z.string().min(1)),
    abilities: AbilitiesSchema,
    challenge: ChallengeSchema.nullable(),
    proficiencyOverride: z.number().int().positive().nullable(),
    baseMaxHp: z.number().int().positive(),
    defenses: DefenseSchema,
    speed: SpeedSchema,
    senses: z.array(SenseSchema),
    languages: z.array(z.string().min(1)),
    saveProficiencies: z.array(AbilityKeySchema),
    skillProficiencies: z.array(SkillProficiencySchema),
    armorProficiencies: z.array(z.string().min(1)),
    weaponProficiencies: z.array(z.string().min(1)),
    equipment: z.array(EquipmentEntrySchema),
    actions: z.array(z.unknown()).max(0).optional(),
    spellcasting: z.null().optional(),
  })
  .strict();
export type UnitDefinition = z.infer<typeof UnitDefinitionSchema>;

const CharacterOverrideFields = {
  size: SizeSchema.optional(),
  creatureType: z.string().min(1).optional(),
  tags: z.array(z.string().min(1)).optional(),
  abilities: AbilitiesSchema.optional(),
  challenge: ChallengeSchema.nullable().optional(),
  proficiencyOverride: z.number().int().positive().nullable().optional(),
  baseMaxHp: z.number().int().positive().optional(),
  defenses: DefenseSchema.optional(),
  speed: SpeedSchema.optional(),
  senses: z.array(SenseSchema).optional(),
  languages: z.array(z.string().min(1)).optional(),
  saveProficiencies: z.array(AbilityKeySchema).optional(),
  skillProficiencies: z.array(SkillProficiencySchema).optional(),
  armorProficiencies: z.array(z.string().min(1)).optional(),
  weaponProficiencies: z.array(z.string().min(1)).optional(),
  equipment: z.array(EquipmentEntrySchema).optional(),
  actions: z.array(z.unknown()).max(0).optional(),
  spellcasting: CharacterSpellcastingSchema.nullable().optional(),
};

export const CharacterDefinitionSchema = z
  .object({
    kind: z.literal('character'),
    ...ActorBaseFields,
    id: z.string().min(1),
    unitId: z.string().min(1),
    speciesId: z.string().min(1),
    backgroundId: z.string().min(1),
    classes: z.array(ClassLevelSchema).min(1),
    feats: z.array(z.string().min(1)),
    expertise: z.array(z.string().min(1)),
    ...CharacterOverrideFields,
    backpack: BackpackContentSchema.nullable().optional(),
    resources: z.array(z.unknown()).optional(),
  })
  .strict();
export type CharacterDefinition = z.infer<typeof CharacterDefinitionSchema>;
