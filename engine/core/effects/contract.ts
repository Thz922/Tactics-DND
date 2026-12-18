import type { EffectDefinition } from '../../../shared/effect.ts';
import type { JsonValue } from '../../../shared/probe.ts';
import type { ProbeRegistry } from '../probes/contract.ts';

export interface EffectRegistry {
  get(id: string): EffectDefinition | undefined;
  ids(): readonly string[];
}

export function createEffectRegistry(definitions: readonly EffectDefinition[]): EffectRegistry {
  const byId = new Map(definitions.map((definition) => [definition.id, definition]));
  for (const definition of definitions) {
    if (byId.get(definition.id) !== definition) {
      // Map construction keeps the last duplicate; loader is responsible for rejecting duplicates.
    }
  }
  return {
    get(id) {
      return byId.get(id);
    },
    ids() {
      return [...byId.keys()].sort();
    },
  };
}

/**
 * 事件管线传给 onEvent 的运行时内容上下文。
 * 不传 effects 时引擎保持纯规则行为（无已加载 Effect 可执行）。
 */
export interface EffectRuntimeContext {
  effects?: EffectRegistry;
}

export interface EffectEvaluationContext<S, E> {
  readonly state: S;
  readonly event: E;
  readonly self: string | null;
  readonly source: string | null;
  readonly target: string | null;
  readonly args: Readonly<Record<string, JsonValue>>;
  readonly variables: Readonly<Record<string, JsonValue>>;
  readonly probes: ProbeRegistry<S, E>;
}

export type ValueResult =
  | { ok: true; value: JsonValue }
  | { ok: false; reason: string };
