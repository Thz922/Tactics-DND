import { z } from 'zod';

/**
 * 运行时状态与命令的 zod schema。
 * 类型一律由 schema 推导，避免"类型与校验两份定义"漂移。
 *
 * 生物属性分层（2026-12-12 定稿）：
 *   GameObjectCore → EntityCore → CharacterCore
 *                  └→ WorldObjectCore（本版只预留类型）
 *
 * 权威状态只存「构成」；AC/攻击/豁免等由 engine/core/derive 派生，
 * 通过 DerivedSheet 投影给显示层，不进入 GameState 的哈希。
 */

export const RulesetSchema = z.enum(['2014', '2024']);
export type Ruleset = z.infer<typeof RulesetSchema>;

export const RngStateSchema = z.object({
  seed: z.number().int(),
  counter: z.number().int().nonnegative(),
});

export const PositionSchema = z.object({
  x: z.number().int().nonnegative(),
  y: z.number().int().nonnegative(),
});
export type Position = z.infer<typeof PositionSchema>;

export const AbilityKeySchema = z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']);
export type AbilityKey = z.infer<typeof AbilityKeySchema>;

export const AbilitiesSchema = z.object({
  str: z.number().int(),
  dex: z.number().int(),
  con: z.number().int(),
  int: z.number().int(),
  wis: z.number().int(),
  cha: z.number().int(),
});
export type Abilities = z.infer<typeof AbilitiesSchema>;

export const ActionEconomySchema = z.object({
  action: z.boolean(),
  bonusAction: z.boolean(),
  reaction: z.boolean(),
  movementFt: z.number().int().nonnegative(),
});
export type ActionEconomy = z.infer<typeof ActionEconomySchema>;

export const DiceSchema = z.object({
  count: z.number().int().positive(),
  faces: z.number().int().positive(),
});
export type Dice = z.infer<typeof DiceSchema>;

export const SpeedModeSchema = z.enum(['walk', 'fly', 'swim', 'climb', 'burrow']);
export type SpeedMode = z.infer<typeof SpeedModeSchema>;

export const SpeedSchema = z.object({
  walk: z.number().int().nonnegative(),
  fly: z.number().int().nonnegative(),
  swim: z.number().int().nonnegative(),
  climb: z.number().int().nonnegative(),
  burrow: z.number().int().nonnegative(),
  hover: z.boolean(),
});
export type Speed = z.infer<typeof SpeedSchema>;

export const SizeSchema = z.enum(['tiny', 'small', 'medium', 'large', 'huge', 'gargantuan']);
export type Size = z.infer<typeof SizeSchema>;

export const StatusSchema = z.enum(['active', 'dead', 'destroyed', 'inert']);
export type Status = z.infer<typeof StatusSchema>;

export const ControlSchema = z.object({
  seatId: z.string().nullable(),
  controller: z.enum(['player', 'ai', 'none']),
});
export type Control = z.infer<typeof ControlSchema>;

export const SenseSchema = z.object({
  kind: z.enum(['darkvision', 'blindsight', 'tremorsense', 'truesight']),
  rangeFt: z.number().int().positive(),
});
export type Sense = z.infer<typeof SenseSchema>;

export const DefenseSchema = z.object({
  naturalAc: z.number().int().positive().nullable(),
  resistances: z.array(z.string()),
  immunities: z.array(z.string()),
  vulnerabilities: z.array(z.string()),
  damageThreshold: z.number().int().nonnegative().nullable(),
});
export type Defense = z.infer<typeof DefenseSchema>;

export const ModifierSchema = z.object({
  id: z.string().min(1),
  target: z.enum([
    'ac',
    'attack',
    'damage',
    'save',
    'check',
    'speed',
    'maxHp',
    'initiative',
    'spellSaveDc',
  ]),
  value: z.number().int(),
  op: z.enum(['add', 'set', 'min', 'max', 'multiply']),
  bonusType: z.enum([
    'untyped',
    'armor',
    'shield',
    'natural',
    'deflection',
    'circumstance',
    'morale',
  ]),
  appliesTo: z.string().nullable(),
});
export type Modifier = z.infer<typeof ModifierSchema>;

export const EffectInstanceSchema = z.object({
  id: z.string().min(1),
  effectId: z.string().min(1),
  sourceId: z.string().nullable(),
  modifiers: z.array(ModifierSchema),
});
export type EffectInstance = z.infer<typeof EffectInstanceSchema>;

export const ConditionInstanceSchema = z.object({
  id: z.string().min(1),
  conditionId: z.string().min(1),
  sourceId: z.string().nullable(),
  modifiers: z.array(ModifierSchema),
});
export type ConditionInstance = z.infer<typeof ConditionInstanceSchema>;

export const ArmorProfileSchema = z.object({
  baseAc: z.number().int().positive(),
  dexCap: z.number().int().nonnegative().nullable(),
  category: z.enum(['light', 'medium', 'heavy']),
});
export type ArmorProfile = z.infer<typeof ArmorProfileSchema>;

export const ShieldProfileSchema = z.object({
  bonus: z.number().int().positive(),
});
export type ShieldProfile = z.infer<typeof ShieldProfileSchema>;

export const WeaponProfileSchema = z.object({
  ability: AbilityKeySchema,
  proficient: z.boolean(),
  magicBonus: z.number().int(),
  damageDice: DiceSchema,
  extraDamageBonus: z.number().int(),
  rangeFt: z.number().int().positive(),
  kind: z.enum(['melee', 'ranged']),
});
export type WeaponProfile = z.infer<typeof WeaponProfileSchema>;

export const EquipmentSlotSchema = z.enum([
  'armor',
  'shield',
  'mainHand',
  'offHand',
  'ring1',
  'ring2',
  'amulet',
  'other',
]);
export type EquipmentSlot = z.infer<typeof EquipmentSlotSchema>;

export const EquippedItemSchema = z.object({
  slot: EquipmentSlotSchema,
  itemId: z.string().min(1),
  name: z.string().min(1),
  armor: ArmorProfileSchema.nullable(),
  shield: ShieldProfileSchema.nullable(),
  weapon: WeaponProfileSchema.nullable(),
  modifiers: z.array(ModifierSchema),
});
export type EquippedItem = z.infer<typeof EquippedItemSchema>;

export const ActionRefSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  kind: z.enum(['weapon', 'action', 'spell']),
  attack: WeaponProfileSchema.nullable(),
  uses: z
    .object({
      max: z.number().int().positive(),
      remaining: z.number().int().nonnegative(),
    })
    .nullable(),
});
export type ActionRef = z.infer<typeof ActionRefSchema>;

export const SkillProficiencySchema = z.object({
  skill: z.string().min(1),
  proficient: z.boolean(),
  expertise: z.boolean(),
});
export type SkillProficiency = z.infer<typeof SkillProficiencySchema>;

export const ResourceInstanceSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  max: z.number().int().positive(),
  used: z.number().int().nonnegative(),
  recharge: z.enum(['short', 'long', 'turn']),
});
export type ResourceInstance = z.infer<typeof ResourceInstanceSchema>;

export const InnateSpellcastingSchema = z.object({
  ability: AbilityKeySchema,
  spells: z.array(z.string()),
  uses: z.array(
    z.object({
      spellId: z.string().min(1),
      max: z.number().int().positive(),
      remaining: z.number().int().nonnegative(),
    }),
  ),
});
export type InnateSpellcasting = z.infer<typeof InnateSpellcastingSchema>;

export const ClassSpellcastingSchema = z.object({
  sources: z.array(
    z.object({
      classId: z.string().min(1),
      ability: AbilityKeySchema,
      known: z.array(z.string()),
      prepared: z.array(z.string()),
      slots: z.record(
        z.string(),
        z.object({
          max: z.number().int().nonnegative(),
          used: z.number().int().nonnegative(),
        }),
      ),
    }),
  ),
});
export type ClassSpellcasting = z.infer<typeof ClassSpellcastingSchema>;

export const ClassLevelSchema = z.object({
  classId: z.string().min(1),
  subclassId: z.string().min(1).nullable(),
  level: z.number().int().positive(),
});
export type ClassLevel = z.infer<typeof ClassLevelSchema>;

/** 所有运行时世界实例共有的身份、控制权与可破坏字段。 */
export const GameObjectCoreSchema = z.object({
  tier: z.enum(['entity', 'character', 'worldObject']),
  id: z.string().min(1),
  contentId: z.string().min(1),
  contentVersion: z.number().int().positive(),
  name: z.string().min(1),
  faction: z.string().min(1),
  control: ControlSchema,
  position: PositionSchema,
  size: SizeSchema,
  status: StatusSchema,
  hp: z.number().int().nonnegative(),
  baseMaxHp: z.number().int().positive(),
  tempHp: z.number().int().nonnegative(),
  defenses: DefenseSchema,
  effects: z.array(EffectInstanceSchema),
  tags: z.array(z.string()),
});
export type GameObjectCore = z.infer<typeof GameObjectCoreSchema>;

/** 生物：怪物、NPC、召唤物、可被控制的任何生物。 */
export const EntityCoreSchema = GameObjectCoreSchema.extend({
  tier: z.literal('entity'),
  creatureType: z.string().min(1),
  abilities: AbilitiesSchema,
  challenge: z
    .object({
      rating: z.number().nonnegative(),
      xp: z.number().int().nonnegative(),
    })
    .nullable(),
  proficiencyOverride: z.number().int().positive().nullable(),
  speed: SpeedSchema,
  senses: z.array(SenseSchema),
  languages: z.array(z.string()),
  saveProficiencies: z.array(AbilityKeySchema),
  skillProficiencies: z.array(SkillProficiencySchema),
  armorProficiencies: z.array(z.string()),
  weaponProficiencies: z.array(z.string()),
  equipment: z.array(EquippedItemSchema),
  actions: z.array(ActionRefSchema),
  spellcasting: InnateSpellcastingSchema.nullable(),
  conditions: z.array(ConditionInstanceSchema),
  economy: ActionEconomySchema,
});
export type EntityCore = z.infer<typeof EntityCoreSchema>;

/** 玩家角色表：在生物基础上叠加职业、专长、装备槽、法术与资源。 */
export const CharacterCoreSchema = EntityCoreSchema.extend({
  tier: z.literal('character'),
  speciesId: z.string().min(1),
  backgroundId: z.string().min(1),
  classes: z.array(ClassLevelSchema).min(1),
  feats: z.array(z.string()),
  expertise: z.array(z.string()),
  equipmentSlots: z.record(z.string(), z.string().nullable()),
  resources: z.array(ResourceInstanceSchema),
  xp: z.number().int().nonnegative(),
  spellcasting: ClassSpellcastingSchema.nullable(),
});
export type CharacterCore = z.infer<typeof CharacterCoreSchema>;

/** 5E 物件：本版只预留类型与 schema，不实例化。 */
export const WorldObjectCoreSchema = GameObjectCoreSchema.extend({
  tier: z.literal('worldObject'),
  objectType: z.enum(['door', 'chest', 'wall', 'trap', 'vehicle', 'other']),
  material: z.string().min(1),
  itemId: z.string().nullable(),
  objectState: z.object({
    open: z.boolean().nullable(),
    locked: z.boolean().nullable(),
  }),
});
export type WorldObjectCore = z.infer<typeof WorldObjectCoreSchema>;

export const UnitStateSchema = z.discriminatedUnion('tier', [
  EntityCoreSchema,
  CharacterCoreSchema,
  WorldObjectCoreSchema,
]);
export type UnitState = z.infer<typeof UnitStateSchema>;
export type CreatureState = EntityCore | CharacterCore;

export function isCreature(unit: UnitState): unit is CreatureState {
  return unit.tier === 'entity' || unit.tier === 'character';
}

export function isWorldObject(unit: UnitState): unit is WorldObjectCore {
  return unit.tier === 'worldObject';
}

/** 派生值 + 加成明细；随存档/协议下发给显示层，不进入权威状态哈希。 */
export const DerivedBreakdownEntrySchema = z.object({
  sourceId: z.string(),
  label: z.string(),
  op: z.enum(['base', 'add', 'set', 'min', 'max', 'multiply']),
  value: z.number().int(),
  bonusType: z.string().optional(),
});
export type DerivedBreakdownEntry = z.infer<typeof DerivedBreakdownEntrySchema>;

export const DerivedValueSchema = z.object({
  final: z.number().int(),
  breakdown: z.array(DerivedBreakdownEntrySchema),
});
export type DerivedValue = z.infer<typeof DerivedValueSchema>;

export const DerivedSheetSchema = z.object({
  unitId: z.string().min(1),
  ac: DerivedValueSchema,
  maxHp: DerivedValueSchema,
  initiative: DerivedValueSchema,
  proficiencyBonus: DerivedValueSchema,
  speed: z.record(z.string(), DerivedValueSchema),
  attacks: z.record(z.string(), DerivedValueSchema),
  saves: z.record(z.string(), DerivedValueSchema),
  skills: z.record(z.string(), DerivedValueSchema),
  spellSaveDC: DerivedValueSchema.nullable(),
});
export type DerivedSheet = z.infer<typeof DerivedSheetSchema>;

/** 借机攻击：移动落地前等待反应者决定。 */
export const OpportunityPendingSchema = z.object({
  kind: z.literal('OpportunityAttacks'),
  moverId: z.string().min(1),
  destination: PositionSchema,
  path: z.array(PositionSchema),
  costFt: z.number().int().nonnegative(),
  queue: z.array(z.string()),
  index: z.number().int().nonnegative(),
});
export type OpportunityPending = z.infer<typeof OpportunityPendingSchema>;

export const PendingResolutionSchema = z.discriminatedUnion('kind', [
  OpportunityPendingSchema,
]);
export type PendingResolution = z.infer<typeof PendingResolutionSchema>;

export const GameStateSchema = z.object({
  schemaVersion: z.literal(3),
  ruleset: RulesetSchema,
  seed: z.number().int(),
  rng: RngStateSchema,
  effectSeq: z.number().int().nonnegative(),
  round: z.number().int().positive(),
  order: z.array(z.string()),
  activeIndex: z.number().int().nonnegative(),
  units: z.array(UnitStateSchema),
  pending: PendingResolutionSchema.nullable(),
});
export type GameState = z.infer<typeof GameStateSchema>;

export const PromptOptionSchema = z.enum(['accept', 'decline']);
export type PromptOption = z.infer<typeof PromptOptionSchema>;

export const PromptSchema = z.object({
  id: z.string().min(1),
  kind: z.literal('OpportunityAttack'),
  seat: z.string().min(1),
  reactorId: z.string().min(1),
  targetId: z.string().min(1),
  options: z.array(PromptOptionSchema),
});
export type Prompt = z.infer<typeof PromptSchema>;

/** 引擎计算的合法动作投影；UI 不得自行推导规则。 */
export const LegalActionsSchema = z.object({
  actorId: z.string().nullable(),
  moveCells: z.array(PositionSchema),
  attackTargets: z.array(z.string()),
  canEndTurn: z.boolean(),
});
export type LegalActions = z.infer<typeof LegalActionsSchema>;

export const MoveCommandSchema = z.object({
  kind: z.literal('Move'),
  unitId: z.string().min(1),
  to: PositionSchema,
});

export const AttackCommandSchema = z.object({
  kind: z.literal('Attack'),
  unitId: z.string().min(1),
  targetId: z.string().min(1),
});

export const EndTurnCommandSchema = z.object({
  kind: z.literal('EndTurn'),
  unitId: z.string().min(1),
});

export const CommandSchema = z.discriminatedUnion('kind', [
  MoveCommandSchema,
  AttackCommandSchema,
  EndTurnCommandSchema,
]);
export type Command = z.infer<typeof CommandSchema>;

export const TurnStartedEventSchema = z.object({
  kind: z.literal('TurnStarted'),
  unitId: z.string(),
  round: z.number().int().positive(),
});

export const MovedEventSchema = z.object({
  kind: z.literal('Moved'),
  unitId: z.string(),
  path: z.array(PositionSchema),
  costFt: z.number().int().nonnegative(),
});

export const AttackRolledEventSchema = z.object({
  kind: z.literal('AttackRolled'),
  attackerId: z.string(),
  targetId: z.string(),
  d20: z.number().int().min(1).max(20),
  total: z.number().int(),
  ac: z.number().int(),
  hit: z.boolean(),
  critical: z.boolean(),
});

export const DamageDealtEventSchema = z.object({
  kind: z.literal('DamageDealt'),
  targetId: z.string(),
  amount: z.number().int().nonnegative(),
  hpAfter: z.number().int().nonnegative(),
});

export const UnitDiedEventSchema = z.object({
  kind: z.literal('UnitDied'),
  unitId: z.string(),
});

export const TurnEndedEventSchema = z.object({
  kind: z.literal('TurnEnded'),
  unitId: z.string(),
});

export const RoundStartedEventSchema = z.object({
  kind: z.literal('RoundStarted'),
  round: z.number().int().positive(),
});

export const GameEventSchema = z.discriminatedUnion('kind', [
  TurnStartedEventSchema,
  MovedEventSchema,
  AttackRolledEventSchema,
  DamageDealtEventSchema,
  UnitDiedEventSchema,
  TurnEndedEventSchema,
  RoundStartedEventSchema,
]);
export type GameEvent = z.infer<typeof GameEventSchema>;
