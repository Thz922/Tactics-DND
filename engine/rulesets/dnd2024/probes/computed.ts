import { z } from 'zod';

import type { AbilityKey, GameEvent, GameState } from '../../../../shared/state.ts';
import { isCreature } from '../../../../shared/state.ts';
import type { ProbeContext, ProbeDefinition } from '../../../core/probes/contract.ts';
import {
  abilityModValue,
  attackBonus as deriveAttackBonus,
  weaponAction,
} from '../derive/index.ts';

const ABILITY_KEYS = ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const;

function stringArg(ctx: ProbeContext<GameState, GameEvent>, key: string): string {
  const value = ctx.args[key];
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`INVALID_PROBE_ARG:${key}`);
  }
  return value;
}

function requireCreature(ctx: ProbeContext<GameState, GameEvent>) {
  const unit = ctx.state.units.find((candidate) => candidate.id === stringArg(ctx, 'unit'));
  if (!unit || !isCreature(unit)) {
    throw new Error(`CREATURE_NOT_FOUND:${stringArg(ctx, 'unit')}`);
  }
  return unit;
}

export const computedProbes: ProbeDefinition<GameState, GameEvent>[] = [
  {
    id: 'engine.probe.abilityMod',
    kind: 'computed',
    listensTo: [],
    params: z.object({
      unit: z.string().min(1),
      ability: z.enum(ABILITY_KEYS),
    }),
    returns: 'number',
    initial: 0,
    evaluate(_state, ctx) {
      const unit = requireCreature(ctx);
      const ability = stringArg(ctx, 'ability') as AbilityKey;
      return abilityModValue(unit, ability);
    },
  },
  {
    id: 'engine.probe.attackBonus',
    kind: 'computed',
    listensTo: [],
    params: z.object({
      unit: z.string().min(1),
      actionId: z.string().min(1).optional(),
    }),
    returns: 'number',
    initial: 0,
    evaluate(_state, ctx) {
      const unit = requireCreature(ctx);
      const actionId =
        typeof ctx.args.actionId === 'string' && ctx.args.actionId.length > 0
          ? ctx.args.actionId
          : null;
      const action = actionId
        ? unit.actions.find((candidate) => candidate.id === actionId && candidate.attack !== null)
        : weaponAction(unit);
      if (!action) {
        throw new Error('ATTACK_ACTION_NOT_FOUND');
      }
      return deriveAttackBonus(unit, action).final;
    },
  },
];
