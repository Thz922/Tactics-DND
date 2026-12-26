import { z } from 'zod';

import { RulesetSchema } from './state.ts';

export const CATALOG_SCHEMA_VERSION = 4;

export const CatalogMapSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    tileFt: z.number().int().positive(),
  })
  .strict();
export type CatalogMap = z.infer<typeof CatalogMapSchema>;

export const CatalogResourcePackStatusSchema = z.enum([
  'loaded',
  'missing',
  'version_mismatch',
]);
export type CatalogResourcePackStatus = z.infer<typeof CatalogResourcePackStatusSchema>;

export const CatalogResourcePackSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().optional(),
    version: z.string().min(1),
    requiredVersion: z.string().optional(),
    status: CatalogResourcePackStatusSchema,
    source: z.enum(['builtin', 'required']),
  })
  .strict();
export type CatalogResourcePack = z.infer<typeof CatalogResourcePackSchema>;

export const CampaignResourcesSchema = z
  .object({
    allLoaded: z.boolean(),
    packs: z.array(CatalogResourcePackSchema),
  })
  .strict();
export type CampaignResources = z.infer<typeof CampaignResourcesSchema>;

export const VictoryObjectiveSchema = z
  .object({
    kind: z.string().min(1),
    text: z.string().min(1).nullable(),
  })
  .strict();
export type VictoryObjective = z.infer<typeof VictoryObjectiveSchema>;

export const CampaignSummarySchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    description: z.string(),
    author: z.string().min(1),
    ruleset: RulesetSchema,
    tags: z.array(z.string()),
    map: CatalogMapSchema,
    playerCount: z.number().int().nonnegative(),
    enemyCount: z.number().int().nonnegative(),
    hideEnemyCount: z.boolean(),
    victoryObjective: VictoryObjectiveSchema,
    resources: CampaignResourcesSchema,
  })
  .strict();
export type CampaignSummary = z.infer<typeof CampaignSummarySchema>;

export const CatalogRulesetSchema = z
  .object({
    id: RulesetSchema,
    label: z.string().min(1),
    rulesVersion: z.number().int().nonnegative(),
    scenarioVersion: z.number().int().positive(),
  })
  .strict();
export type CatalogRuleset = z.infer<typeof CatalogRulesetSchema>;

export const EngineCatalogSchema = z
  .object({
    schemaVersion: z.literal(CATALOG_SCHEMA_VERSION),
    defaultCampaignId: z.string().min(1),
    rulesets: z.array(CatalogRulesetSchema),
    campaigns: z.array(CampaignSummarySchema),
  })
  .strict();
export type EngineCatalog = z.infer<typeof EngineCatalogSchema>;
