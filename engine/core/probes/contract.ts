import type { JsonValue } from '../../../shared/probe.ts';

/** Probe 的只读返回值类型。 */
export type ProbeValue = boolean | number | string | string[];

export type ProbeKind = 'query' | 'computed' | 'accumulator';

export interface ProbeParamsParser {
  safeParse(input: unknown):
    | { success: true; data: unknown }
    | { success: false; error?: unknown };
}

export interface ProbeEventRefs {
  source: string | null;
  target: string | null;
}

export interface ProbeContext<S, E> {
  readonly state: Readonly<S>;
  readonly event: Readonly<E> | null;
  readonly owner: string | null;
  readonly source: string | null;
  readonly target: string | null;
  readonly round: number;
  readonly activeIndex: number;
  readonly args: Readonly<Record<string, JsonValue>>;
}

export interface ProbeDefinition<S, E> {
  readonly id: string;
  readonly kind: ProbeKind;
  /** accumulator 专用：订阅的事件 kind 列表。 */
  readonly listensTo: readonly string[];
  /** zod/结构校验器；args 在注册/解析时校验。 */
  readonly params: ProbeParamsParser;
  readonly returns: 'boolean' | 'number' | 'string' | 'unitId' | 'unitId[]';
  /** accumulator 初始状态；query/computed 也允许作为默认值。 */
  readonly initial: JsonValue;
  /** accumulator 事件更新；必须返回新的纯 JSON 状态。 */
  update?(state: JsonValue, event: E, ctx: ProbeContext<S, E>): JsonValue;
  /** 只读求值；不得修改状态、不得取随机数。 */
  evaluate(state: JsonValue, ctx: ProbeContext<S, E>): ProbeValue;
}

export interface ProbeRegistry<S, E> {
  get(id: string): ProbeDefinition<S, E> | undefined;
  ids(): readonly string[];
  /** 从事件中提取 source/target 线索，供 ProbeContext 使用。 */
  eventRefs?(event: E): ProbeEventRefs;
}

export interface ProbeSkipInfo {
  probeId: string | null;
  definitionId: string | null;
  reason: string;
}
