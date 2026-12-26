import { z } from 'zod';

import { AnimationDefinitionSchema } from './animation.ts';
import { AreaEffectViewSchema } from './area-effect.ts';
import { CampaignSummarySchema } from './catalog.ts';
import { ConditionViewSchema } from './condition.ts';
import { FogViewSchema } from './fog.ts';
import { MapViewSchema } from './map.ts';
import { CommandLogEntrySchema, ReplayFileSchema } from './replay.ts';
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
 * 并同步对应格式文档与 CLAUDE.md 最新进度。
 *
 * v4：生物属性分层；快照附带 DerivedSheet（派生值 + 加成明细）。
 * v6：状态 schemaVersion 5；GameState 增加 probes/probeSeq；DamageDealt 载荷扩展与 ProbeSkipped 事件。
 * v7：新增 HealingDone / EffectSkipped 事件（Effect 执行观测）。
 * v9：状态 schemaVersion 7；CastSpell/环位/法术事件；LegalActions 增加 spellOptions。
 * v10：新增 GetReplay / Replay 消息，读取引擎侧完整事件回放。
 * v11：Welcome 增加 campaign 摘要（房间号联机与出征准备展示）。
 * v12：Welcome.campaign 增加 hideEnemyCount（敌人数是否由战役数据隐藏）。
 * v13：Welcome.campaign 增加 victoryObjective；DerivedSheet 增加 abilityMods 与 equipment 投影。
 * v14：Attack 命令增加 actionId；LegalActions 增加 attackOptions；SpellOption 增加详情投影；
 *      DerivedSheet 增加 weapons/backpack 只读投影。
 * v15：SpellOption 按“法术 × 来源”分组，环位/升环选择移入 slotOptions。
 * v16：LegalActions 增加范围/区域视觉投影：AttackOption/SpellOption 增加 rangeCells，
 *      SpellOption 增加 effectKind、areaCandidates 与完整 area 几何参数（originKind/axis/方向等）。
 * v17：Moved 事件增加 from 与 distanceFt（10ft/格地图与方向移动特性所需）。
 * v18：状态 schemaVersion 8；WeaponProfile 增加 damageType；DamageDealt.damageType 必填。
 * v19：SpellCast 增加 spellName/areaOrigin/areaCells；新增 EffectTriggered 事件；
 *      Welcome 增加 animations（资源包 assets/animations 声明式动画定义）。
 * v20：多层地图与 3D 格点：Position/Cell 带 z；MapState 移除单一 layerZ；MapView 携带全部 layers；
 *      Moved 带跨层 portals；SpellOptionArea 增加 elevationDeg；状态 schemaVersion 9。
 * v21：统一瞄准：Attack 以 target 点请求，CastSpell 以 aims 点请求 areaAim.origin；
 *      AttackOption/SpellOption 增加 aims 与 method；新增 AttackAimed 事件，SpellCast 增加 aims；
 *      状态 schemaVersion 10（投掷动作与 method）；回放 formatVersion 2。
 * v22：战争迷雾：Welcome/Result/Snapshot 增加 fog 视图，Result 增加 fogEvents；
 *      状态 schemaVersion 11（fog 记忆）；回放 formatVersion 3。
 * v23：连续瞄准：AimPoint 小数坐标、轨迹参数、单位阻挡/精确撞击、连续区域原点、
 *      line/cylinder/emanation 面积与 self 原点；回放 formatVersion 4。
 * v24：状态效果与区域效果云：GameState schemaVersion 12（conditionSeq/areaSeq、map.areas、
 *      ConditionInstance level/duration、DerivedSheet.conditions）；新事件与 FogView.areas；
 *      Welcome 增加 conditions/areaEffects 定义投影；回放 formatVersion 5。
 * v25：AttackRolled/SpellAttackRolled/SavingThrowRolled 增加可选 bonusBreakdown
 *      （检定加值来源与数值，供骰点动画逐项融入展示）。
 */
export const PROTOCOL_VERSION = 25;

export { CommandLogEntrySchema } from './replay.ts';
export type { CommandLogEntry } from './replay.ts';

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

export const WelcomePayloadSchema = z.object({
  protocolVersion: z.number().int(),
  seatId: z.string(),
  snapshot: GameStateSchema,
  map: MapViewSchema.nullable(),
  seed: z.number().int(),
  commandLog: z.array(CommandLogEntrySchema),
  contentHash: z.string(),
  roomCode: z.string(),
  campaign: CampaignSummarySchema,
  ruleset: RulesetSchema,
  pendingPrompt: PromptSchema.nullable(),
  legal: LegalActionsSchema,
  sheets: z.array(DerivedSheetSchema),
  animations: z.array(AnimationDefinitionSchema),
  conditions: z.array(ConditionViewSchema).default([]),
  areaEffects: z.array(AreaEffectViewSchema).default([]),
  fog: FogViewSchema,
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
  fog: FogViewSchema,
  fogEvents: z.array(GameEventSchema),
});
export type ResultPayload = z.infer<typeof ResultPayloadSchema>;

export const SnapshotPayloadSchema = z.object({
  snapshot: GameStateSchema,
  snapshotHash: z.string(),
  map: MapViewSchema.nullable(),
  pendingPrompt: PromptSchema.nullable(),
  legal: LegalActionsSchema,
  sheets: z.array(DerivedSheetSchema),
  fog: FogViewSchema,
});
export type SnapshotPayload = z.infer<typeof SnapshotPayloadSchema>;

export const GetReplayPayloadSchema = z.object({}).strict();
export type GetReplayPayload = z.infer<typeof GetReplayPayloadSchema>;

export const ReplayPayloadSchema = z
  .object({
    replay: ReplayFileSchema,
  })
  .strict();
export type ReplayPayload = z.infer<typeof ReplayPayloadSchema>;

export const ClientMessageSchema = z.discriminatedUnion('kind', [
  z.object({ ...envelopeBase, kind: z.literal('Join'), payload: JoinPayloadSchema }),
  z.object({ ...envelopeBase, kind: z.literal('Command'), payload: CommandPayloadSchema }),
  z.object({ ...envelopeBase, kind: z.literal('Resync'), payload: ResyncPayloadSchema }),
  z.object({ ...envelopeBase, kind: z.literal('Respond'), payload: RespondPayloadSchema }),
  z.object({ ...envelopeBase, kind: z.literal('GetReplay'), payload: GetReplayPayloadSchema }),
  z.object({ ...envelopeBase, kind: z.literal('Ping'), payload: PingPayloadSchema }),
  z.object({ ...envelopeBase, kind: z.literal('Bye'), payload: ByePayloadSchema }),
]);

export const ServerMessageSchema = z.discriminatedUnion('kind', [
  z.object({ ...envelopeBase, kind: z.literal('Welcome'), payload: WelcomePayloadSchema }),
  z.object({ ...envelopeBase, kind: z.literal('Rejected'), payload: RejectedPayloadSchema }),
  z.object({ ...envelopeBase, kind: z.literal('Result'), payload: ResultPayloadSchema }),
  z.object({ ...envelopeBase, kind: z.literal('Snapshot'), payload: SnapshotPayloadSchema }),
  z.object({ ...envelopeBase, kind: z.literal('Replay'), payload: ReplayPayloadSchema }),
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
  | { kind: 'GetReplay'; payload: GetReplayPayload }
  | { kind: 'Ping'; payload: PingPayload }
  | { kind: 'Bye'; payload: ByePayload };

export type ServerMessageBody =
  | { kind: 'Welcome'; payload: WelcomePayload }
  | { kind: 'Rejected'; payload: RejectedPayload }
  | { kind: 'Result'; payload: ResultPayload }
  | { kind: 'Snapshot'; payload: SnapshotPayload }
  | { kind: 'Replay'; payload: ReplayPayload }
  | { kind: 'Pong'; payload: PingPayload }
  | { kind: 'Bye'; payload: ByePayload };
