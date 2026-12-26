import type { GameEvent, GameState } from '../../../../shared/state.ts';
import type { AreaEffectRegistry } from '../../../core/areas/contract.ts';
import type { EffectEvaluationContext } from '../../../core/effects/contract.ts';
import { evaluateTrigger } from '../../../core/effects/trigger.ts';
import { dnd2024Probes } from '../probes/index.ts';
import {
  executeSharedAction,
  newSharedActionRuntime,
  type ActionServices,
} from '../actions.ts';
import { areaContextValue } from './members.ts';

const MAX_AREA_RULES_PER_EVENT = 64;

function eventRefs(event: GameEvent): { source: string | null; target: string | null } {
  return dnd2024Probes.eventRefs?.(event) ?? { source: null, target: null };
}

/** 区域作用域事件只对目标云实例求值；其他事件对所有云求值。 */
function scopedAreaInstanceId(event: GameEvent): string | null | undefined {
  switch (event.kind) {
    case 'AreaEffectCreated':
    case 'AreaEffectMoved':
    case 'AreaEffectRemoved':
      return event.instanceId;
    case 'AreaEntered':
    case 'AreaLeft':
    case 'AreaOverlapped':
      return event.areaInstanceId;
    default:
      return undefined;
  }
}

export function applyAreaRules(
  state: GameState,
  event: GameEvent,
  registry: AreaEffectRegistry | undefined,
  services: ActionServices,
): { state: GameState; events: GameEvent[] } {
  if (!registry) {
    return { state, events: [] };
  }
  const initialAreas = state.map.areas ?? [];
  if (initialAreas.length === 0) {
    return { state, events: [] };
  }
  const scopeId = scopedAreaInstanceId(event);
  const candidateIds = initialAreas
    .filter((area) => scopeId === undefined || area.id === scopeId)
    .map((area) => area.id);
  if (candidateIds.length === 0) {
    return { state, events: [] };
  }
  const refs = eventRefs(event);
  let workingState = state;
  const allEvents: GameEvent[] = [];
  let triggered = 0;

  for (const areaId of candidateIds) {
    const area = (workingState.map.areas ?? []).find((entry) => entry.id === areaId);
    if (!area) {
      continue;
    }
    const definition = registry.get(area.areaId);
    if (!definition) {
      continue;
    }
    for (const rule of definition.rules) {
      const runtime = newSharedActionRuntime(workingState, []);
      const ctx: EffectEvaluationContext<GameState, GameEvent> = {
        state: runtime.state,
        event,
        self: area.id,
        source: area.sourceId ?? refs.source,
        target: refs.target,
        args: {},
        variables: {
          area: areaContextValue(runtime.state, area, definition),
        },
        probes: dnd2024Probes,
        spellDuration: null,
      };
      const triggerResult = evaluateTrigger(rule.trigger, ctx);
      if (!triggerResult.ok) {
        runtime.events.push({
          kind: 'EffectSkipped',
          effectId: `${definition.id}#${rule.id}`,
          ownerId: area.id,
          reason: triggerResult.reason,
        });
        workingState = runtime.state;
        allEvents.push(...runtime.events);
        continue;
      }
      if (!triggerResult.value) {
        continue;
      }
      if (triggered >= MAX_AREA_RULES_PER_EVENT) {
        runtime.events.push({
          kind: 'EffectSkipped',
          effectId: `${definition.id}#${rule.id}`,
          ownerId: area.id,
          reason: 'AREA_RULE_EVENT_LIMIT',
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
            ownerId: area.id,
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
