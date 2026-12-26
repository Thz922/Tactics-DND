import type {
  Action,
  AmountExpr,
  EffectDefinition,
  ForEachAction,
} from '../../../../shared/effect.ts';
import type { JsonValue } from '../../../../shared/probe.ts';
import type {
  EffectInstance,
  GameEvent,
  GameState,
} from '../../../../shared/state.ts';
import type { EffectRegistry } from '../../../core/effects/contract.ts';
import type { EffectEvaluationContext } from '../../../core/effects/contract.ts';
import { evaluateDiceExpression } from '../../../core/dice/index.ts';
import { collectTriggerEvents, evaluateTrigger } from '../../../core/effects/trigger.ts';
import { resolveValueExpr } from '../../../core/effects/value.ts';
import { dnd2024Probes } from '../probes/index.ts';
import {
  executeSharedAction,
  type ActionServices,
} from '../actions.ts';
import { dealDamageToUnit, healUnit } from './mutations.ts';

const MAX_EFFECTS_PER_EVENT = 64;
const MAX_ACTIONS_PER_EVENT = 256;

interface EffectCandidate {
  unitIndex: number;
  effectIndex: number;
  ownerId: string;
  instance: EffectInstance;
  definition: EffectDefinition;
}

interface ActionRuntime {
  state: GameState;
  events: GameEvent[];
  actionCount: number;
  limitReached: boolean;
}

type ActionResult = { ok: true } | { ok: false; reason: string };

function pushEffectSkipped(
  events: GameEvent[],
  effectId: string,
  ownerId: string | null,
  reason: string,
): void {
  events.push({ kind: 'EffectSkipped', effectId, ownerId, reason });
}

function eventRefs(event: GameEvent): { source: string | null; target: string | null } {
  return dnd2024Probes.eventRefs?.(event) ?? { source: null, target: null };
}

function contextFor(
  runtime: ActionRuntime,
  event: GameEvent,
  self: string | null,
  source: string | null,
  target: string | null,
  variables: Readonly<Record<string, JsonValue>>,
): EffectEvaluationContext<GameState, GameEvent> {
  return {
    state: runtime.state,
    event,
    self,
    source,
    target,
    args: {},
    variables,
    probes: dnd2024Probes,
  };
}

function evaluateAmount(
  amount: AmountExpr,
  ctx: EffectEvaluationContext<GameState, GameEvent>,
  runtime: ActionRuntime,
): { ok: true; value: number } | { ok: false; reason: string } {
  if (typeof amount === 'string') {
    const rolled = evaluateDiceExpression(amount, runtime.state.rng);
    if (!rolled.ok) {
      return { ok: false, reason: rolled.reason ?? 'DICE_ROLL_FAILED' };
    }
    runtime.state = { ...runtime.state, rng: rolled.rng };
    return { ok: true, value: rolled.total };
  }
  const resolved = resolveValueExpr(amount, ctx);
  if (!resolved.ok) {
    return resolved;
  }
  if (typeof resolved.value !== 'number' || !Number.isInteger(resolved.value)) {
    return { ok: false, reason: 'EFFECT_AMOUNT_NOT_INTEGER' };
  }
  return { ok: true, value: resolved.value };
}

function resolveTarget(
  target: unknown,
  ctx: EffectEvaluationContext<GameState, GameEvent>,
): { ok: true; unitId: string } | { ok: false; reason: string } {
  const resolved = resolveValueExpr(target as never, ctx);
  if (!resolved.ok) {
    return resolved;
  }
  if (typeof resolved.value !== 'string' || resolved.value.length === 0) {
    return { ok: false, reason: 'EFFECT_TARGET_NOT_UNIT_ID' };
  }
  return { ok: true, unitId: resolved.value };
}

function executeDamage(
  action: Extract<Action, { op: 'damage' }>,
  ctx: EffectEvaluationContext<GameState, GameEvent>,
  runtime: ActionRuntime,
): ActionResult {
  const target = resolveTarget(action.target, ctx);
  if (!target.ok) {
    return target;
  }
  const initial = runtime.state.units.find((unit) => unit.id === target.unitId);
  if (!initial || initial.status !== 'active') {
    return { ok: false, reason: `EFFECT_TARGET_NOT_ACTIVE:${target.unitId}` };
  }

  const sourceId = ctx.source ?? ctx.self ?? target.unitId;
  const critical = ctx.event.kind === 'AttackRolled' ? ctx.event.critical : false;

  for (const part of action.parts) {
    const current = runtime.state.units.find((unit) => unit.id === target.unitId);
    if (!current || current.status !== 'active') {
      break;
    }
    const amountResult = evaluateAmount(part.amount, ctx, runtime);
    if (!amountResult.ok) {
      return amountResult;
    }
    const applied = dealDamageToUnit(
      runtime.state,
      {
        targetId: target.unitId,
        amount: amountResult.value,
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

function executeHeal(
  action: Extract<Action, { op: 'heal' }>,
  ctx: EffectEvaluationContext<GameState, GameEvent>,
  runtime: ActionRuntime,
): ActionResult {
  const target = resolveTarget(action.target, ctx);
  if (!target.ok) {
    return target;
  }
  const unit = runtime.state.units.find((candidate) => candidate.id === target.unitId);
  if (!unit || unit.status !== 'active') {
    return { ok: false, reason: `EFFECT_TARGET_NOT_ACTIVE:${target.unitId}` };
  }
  const amountResult = evaluateAmount(action.amount, ctx, runtime);
  if (!amountResult.ok) {
    return amountResult;
  }
  const sourceId = ctx.source ?? ctx.self ?? target.unitId;
  const applied = healUnit(
    runtime.state,
    { targetId: target.unitId, amount: amountResult.value, sourceId },
    runtime.events,
  );
  if (!applied.ok) {
    return applied;
  }
  runtime.state = applied.state;
  return { ok: true };
}

function executeAction(
  action: Action,
  ctx: EffectEvaluationContext<GameState, GameEvent>,
  runtime: ActionRuntime,
  services: ActionServices,
): ActionResult {
  if (runtime.limitReached) {
    return { ok: false, reason: 'EFFECT_ACTION_LIMIT' };
  }
  runtime.actionCount += 1;
  if (runtime.actionCount > MAX_ACTIONS_PER_EVENT) {
    runtime.limitReached = true;
    return { ok: false, reason: 'EFFECT_ACTION_LIMIT' };
  }

  switch (action.op) {
    case 'damage':
      return executeDamage(action, ctx, runtime);
    case 'heal':
      return executeHeal(action, ctx, runtime);
    case 'forEach':
      return executeForEach(action, ctx, runtime, services);
    default: {
      const sharedRuntime = {
        state: runtime.state,
        events: runtime.events,
        actionCount: runtime.actionCount,
        limitReached: runtime.limitReached,
      };
      const result = executeSharedAction(
        action,
        { ...ctx, state: runtime.state },
        sharedRuntime,
        services,
      );
      runtime.state = sharedRuntime.state;
      runtime.actionCount = sharedRuntime.actionCount;
      runtime.limitReached = sharedRuntime.limitReached;
      return result;
    }
  }
}

function executeForEach(
  action: ForEachAction,
  ctx: EffectEvaluationContext<GameState, GameEvent>,
  runtime: ActionRuntime,
  services: ActionServices,
): ActionResult {
  const over = resolveValueExpr(action.over, ctx);
  if (!over.ok) {
    return over;
  }
  if (!Array.isArray(over.value)) {
    return { ok: false, reason: 'FOREACH_OVER_NOT_ARRAY' };
  }
  const items = over.value.slice(0, action.max);
  let firstFailure: string | null = null;
  for (const item of items) {
    if (runtime.limitReached) {
      return { ok: false, reason: 'EFFECT_ACTION_LIMIT' };
    }
    if (typeof item !== 'string' || item.length === 0) {
      firstFailure ??= 'FOREACH_ITEM_NOT_UNIT_ID';
      continue;
    }
    const variables: Record<string, JsonValue> = { ...ctx.variables, [action.as]: item };
    for (const child of action.actions) {
      const childContext = contextFor(
        runtime,
        ctx.event,
        ctx.self,
        ctx.source,
        ctx.target,
        variables,
      );
      const result = executeAction(child, childContext, runtime, services);
      if (!result.ok) {
        firstFailure ??= result.reason;
        break;
      }
    }
  }
  return firstFailure ? { ok: false, reason: firstFailure } : { ok: true };
}

/**
 * 处理一个事件上所有已挂载的 2024 Effect。
 * 顺序：priority 降序 → definition id → owner 单位顺序 → effects 数组顺序。
 */
export function applyAttachedEffects(
  state: GameState,
  event: GameEvent,
  registry: EffectRegistry | undefined,
  services: ActionServices = {},
): { state: GameState; events: GameEvent[] } {
  if (!registry || state.units.every((unit) => unit.effects.length === 0)) {
    return { state, events: [] };
  }

  const candidates: EffectCandidate[] = [];
  state.units.forEach((unit, unitIndex) => {
    if (unit.status !== 'active') {
      return;
    }
    unit.effects.forEach((instance, effectIndex) => {
      const definition = registry.get(instance.effectId);
      if (!definition) {
        return;
      }
      candidates.push({
        unitIndex,
        effectIndex,
        ownerId: unit.id,
        instance,
        definition,
      });
    });
  });

  candidates.sort((a, b) => {
    const priorityDiff = (b.definition.priority ?? 0) - (a.definition.priority ?? 0);
    if (priorityDiff !== 0) {
      return priorityDiff;
    }
    if (a.definition.id !== b.definition.id) {
      return a.definition.id < b.definition.id ? -1 : 1;
    }
    if (a.unitIndex !== b.unitIndex) {
      return a.unitIndex - b.unitIndex;
    }
    return a.effectIndex - b.effectIndex;
  });

  const eventSubscriptionCache = new Map<string, string[]>();
  const refs = eventRefs(event);
  let workingState = state;
  const allEvents: GameEvent[] = [];
  let triggeredCount = 0;

  for (const candidate of candidates) {
    const owner = workingState.units.find((unit) => unit.id === candidate.ownerId);
    if (!owner || owner.status !== 'active') {
      continue;
    }

    const definition = candidate.definition;
    const subscribed =
      eventSubscriptionCache.get(definition.id) ??
      collectTriggerEvents(definition.trigger);
    eventSubscriptionCache.set(definition.id, subscribed);
    if (!subscribed.includes(event.kind)) {
      continue;
    }

    if (triggeredCount >= MAX_EFFECTS_PER_EVENT) {
      pushEffectSkipped(allEvents, definition.id, candidate.ownerId, 'EFFECT_EVENT_LIMIT');
      continue;
    }

    const runtime: ActionRuntime = {
      state: workingState,
      events: [],
      actionCount: 0,
      limitReached: false,
    };
    const baseContext = contextFor(
      runtime,
      event,
      candidate.ownerId,
      refs.source,
      refs.target,
      {},
    );

    const triggerResult = evaluateTrigger(definition.trigger, baseContext);
    if (!triggerResult.ok) {
      pushEffectSkipped(runtime.events, definition.id, candidate.ownerId, triggerResult.reason);
      workingState = runtime.state;
      allEvents.push(...runtime.events);
      continue;
    }
    if (!triggerResult.value) {
      continue;
    }

    triggeredCount += 1;
    const triggerEventStart = runtime.events.length;
    let anyActionApplied = false;
    for (const action of definition.actions) {
      const actionContext = contextFor(
        runtime,
        event,
        candidate.ownerId,
        refs.source,
        refs.target,
        {},
      );
      const actionResult = executeAction(action, actionContext, runtime, services);
      if (!actionResult.ok) {
        pushEffectSkipped(runtime.events, definition.id, candidate.ownerId, actionResult.reason);
      } else {
        anyActionApplied = true;
      }
    }
    if (anyActionApplied) {
      runtime.events.splice(triggerEventStart, 0, {
        kind: 'EffectTriggered',
        effectId: definition.id,
        effectName: definition.name,
        ownerId: candidate.ownerId,
        sourceId: refs.source,
        targetId: refs.target,
      });
    }
    workingState = runtime.state;
    allEvents.push(...runtime.events);
  }

  return { state: workingState, events: allEvents };
}
