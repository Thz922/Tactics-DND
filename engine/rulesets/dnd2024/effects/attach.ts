import type { EffectRegistry } from '../../../core/effects/contract.ts';
import type { GameState } from '../../../../shared/state.ts';
import type { JsonValue } from '../../../../shared/probe.ts';
import type { ProbeRef } from '../../../../shared/effect.ts';
import { canonicalJson } from '../../../../shared/hash.ts';
import { registerProbe } from '../../../core/probes/bus.ts';
import { dnd2024Probes } from '../probes/index.ts';

export type AttachEffectResult =
  | { ok: true; state: GameState; id: string }
  | { ok: false; reason: string };

interface AccumulatorBinding {
  definitionId: string;
  args: Record<string, JsonValue>;
}

function resolveStaticArg(value: unknown, ownerId: string, depth = 0): JsonValue | undefined {
  if (depth > 8) {
    return undefined;
  }
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : undefined;
  }
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    if (typeof record.ref === 'string') {
      return record.ref === '$self' ? ownerId : undefined;
    }
    if (
      typeof record.op === 'string' &&
      Array.isArray(record.args) &&
      record.args.length > 0 &&
      record.args.length <= 16
    ) {
      const values: number[] = [];
      for (const arg of record.args) {
        const resolved = resolveStaticArg(arg, ownerId, depth + 1);
        if (typeof resolved !== 'number' || !Number.isInteger(resolved)) {
          return undefined;
        }
        values.push(resolved);
      }
      let result = values[0] ?? 0;
      for (let index = 1; index < values.length; index += 1) {
        const next = values[index] ?? 0;
        switch (record.op) {
          case 'add':
            result += next;
            break;
          case 'sub':
            result -= next;
            break;
          case 'mul':
            result *= next;
            break;
          case 'div':
            if (next === 0) {
              return undefined;
            }
            result = Math.floor(result / next);
            break;
          case 'min':
            result = Math.min(result, next);
            break;
          case 'max':
            result = Math.max(result, next);
            break;
          default:
            return undefined;
        }
      }
      return result;
    }
  }
  return undefined;
}

function collectProbeBindings(
  value: unknown,
  ownerId: string,
  out: AccumulatorBinding[],
  depth = 0,
): void {
  if (depth > 16 || value === null || typeof value !== 'object') {
    return;
  }
  if (Array.isArray(value)) {
    for (const entry of value) {
      collectProbeBindings(entry, ownerId, out, depth + 1);
    }
    return;
  }
  const record = value as Record<string, unknown>;
  if ('probe' in record) {
    collectProbeRef(record.probe as ProbeRef, ownerId, out, depth + 1);
  }
  for (const [key, child] of Object.entries(record)) {
    if (key === 'probe') {
      continue;
    }
    collectProbeBindings(child, ownerId, out, depth + 1);
  }
}

function collectProbeRef(
  ref: ProbeRef,
  ownerId: string,
  out: AccumulatorBinding[],
  depth: number,
): void {
  const id = typeof ref === 'string' ? ref : ref.id;
  const definition = dnd2024Probes.get(id);
  if (!definition || definition.kind !== 'accumulator') {
    return;
  }
  if (typeof ref === 'string' || ref.args === undefined) {
    out.push({ definitionId: id, args: {} });
    return;
  }
  const args: Record<string, JsonValue> = {};
  for (const [key, expr] of Object.entries(ref.args)) {
    const resolved = resolveStaticArg(expr, ownerId, depth);
    if (resolved === undefined) {
      // 依赖事件上下文的参数（如 $target）无法在挂载期绑定，留给后续运行期能力。
      return;
    }
    args[key] = resolved;
  }
  out.push({ definitionId: id, args });
}

function registerEffectProbes(
  state: GameState,
  registry: EffectRegistry,
  effectId: string,
  ownerId: string,
): { ok: true; state: GameState } | { ok: false; reason: string } {
  const definition = registry.get(effectId);
  if (!definition) {
    return { ok: true, state };
  }
  const bindings: AccumulatorBinding[] = [];
  collectProbeBindings(definition.trigger, ownerId, bindings);
  collectProbeBindings(definition.actions, ownerId, bindings);
  const seen = new Set<string>();
  let next = state;
  for (const binding of bindings) {
    const key = `${binding.definitionId}\0${ownerId}\0${canonicalJson(binding.args)}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    const argsKey = canonicalJson(binding.args);
    const exists = next.probes.some(
      (probe) =>
        probe.definitionId === binding.definitionId &&
        probe.ownerId === ownerId &&
        canonicalJson(probe.args) === argsKey,
    );
    if (exists) {
      continue;
    }
    const registered = registerProbe(
      next,
      dnd2024Probes,
      binding.definitionId,
      ownerId,
      binding.args,
      null,
    );
    if (!registered.ok) {
      return {
        ok: false,
        reason: `PROBE_ATTACH_FAILED:${binding.definitionId}:${registered.reason}`,
      };
    }
    next = registered.state;
  }
  return { ok: true, state: next };
}

/**
 * 将已加载的 Effect 定义挂载到单位（owner）的 effects 列表。
 * 复用现有 unit.effects 与 GameState.effectSeq；同时为 trigger/actions 中可静态绑定
 * 的 accumulator Probe（参数仅字面量或 $self）注册 ProbeRuntime，使 Effect 触发求值可用。
 */
export function attachEffect(
  state: GameState,
  registry: EffectRegistry,
  effectId: string,
  ownerId: string,
  sourceId: string | null = null,
): AttachEffectResult {
  const definition = registry.get(effectId);
  if (!definition) {
    return { ok: false, reason: `UNKNOWN_EFFECT:${effectId}` };
  }
  const owner = state.units.find((unit) => unit.id === ownerId);
  if (!owner) {
    return { ok: false, reason: `OWNER_NOT_FOUND:${ownerId}` };
  }
  const seq = state.effectSeq + 1;
  const id = `effect:${seq}`;
  const instance = {
    id,
    effectId,
    sourceId,
    modifiers: [],
  };
  const units = state.units.map((unit) =>
    unit.id === ownerId ? { ...unit, effects: [...unit.effects, instance] } : unit,
  );
  const withEffect: GameState = { ...state, effectSeq: seq, units };
  const probed = registerEffectProbes(withEffect, registry, effectId, ownerId);
  if (!probed.ok) {
    return probed;
  }
  return {
    ok: true,
    id,
    state: probed.state,
  };
}
