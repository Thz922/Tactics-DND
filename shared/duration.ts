import { z } from 'zod';

/** 内容/命令中的时限声明；与法术 duration 形状一致。 */
export const DurationSchema = z.union([
  z.object({ kind: z.literal('instant') }).strict(),
  z
    .object({
      kind: z.literal('timed'),
      amount: z.number().int().positive(),
      unit: z.enum(['round', 'turn', 'minute', 'hour', 'day']),
    })
    .strict(),
  z.object({ kind: z.literal('untilDispelled') }).strict(),
  z.object({ kind: z.literal('untilRest') }).strict(),
  z.object({ kind: z.literal('permanent') }).strict(),
]);
export type DurationSpec = z.infer<typeof DurationSchema>;

/** 运行期时限：已换算为回合/回合数或永久/可解除。 */
export const RuntimeDurationSchema = z
  .object({
    kind: z.enum(['rounds', 'turns', 'permanent', 'untilDispelled']),
    remaining: z.number().int().nonnegative().nullable(),
  })
  .strict();
export type RuntimeDuration = z.infer<typeof RuntimeDurationSchema>;

export const PERMANENT_DURATION: RuntimeDuration = { kind: 'permanent', remaining: null };

export const ROUNDS_PER_MINUTE = 10;
export const ROUNDS_PER_HOUR = 600;
export const ROUNDS_PER_DAY = 14400;

/** 内容时限 → 运行期时限；`instant` 不能作为持久实例时限，返回 null。 */
export function toRuntimeDuration(spec: DurationSpec): RuntimeDuration | null {
  if (spec.kind === 'instant') {
    return null;
  }
  if (spec.kind === 'permanent' || spec.kind === 'untilRest') {
    return { kind: 'permanent', remaining: null };
  }
  if (spec.kind === 'untilDispelled') {
    return { kind: 'untilDispelled', remaining: null };
  }
  if (spec.unit === 'turn') {
    return { kind: 'turns', remaining: spec.amount };
  }
  const multiplier =
    spec.unit === 'round'
      ? 1
      : spec.unit === 'minute'
        ? ROUNDS_PER_MINUTE
        : spec.unit === 'hour'
          ? ROUNDS_PER_HOUR
          : ROUNDS_PER_DAY;
  return { kind: 'rounds', remaining: Math.max(1, spec.amount * multiplier) };
}

export function formatRuntimeDuration(duration: RuntimeDuration): string {
  if (duration.kind === 'rounds') {
    return duration.remaining === null ? '直到解除' : `${duration.remaining} 轮`;
  }
  if (duration.kind === 'turns') {
    return duration.remaining === null ? '直到解除' : `${duration.remaining} 回合`;
  }
  return duration.kind === 'untilDispelled' ? '直到解除' : '永久';
}
