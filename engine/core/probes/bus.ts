import { canonicalJson } from '../../../shared/hash.ts';
import {
  JsonValueSchema,
  ProbeRuntimeSchema,
  type JsonValue,
  type ProbeExpiresAt,
  type ProbeRuntime,
} from '../../../shared/probe.ts';
import type { BattleState } from '../loop/contract.ts';
import type {
  ProbeContext,
  ProbeDefinition,
  ProbeRegistry,
  ProbeSkipInfo,
  ProbeValue,
} from './contract.ts';

export const MAX_PROBES_PER_OWNER = 16;
export const MAX_PROBE_EVALS_PER_EVENT = 256;
export const MAX_PROBE_STATE_BYTES = 1024;

export interface ProbeDispatchResult<S> {
  state: S;
  skipped: ProbeSkipInfo[];
}

export type ProbeResolveResult =
  | { ok: true; value: ProbeValue }
  | { ok: false; reason: string };

export type RegisterProbeResult<S> =
  | { ok: true; state: S; id: string }
  | { ok: false; reason: string };

export interface ResolveProbeOptions<E> {
  event?: E | null;
  ownerId?: string | null;
  source?: string | null;
  target?: string | null;
}

function eventKindOf(event: unknown): string | null {
  if (typeof event !== 'object' || event === null) {
    return null;
  }
  const kind = (event as { kind?: unknown }).kind;
  return typeof kind === 'string' ? kind : null;
}

function utf8Length(text: string): number {
  let bytes = 0;
  for (const char of text) {
    const codePoint = char.codePointAt(0) ?? 0;
    bytes += codePoint <= 0x7f ? 1 : codePoint <= 0x7ff ? 2 : codePoint <= 0xffff ? 3 : 4;
  }
  return bytes;
}

function jsonByteLength(value: JsonValue): number {
  return utf8Length(JSON.stringify(value));
}

function parseArgs<S, E>(
  definition: ProbeDefinition<S, E>,
  raw: unknown,
): { ok: true; args: Record<string, JsonValue> } | { ok: false; reason: string } {
  const parsed = definition.params.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, reason: `INVALID_PROBE_ARGS:${definition.id}` };
  }
  const validated = JsonValueSchema.safeParse(parsed.data);
  if (
    !validated.success ||
    typeof validated.data !== 'object' ||
    validated.data === null ||
    Array.isArray(validated.data)
  ) {
    return { ok: false, reason: `PROBE_ARGS_NOT_JSON_OBJECT:${definition.id}` };
  }
  return { ok: true, args: validated.data as Record<string, JsonValue> };
}

function contextFor<S extends BattleState, E>(
  registry: ProbeRegistry<S, E>,
  state: S,
  event: E | null,
  owner: string | null,
  args: Record<string, JsonValue>,
): ProbeContext<S, E> {
  const refs = event ? registry.eventRefs?.(event) : undefined;
  return {
    state,
    event,
    owner,
    source: refs?.source ?? null,
    target: refs?.target ?? null,
    round: state.round,
    activeIndex: state.activeIndex,
    args,
  };
}

function sortProbes(probes: readonly ProbeRuntime[]): ProbeRuntime[] {
  return [...probes].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function pruneExpired(runtimes: ProbeRuntime[], eventKind: string | null, event: unknown): ProbeRuntime[] {
  if (eventKind !== 'RoundStarted') {
    return runtimes;
  }
  const round = (event as { round?: unknown }).round;
  if (typeof round !== 'number') {
    return runtimes;
  }
  return runtimes.filter((runtime) => {
    if (runtime.expiresAt?.kind !== 'round') {
      return true;
    }
    return round <= runtime.expiresAt.value;
  });
}

/**
 * 在一次事件上按 runtime id 顺序更新所有 accumulator Probe。
 * 只改 `state.probes`；不产生业务事件，异常/越界转为 skip。
 */
export function dispatchProbes<S extends BattleState, E>(
  registry: ProbeRegistry<S, E>,
  state: S,
  event: E,
): ProbeDispatchResult<S> {
  const kind = eventKindOf(event);
  if (!kind) {
    return { state, skipped: [] };
  }

  const sorted = sortProbes(state.probes);
  const pruned = pruneExpired(sorted, kind, event);
  let workingState = (pruned.length === sorted.length ? state : { ...state, probes: pruned }) as S;
  const skipped: ProbeSkipInfo[] = [];
  let evaluated = 0;

  for (const runtime of pruned) {
    const definition = registry.get(runtime.definitionId);
    if (!definition) {
      skipped.push({
        probeId: runtime.id,
        definitionId: runtime.definitionId,
        reason: 'UNKNOWN_PROBE_DEFINITION',
      });
      continue;
    }
    if (definition.kind !== 'accumulator') {
      skipped.push({
        probeId: runtime.id,
        definitionId: runtime.definitionId,
        reason: 'PROBE_NOT_ACCUMULATOR',
      });
      continue;
    }
    if (!definition.listensTo.includes(kind)) {
      continue;
    }
    if (!definition.update) {
      skipped.push({
        probeId: runtime.id,
        definitionId: runtime.definitionId,
        reason: 'PROBE_MISSING_UPDATE',
      });
      continue;
    }
    if (evaluated >= MAX_PROBE_EVALS_PER_EVENT) {
      skipped.push({
        probeId: runtime.id,
        definitionId: runtime.definitionId,
        reason: 'PROBE_EVAL_LIMIT',
      });
      continue;
    }

    const parsedArgs = parseArgs(definition, runtime.args);
    if (!parsedArgs.ok) {
      skipped.push({
        probeId: runtime.id,
        definitionId: runtime.definitionId,
        reason: parsedArgs.reason,
      });
      continue;
    }

    evaluated += 1;
    try {
      const ctx = contextFor(registry, workingState, event, runtime.ownerId, parsedArgs.args);
      const updatedState = definition.update(runtime.state, event, ctx);
      const validated = ProbeRuntimeSchema.safeParse({ ...runtime, state: updatedState });
      if (!validated.success) {
        skipped.push({
          probeId: runtime.id,
          definitionId: runtime.definitionId,
          reason: 'INVALID_PROBE_STATE',
        });
        continue;
      }
      if (jsonByteLength(validated.data.state) > MAX_PROBE_STATE_BYTES) {
        skipped.push({
          probeId: runtime.id,
          definitionId: runtime.definitionId,
          reason: 'PROBE_STATE_TOO_LARGE',
        });
        continue;
      }
      const probes = workingState.probes.map((candidate) =>
        candidate.id === runtime.id ? validated.data : candidate,
      );
      workingState = { ...workingState, probes } as S;
    } catch {
      skipped.push({
        probeId: runtime.id,
        definitionId: runtime.definitionId,
        reason: 'PROBE_UPDATE_ERROR',
      });
    }
  }

  return { state: workingState, skipped };
}

/**
 * 注册一个 accumulator Probe runtime；分配 `probe:<probeSeq>` id 并排序插入。
 * 失败返回结构化原因，不改 state。
 */
export function registerProbe<S extends BattleState, E>(
  state: S,
  registry: ProbeRegistry<S, E>,
  definitionId: string,
  ownerId: string,
  rawArgs: unknown,
  expiresAt: ProbeExpiresAt | null = null,
): RegisterProbeResult<S> {
  const definition = registry.get(definitionId);
  if (!definition) {
    return { ok: false, reason: `UNKNOWN_PROBE_DEFINITION:${definitionId}` };
  }
  if (definition.kind !== 'accumulator') {
    return { ok: false, reason: `PROBE_NOT_ACCUMULATOR:${definitionId}` };
  }
  if (ownerId.length === 0) {
    return { ok: false, reason: 'PROBE_OWNER_REQUIRED' };
  }
  const owners = state.probes.filter((probe) => probe.ownerId === ownerId).length;
  if (owners >= MAX_PROBES_PER_OWNER) {
    return { ok: false, reason: `PROBE_OWNER_LIMIT:${ownerId}` };
  }

  const parsed = parseArgs(definition, rawArgs);
  if (!parsed.ok) {
    return { ok: false, reason: parsed.reason };
  }
  if (jsonByteLength(definition.initial) > MAX_PROBE_STATE_BYTES) {
    return { ok: false, reason: `PROBE_STATE_TOO_LARGE:${definitionId}` };
  }

  const seq = state.probeSeq + 1;
  const runtime = ProbeRuntimeSchema.safeParse({
    id: `probe:${seq}`,
    definitionId,
    ownerId,
    args: parsed.args,
    state: definition.initial,
    expiresAt,
  });
  if (!runtime.success) {
    return { ok: false, reason: `INVALID_PROBE_RUNTIME:${definitionId}` };
  }

  const probes = sortProbes([...state.probes, runtime.data]);
  return {
    ok: true,
    id: runtime.data.id,
    state: { ...state, probeSeq: seq, probes } as S,
  };
}

export function unregisterProbe<S extends BattleState>(state: S, probeId: string): S {
  return {
    ...state,
    probes: state.probes.filter((probe) => probe.id !== probeId),
  } as S;
}

function matchesReturns(type: ProbeDefinition<unknown, unknown>['returns'], value: ProbeValue): boolean {
  switch (type) {
    case 'boolean':
      return typeof value === 'boolean';
    case 'number':
      return typeof value === 'number' && Number.isInteger(value);
    case 'string':
    case 'unitId':
      return typeof value === 'string';
    case 'unitId[]':
      return Array.isArray(value) && value.every((entry) => typeof entry === 'string');
  }
}

/**
 * 只读求值。accumulator 查找 `(definitionId, ownerId, canonical args)` 对应 runtime；
 * 未附着时按定义 initial 求值。
 */
export function resolveProbe<S extends BattleState, E>(
  registry: ProbeRegistry<S, E>,
  state: S,
  definitionId: string,
  rawArgs: unknown,
  options: ResolveProbeOptions<E> = {},
): ProbeResolveResult {
  const definition = registry.get(definitionId);
  if (!definition) {
    return { ok: false, reason: `UNKNOWN_PROBE_DEFINITION:${definitionId}` };
  }
  const parsed = parseArgs(definition, rawArgs);
  if (!parsed.ok) {
    return { ok: false, reason: parsed.reason };
  }

  let probeState: JsonValue = definition.initial;
  let owner = options.ownerId ?? null;
  if (definition.kind === 'accumulator' && owner !== null) {
    const wantedArgs = canonicalJson(parsed.args);
    const runtime = sortProbes(state.probes).find(
      (candidate) =>
        candidate.definitionId === definitionId &&
        candidate.ownerId === owner &&
        canonicalJson(candidate.args) === wantedArgs,
    );
    if (runtime) {
      probeState = runtime.state;
      owner = runtime.ownerId;
    }
  }

  const event = options.event ?? null;
  const refs = event ? registry.eventRefs?.(event) : undefined;
  const ctx: ProbeContext<S, E> = {
    state,
    event,
    owner,
    source: options.source ?? refs?.source ?? null,
    target: options.target ?? refs?.target ?? null,
    round: state.round,
    activeIndex: state.activeIndex,
    args: parsed.args,
  };

  try {
    const value = definition.evaluate(probeState, ctx);
    if (!matchesReturns(definition.returns, value)) {
      return { ok: false, reason: `PROBE_RETURN_TYPE_MISMATCH:${definitionId}` };
    }
    return { ok: true, value };
  } catch {
    return { ok: false, reason: `PROBE_EVALUATION_ERROR:${definitionId}` };
  }
}
