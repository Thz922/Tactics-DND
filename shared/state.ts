import { z } from 'zod';

import { AimOptionSchema, AimParametersSchema, AimResultSchema } from './aim.ts';
import { AreaSnapshotSchema, CellSchema } from './area.ts';
import { RuntimeDurationSchema } from './duration.ts';
import { FogMemorySchema } from './fog.ts';
import { ModifierSchema, type Modifier } from './modifier.ts';
import { AimPointSchema } from './point.ts';
import { MapStateSchema } from './map.ts';
import { ProbeRuntimeSchema } from './probe.ts';

export { ModifierSchema };
export type { Modifier };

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

export const PositionSchema = CellSchema;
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
  /** 2024：本回合是否已消耗过法术位（每回合至多一个）。 */
  spellSlotUsed: z.boolean(),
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

export const ChallengeSchema = z.object({
  rating: z.number().nonnegative(),
  xp: z.number().int().nonnegative(),
});
export type Challenge = z.infer<typeof ChallengeSchema>;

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
  level: z.number().int().min(1).max(16).default(1),
  modifiers: z.array(ModifierSchema),
  duration: RuntimeDurationSchema.default({ kind: 'permanent', remaining: null }),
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
  /** 武器伤害类别（内容 `item.weapon.damage.type`，如 slashing/piercing）。 */
  damageType: z.string().min(1),
  extraDamageBonus: z.number().int(),
  rangeFt: z.number().int().positive(),
  kind: z.enum(['melee', 'ranged']),
  /** 攻击轨迹方式；缺省回退 kind（旧状态/测试兼容）。投掷动作由 weapon.thrown 派生为 thrown。 */
  method: z.enum(['melee', 'ranged', 'thrown']).optional(),
  /** 可选攻击轨迹参数（弧高/寻路形状）。 */
  parameters: AimParametersSchema.optional(),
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
  /** 装备占用的手数（0..2），供 VSM 空闲手检测与显示。 */
  hands: z.number().int().min(0).max(2),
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

/** 单个环位等级的持久状态；`remaining = max - used` 为派生值。 */
export const SpellSlotLevelSchema = z.object({
  level: z.number().int().min(1).max(9),
  max: z.number().int().positive(),
  used: z.number().int().nonnegative(),
});
export type SpellSlotLevel = z.infer<typeof SpellSlotLevelSchema>;

export const SpellSlotPoolSchema = z.object({
  id: z.string().min(1),
  classId: z.string().min(1).nullable(),
  recharge: z.enum(['shortRest', 'longRest', 'dawn', 'never']),
  levels: z.array(SpellSlotLevelSchema),
});
export type SpellSlotPool = z.infer<typeof SpellSlotPoolSchema>;

export const SpellcastingSourceSchema = z.object({
  classId: z.string().min(1),
  ability: AbilityKeySchema,
  known: z.array(z.string()),
  prepared: z.array(z.string()),
});
export type SpellcastingSource = z.infer<typeof SpellcastingSourceSchema>;

export const ClassSpellcastingSchema = z.object({
  sources: z.array(SpellcastingSourceSchema),
  slots: z.array(SpellSlotPoolSchema),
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
  objectType: z.enum(['door', 'chest', 'lever', 'wall', 'trap', 'vehicle', 'other']),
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

export const DerivedEquipmentEffectSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    description: z.string().nullable(),
  })
  .strict();
export type DerivedEquipmentEffect = z.infer<typeof DerivedEquipmentEffectSchema>;

export const DerivedWeaponDamageSchema = z
  .object({
    dice: DiceSchema,
    bonus: z.number().int(),
    type: z.string().nullable(),
  })
  .strict();
export type DerivedWeaponDamage = z.infer<typeof DerivedWeaponDamageSchema>;

/** 武器/攻击动作的只读展示投影；供右栏武器分区与“选择武器”卡片共用。 */
export const DerivedWeaponSchema = z
  .object({
    actionId: z.string().min(1),
    name: z.string().min(1),
    itemId: z.string().min(1).nullable(),
    kind: z.enum(['melee', 'ranged']),
    method: z.enum(['melee', 'ranged', 'thrown']).optional(),
    parameters: AimParametersSchema.optional(),
    attackBonus: DerivedValueSchema,
    damage: DerivedWeaponDamageSchema,
    rangeFt: z.number().int().positive(),
    longRangeFt: z.number().int().positive().nullable(),
    properties: z.array(z.string()),
    mastery: z.string().nullable(),
    effects: z.array(DerivedEquipmentEffectSchema),
  })
  .strict();
export type DerivedWeapon = z.infer<typeof DerivedWeaponSchema>;

export const DerivedBackpackEntrySchema = z
  .object({
    itemId: z.string().min(1),
    name: z.string().min(1),
    description: z.string().nullable(),
    quantity: z.number().int().positive(),
    depth: z.number().int().nonnegative(),
  })
  .strict();
export type DerivedBackpackEntry = z.infer<typeof DerivedBackpackEntrySchema>;

export const DerivedEquipmentSchema = z
  .object({
    slot: EquipmentSlotSchema,
    itemId: z.string().min(1),
    name: z.string().min(1),
    description: z.string().nullable(),
    category: z.string().nullable(),
    rarity: z.string().nullable(),
    hands: z.number().int().min(0).max(2),
    effects: z.array(DerivedEquipmentEffectSchema),
    modifiers: z.array(ModifierSchema),
  })
  .strict();
export type DerivedEquipment = z.infer<typeof DerivedEquipmentSchema>;

export const DerivedConditionSchema = z
  .object({
    instanceId: z.string().min(1),
    conditionId: z.string().min(1),
    name: z.string().min(1),
    level: z.number().int().min(1).max(16),
    maxLevel: z.number().int().min(1).max(16),
    levelName: z.string().nullable(),
    description: z.string().nullable(),
    modifiers: z.array(ModifierSchema),
    duration: RuntimeDurationSchema,
    color: z.string().nullable(),
    icon: z.string().nullable(),
  })
  .strict();
export type DerivedCondition = z.infer<typeof DerivedConditionSchema>;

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
  abilityMods: z.record(z.string(), DerivedValueSchema),
  equipment: z.array(DerivedEquipmentSchema),
  weapons: z.array(DerivedWeaponSchema),
  backpack: z.array(DerivedBackpackEntrySchema),
  conditions: z.array(DerivedConditionSchema).default([]),
});
export type DerivedSheet = z.infer<typeof DerivedSheetSchema>;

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

export const BattlePhaseSchema = z.enum(['initiative', 'turn', 'ended']);
export type BattlePhase = z.infer<typeof BattlePhaseSchema>;

export const BattleOutcomeSchema = z.enum(['victory', 'defeat', 'retreat']);
export type BattleOutcome = z.infer<typeof BattleOutcomeSchema>;

/**
 * 通用挂起帧：Prompt 由规则集给出，resume 是规则集恢复结算所需的数据。
 * 形状由通用战斗循环定义；具体 resume 字段属于对应规则集。
 */
export const PendingFrameSchema = z.object({
  id: z.string().min(1),
  kind: z.string().min(1),
  prompt: PromptSchema,
  resume: z.record(z.string(), z.unknown()),
});
export type PendingFrame = z.infer<typeof PendingFrameSchema>;

export const GameStateSchema = z.object({
  schemaVersion: z.literal(12),
  ruleset: RulesetSchema,
  seed: z.number().int(),
  rng: RngStateSchema,
  effectSeq: z.number().int().nonnegative(),
  conditionSeq: z.number().int().nonnegative().default(0),
  areaSeq: z.number().int().nonnegative().default(0),
  phase: BattlePhaseSchema,
  outcome: BattleOutcomeSchema.nullable(),
  round: z.number().int().positive(),
  order: z.array(z.string()),
  activeIndex: z.number().int().nonnegative(),
  promptSeq: z.number().int().nonnegative(),
  probeSeq: z.number().int().nonnegative(),
  probes: z.array(ProbeRuntimeSchema),
  map: MapStateSchema,
  units: z.array(UnitStateSchema),
  pending: z.array(PendingFrameSchema),
  /** 共享队伍迷雾记忆；视图投影由规则集 FogView 提供。 */
  fog: FogMemorySchema,
});
export type GameState = z.infer<typeof GameStateSchema>;

export const SpellOptionTargetingSchema = z.object({
  kind: z.enum(['self', 'unit', 'units', 'area']),
  maxTargets: z.number().int().positive().nullable(),
  rangeFt: z.number().int().nonnegative().nullable(),
});
export type SpellOptionTargeting = z.infer<typeof SpellOptionTargetingSchema>;

export const SpellOptionComponentsSchema = z
  .object({
    verbal: z.boolean(),
    somatic: z.boolean(),
    materialText: z.string().nullable(),
    materialCostGp: z.number().int().nonnegative().nullable(),
  })
  .strict();

export const SpellOptionDurationSchema = z
  .object({
    kind: z.enum(['instant', 'timed', 'untilDispelled', 'untilRest', 'permanent']),
    amount: z.number().int().positive().nullable(),
    unit: z.enum(['round', 'turn', 'minute', 'hour', 'day']).nullable(),
  })
  .strict();

export const SpellOptionAreaSchema = z
  .object({
    shape: z.enum(['point', 'sphere', 'cube', 'cone', 'line', 'cylinder', 'emanation']),
    radiusFt: z.number().int().positive().nullable(),
    sizeFt: z.number().int().positive().nullable(),
    lengthFt: z.number().int().positive().nullable(),
    widthFt: z.number().int().positive().nullable().optional(),
    heightFt: z.number().int().positive().nullable().optional(),
    affects: z.enum(['all', 'allies', 'enemies']),
    originKind: z.enum(['self', 'unit', 'cell', 'selected']),
    direction: z.enum(['N', 'E', 'S', 'W']).nullable(),
    directionMode: z.enum(['fixed', 'aimed']).nullable(),
    axisDeg: z.number().int().min(0).max(359).nullable(),
    axisMode: z.enum(['fixed', 'aimed', 'towardTarget']).nullable(),
    elevationDeg: z.number().int().min(-89).max(89).nullable(),
    spreadDeg: z.number().int().min(1).max(180).nullable(),
    includeOrigin: z.boolean(),
    metric: z.enum(['euclidean', 'chebyshev']).nullable(),
  })
  .strict();

export const SpellOptionResolutionSchema = z
  .object({
    kind: z.enum(['attack', 'save']),
    ability: AbilityKeySchema.nullable(),
    onSuccess: z.enum(['none', 'half']).nullable(),
  })
  .strict();

/** 单个法术选项附带的环位/升环选择项。 */
export const SpellSlotOptionSchema = z
  .object({
    poolId: z.string().min(1).nullable(),
    slotLevel: z.number().int().min(0).max(9),
    upcast: z.number().int().min(0).max(9),
    remaining: z.number().int().min(0),
    available: z.boolean(),
    disabledReason: z.string().nullable(),
  })
  .strict();
export type SpellSlotOption = z.infer<typeof SpellSlotOptionSchema>;

/** 一条可发送的施法选项（单个法术 × 施法来源，升环/环位选择在 slotOptions 中）。 */
export const SpellOptionSchema = z.object({
  spellId: z.string().min(1),
  name: z.string().min(1),
  description: z.string().nullable(),
  school: z.enum([
    'abjuration',
    'conjuration',
    'divination',
    'enchantment',
    'evocation',
    'illusion',
    'necromancy',
    'transmutation',
  ]),
  baseLevel: z.number().int().min(0).max(9),
  castingTime: z.enum(['action', 'bonusAction', 'reaction']),
  sourceId: z.string().min(1).nullable(),
  available: z.boolean(),
  disabledReason: z.string().nullable(),
  components: SpellOptionComponentsSchema,
  duration: SpellOptionDurationSchema,
  concentration: z.boolean(),
  ritual: z.boolean(),
  targeting: SpellOptionTargetingSchema,
  area: SpellOptionAreaSchema.nullable(),
  resolution: SpellOptionResolutionSchema.nullable(),
  effectKind: z.enum(['harm', 'heal', 'other']),
  slotOptions: z.array(SpellSlotOptionSchema).min(1),
  rangeCells: z.array(PositionSchema),
  targets: z.array(z.string()),
  areaOrigins: z.array(PositionSchema),
  areaCandidates: z.array(z.string()),
  /** 每个理想请求点的解析结果（unit/units：rangeCells；area：areaOrigins；self：空）。 */
  aims: z.array(AimOptionSchema),
});
export type SpellOption = z.infer<typeof SpellOptionSchema>;

export const AttackOptionSchema = DerivedWeaponSchema.extend({
  available: z.boolean(),
  disabledReason: z.string().nullable(),
  rangeCells: z.array(PositionSchema),
  targets: z.array(z.string()),
  aims: z.array(AimOptionSchema),
}).strict();
export type AttackOption = z.infer<typeof AttackOptionSchema>;

/** 引擎计算的合法动作投影；UI 不得自行推导规则。 */
export const LegalActionsSchema = z.object({
  actorId: z.string().nullable(),
  moveCells: z.array(PositionSchema),
  attackTargets: z.array(z.string()),
  attackOptions: z.array(AttackOptionSchema),
  spellOptions: z.array(SpellOptionSchema),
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
  /** 理想范围内任意连续请求落点（x/y 格坐标可小数，z 为连续层号）。 */
  target: AimPointSchema,
  /** 选择使用的攻击动作/武器；缺省回退到默认武器动作。 */
  actionId: z.string().min(1).optional(),
});

export const EndTurnCommandSchema = z.object({
  kind: z.literal('EndTurn'),
  unitId: z.string().min(1),
});

export const CastSpellAreaAimSchema = z.object({
  origin: AimPointSchema.optional(),
  direction: z.enum(['N', 'E', 'S', 'W']).optional(),
  axisDeg: z.number().int().min(0).max(359).optional(),
  elevationDeg: z.number().int().min(-89).max(89).optional(),
});
export type CastSpellAreaAim = z.infer<typeof CastSpellAreaAimSchema>;

export const CastSpellCommandSchema = z.object({
  kind: z.literal('CastSpell'),
  unitId: z.string().min(1),
  spellId: z.string().min(1),
  slotLevel: z.number().int().min(0).max(9).optional(),
  slotPoolId: z.string().min(1).optional(),
  sourceId: z.string().min(1).optional(),
  /** unit/units 法术的请求目标点（unit 恰 1 个；units 1..maxTargets）。 */
  aims: z.array(AimPointSchema).min(1).max(16).optional(),
  /** area 法术的请求落点/方向/朝向；origin 为请求 POI。 */
  areaAim: CastSpellAreaAimSchema.optional(),
});
export type CastSpellCommand = z.infer<typeof CastSpellCommandSchema>;

export const CommandSchema = z.discriminatedUnion('kind', [
  MoveCommandSchema,
  AttackCommandSchema,
  EndTurnCommandSchema,
  CastSpellCommandSchema,
]);
export type Command = z.infer<typeof CommandSchema>;

export const TurnStartedEventSchema = z.object({
  kind: z.literal('TurnStarted'),
  unitId: z.string(),
  round: z.number().int().positive(),
});

export const MovedPortalTraversalSchema = z
  .object({
    portalId: z.string().min(1),
    from: PositionSchema,
    to: PositionSchema,
  })
  .strict();
export type MovedPortalTraversal = z.infer<typeof MovedPortalTraversalSchema>;

export const MovedEventSchema = z.object({
  kind: z.literal('Moved'),
  unitId: z.string(),
  from: PositionSchema,
  path: z.array(PositionSchema),
  costFt: z.number().int().nonnegative(),
  /** 路径按地图 tileFt 计算的实际移动距离（不受困难地形 costFt 加倍影响）。 */
  distanceFt: z.number().int().nonnegative(),
  portals: z.array(MovedPortalTraversalSchema).optional(),
  /** 非自愿位移（推离/拉近等）：不消耗移动力、不触发借机攻击。 */
  forced: z.boolean().optional(),
});

export const AttackAimedEventSchema = z.object({
  kind: z.literal('AttackAimed'),
  attackerId: z.string().min(1),
  actionId: z.string().min(1),
  aim: AimResultSchema,
  targetId: z.string().min(1).nullable(),
  /** 迷雾事件投影：目标/实际落点被遮蔽，结果未知，UI 不提示命中或未命中。 */
  resultHidden: z.boolean().optional(),
});

/** 检定事件的加值构成；条目数值之和等于 `total - d20`，供骰点动画逐项展示。 */
export const RollBonusEntrySchema = z.object({
  sourceId: z.string(),
  label: z.string(),
  value: z.number().int(),
});
export type RollBonusEntry = z.infer<typeof RollBonusEntrySchema>;

export const AttackRolledEventSchema = z.object({
  kind: z.literal('AttackRolled'),
  attackerId: z.string(),
  targetId: z.string(),
  d20: z.number().int().min(1).max(20),
  total: z.number().int(),
  ac: z.number().int(),
  hit: z.boolean(),
  critical: z.boolean(),
  bonusBreakdown: z.array(RollBonusEntrySchema).optional(),
});

export const DamageDealtEventSchema = z.object({
  kind: z.literal('DamageDealt'),
  sourceId: z.string().min(1),
  targetId: z.string(),
  amount: z.number().int().nonnegative(),
  hpAfter: z.number().int().nonnegative(),
  critical: z.boolean(),
  damageType: z.string().min(1),
});

export const HealingDoneEventSchema = z.object({
  kind: z.literal('HealingDone'),
  sourceId: z.string().min(1),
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

export const EncounterStartedEventSchema = z.object({
  kind: z.literal('EncounterStarted'),
});

export const InitiativeRolledEventSchema = z.object({
  kind: z.literal('InitiativeRolled'),
  rolls: z.array(
    z.object({
      unitId: z.string(),
      d20: z.number().int().min(1).max(20),
      modifier: z.number().int(),
      total: z.number().int(),
    }),
  ),
});

export const RoundEndedEventSchema = z.object({
  kind: z.literal('RoundEnded'),
  round: z.number().int().positive(),
});

export const EncounterEndedEventSchema = z.object({
  kind: z.literal('EncounterEnded'),
  outcome: BattleOutcomeSchema,
});

export const ProbeSkippedEventSchema = z.object({
  kind: z.literal('ProbeSkipped'),
  probeId: z.string().nullable(),
  definitionId: z.string().nullable(),
  reason: z.string(),
});

export const EffectSkippedEventSchema = z.object({
  kind: z.literal('EffectSkipped'),
  effectId: z.string(),
  ownerId: z.string().nullable(),
  reason: z.string(),
});

export const EffectTriggeredEventSchema = z.object({
  kind: z.literal('EffectTriggered'),
  effectId: z.string().min(1),
  effectName: z.string().min(1),
  ownerId: z.string().min(1),
  sourceId: z.string().min(1).nullable(),
  targetId: z.string().min(1).nullable(),
});

export const SpellCastEventSchema = z.object({
  kind: z.literal('SpellCast'),
  casterId: z.string().min(1),
  spellId: z.string().min(1),
  spellName: z.string().min(1),
  baseLevel: z.number().int().min(0).max(9),
  slotLevel: z.number().int().min(0).max(9),
  slotPoolId: z.string().min(1).nullable(),
  sourceId: z.string().min(1).nullable(),
  targets: z.array(z.string()),
  aims: z.array(AimResultSchema),
  area: AreaSnapshotSchema.nullable(),
  /** 修正后的连续区域原点/覆盖格。 */
  areaOrigin: AimPointSchema.nullable(),
  areaCells: z.array(PositionSchema),
});

export const SpellAttackRolledEventSchema = z.object({
  kind: z.literal('SpellAttackRolled'),
  casterId: z.string().min(1),
  spellId: z.string().min(1),
  targetId: z.string().min(1),
  d20: z.number().int().min(1).max(20),
  total: z.number().int(),
  ac: z.number().int(),
  hit: z.boolean(),
  critical: z.boolean(),
  bonusBreakdown: z.array(RollBonusEntrySchema).optional(),
});

export const SavingThrowRolledEventSchema = z.object({
  kind: z.literal('SavingThrowRolled'),
  casterId: z.string().min(1),
  spellId: z.string().min(1),
  targetId: z.string().min(1),
  ability: AbilityKeySchema,
  d20: z.number().int().min(1).max(20),
  total: z.number().int(),
  dc: z.number().int(),
  success: z.boolean(),
  bonusBreakdown: z.array(RollBonusEntrySchema).optional(),
});

export const ConditionAppliedEventSchema = z.object({
  kind: z.literal('ConditionApplied'),
  unitId: z.string().min(1),
  instanceId: z.string().min(1),
  conditionId: z.string().min(1),
  conditionName: z.string().min(1),
  level: z.number().int().min(1).max(16),
  maxLevel: z.number().int().min(1).max(16),
  levelName: z.string().nullable(),
  sourceId: z.string().nullable(),
  duration: RuntimeDurationSchema,
});

export const ConditionLevelChangedEventSchema = z.object({
  kind: z.literal('ConditionLevelChanged'),
  unitId: z.string().min(1),
  instanceId: z.string().min(1),
  conditionId: z.string().min(1),
  conditionName: z.string().min(1),
  fromLevel: z.number().int().min(1).max(16),
  toLevel: z.number().int().min(1).max(16),
  maxLevel: z.number().int().min(1).max(16),
  levelName: z.string().nullable(),
  sourceId: z.string().nullable(),
});

export const ConditionRemovedEventSchema = z.object({
  kind: z.literal('ConditionRemoved'),
  unitId: z.string().min(1),
  instanceId: z.string().min(1),
  conditionId: z.string().min(1),
  conditionName: z.string().min(1),
  reason: z.enum(['removed', 'expired', 'replaced', 'level_zero']),
});

export const AreaEffectCreatedEventSchema = z.object({
  kind: z.literal('AreaEffectCreated'),
  instanceId: z.string().min(1),
  areaId: z.string().min(1),
  areaName: z.string().min(1),
  sourceId: z.string().nullable(),
  origin: AimPointSchema,
  cells: z.array(PositionSchema).max(4096),
  tags: z.array(z.string()),
  duration: RuntimeDurationSchema,
});

export const AreaEffectMovedEventSchema = z.object({
  kind: z.literal('AreaEffectMoved'),
  instanceId: z.string().min(1),
  areaId: z.string().min(1),
  areaName: z.string().min(1),
  origin: AimPointSchema,
  cells: z.array(PositionSchema).max(4096),
});

export const AreaEffectRemovedEventSchema = z.object({
  kind: z.literal('AreaEffectRemoved'),
  instanceId: z.string().min(1),
  areaId: z.string().min(1),
  areaName: z.string().min(1),
  reason: z.enum(['removed', 'expired', 'dispersed']),
  cells: z.array(PositionSchema).max(4096),
});

export const AreaOccupantEventSchema = z.object({
  areaInstanceId: z.string().min(1),
  areaId: z.string().min(1),
  areaName: z.string().min(1),
  unitId: z.string().min(1).nullable(),
  objectId: z.string().min(1).nullable(),
  material: z.string().min(1).nullable(),
  cell: PositionSchema,
  forced: z.boolean(),
  initial: z.boolean().optional(),
});

export const AreaEnteredEventSchema = AreaOccupantEventSchema.extend({
  kind: z.literal('AreaEntered'),
});

export const AreaLeftEventSchema = AreaOccupantEventSchema.extend({
  kind: z.literal('AreaLeft'),
});

export const AreaOverlappedEventSchema = z.object({
  kind: z.literal('AreaOverlapped'),
  areaInstanceId: z.string().min(1),
  areaId: z.string().min(1),
  areaName: z.string().min(1),
  otherAreaInstanceId: z.string().min(1),
  otherAreaId: z.string().min(1),
  otherAreaName: z.string().min(1),
});

export const ObjectDamagedEventSchema = z.object({
  kind: z.literal('ObjectDamaged'),
  objectId: z.string().min(1),
  sourceId: z.string().nullable(),
  amount: z.number().int().nonnegative(),
  hpAfter: z.number().int().nonnegative(),
  damageType: z.string().min(1),
});

export const ObjectDestroyedEventSchema = z.object({
  kind: z.literal('ObjectDestroyed'),
  objectId: z.string().min(1),
  sourceId: z.string().nullable(),
});

export const GameEventSchema = z.discriminatedUnion('kind', [
  EncounterStartedEventSchema,
  InitiativeRolledEventSchema,
  TurnStartedEventSchema,
  MovedEventSchema,
  AttackAimedEventSchema,
  AttackRolledEventSchema,
  DamageDealtEventSchema,
  HealingDoneEventSchema,
  UnitDiedEventSchema,
  TurnEndedEventSchema,
  RoundStartedEventSchema,
  RoundEndedEventSchema,
  EncounterEndedEventSchema,
  ProbeSkippedEventSchema,
  EffectSkippedEventSchema,
  EffectTriggeredEventSchema,
  SpellCastEventSchema,
  SpellAttackRolledEventSchema,
  SavingThrowRolledEventSchema,
  ConditionAppliedEventSchema,
  ConditionLevelChangedEventSchema,
  ConditionRemovedEventSchema,
  AreaEffectCreatedEventSchema,
  AreaEffectMovedEventSchema,
  AreaEffectRemovedEventSchema,
  AreaEnteredEventSchema,
  AreaLeftEventSchema,
  AreaOverlappedEventSchema,
  ObjectDamagedEventSchema,
  ObjectDestroyedEventSchema,
]);
export type GameEvent = z.infer<typeof GameEventSchema>;
