import { z } from 'zod';

import { CellSchema } from './area.ts';

/**
 * 战争迷雾共享契约。
 * FogMemory 进入权威状态（确定性、进哈希）；FogView 是引擎算出的观察者投影，
 * 客户端只渲染它，不自行推导视线、记忆或信息遮蔽规则。
 */

export const LightingLevelSchema = z.enum(['bright', 'dim', 'dark']);
export type LightingLevel = z.infer<typeof LightingLevelSchema>;

export const FogCellStateSchema = z.enum(['unseen', 'remembered', 'visible']);
export type FogCellState = z.infer<typeof FogCellStateSchema>;

export const FogEquipmentNameSchema = z
  .object({
    slot: z.string().min(1),
    name: z.string().min(1),
  })
  .strict();
export type FogEquipmentName = z.infer<typeof FogEquipmentNameSchema>;

/** 公开外观：不含 HP、属性、AC、效果、武器/法术数值。 */
export const FogUnitProfileSchema = z
  .object({
    unitId: z.string().min(1),
    name: z.string().min(1),
    faction: z.string().min(1),
    tier: z.enum(['entity', 'character', 'worldObject']),
    size: z.string().min(1),
    contentId: z.string().min(1),
    status: z.enum(['active', 'dead', 'destroyed', 'inert']),
    position: CellSchema,
    equipment: z.array(FogEquipmentNameSchema),
  })
  .strict();
export type FogUnitProfile = z.infer<typeof FogUnitProfileSchema>;

export const FogObjectSnapshotSchema = z
  .object({
    id: z.string().min(1),
    objectId: z.string().min(1),
    contentVersion: z.number().int().positive(),
    x: z.number().int().nonnegative(),
    y: z.number().int().nonnegative(),
    z: z.number().int().positive(),
    edge: z.enum(['N', 'E', 'S', 'W']).nullable(),
    status: z.enum(['active', 'destroyed', 'inert']),
    open: z.boolean().nullable(),
    locked: z.boolean().nullable(),
  })
  .strict();
export type FogObjectSnapshot = z.infer<typeof FogObjectSnapshotSchema>;

export const FogCellObservationSchema = z
  .object({
    x: z.number().int().nonnegative(),
    y: z.number().int().nonnegative(),
    z: z.number().int().positive(),
    coverage: z.number().min(0).max(1),
  })
  .strict();
export type FogCellObservation = z.infer<typeof FogCellObservationSchema>;

/** 进入 GameState 的持久迷雾记忆：当前视野帧 + 历史探索/最后目击。 */
export const FogMemorySchema = z
  .object({
    visibleCells: z.array(FogCellObservationSchema),
    visibleUnitIds: z.array(z.string()),
    visibleObjectIds: z.array(z.string()),
    explored: z.array(CellSchema),
    lastSeenUnits: z.array(FogUnitProfileSchema),
    lastSeenObjects: z.array(FogObjectSnapshotSchema),
    revealedInitiative: z.array(z.string()),
  })
  .strict();
export type FogMemory = z.infer<typeof FogMemorySchema>;

export function emptyFogMemory(): FogMemory {
  return {
    visibleCells: [],
    visibleUnitIds: [],
    visibleObjectIds: [],
    explored: [],
    lastSeenUnits: [],
    lastSeenObjects: [],
    revealedInitiative: [],
  };
}

/** 每格迷雾状态；coverage 为实时可见比例（0..1），仅 visible 状态可大于 0。 */
export const FogCellViewSchema = z
  .object({
    x: z.number().int().nonnegative(),
    y: z.number().int().nonnegative(),
    z: z.number().int().positive(),
    state: FogCellStateSchema,
    coverage: z.number().min(0).max(1),
  })
  .strict();
export type FogCellView = z.infer<typeof FogCellViewSchema>;

export const FogUnitViewSchema = z
  .object({
    unitId: z.string().min(1),
    knowledge: z.enum(['visible', 'remembered']),
    profile: FogUnitProfileSchema,
  })
  .strict();
export type FogUnitView = z.infer<typeof FogUnitViewSchema>;

/** 观察者可见的区域云部分：只包含当前实时可见的 cells。 */
export const FogAreaViewSchema = z
  .object({
    areaInstanceId: z.string().min(1),
    areaId: z.string().min(1),
    cells: z.array(CellSchema),
  })
  .strict();
export type FogAreaView = z.infer<typeof FogAreaViewSchema>;

/** 观察者视图：随协议下发，不含未观测的隐藏单位/物件。 */
export const FogViewSchema = z
  .object({
    cells: z.array(FogCellViewSchema),
    units: z.array(FogUnitViewSchema),
    objects: z.array(FogObjectSnapshotSchema),
    areas: z.array(FogAreaViewSchema).default([]),
    knownInitiative: z.array(z.string()),
    revealedInitiative: z.array(z.string()),
  })
  .strict();
export type FogView = z.infer<typeof FogViewSchema>;
