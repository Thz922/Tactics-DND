import { z } from 'zod';

/** 本地玩家状态：通关记录与预留规则选项；由 Tauri 后端持久化。 */
export const PLAYER_STATE_SCHEMA_VERSION = 1;

export const RuleOptionValueSchema = z.union([
  z.boolean(),
  z.number().finite(),
  z.string().max(256),
]);
export type RuleOptionValue = z.infer<typeof RuleOptionValueSchema>;

export const CompletedCampaignSchema = z
  .object({
    completedAt: z.string().min(1),
  })
  .strict();
export type CompletedCampaign = z.infer<typeof CompletedCampaignSchema>;

export const PlayerStateSchema = z
  .object({
    schemaVersion: z.literal(PLAYER_STATE_SCHEMA_VERSION),
    completedCampaigns: z.record(z.string().min(1), CompletedCampaignSchema),
    ruleOptions: z.record(
      z.string().min(1),
      z.record(z.string().min(1), RuleOptionValueSchema),
    ),
  })
  .strict();
export type PlayerState = z.infer<typeof PlayerStateSchema>;

export function defaultPlayerState(): PlayerState {
  return {
    schemaVersion: PLAYER_STATE_SCHEMA_VERSION,
    completedCampaigns: {},
    ruleOptions: { '2024': {}, '2014': {} },
  };
}

export function normalizePlayerState(raw: unknown): PlayerState {
  const parsed = PlayerStateSchema.safeParse(raw);
  if (parsed.success) {
    return {
      ...parsed.data,
      ruleOptions: {
        '2024': {},
        '2014': {},
        ...parsed.data.ruleOptions,
      },
    };
  }
  return defaultPlayerState();
}
