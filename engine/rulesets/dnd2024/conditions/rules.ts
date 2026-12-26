import type { ConditionDefinition } from '../../../../shared/condition.ts';
import type { GameEvent, GameState } from '../../../../shared/state.ts';
import { isCreature } from '../../../../shared/state.ts';
import type { ConditionRegistry } from '../../../core/conditions/contract.ts';
import type { EffectEvaluationContext } from '../../../core/effects/contract.ts';
import { evaluateTrigger } from '../../../core/effects/trigger.ts';
import { dnd2024Probes } from '../probes/index.ts';
import {
  executeSharedAction,
  newSharedActionRuntime,
  type ActionServices,
} from '../actions.ts';
import { conditionLevelEntry } from './mutations.ts';

const MAX_CONDITION_RULES_PER_EVENT = 64;

function eventRefs(event: GameEvent): { source: string | null; target: string | null } {
  return dnd2024Probes.eventRefs?.(event) ?? { source: null, target: null };
}

function conditionVariable(
  definition: ConditionDefinition,
  instance: {
    id: string;
    conditionId: string;
    level: number;
    sourceId: string | null;
    duration: { kind: string; remaining: number | null };
  },
): Record<string, unknown> {
  const entry = conditionLevelEntry(definition, instance.level);
  return {
    instanceId: instance.id,
    conditionId: instance.conditionId,
    level: instance.level,
    maxLevel: definition.levels.length,
    name: definition.name,
    levelName: entry?.name ?? null,
    sourceId: instance.sourceId,
    duration: { ...instance.duration },
  };
}

/**
 * 事件后置条件规则求值：单位顺序 → 当前 conditions 快照 → 当前级别 rules 顺序。
 * 每个规则动作走共用执行器，追加事件进入队列，受事件深度/数量上限保护。
 */
export function applyConditionRules(
  state: GameState,
  event: GameEvent,
  registry: ConditionRegistry | undefined,
  services: ActionServices,
): { state: GameState; events: GameEvent[] } {
  if (!registry) {
    return { state, events: [] };
  }
  const targets: Array<{ unitId: string; instanceId: string }> = [];
  for (const unit of state.units) {
    if (!isCreature(unit) || unit.status !== 'active') {
      continue;
    }
    for (const instance of unit.conditions) {
      targets.push({ unitId: unit.id, instanceId: instance.id });
    }
  }
  if (targets.length === 0) {
    return { state, events: [] };
  }
  const refs = eventRefs(event);
  let workingState = state;
  const allEvents: GameEvent[] = [];
  let triggered = 0;

  for (const target of targets) {
    const unit = workingState.units.find((entry) => entry.id === target.unitId);
    if (!unit || !isCreature(unit) || unit.status !== 'active') {
      continue;
    }
    const instance = unit.conditions.find((entry) => entry.id === target.instanceId);
    if (!instance) {
      continue;
    }
    const definition = registry.get(instance.conditionId);
    if (!definition) {
      continue;
    }
    const levelEntry = conditionLevelEntry(definition, instance.level);
    if (!levelEntry) {
      continue;
    }
    for (const rule of levelEntry.rules) {
      const runtime = newSharedActionRuntime(workingState, []);
      const ctx: EffectEvaluationContext<GameState, GameEvent> = {
        state: runtime.state,
        event,
        self: target.unitId,
        source: instance.sourceId ?? refs.source,
        target: refs.target,
        args: {},
        variables: {
          condition: conditionVariable(definition, instance) as never,
        },
        probes: dnd2024Probes,
        spellDuration: null,
      };
      const triggerResult = evaluateTrigger(rule.trigger, ctx);
      if (!triggerResult.ok) {
        runtime.events.push({
          kind: 'EffectSkipped',
          effectId: `${definition.id}#${rule.id}`,
          ownerId: target.unitId,
          reason: triggerResult.reason,
        });
        workingState = runtime.state;
        allEvents.push(...runtime.events);
        continue;
      }
      if (!triggerResult.value) {
        continue;
      }
      if (triggered >= MAX_CONDITION_RULES_PER_EVENT) {
        runtime.events.push({
          kind: 'EffectSkipped',
          effectId: `${definition.id}#${rule.id}`,
          ownerId: target.unitId,
          reason: 'CONDITION_RULE_EVENT_LIMIT',
        });
        allEvents.push(...runtime.events);
        continue;
      }
      triggered += 1;
      for (const action of rule.actions) {
        const currentCtx: EffectEvaluationContext<GameState, GameEvent> = {
          ...ctx,
          state: runtime.state,
        };
        const result = executeSharedAction(action, currentCtx, runtime, services);
        if (!result.ok) {
          runtime.events.push({
            kind: 'EffectSkipped',
            effectId: `${definition.id}#${rule.id}`,
            ownerId: target.unitId,
            reason: result.reason,
          });
        }
      }
      workingState = runtime.state;
      allEvents.push(...runtime.events);
    }
  }
  return { state: workingState, events: allEvents };
}
