import { z } from 'zod';

import type { GameEvent, GameState, UnitState } from '../../../../shared/state.ts';
import { isCreature } from '../../../../shared/state.ts';
import type { ProbeContext, ProbeDefinition, ProbeValue } from '../../../core/probes/contract.ts';
import { maxHp } from '../derive/index.ts';
import { distanceFt } from '../grid.ts';
import { isHostile } from '../identity.ts';
import { areaContainsCell, objectCell } from '../areas/members.ts';

function stringArg(ctx: ProbeContext<GameState, GameEvent>, key: string): string {
  const value = ctx.args[key];
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`INVALID_PROBE_ARG:${key}`);
  }
  return value;
}

function unitById(state: GameState, unitId: string): UnitState {
  const unit = state.units.find((candidate) => candidate.id === unitId);
  if (!unit) {
    throw new Error(`UNIT_NOT_FOUND:${unitId}`);
  }
  return unit;
}

function unitArg(ctx: ProbeContext<GameState, GameEvent>): UnitState {
  return unitById(ctx.state, stringArg(ctx, 'unit'));
}

const unitParams = z.object({
  unit: z.string().min(1),
});

export const queryProbes: ProbeDefinition<GameState, GameEvent>[] = [
  {
    id: 'engine.probe.hp',
    kind: 'query',
    listensTo: [],
    params: unitParams,
    returns: 'number',
    initial: 0,
    evaluate(_state, ctx) {
      return unitArg(ctx).hp;
    },
  },
  {
    id: 'engine.probe.hpPercent',
    kind: 'query',
    listensTo: [],
    params: unitParams,
    returns: 'number',
    initial: 0,
    evaluate(_state, ctx) {
      const unit = unitArg(ctx);
      const max = maxHp(unit).final;
      if (max <= 0) {
        return 0;
      }
      return Math.max(0, Math.min(100, Math.floor((unit.hp * 100) / max)));
    },
  },
  {
    id: 'engine.probe.isHit',
    kind: 'query',
    listensTo: [],
    params: z.object({}),
    returns: 'boolean',
    initial: false,
    evaluate(_state, ctx) {
      const event = ctx.event;
      if (!event) {
        return false;
      }
      if (event.kind === 'AttackRolled') {
        return event.hit;
      }
      if (event.kind === 'DamageDealt') {
        return true;
      }
      return false;
    },
  },
  {
    id: 'engine.probe.isCritical',
    kind: 'query',
    listensTo: [],
    params: z.object({}),
    returns: 'boolean',
    initial: false,
    evaluate(_state, ctx) {
      const event = ctx.event;
      if (!event) {
        return false;
      }
      if (event.kind === 'AttackRolled') {
        return event.critical;
      }
      if (event.kind === 'DamageDealt') {
        return event.critical;
      }
      return false;
    },
  },
  {
    id: 'engine.probe.hasCondition',
    kind: 'query',
    listensTo: [],
    params: z.object({
      unit: z.string().min(1),
      conditionId: z.string().min(1),
    }),
    returns: 'boolean',
    initial: false,
    evaluate(_state, ctx) {
      const unit = unitArg(ctx);
      const conditionId = stringArg(ctx, 'conditionId');
      return isCreature(unit) && unit.conditions.some((entry) => entry.conditionId === conditionId);
    },
  },
  {
    id: 'engine.probe.conditionLevel',
    kind: 'query',
    listensTo: [],
    params: z.object({
      unit: z.string().min(1),
      conditionId: z.string().min(1),
    }),
    returns: 'number',
    initial: 0,
    evaluate(_state, ctx) {
      const unit = unitArg(ctx);
      const conditionId = stringArg(ctx, 'conditionId');
      if (!isCreature(unit)) {
        return 0;
      }
      return unit.conditions.find((entry) => entry.conditionId === conditionId)?.level ?? 0;
    },
  },
  {
    id: 'engine.probe.unitInAreaEffect',
    kind: 'query',
    listensTo: [],
    params: z.object({
      unit: z.string().min(1),
      areaInstanceId: z.string().min(1),
    }),
    returns: 'boolean',
    initial: false,
    evaluate(_state, ctx) {
      const unit = unitArg(ctx);
      const area = (ctx.state.map.areas ?? []).find(
        (entry) => entry.id === stringArg(ctx, 'areaInstanceId'),
      );
      if (!area || !isCreature(unit) || unit.status !== 'active') {
        return false;
      }
      return areaContainsCell(area, {
        x: unit.position.x,
        y: unit.position.y,
        z: unit.position.z ?? 1,
      });
    },
  },
  {
    id: 'engine.probe.objectInAreaEffect',
    kind: 'query',
    listensTo: [],
    params: z.object({
      objectId: z.string().min(1),
      areaInstanceId: z.string().min(1),
    }),
    returns: 'boolean',
    initial: false,
    evaluate(_state, ctx) {
      const object = ctx.state.map.objects.find(
        (entry) => entry.id === stringArg(ctx, 'objectId'),
      );
      const area = (ctx.state.map.areas ?? []).find(
        (entry) => entry.id === stringArg(ctx, 'areaInstanceId'),
      );
      if (!object || !area || object.status !== 'active') {
        return false;
      }
      return areaContainsCell(area, objectCell(object));
    },
  },
  {
    id: 'engine.probe.areaEffectTag',
    kind: 'query',
    listensTo: [],
    params: z.object({
      areaInstanceId: z.string().min(1),
      tag: z.string().min(1),
    }),
    returns: 'boolean',
    initial: false,
    evaluate(_state, ctx) {
      const area = (ctx.state.map.areas ?? []).find(
        (entry) => entry.id === stringArg(ctx, 'areaInstanceId'),
      );
      return area !== undefined && area.tags.includes(stringArg(ctx, 'tag'));
    },
  },
  {
    id: 'engine.probe.hasTag',
    kind: 'query',
    listensTo: [],
    params: z.object({
      unit: z.string().min(1),
      tag: z.string().min(1),
    }),
    returns: 'boolean',
    initial: false,
    evaluate(_state, ctx) {
      return unitArg(ctx).tags.includes(stringArg(ctx, 'tag'));
    },
  },
  {
    id: 'engine.probe.isHostile',
    kind: 'query',
    listensTo: [],
    params: z.object({
      a: z.string().min(1),
      b: z.string().min(1),
    }),
    returns: 'boolean',
    initial: false,
    evaluate(_state, ctx) {
      return isHostile(
        unitById(ctx.state, stringArg(ctx, 'a')),
        unitById(ctx.state, stringArg(ctx, 'b')),
      );
    },
  },
  {
    id: 'engine.probe.isActiveTurn',
    kind: 'query',
    listensTo: [],
    params: unitParams,
    returns: 'boolean',
    initial: false,
    evaluate(_state, ctx) {
      const unitId = stringArg(ctx, 'unit');
      return ctx.state.order[ctx.state.activeIndex] === unitId;
    },
  },
  {
    id: 'engine.probe.distance',
    kind: 'query',
    listensTo: [],
    params: z.object({
      a: z.string().min(1),
      b: z.string().min(1),
    }),
    returns: 'number',
    initial: 0,
    evaluate(_state, ctx): ProbeValue {
      return distanceFt(
        unitById(ctx.state, stringArg(ctx, 'a')).position,
        unitById(ctx.state, stringArg(ctx, 'b')).position,
      );
    },
  },
];
