import { z } from 'zod';

/**
 * 放置物件（object content kind）与运行时地图物件实例。
 *
 * 与 item 区分：item 是背包/装备物品；object 是地图上的门、宝箱、杠杆等，
 * 由地图 placement 引用并在运行时实例化为 MapObjectState。
 */

export const ObjectTypeSchema = z.enum([
  'door',
  'chest',
  'lever',
  'wall',
  'trap',
  'vehicle',
  'other',
]);
export type ObjectType = z.infer<typeof ObjectTypeSchema>;

export const ObjectSizeSchema = z.enum([
  'tiny',
  'small',
  'medium',
  'large',
  'huge',
  'gargantuan',
]);
export type ObjectSize = z.infer<typeof ObjectSizeSchema>;

export const MapEdgeSchema = z.enum(['N', 'E', 'S', 'W']);
export type MapEdge = z.infer<typeof MapEdgeSchema>;

export const ObjectInitialStateSchema = z
  .object({
    open: z.boolean().nullable(),
    locked: z.boolean().nullable(),
  })
  .strict();
export type ObjectInitialState = z.infer<typeof ObjectInitialStateSchema>;

export const ObjectDefensesSchema = z
  .object({
    naturalAc: z.number().int().positive().nullable(),
    baseMaxHp: z.number().int().positive(),
    immunities: z.array(z.string().min(1)),
    damageThreshold: z.number().int().nonnegative().nullable(),
  })
  .strict();
export type ObjectDefenses = z.infer<typeof ObjectDefensesSchema>;

/** 内容背包中的初始条目；itemId 由 loader 对照 pack 内 item 校验。 */
export interface BackpackEntryContent {
  itemId: string;
  quantity: number;
  container?: BackpackContent | null;
}

export interface BackpackContent {
  capacity: {
    slots: number | null;
    maxWeightLb: number | null;
  };
  entries: BackpackEntryContent[];
}

export const BackpackContentSchema: z.ZodType<BackpackContent> = z.lazy(() =>
  z
    .object({
      capacity: z
        .object({
          slots: z.number().int().positive().nullable(),
          maxWeightLb: z.number().positive().nullable(),
        })
        .strict(),
      entries: z.array(
        z
          .object({
            itemId: z.string().min(1),
            quantity: z.number().int().positive(),
            container: BackpackContentSchema.nullable().optional(),
          })
          .strict(),
      ),
    })
    .strict(),
);

export const ObjectInteractionSchema = z
  .object({
    trigger: z.enum(['onOpen', 'onUse', 'onDestroyed']),
    effectId: z.string().min(1),
  })
  .strict();
export type ObjectInteraction = z.infer<typeof ObjectInteractionSchema>;

export const ObjectDefinitionSchema = z
  .object({
    kind: z.literal('object'),
    schemaVersion: z.literal(8),
    id: z.string().min(1),
    version: z.number().int().positive(),
    ruleset: z.enum(['2014', '2024']).optional(),
    name: z.string().min(1),
    description: z.string().optional(),
    objectType: ObjectTypeSchema,
    size: ObjectSizeSchema,
    material: z.string().min(1),
    heightFt: z.number().int().positive().nullable(),
    defenses: ObjectDefensesSchema,
    occupiesCell: z.boolean(),
    blocksEdge: z.boolean(),
    initialState: ObjectInitialStateSchema,
    backpack: BackpackContentSchema.nullable().optional(),
    interactions: z.array(ObjectInteractionSchema).optional(),
    presentation: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
export type ObjectDefinition = z.infer<typeof ObjectDefinitionSchema>;

export const ObjectPlacementStateSchema = z
  .object({
    open: z.boolean().optional(),
    locked: z.boolean().optional(),
  })
  .strict();
export type ObjectPlacementState = z.infer<typeof ObjectPlacementStateSchema>;

/**
 * 地图 placement 在运行时的一份物件实例。静态的 occupiesCell/blocksEdge
 * 仍在编译地图里，动态状态（存活、HP、开关锁）进入 GameState 与 hash。
 */
export const MapObjectStateSchema = z
  .object({
    id: z.string().min(1),
    objectId: z.string().min(1),
    contentVersion: z.number().int().positive(),
    z: z.number().int().positive(),
    x: z.number().int().nonnegative(),
    y: z.number().int().nonnegative(),
    edge: MapEdgeSchema.nullable(),
    status: z.enum(['active', 'destroyed', 'inert']),
    hp: z.number().int().nonnegative(),
    baseMaxHp: z.number().int().positive(),
    open: z.boolean().nullable(),
    locked: z.boolean().nullable(),
  })
  .strict();
export type MapObjectState = z.infer<typeof MapObjectStateSchema>;
