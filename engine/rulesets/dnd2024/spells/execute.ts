import type { AbilityKey, GameEvent, GameState } from '../../../../shared/state.ts';
import type { Action } from '../../../../shared/effect.ts';
import { isCreature } from '../../../../shared/state.ts';
import type { JsonValue } from '../../../../shared/probe.ts';
import type {
  ScaledAmount,
  SpellAction,
  SpellAmountExpr,
  SpellDamageAction,
  SpellDefinition,
  SpellEffectClause,
  SpellForEachAction,
  SpellHealAction,
} from '../../../../shared/spell.ts';
import type {
  EffectEvaluationContext,
  EffectRegistry,
} from '../../../core/effects/contract.ts';
import { resolveValueExpr } from '../../../core/effects/value.ts';
import {
  evaluateScaledAmount,
  resolveScalingSteps,
} from '../../../core/dice/index.ts';
import { rollD20 } from '../../../../shared/rng.ts';
import { armorClass, rollBonusEntries, saveBonus } from '../derive/index.ts';
import { spellAttackBonus, spellSaveDcFor } from '../derive/spell.ts';
import { dnd2024Probes } from '../probes/index.ts';
import { dealDamageToUnit, healUnit } from '../effects/mutations.ts';
import {
  executeSharedAction,
  type ActionServices,
} from '../actions.ts';
import type { ResolvedSpellTargeting } from './targeting.ts';

export interface SpellExecutionInput {
  state: GameState;
  spell: SpellDefinition;
  casterId: string;
  sourceId: string | null;
  ability: AbilityKey;
  slotLevel: number;
  /** 升环数目（slotLevel - 基础环；戏法为 0），显式传入缩放求值。 */
  upcast: number;
  casterLevel: number;
  abilityMod: number;
  targeting: ResolvedSpellTargeting;
  castEvent: GameEvent;
  effects?: EffectRegistry;
  services?: ActionServices;
}

export interface SpellExecutionResult {
  state: GameState;
  events: GameEvent[];
}

type ActionResult = { ok: true } | { ok: false; reason: string };

interface SpellRuntime {
  state: GameState;
  events: GameEvent[];
  input: SpellExecutionInput;
  casterLevel: number;
  baseVariables: Record<string, JsonValue>;
  rollCache: Map<string, { ok: true; values: number[] } | { ok: false; reason: string }>;
  actionCount: number;
  limitReached: boolean;
}

function isScaledAmount(amount: SpellAmountExpr): amount is ScaledAmount {
  return typeof amount === 'object' && amount !== null && 'base' in amount;
}

function contextFor(
  runtime: SpellRuntime,
  variables: Readonly<Record<string, JsonValue>>,
  target: string | null,
): EffectEvaluationContext<GameState, GameEvent> {
  return {
    state: runtime.state,
    event: runtime.input.castEvent,
    self: runtime.input.casterId,
    source: runtime.input.casterId,
    target,
    args: runtime.input.targeting.tokens.args as Record<string, JsonValue>,
    variables,
    probes: dnd2024Probes,
    spellDuration: runtime.input.spell.duration,
  };
}

function rollAmount(
  amount: SpellAmountExpr,
  ctx: EffectEvaluationContext<GameState, GameEvent>,
  runtime: SpellRuntime,
  critical: boolean,
): { ok: true; value: number } | { ok: false; reason: string } {
  if (typeof amount === 'string') {
    const rolled = evaluateScaledAmount(
      { base: amount, perStep: null, steps: 0, bonus: 0 },
      runtime.state.rng,
      { critical },
    );
    if (!rolled.ok) {
      return rolled;
    }
    runtime.state = { ...runtime.state, rng: rolled.rng };
    return { ok: true, value: rolled.total };
  }
  if (isScaledAmount(amount)) {
    let bonus = 0;
    if (amount.bonus !== undefined) {
      const resolved = resolveValueExpr(amount.bonus, ctx);
      if (!resolved.ok) {
        return resolved;
      }
      if (typeof resolved.value !== 'number' || !Number.isInteger(resolved.value)) {
        return { ok: false, reason: 'SPELL_AMOUNT_BONUS_NOT_INTEGER' };
      }
      bonus = resolved.value;
    }
    let steps = 0;
    if (amount.scaling) {
      const resolvedSteps = resolveScalingSteps(amount.scaling, {
        spellLevel: runtime.input.spell.level,
        slotLevel: runtime.input.slotLevel,
        upcast: runtime.input.upcast,
        casterLevel: runtime.casterLevel,
      });
      if (!resolvedSteps.ok) {
        return resolvedSteps;
      }
      steps = resolvedSteps.steps;
    }
    const rolled = evaluateScaledAmount(
      {
        base: amount.base,
        perStep: amount.scaling?.perStep ?? null,
        steps,
        bonus,
      },
      runtime.state.rng,
      { critical },
    );
    if (!rolled.ok) {
      return rolled;
    }
    runtime.state = { ...runtime.state, rng: rolled.rng };
    return { ok: true, value: rolled.total };
  }
  const resolved = resolveValueExpr(amount, ctx);
  if (!resolved.ok) {
    return resolved;
  }
  if (typeof resolved.value !== 'number' || !Number.isInteger(resolved.value)) {
    return { ok: false, reason: 'SPELL_AMOUNT_NOT_INTEGER' };
  }
  return { ok: true, value: resolved.value };
}

function resolveUnitId(
  expr: unknown,
  ctx: EffectEvaluationContext<GameState, GameEvent>,
): { ok: true; unitId: string } | { ok: false; reason: string } {
  const resolved = resolveValueExpr(expr as never, ctx);
  if (!resolved.ok) {
    return resolved;
  }
  if (typeof resolved.value !== 'string' || resolved.value.length === 0) {
    return { ok: false, reason: 'SPELL_TARGET_NOT_UNIT_ID' };
  }
  return { ok: true, unitId: resolved.value };
}

function rollDamageParts(
  parts: SpellDamageAction['parts'],
  ctx: EffectEvaluationContext<GameState, GameEvent>,
  runtime: SpellRuntime,
  critical: boolean,
): { ok: true; values: number[] } | { ok: false; reason: string } {
  const values: number[] = [];
  for (const part of parts) {
    const rolled = rollAmount(part.amount, ctx, runtime, critical);
    if (!rolled.ok) {
      return rolled;
    }
    values.push(Math.max(0, rolled.value));
  }
  return { ok: true, values };
}

function executeDamage(
  action: SpellDamageAction,
  ctx: EffectEvaluationContext<GameState, GameEvent>,
  runtime: SpellRuntime,
  pathKey: string,
): ActionResult {
  const target = resolveUnitId(action.target, ctx);
  if (!target.ok) {
    return target;
  }
  const targetUnit = runtime.state.units.find((unit) => unit.id === target.unitId);
  if (!targetUnit || targetUnit.status !== 'active') {
    return { ok: false, reason: `SPELL_TARGET_NOT_ACTIVE:${target.unitId}` };
  }
  const caster = runtime.state.units.find((unit) => unit.id === runtime.input.casterId);
  if (!caster || caster.status !== 'active' || !isCreature(caster)) {
    return { ok: false, reason: 'SPELL_CASTER_NOT_ACTIVE' };
  }

  const resolution = action.resolution;
  let critical = false;
  let half = false;

  if (resolution?.kind === 'attack') {
    if (!isCreature(targetUnit)) {
      return { ok: false, reason: 'SPELL_TARGET_NOT_CREATURE' };
    }
    const roll = rollD20(runtime.state.rng);
    runtime.state = { ...runtime.state, rng: roll.rng };
    const bonus = spellAttackBonus(caster, runtime.input.ability);
    const total = roll.value + bonus.final;
    const ac = armorClass(targetUnit).final;
    critical = roll.value === 20;
    const hit = critical || (roll.value !== 1 && total >= ac);
    runtime.events.push({
      kind: 'SpellAttackRolled',
      casterId: caster.id,
      spellId: runtime.input.spell.id,
      targetId: targetUnit.id,
      d20: roll.value,
      total,
      ac,
      hit,
      critical,
      bonusBreakdown: rollBonusEntries(bonus),
    });
    if (!hit) {
      return { ok: true };
    }
  } else if (resolution?.kind === 'save') {
    if (!isCreature(targetUnit)) {
      return { ok: false, reason: 'SPELL_TARGET_NOT_CREATURE' };
    }
    const roll = rollD20(runtime.state.rng);
    runtime.state = { ...runtime.state, rng: roll.rng };
    const bonus = saveBonus(targetUnit, resolution.ability);
    const total = roll.value + bonus.final;
    const dc = spellSaveDcFor(caster, runtime.input.ability).final;
    // 自然 1 无论加值必定大失败（豁免失败、不半伤）；其余按总值 vs DC。
    const success = roll.value !== 1 && total >= dc;
    runtime.events.push({
      kind: 'SavingThrowRolled',
      casterId: caster.id,
      spellId: runtime.input.spell.id,
      targetId: targetUnit.id,
      ability: resolution.ability,
      d20: roll.value,
      total,
      dc,
      success,
      bonusBreakdown: rollBonusEntries(bonus),
    });
    if (success) {
      if (resolution.onSuccess === 'none') {
        return { ok: true };
      }
      half = true;
    }
  }

  let values: number[];
  if (resolution?.kind === 'attack') {
    const rolled = rollDamageParts(action.parts, ctx, runtime, critical);
    if (!rolled.ok) {
      return rolled;
    }
    values = rolled.values;
  } else {
    const cached = runtime.rollCache.get(pathKey);
    if (cached) {
      if (!cached.ok) {
        return cached;
      }
      values = cached.values;
    } else {
      const rolled = rollDamageParts(action.parts, ctx, runtime, false);
      runtime.rollCache.set(pathKey, rolled);
      if (!rolled.ok) {
        return rolled;
      }
      values = rolled.values;
    }
  }

  for (const [index, part] of action.parts.entries()) {
    const current = runtime.state.units.find((unit) => unit.id === target.unitId);
    if (!current || current.status !== 'active') {
      break;
    }
    let amount = values[index] ?? 0;
    if (half) {
      amount = Math.floor(amount / 2);
    }
    const applied = dealDamageToUnit(
      runtime.state,
      {
        targetId: target.unitId,
        amount,
        sourceId: runtime.input.casterId,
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
  action: SpellHealAction,
  ctx: EffectEvaluationContext<GameState, GameEvent>,
  runtime: SpellRuntime,
): ActionResult {
  const target = resolveUnitId(action.target, ctx);
  if (!target.ok) {
    return target;
  }
  const targetUnit = runtime.state.units.find((unit) => unit.id === target.unitId);
  if (!targetUnit || targetUnit.status !== 'active') {
    return { ok: false, reason: `SPELL_TARGET_NOT_ACTIVE:${target.unitId}` };
  }
  const rolled = rollAmount(action.amount, ctx, runtime, false);
  if (!rolled.ok) {
    return rolled;
  }
  const applied = healUnit(
    runtime.state,
    {
      targetId: target.unitId,
      amount: rolled.value,
      sourceId: runtime.input.casterId,
    },
    runtime.events,
  );
  if (!applied.ok) {
    return applied;
  }
  runtime.state = applied.state;
  return { ok: true };
}

function executeForEach(
  action: SpellForEachAction,
  ctx: EffectEvaluationContext<GameState, GameEvent>,
  runtime: SpellRuntime,
  pathKey: string,
): ActionResult {
  const over = resolveValueExpr(action.over, ctx);
  if (!over.ok) {
    return over;
  }
  if (!Array.isArray(over.value)) {
    return { ok: false, reason: 'FOREACH_OVER_NOT_ARRAY' };
  }
  if (over.value.length > action.max) {
    return { ok: false, reason: 'FOREACH_MAX_EXCEEDED' };
  }
  for (const item of over.value) {
    if (typeof item !== 'string' || item.length === 0) {
      return { ok: false, reason: 'FOREACH_ITEM_NOT_UNIT_ID' };
    }
    const variables: Record<string, JsonValue> = { ...runtime.baseVariables, [action.as]: item };
    for (const [childIndex, child] of action.actions.entries()) {
      const childContext = contextFor(runtime, variables, ctx.target);
      const result = executeAction(
        child,
        childContext,
        runtime,
        `${pathKey}.${childIndex}`,
      );
      if (!result.ok) {
        return result;
      }
    }
  }
  return { ok: true };
}

function executeAction(
  action: SpellAction,
  ctx: EffectEvaluationContext<GameState, GameEvent>,
  runtime: SpellRuntime,
  pathKey: string,
): ActionResult {
  switch (action.op) {
    case 'damage':
      return executeDamage(action, ctx, runtime, pathKey);
    case 'heal':
      return executeHeal(action, ctx, runtime);
    case 'forEach':
      return executeForEach(action, ctx, runtime, pathKey);
    default: {
      const sharedRuntime = {
        state: runtime.state,
        events: runtime.events,
        actionCount: runtime.actionCount,
        limitReached: runtime.limitReached,
      };
      const result = executeSharedAction(
        action as unknown as Action,
        { ...ctx, state: runtime.state },
        sharedRuntime,
        runtime.input.services ?? {},
      );
      runtime.state = sharedRuntime.state;
      runtime.actionCount = sharedRuntime.actionCount;
      runtime.limitReached = sharedRuntime.limitReached;
      return result;
    }
  }
}

function executeClause(
  clause: SpellEffectClause,
  clauseIndex: number,
  runtime: SpellRuntime,
): ActionResult {
  const primaryTarget = runtime.input.targeting.targets[0] ?? null;
  const baseCtx = contextFor(runtime, runtime.baseVariables, primaryTarget);
  if (clause.condition !== undefined) {
    const condition = resolveValueExpr(clause.condition, baseCtx);
    if (!condition.ok) {
      return condition;
    }
    if (typeof condition.value !== 'boolean') {
      return { ok: false, reason: 'SPELL_CONDITION_NOT_BOOLEAN' };
    }
    if (!condition.value) {
      return { ok: true };
    }
  }
  let actions: SpellAction[] | null = null;
  if (clause.actions) {
    actions = clause.actions;
  } else if (clause.effectId) {
    const definition = runtime.input.effects?.get(clause.effectId);
    if (!definition) {
      return { ok: false, reason: `UNKNOWN_EFFECT:${clause.effectId}` };
    }
    actions = definition.actions as unknown as SpellAction[];
  }
  if (!actions) {
    return { ok: false, reason: 'SPELL_CLAUSE_EMPTY' };
  }
  for (const [actionIndex, action] of actions.entries()) {
    const ctx = contextFor(runtime, runtime.baseVariables, primaryTarget);
    const result = executeAction(
      action,
      ctx,
      runtime,
      `${clauseIndex}.${actionIndex}`,
    );
    if (!result.ok) {
      return result;
    }
  }
  return { ok: true };
}

/**
 * 执行 spell.effects[]。clause 运行期错误转为 EffectSkipped，不回滚已提交资源。
 * 同一 damage 动作节点在一次施法中只掷一次伤害骰（区域豁免 half 语义）。
 */
export function executeSpellEffects(input: SpellExecutionInput): SpellExecutionResult {
  const variables: Record<string, JsonValue> = {
    spell: input.targeting.tokens.spell as unknown as JsonValue,
    targets: input.targeting.targets as unknown as JsonValue,
    area: input.targeting.area as unknown as JsonValue,
  };
  const runtime: SpellRuntime = {
    state: input.state,
    events: [],
    input,
    casterLevel: input.casterLevel,
    baseVariables: variables,
    rollCache: new Map(),
    actionCount: 0,
    limitReached: false,
  };
  for (const [clauseIndex, clause] of input.spell.effects.entries()) {
    const result = executeClause(clause, clauseIndex, runtime);
    if (!result.ok) {
      runtime.events.push({
        kind: 'EffectSkipped',
        effectId: `${input.spell.id}#${clause.id}`,
        ownerId: input.casterId,
        reason: result.reason,
      });
    }
  }
  return { state: runtime.state, events: runtime.events };
}
