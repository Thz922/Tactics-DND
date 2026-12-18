import type { ProbeRef, ValueExpr } from '../../../shared/effect.ts';
import type { JsonValue } from '../../../shared/probe.ts';
import { resolveProbe } from '../probes/bus.ts';
import type { BattleState } from '../loop/contract.ts';
import type { EffectEvaluationContext, ValueResult } from './contract.ts';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toJsonValue(value: unknown, depth = 0): JsonValue | undefined {
  if (depth > 32) {
    return undefined;
  }
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : undefined;
  }
  if (Array.isArray(value)) {
    const entries: JsonValue[] = [];
    for (const entry of value) {
      const converted = toJsonValue(entry, depth + 1);
      if (converted === undefined) {
        return undefined;
      }
      entries.push(converted);
    }
    return entries;
  }
  if (isRecord(value)) {
    const result: Record<string, JsonValue> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (FORBIDDEN_KEYS.has(key) || entry === undefined) {
        continue;
      }
      const converted = toJsonValue(entry, depth + 1);
      if (converted === undefined) {
        return undefined;
      }
      result[key] = converted;
    }
    return result;
  }
  return undefined;
}

function walkPath(value: unknown, segments: string[]): ValueResult {
  let current: unknown = value;
  for (const segment of segments) {
    if (FORBIDDEN_KEYS.has(segment) || !isRecord(current)) {
      return { ok: false, reason: `INVALID_REF_PATH:${segments.join('.')}` };
    }
    if (!Object.prototype.hasOwnProperty.call(current, segment)) {
      return { ok: false, reason: `REF_PATH_NOT_FOUND:${segments.join('.')}` };
    }
    current = current[segment];
  }
  const converted = toJsonValue(current);
  if (converted === undefined) {
    return { ok: false, reason: 'REF_NOT_JSON_VALUE' };
  }
  return { ok: true, value: converted };
}

function resolveRef<S extends BattleState, E>(
  ref: string,
  ctx: EffectEvaluationContext<S, E>,
): ValueResult {
  if (!ref.startsWith('$')) {
    return { ok: false, reason: `INVALID_REF:${ref}` };
  }
  const [rootPart, ...segments] = ref.slice(1).split('.');
  if (!rootPart) {
    return { ok: false, reason: `INVALID_REF:${ref}` };
  }

  switch (rootPart) {
    case 'self':
    case 'source':
    case 'target': {
      const value = rootPart === 'self' ? ctx.self : rootPart === 'source' ? ctx.source : ctx.target;
      if (value === null) {
        return { ok: false, reason: `REF_UNBOUND:$${rootPart}` };
      }
      return walkPath(value, segments);
    }
    case 'event':
      return walkPath(ctx.event, segments);
    case 'args':
      return walkPath(ctx.args, segments);
    default: {
      if (!Object.prototype.hasOwnProperty.call(ctx.variables, rootPart)) {
        return { ok: false, reason: `REF_UNBOUND:$${rootPart}` };
      }
      return walkPath(ctx.variables[rootPart], segments);
    }
  }
}

export function resolveProbeRef<S extends BattleState, E>(
  ref: ProbeRef,
  ctx: EffectEvaluationContext<S, E>,
): ValueResult {
  const id = typeof ref === 'string' ? ref : ref.id;
  const rawArgs = typeof ref === 'string' ? undefined : ref.args;

  let args: Record<string, JsonValue> = {};
  if (rawArgs) {
    for (const [key, expr] of Object.entries(rawArgs)) {
      const resolved = resolveValueExpr(expr, ctx);
      if (!resolved.ok) {
        return resolved;
      }
      args[key] = resolved.value;
    }
  }

  const result = resolveProbe(ctx.probes, ctx.state, id, args, {
    event: ctx.event,
    ownerId: ctx.self,
    source: ctx.source,
    target: ctx.target,
  });
  if (!result.ok) {
    return { ok: false, reason: result.reason };
  }
  const converted = toJsonValue(result.value);
  if (converted === undefined) {
    return { ok: false, reason: `PROBE_NOT_JSON:${id}` };
  }
  return { ok: true, value: converted };
}

export function resolveValueExpr<S extends BattleState, E>(
  expr: ValueExpr,
  ctx: EffectEvaluationContext<S, E>,
): ValueResult {
  if (expr === null || typeof expr === 'string' || typeof expr === 'boolean') {
    return { ok: true, value: expr };
  }
  if (typeof expr === 'number') {
    if (!Number.isInteger(expr)) {
      return { ok: false, reason: 'NON_INTEGER_VALUE' };
    }
    return { ok: true, value: expr };
  }
  if ('ref' in expr) {
    return resolveRef(expr.ref, ctx);
  }
  if ('probe' in expr) {
    return resolveProbeRef(expr.probe, ctx);
  }
  if ('op' in expr) {
    const values: number[] = [];
    for (const arg of expr.args) {
      const resolved = resolveValueExpr(arg, ctx);
      if (!resolved.ok) {
        return resolved;
      }
      if (typeof resolved.value !== 'number' || !Number.isInteger(resolved.value)) {
        return { ok: false, reason: `INTEGER_REQUIRED:${expr.op}` };
      }
      values.push(resolved.value);
    }
    if (expr.op === 'min') {
      return { ok: true, value: Math.min(...values) };
    }
    if (expr.op === 'max') {
      return { ok: true, value: Math.max(...values) };
    }
    let accumulator = values[0] ?? 0;
    for (let index = 1; index < values.length; index += 1) {
      const value = values[index] ?? 0;
      switch (expr.op) {
        case 'add':
          accumulator += value;
          break;
        case 'sub':
          accumulator -= value;
          break;
        case 'mul':
          accumulator *= value;
          break;
        case 'div':
          if (value === 0) {
            return { ok: false, reason: 'DIVISION_BY_ZERO' };
          }
          accumulator = Math.floor(accumulator / value);
          break;
      }
    }
    return { ok: true, value: accumulator };
  }
  return { ok: false, reason: 'UNSUPPORTED_VALUE_EXPR' };
}
