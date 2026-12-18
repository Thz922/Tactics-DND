import { z } from 'zod';

/** 权威状态中的 Probe 只允许纯 JSON：布尔/整数/字符串/数组/对象/null。 */
export type JsonValue =
  | boolean
  | number
  | string
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

export const JsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.boolean(),
    z.number().int(),
    z.string(),
    z.null(),
    z.array(JsonValueSchema),
    z.record(z.string(), JsonValueSchema),
  ]),
);

export const ProbeExpiresAtSchema = z.object({
  kind: z.enum(['round', 'turn', 'owner']),
  value: z.number().int().nonnegative(),
});
export type ProbeExpiresAt = z.infer<typeof ProbeExpiresAtSchema>;

export const ProbeRuntimeSchema = z.object({
  id: z.string().min(1),
  definitionId: z.string().min(1),
  ownerId: z.string().min(1),
  args: z.record(z.string(), JsonValueSchema),
  state: JsonValueSchema,
  expiresAt: ProbeExpiresAtSchema.nullable(),
});
export type ProbeRuntime = z.infer<typeof ProbeRuntimeSchema>;
