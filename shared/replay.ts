import { z } from 'zod';

import { CommandSchema, GameEventSchema, GameStateSchema, RulesetSchema } from './state.ts';

export const REPLAY_FORMAT_VERSION = 5;

export const CommandLogEntrySchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('Command'),
    commandId: z.string(),
    seatId: z.string(),
    command: CommandSchema,
  }),
  z.object({
    kind: z.literal('Respond'),
    promptId: z.string(),
    optionId: z.string(),
    seatId: z.string(),
  }),
]);
export type CommandLogEntry = z.infer<typeof CommandLogEntrySchema>;

export const ReplayMetaSchema = z
  .object({
    seed: z.number().int(),
    ruleset: RulesetSchema,
    campaignId: z.string().min(1),
    roomCode: z.string().min(1),
    contentHash: z.string().min(1),
    rulesVersion: z.number().int().nonnegative(),
    scenarioVersion: z.number().int().positive(),
  })
  .strict();
export type ReplayMeta = z.infer<typeof ReplayMetaSchema>;

export const ReplayStepSchema = z
  .object({
    index: z.number().int().nonnegative(),
    commandId: z.string().min(1),
    seatId: z.string().min(1),
    entry: CommandLogEntrySchema,
    events: z.array(GameEventSchema),
    snapshotHash: z.string().min(1),
  })
  .strict();
export type ReplayStep = z.infer<typeof ReplayStepSchema>;

export const ReplayFileSchema = z
  .object({
    formatVersion: z.literal(REPLAY_FORMAT_VERSION),
    meta: ReplayMetaSchema,
    initial: z
      .object({
        snapshot: GameStateSchema,
        events: z.array(GameEventSchema),
      })
      .strict(),
    steps: z.array(ReplayStepSchema),
    finalSnapshot: GameStateSchema,
    events: z.array(GameEventSchema),
  })
  .strict();
export type ReplayFile = z.infer<typeof ReplayFileSchema>;
