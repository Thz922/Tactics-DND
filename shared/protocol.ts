import { z } from 'zod';

import { MapViewSchema } from './map.ts';
import {
  CommandSchema,
  DerivedSheetSchema,
  GameEventSchema,
  GameStateSchema,
  LegalActionsSchema,
  PromptSchema,
  RulesetSchema,
} from './state.ts';

/**
 * 跨端契约。修改任何消息形状都必须升 PROTOCOL_VERSION，
 * 并同步 HANDOFF.md §5 与 §15 变更记录。
 *
 * v4：生物属性分层；快照附带 DerivedSheet（派生值 + 加成明细）。
 * v6：状态 schemaVersion 5；GameState 增加 probes/probeSeq；DamageDealt 载荷扩展与 ProbeSkipped 事件。
 * v7：新增 HealingDone / EffectSkipped 事件（Effect 执行观测）。
 * v9：状态 schemaVersion 7；CastSpell/环位/法术事件；LegalActions 增加 spellOptions。
 */
export const PROTOCOL_VERSION = 9;

const envelopeBase = {
  // 接受任意正整数版本，版本不匹配由 Join 校验返回 VERSION_MISMATCH，
  // 而不是在信封层直接当成垃圾消息。
  v: z.number().int().positive(),
  seq: z.number().int().positive(),
  ackSeq: z.number().int().nonnegative(),
};

export const JoinPayloadSchema = z.object({
  protocolVersion: z.number().int(),
  clientVersion: z.string().min(1),
  contentHash: z.string().min(1),
  ruleset: RulesetSchema,
  playerName: z.string().min(1).max(64),
});
export type JoinPayload = z.infer<typeof JoinPayloadSchema>;

export const CommandPayloadSchema = z.object({
  commandId: z.string().min(1),
  command: CommandSchema,
});
export type CommandPayload = z.infer<typeof CommandPayloadSchema>;

export const ResyncPayloadSchema = z.object({
  sinceSeq: z.number().int().nonnegative().optional(),
});
export type ResyncPayload = z.infer<typeof ResyncPayloadSchema>;

export const RespondPayloadSchema = z.object({
  promptId: z.string().min(1),
  optionId: z.string().min(1),
});
export type RespondPayload = z.infer<typeof RespondPayloadSchema>;

export const PingPayloadSchema = z.object({
  nonce: z.number().int().nonnegative(),
});
export type PingPayload = z.infer<typeof PingPayloadSchema>;

export const ByePayloadSchema = z.object({
  reason: z.string().optional(),
});
export type ByePayload = z.infer<typeof ByePayloadSchema>;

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

export const WelcomePayloadSchema = z.object({
  protocolVersion: z.number().int(),
  seatId: z.string(),
  snapshot: GameStateSchema,
  map: MapViewSchema.nullable(),
  seed: z.number().int(),
  commandLog: z.array(CommandLogEntrySchema),
  contentHash: z.string(),
  roomCode: z.string(),
  ruleset: RulesetSchema,
  pendingPrompt: PromptSchema.nullable(),
  legal: LegalActionsSchema,
  sheets: z.array(DerivedSheetSchema),
});
export type WelcomePayload = z.infer<typeof WelcomePayloadSchema>;

export const RejectedPayloadSchema = z.object({
  reason: z.enum([
    'CONTENT_MISMATCH',
    'VERSION_MISMATCH',
    'RULESET_MISMATCH',
    'ROOM_FULL',
    'BAD_TOKEN',
  ]),
  mismatches: z
    .array(
      z.object({
        id: z.string(),
        hostVersion: z.string(),
        clientVersion: z.string(),
      }),
    )
    .default([]),
  detail: z.string().optional(),
});
export type RejectedPayload = z.infer<typeof RejectedPayloadSchema>;

export const ResultPayloadSchema = z.object({
  commandId: z.string(),
  accepted: z.boolean(),
  reason: z.string().optional(),
  snapshot: GameStateSchema.optional(),
  snapshotHash: z.string(),
  map: MapViewSchema.nullable(),
  events: z.array(GameEventSchema),
  pendingPrompt: PromptSchema.nullable(),
  legal: LegalActionsSchema,
  sheets: z.array(DerivedSheetSchema),
});
export type ResultPayload = z.infer<typeof ResultPayloadSchema>;

export const SnapshotPayloadSchema = z.object({
  snapshot: GameStateSchema,
  snapshotHash: z.string(),
  map: MapViewSchema.nullable(),
  pendingPrompt: PromptSchema.nullable(),
  legal: LegalActionsSchema,
  sheets: z.array(DerivedSheetSchema),
});
export type SnapshotPayload = z.infer<typeof SnapshotPayloadSchema>;

export const ClientMessageSchema = z.discriminatedUnion('kind', [
  z.object({ ...envelopeBase, kind: z.literal('Join'), payload: JoinPayloadSchema }),
  z.object({ ...envelopeBase, kind: z.literal('Command'), payload: CommandPayloadSchema }),
  z.object({ ...envelopeBase, kind: z.literal('Resync'), payload: ResyncPayloadSchema }),
  z.object({ ...envelopeBase, kind: z.literal('Respond'), payload: RespondPayloadSchema }),
  z.object({ ...envelopeBase, kind: z.literal('Ping'), payload: PingPayloadSchema }),
  z.object({ ...envelopeBase, kind: z.literal('Bye'), payload: ByePayloadSchema }),
]);

export const ServerMessageSchema = z.discriminatedUnion('kind', [
  z.object({ ...envelopeBase, kind: z.literal('Welcome'), payload: WelcomePayloadSchema }),
  z.object({ ...envelopeBase, kind: z.literal('Rejected'), payload: RejectedPayloadSchema }),
  z.object({ ...envelopeBase, kind: z.literal('Result'), payload: ResultPayloadSchema }),
  z.object({ ...envelopeBase, kind: z.literal('Snapshot'), payload: SnapshotPayloadSchema }),
  z.object({ ...envelopeBase, kind: z.literal('Pong'), payload: PingPayloadSchema }),
  z.object({ ...envelopeBase, kind: z.literal('Bye'), payload: ByePayloadSchema }),
]);

export type ClientMessage = z.infer<typeof ClientMessageSchema>;
export type ServerMessage = z.infer<typeof ServerMessageSchema>;

/** 去掉信封后的消息体，供 Hub / 传输层构造与分发。 */
export type ClientMessageBody =
  | { kind: 'Join'; payload: JoinPayload }
  | { kind: 'Command'; payload: CommandPayload }
  | { kind: 'Resync'; payload: ResyncPayload }
  | { kind: 'Respond'; payload: RespondPayload }
  | { kind: 'Ping'; payload: PingPayload }
  | { kind: 'Bye'; payload: ByePayload };

export type ServerMessageBody =
  | { kind: 'Welcome'; payload: WelcomePayload }
  | { kind: 'Rejected'; payload: RejectedPayload }
  | { kind: 'Result'; payload: ResultPayload }
  | { kind: 'Snapshot'; payload: SnapshotPayload }
  | { kind: 'Pong'; payload: PingPayload }
  | { kind: 'Bye'; payload: ByePayload };
