import { z } from 'zod';

import type { JsonValue } from '../../../../shared/probe.ts';
import type { GameEvent, GameState } from '../../../../shared/state.ts';
import type { ProbeContext, ProbeDefinition } from '../../../core/probes/contract.ts';

type Since = 'encounter' | 'roundStart' | 'turnStart';

function stringArg(ctx: ProbeContext<GameState, GameEvent>, key: string): string {
  const value = ctx.args[key];
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`INVALID_PROBE_ARG:${key}`);
  }
  return value;
}

function sinceArg(ctx: ProbeContext<GameState, GameEvent>): Since {
  const value = ctx.args.since;
  return value === 'roundStart' || value === 'turnStart' ? value : 'encounter';
}

function readTotal(state: JsonValue): number {
  if (
    typeof state === 'object' &&
    state !== null &&
    !Array.isArray(state) &&
    typeof state.total === 'number' &&
    Number.isInteger(state.total)
  ) {
    return state.total;
  }
  return 0;
}

function withTotal(total: number): JsonValue {
  return { total };
}

function readDirs(state: JsonValue): Record<string, number> {
  if (
    typeof state !== 'object' ||
    state === null ||
    Array.isArray(state) ||
    typeof state.dirs !== 'object' ||
    state.dirs === null ||
    Array.isArray(state.dirs)
  ) {
    return {};
  }
  const dirs: Record<string, number> = {};
  for (const [key, value] of Object.entries(state.dirs)) {
    if (typeof value === 'number' && Number.isInteger(value) && value >= 0) {
      dirs[key] = value;
    }
  }
  return dirs;
}

function maxDir(dirs: Record<string, number>): number {
  let max = 0;
  for (const value of Object.values(dirs)) {
    if (value > max) {
      max = value;
    }
  }
  return max;
}

function shouldReset(since: Since, unitId: string, event: GameEvent): boolean {
  if (since === 'encounter') {
    return event.kind === 'EncounterStarted';
  }
  if (since === 'roundStart') {
    return event.kind === 'RoundStarted';
  }
  return event.kind === 'TurnStarted' && event.unitId === unitId;
}

const sinceSchema = z.enum(['encounter', 'roundStart', 'turnStart']).default('encounter');

export const accumulatorProbes: ProbeDefinition<GameState, GameEvent>[] = [
  {
    id: 'engine.probe.damageTakenSince',
    kind: 'accumulator',
    listensTo: ['EncounterStarted', 'RoundStarted', 'TurnStarted', 'DamageDealt'],
    params: z.object({
      unit: z.string().min(1),
      since: sinceSchema,
      damageType: z.string().min(1).optional(),
      sourceId: z.string().min(1).optional(),
    }),
    returns: 'number',
    initial: { total: 0 },
    update(state, event, ctx) {
      const unitId = stringArg(ctx, 'unit');
      const since = sinceArg(ctx);
      if (shouldReset(since, unitId, event)) {
        return withTotal(0);
      }
      if (event.kind !== 'DamageDealt' || event.targetId !== unitId) {
        return state;
      }
      const damageType = ctx.args.damageType;
      if (typeof damageType === 'string' && event.damageType !== damageType) {
        return state;
      }
      const sourceId = ctx.args.sourceId;
      if (typeof sourceId === 'string' && event.sourceId !== sourceId) {
        return state;
      }
      return withTotal(readTotal(state) + event.amount);
    },
    evaluate(state) {
      return readTotal(state);
    },
  },
  {
    id: 'engine.probe.movedSince',
    kind: 'accumulator',
    listensTo: ['EncounterStarted', 'RoundStarted', 'TurnStarted', 'Moved'],
    params: z.object({
      unit: z.string().min(1),
      since: sinceSchema,
    }),
    returns: 'number',
    initial: { total: 0 },
    update(state, event, ctx) {
      const unitId = stringArg(ctx, 'unit');
      const since = sinceArg(ctx);
      if (shouldReset(since, unitId, event)) {
        return withTotal(0);
      }
      if (event.kind !== 'Moved' || event.unitId !== unitId) {
        return state;
      }
      return withTotal(readTotal(state) + event.costFt);
    },
    evaluate(state) {
      return readTotal(state);
    },
  },
  {
    id: 'engine.probe.directionalMovedSince',
    kind: 'accumulator',
    listensTo: ['EncounterStarted', 'RoundStarted', 'TurnStarted', 'Moved'],
    params: z.object({
      unit: z.string().min(1),
      since: sinceSchema,
    }),
    returns: 'number',
    initial: { dirs: {} },
    update(state, event, ctx) {
      const unitId = stringArg(ctx, 'unit');
      const since = sinceArg(ctx);
      if (shouldReset(since, unitId, event)) {
        return { dirs: {} };
      }
      if (event.kind !== 'Moved' || event.unitId !== unitId) {
        return state;
      }
      const stepCount = event.path.length;
      if (stepCount === 0) {
        return state;
      }
      const stepFt = Math.max(0, Math.round(event.distanceFt / stepCount));
      if (stepFt === 0) {
        return state;
      }
      const dirs = readDirs(state);
      let previous = event.from;
      for (const cell of event.path) {
        const dx = Math.sign(cell.x - previous.x);
        const dy = Math.sign(cell.y - previous.y);
        previous = cell;
        if (dx === 0 && dy === 0) {
          continue;
        }
        const key = `${dx},${dy}`;
        dirs[key] = Math.min(1_000_000, (dirs[key] ?? 0) + stepFt);
      }
      return { dirs };
    },
    evaluate(state) {
      return maxDir(readDirs(state));
    },
  },
  {
    id: 'engine.probe.timesAttackedThisRound',
    kind: 'accumulator',
    listensTo: ['EncounterStarted', 'RoundStarted', 'AttackRolled'],
    params: z.object({
      unit: z.string().min(1),
    }),
    returns: 'number',
    initial: { total: 0 },
    update(state, event, ctx) {
      const unitId = stringArg(ctx, 'unit');
      if (event.kind === 'EncounterStarted' || event.kind === 'RoundStarted') {
        return withTotal(0);
      }
      if (event.kind !== 'AttackRolled' || event.targetId !== unitId) {
        return state;
      }
      return withTotal(readTotal(state) + 1);
    },
    evaluate(state) {
      return readTotal(state);
    },
  },
];
