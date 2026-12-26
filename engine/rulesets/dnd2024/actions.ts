import type {
  Action,
  AmountExpr,
  ForEachAction,
} from '../../../shared/effect.ts';
import type { AimPoint } from '../../../shared/point.ts';
import type { RuntimeDuration, DurationSpec } from '../../../shared/duration.ts';
import { toRuntimeDuration } from '../../../shared/duration.ts';
import type { JsonValue } from '../../../shared/probe.ts';
import type {
  GameEvent,
  GameState,
} from '../../../shared/state.ts';
import type { AreaEffectRegistry } from '../../core/areas/contract.ts';
import type { ConditionRegistry } from '../../core/conditions/contract.ts';
import type { EffectEvaluationContext } from '../../core/effects/contract.ts';
import type { MapRegistry, CompiledMap } from '../../core/map/contract.ts';
import { evaluateDiceExpression } from '../../core/dice/index.ts';
import { resolveValueExpr } from '../../core/effects/value.ts';
import { dealDamageToUnit, healUnit } from './effects/mutations.ts';
import {
  applyCondition,
  changeConditionLevel,
  removeCondition,
} from './conditions/mutations.ts';
import {
  createAreaEffect,
  damageObject,
  moveAreaEffect,
  pushUnit,
  removeAreaEffect,
} from './areas/mutations.ts';

export const SHARED_MAX_ACTIONS = 256;

export interface ActionServices {
  conditions?: ConditionRegistry;
  areaEffects?: AreaEffectRegistry;
  maps?: MapRegistry;
}

export interface SharedActionRuntime {
  state: GameState;
  events: GameEvent[];
  actionCount: number;
  limitReached: boolean;
}

export function newSharedActionRuntime(
  state: GameState,
  events: GameEvent[] = [],
): SharedActionRuntime {
  return { state, events, actionCount: 0, limitReached: false };
}

export type SharedActionResult = { ok: true } | { ok: false; reason: string };

function childContext(
  ctx: EffectEvaluationContext<GameState, GameEvent>,
  runtime: SharedActionRuntime,
  variables?: Record<string, JsonValue>,
): EffectEvaluationContext<GameState, GameEvent> {
  return {
    ...ctx,
    state: runtime.state,
    variables: variables ? { ...ctx.variables, ...variables } : ctx.variables,
  };
}

function evaluateAmount(
  amount: AmountExpr,
  ctx: EffectEvaluationContext<GameState, GameEvent>,
  runtime: SharedActionRuntime,
): { ok: true; value: number } | { ok: false; reason: string } {
  if (typeof amount === 'string') {
    const rolled = evaluateDiceExpression(amount, runtime.state.rng);
    if (!rolled.ok) {
      return { ok: false, reason: rolled.reason ?? 'DICE_ROLL_FAILED' };
    }
    runtime.state = { ...runtime.state, rng: rolled.rng };
    return { ok: true, value: rolled.total };
  }
  const resolved = resolveValueExpr(amount, childContext(ctx, runtime));
  if (!resolved.ok) {
    return resolved;
  }
  if (typeof resolved.value !== 'number' || !Number.isInteger(resolved.value)) {
    return { ok: false, reason: 'ACTION_AMOUNT_NOT_INTEGER' };
  }
  return { ok: true, value: resolved.value };
}

function resolveInteger(
  expr: unknown,
  ctx: EffectEvaluationContext<GameState, GameEvent>,
): { ok: true; value: number } | { ok: false; reason: string } {
  const resolved = resolveValueExpr(expr as never, ctx);
  if (!resolved.ok) {
    return resolved;
  }
  if (typeof resolved.value !== 'number' || !Number.isInteger(resolved.value)) {
    return { ok: false, reason: 'ACTION_VALUE_NOT_INTEGER' };
  }
  return { ok: true, value: resolved.value };
}

function resolveString(
  expr: unknown,
  ctx: EffectEvaluationContext<GameState, GameEvent>,
): { ok: true; value: string } | { ok: false; reason: string } {
  const resolved = resolveValueExpr(expr as never, ctx);
  if (!resolved.ok) {
    return resolved;
  }
  if (typeof resolved.value !== 'string' || resolved.value.length === 0) {
    return { ok: false, reason: 'ACTION_VALUE_NOT_ID' };
  }
  return { ok: true, value: resolved.value };
}

function resolvePoint(
  data: unknown,
): { ok: true; value: AimPoint } | { ok: false; reason: string } {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    return { ok: false, reason: 'ACTION_VALUE_NOT_POINT' };
  }
  const record = data as Record<string, unknown>;
  const x = record.x;
  const y = record.y;
  const z = record.z ?? 1;
  if (
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    typeof z !== 'number' ||
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(z)
  ) {
    return { ok: false, reason: 'ACTION_VALUE_NOT_POINT' };
  }
  return { ok: true, value: { x, y, z } };
}

function resolveOriginValue(
  expr: unknown,
  ctx: EffectEvaluationContext<GameState, GameEvent>,
): { ok: true; value: AimPoint } | { ok: false; reason: string } {
  const resolved = resolveValueExpr(expr as never, ctx);
  if (!resolved.ok) {
    return resolved;
  }
  if (typeof resolved.value === 'string') {
    const unit = ctx.state.units.find((entry) => entry.id === resolved.value);
    if (!unit) {
      return { ok: false, reason: `ACTION_ORIGIN_UNIT_NOT_FOUND:${resolved.value}` };
    }
    return {
      ok: true,
      value: {
        x: unit.position.x,
        y: unit.position.y,
        z: unit.position.z ?? 1,
      },
    };
  }
  return resolvePoint(resolved.value);
}

function resolvePersistentDuration(
  actionDuration: DurationSpec | undefined,
  ctx: EffectEvaluationContext<GameState, GameEvent>,
  defaultSpec: DurationSpec | undefined,
): { ok: true; value: RuntimeDuration } | { ok: false; reason: string } {
  if (actionDuration?.kind === 'instant') {
    return { ok: false, reason: 'PERSISTENT_DURATION_CANNOT_BE_INSTANT' };
  }
  const spellDuration =
    ctx.spellDuration && ctx.spellDuration.kind !== 'instant'
      ? ctx.spellDuration
      : undefined;
  const spec: DurationSpec =
    actionDuration ??
    spellDuration ??
    defaultSpec ?? { kind: 'permanent' };
  const runtime = toRuntimeDuration(spec);
  if (!runtime) {
    return { ok: false, reason: 'PERSISTENT_DURATION_INVALID' };
  }
  return { ok: true, value: runtime };
}

function defaultSourceId(
  ctx: EffectEvaluationContext<GameState, GameEvent>,
  state: GameState,
): string | null {
  if (ctx.self && state.units.some((unit) => unit.id === ctx.self)) {
    return ctx.self;
  }
  return ctx.source ?? null;
}

function compiledMapOf(
  services: ActionServices,
  state: GameState,
): CompiledMap | undefined {
  return services.maps?.get(state.map.id);
}

function executeSharedDamage(
  action: Extract<Action, { op: 'damage' }>,
  ctx: EffectEvaluationContext<GameState, GameEvent>,
  runtime: SharedActionRuntime,
): SharedActionResult {
  const target = resolveString(action.target, childContext(ctx, runtime));
  if (!target.ok) {
    return target;
  }
  const initial = runtime.state.units.find((unit) => unit.id === target.value);
  if (!initial || initial.status !== 'active') {
    return { ok: false, reason: `EFFECT_TARGET_NOT_ACTIVE:${target.value}` };
  }
  const sourceId = ctx.source ?? ctx.self ?? target.value;
  const critical = ctx.event.kind === 'AttackRolled' ? ctx.event.critical : false;
  for (const part of action.parts) {
    const current = runtime.state.units.find((unit) => unit.id === target.value);
    if (!current || current.status !== 'active') {
      break;
    }
    const amountResult = evaluateAmount(part.amount, childContext(ctx, runtime), runtime);
    if (!amountResult.ok) {
      return amountResult;
    }
    const applied = dealDamageToUnit(
      runtime.state,
      {
        targetId: target.value,
        amount: Math.max(0, amountResult.value),
        sourceId,
        critical,
        damageType: part.damageType,
      },
      runtime.events,
    );
    if (!applied.ok) {
      return applied;
    }
    runtime.state = applied.state;
    if (applied.killed) {
      break;
    }
  }
  return { ok: true };
}

function executeSharedHeal(
  action: Extract<Action, { op: 'heal' }>,
  ctx: EffectEvaluationContext<GameState, GameEvent>,
  runtime: SharedActionRuntime,
): SharedActionResult {
  const target = resolveString(action.target, childContext(ctx, runtime));
  if (!target.ok) {
    return target;
  }
  const unit = runtime.state.units.find((entry) => entry.id === target.value);
  if (!unit || unit.status !== 'active') {
    return { ok: false, reason: `EFFECT_TARGET_NOT_ACTIVE:${target.value}` };
  }
  const amountResult = evaluateAmount(action.amount, childContext(ctx, runtime), runtime);
  if (!amountResult.ok) {
    return amountResult;
  }
  const sourceId = ctx.source ?? ctx.self ?? target.value;
  const applied = healUnit(
    runtime.state,
    { targetId: target.value, amount: Math.max(0, amountResult.value), sourceId },
    runtime.events,
  );
  if (!applied.ok) {
    return applied;
  }
  runtime.state = applied.state;
  return { ok: true };
}

function executeSharedForEach(
  action: ForEachAction,
  ctx: EffectEvaluationContext<GameState, GameEvent>,
  runtime: SharedActionRuntime,
  services: ActionServices,
): SharedActionResult {
  const over = resolveValueExpr(action.over, childContext(ctx, runtime));
  if (!over.ok) {
    return over;
  }
  if (!Array.isArray(over.value)) {
    return { ok: false, reason: 'FOREACH_OVER_NOT_ARRAY' };
  }
  const items = over.value.slice(0, action.max);
  for (const item of items) {
    if (runtime.limitReached) {
      return { ok: false, reason: 'EFFECT_ACTION_LIMIT' };
    }
    if (typeof item !== 'string' || item.length === 0) {
      return { ok: false, reason: 'FOREACH_ITEM_NOT_ID' };
    }
    const vars = { ...ctx.variables, [action.as]: item };
    for (const child of action.actions) {
      const childCtx = childContext(ctx, runtime, vars);
      const result = executeSharedAction(child, childCtx, runtime, services);
      if (!result.ok) {
        return result;
      }
    }
  }
  return { ok: true };
}

/**
 * 共用动作执行器：condition/area 规则以及 spell/effect 的新增动作。
 * 每个 action（含 forEach 递归子动作）计入一次 actionCount，上限 256。
 */
export function executeSharedAction(
  action: Action,
  ctx: EffectEvaluationContext<GameState, GameEvent>,
  runtime: SharedActionRuntime,
  services: ActionServices,
): SharedActionResult {
  if (runtime.limitReached) {
    return { ok: false, reason: 'EFFECT_ACTION_LIMIT' };
  }
  runtime.actionCount += 1;
  if (runtime.actionCount > SHARED_MAX_ACTIONS) {
    runtime.limitReached = true;
    return { ok: false, reason: 'EFFECT_ACTION_LIMIT' };
  }
  const activeCtx = childContext(ctx, runtime);
  switch (action.op) {
    case 'damage':
      return executeSharedDamage(action, activeCtx, runtime);
    case 'heal':
      return executeSharedHeal(action, activeCtx, runtime);
    case 'forEach':
      return executeSharedForEach(action, activeCtx, runtime, services);
    case 'applyCondition': {
      const target = resolveString(action.target, activeCtx);
      if (!target.ok) {
        return target;
      }
      const definition = services.conditions?.get(action.conditionId);
      if (!definition) {
        return { ok: false, reason: `UNKNOWN_CONDITION:${action.conditionId}` };
      }
      let level: number | undefined;
      if (action.level !== undefined) {
        const resolved = resolveInteger(action.level, activeCtx);
        if (!resolved.ok) {
          return resolved;
        }
        level = resolved.value;
      }
      const duration = resolvePersistentDuration(
        action.duration,
        activeCtx,
        definition.defaultDuration,
      );
      if (!duration.ok) {
        return duration;
      }
      const result = applyCondition(runtime.state, services.conditions, {
        targetId: target.value,
        conditionId: action.conditionId,
        sourceId: defaultSourceId(activeCtx, runtime.state),
        level,
        duration: duration.value,
      });
      if (!result.ok) {
        return result;
      }
      runtime.state = result.state;
      runtime.events.push(...result.events);
      return { ok: true };
    }
    case 'changeConditionLevel': {
      const target = resolveString(action.target, activeCtx);
      if (!target.ok) {
        return target;
      }
      const value = resolveInteger(action.value, activeCtx);
      if (!value.ok) {
        return value;
      }
      const result = changeConditionLevel(runtime.state, services.conditions, {
        targetId: target.value,
        conditionId: action.conditionId,
        mode: action.mode,
        value: value.value,
      });
      if (!result.ok) {
        return result;
      }
      runtime.state = result.state;
      runtime.events.push(...result.events);
      return { ok: true };
    }
    case 'removeCondition': {
      const target = resolveString(action.target, activeCtx);
      if (!target.ok) {
        return target;
      }
      const result = removeCondition(runtime.state, services.conditions, {
        targetId: target.value,
        conditionId: action.conditionId,
        reason: 'removed',
      });
      if (!result.ok) {
        return result;
      }
      runtime.state = result.state;
      runtime.events.push(...result.events);
      return { ok: true };
    }
    case 'createAreaEffect': {
      const definition = services.areaEffects?.get(action.areaId);
      if (!definition) {
        return { ok: false, reason: `UNKNOWN_AREA_EFFECT:${action.areaId}` };
      }
      const origin = resolveOriginValue(action.origin, activeCtx);
      if (!origin.ok) {
        return origin;
      }
      const cellsResolved = resolveValueExpr(action.cells, activeCtx);
      if (!cellsResolved.ok) {
        return cellsResolved;
      }
      const duration = resolvePersistentDuration(
        action.duration,
        activeCtx,
        definition.defaultDuration,
      );
      if (!duration.ok) {
        return duration;
      }
      let sourceId: string | null = defaultSourceId(activeCtx, runtime.state);
      if (action.sourceId !== undefined) {
        const resolvedSource = resolveValueExpr(action.sourceId, activeCtx);
        if (!resolvedSource.ok) {
          return resolvedSource;
        }
        sourceId =
          typeof resolvedSource.value === 'string' && resolvedSource.value.length > 0
            ? resolvedSource.value
            : null;
      }
      const result = createAreaEffect(
        runtime.state,
        services.areaEffects,
        compiledMapOf(services, runtime.state),
        {
          areaId: action.areaId,
          origin: origin.value,
          cells: cellsResolved.value,
          sourceId,
          duration: duration.value,
        },
      );
      if (!result.ok) {
        return result;
      }
      runtime.state = result.state;
      runtime.events.push(...result.events);
      return { ok: true };
    }
    case 'moveAreaEffect': {
      const target = resolveString(action.target, activeCtx);
      if (!target.ok) {
        return target;
      }
      const origin = resolveOriginValue(action.origin, activeCtx);
      if (!origin.ok) {
        return origin;
      }
      const cellsResolved = resolveValueExpr(action.cells, activeCtx);
      if (!cellsResolved.ok) {
        return cellsResolved;
      }
      const result = moveAreaEffect(
        runtime.state,
        services.areaEffects,
        compiledMapOf(services, runtime.state),
        {
          targetId: target.value,
          origin: origin.value,
          cells: cellsResolved.value,
        },
      );
      if (!result.ok) {
        return result;
      }
      runtime.state = result.state;
      runtime.events.push(...result.events);
      return { ok: true };
    }
    case 'removeAreaEffect': {
      const target = resolveString(action.target, activeCtx);
      if (!target.ok) {
        return target;
      }
      const reason =
        action.reason === 'expired' || action.reason === 'dispersed'
          ? action.reason
          : 'removed';
      const result = removeAreaEffect(runtime.state, services.areaEffects, {
        targetId: target.value,
        reason,
      });
      if (!result.ok) {
        return result;
      }
      runtime.state = result.state;
      runtime.events.push(...result.events);
      return { ok: true };
    }
    case 'pushUnit': {
      const target = resolveString(action.target, activeCtx);
      if (!target.ok) {
        return target;
      }
      const origin = resolveOriginValue(action.origin, activeCtx);
      if (!origin.ok) {
        return origin;
      }
      const distance = resolveInteger(action.distanceFt, activeCtx);
      if (!distance.ok) {
        return distance;
      }
      const result = pushUnit(runtime.state, compiledMapOf(services, runtime.state), {
        targetId: target.value,
        origin: origin.value,
        distanceFt: distance.value,
      });
      if (!result.ok) {
        return result;
      }
      runtime.state = result.state;
      runtime.events.push(...result.events);
      return { ok: true };
    }
    case 'damageObject': {
      const target = resolveString(action.target, activeCtx);
      if (!target.ok) {
        return target;
      }
      const amount = evaluateAmount(action.amount, activeCtx, runtime);
      if (!amount.ok) {
        return amount;
      }
      const result = damageObject(
        runtime.state,
        compiledMapOf(services, runtime.state),
        {
          objectId: target.value,
          sourceId: defaultSourceId(activeCtx, runtime.state),
          amount: Math.max(0, amount.value),
          damageType: action.damageType,
        },
      );
      if (!result.ok) {
        return result;
      }
      runtime.state = result.state;
      runtime.events.push(...result.events);
      return { ok: true };
    }
    default:
      return { ok: false, reason: 'UNKNOWN_ACTION_OP' };
  }
}

/** 共用执行器：供旧 Effect/Spell 执行器复用；空导出保留模块引用稳定。 */
export const SHARED_ACTION_MAX_DEPTH = 8;
