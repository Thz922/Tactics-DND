import { z } from 'zod';

/**
 * Campaign 内容 schemaVersion 9。
 * campaign 描述一局遭遇：描述、地图、玩家角色、敌人与依赖/下载项。
 */

export const CampaignSpawnSchema = z.union([
  z
    .object({
      spawnRef: z.string().min(1),
      z: z.number().int().positive().optional(),
    })
    .strict(),
  z
    .object({
      x: z.number().int().nonnegative(),
      y: z.number().int().nonnegative(),
      z: z.number().int().positive().optional(),
    })
    .strict(),
]);
export type CampaignSpawn = z.infer<typeof CampaignSpawnSchema>;

const ActorIdSchema = z.string().min(1).regex(/^[a-z][A-Za-z0-9_.-]*$/);
const FactionSchema = z.string().min(1);

export const CampaignPlayerSchema = z
  .object({
    id: ActorIdSchema,
    characterId: z.string().min(1),
    spawn: CampaignSpawnSchema,
    faction: FactionSchema.optional(),
  })
  .strict();
export type CampaignPlayer = z.infer<typeof CampaignPlayerSchema>;

export const CampaignEnemySchema = z
  .object({
    id: ActorIdSchema,
    unitId: z.string().min(1),
    spawn: CampaignSpawnSchema,
    faction: FactionSchema.optional(),
  })
  .strict();
export type CampaignEnemy = z.infer<typeof CampaignEnemySchema>;

export const CampaignMapRefSchema = z
  .object({
    mapId: z.string().min(1),
    layerZ: z.number().int().positive().default(1),
  })
  .strict();
export type CampaignMapRef = z.infer<typeof CampaignMapRefSchema>;

export const CampaignPackRequirementSchema = z
  .object({
    id: z.string().min(1),
    version: z.string().min(1),
  })
  .strict();
export type CampaignPackRequirement = z.infer<typeof CampaignPackRequirementSchema>;

export const CampaignDownloadKindSchema = z.enum([
  'resource-pack',
  'asset-pack',
  'archive',
  'file',
]);
export type CampaignDownloadKind = z.infer<typeof CampaignDownloadKindSchema>;

export const CampaignDownloadSchema = z
  .object({
    id: z.string().min(1),
    kind: CampaignDownloadKindSchema,
    version: z.string().min(1),
    url: z
      .string()
      .url()
      .refine((value) => /^https?:\/\//i.test(value), 'url must be http(s)'),
    sha256: z.string().regex(/^[0-9a-f]{64}$/i),
    sizeBytes: z.number().int().positive().optional(),
    required: z.boolean().default(true),
    description: z.string().optional(),
  })
  .strict();
export type CampaignDownload = z.infer<typeof CampaignDownloadSchema>;

export const CampaignRequirementsSchema = z
  .object({
    packs: z.array(CampaignPackRequirementSchema).default([]),
    downloads: z.array(CampaignDownloadSchema).default([]),
  })
  .strict();
export type CampaignRequirements = z.infer<typeof CampaignRequirementsSchema>;

export const CampaignDefinitionSchema = z
  .object({
    kind: z.literal('campaign'),
    schemaVersion: z.literal(9),
    id: z.string().min(1),
    version: z.number().int().positive(),
    ruleset: z.enum(['2014', '2024']).optional(),
    name: z.string().min(1),
    description: z.string().optional(),
    author: z.string().min(1).optional(),
    map: CampaignMapRefSchema,
    players: z.array(CampaignPlayerSchema).min(1).max(8),
    enemies: z.array(CampaignEnemySchema).min(1).max(64),
    requirements: CampaignRequirementsSchema,
    tags: z.array(z.string().min(1)).optional(),
    presentation: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
export type CampaignDefinition = z.infer<typeof CampaignDefinitionSchema>;
