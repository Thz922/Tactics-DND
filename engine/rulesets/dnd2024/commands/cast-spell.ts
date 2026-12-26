import type {
  Command,
  CreatureState,
  GameEvent,
  GameState,
  Prompt,
} from '../../../../shared/state.ts';
import type { RulesOutcome } from '../../../core/loop/contract.ts';
import type { AreaEffectRegistry } from '../../../core/areas/contract.ts';
import type { ConditionRegistry } from '../../../core/conditions/contract.ts';
import type { EffectRegistry } from '../../../core/effects/contract.ts';
import type { MapRegistry } from '../../../core/map/contract.ts';
import type { SpellRegistry } from '../../../core/spells/contract.ts';
import { abilityModValue, totalLevel } from '../derive/index.ts';
import { checkSpellComponents } from '../spells/vsm.ts';
import { selectSpellSlot, selectSpellSource } from '../spells/access.ts';
import { executeSpellEffects } from '../spells/execute.ts';
import { resolveSpellTargeting } from '../spells/targeting.ts';
import { activeUnit } from '../turn.ts';

export interface CastSpellContext {
  maps: MapRegistry;
  spells?: SpellRegistry;
  effects?: EffectRegistry;
  conditions?: ConditionRegistry;
  areaEffects?: AreaEffectRegistry;
}

type Rejected = { accepted: false; reason: string };

function reject(reason: string): Rejected {
  return { accepted: false, reason };
}

export function applyCastSpell(
  state: GameState,
  cmd: Extract<Command, { kind: 'CastSpell' }>,
  ctx: CastSpellContext,
): RulesOutcome<GameState, GameEvent, Prompt, Record<string, unknown>> {
  const actor = activeUnit(state);
  if (!actor || actor.status !== 'active' || actor.id !== cmd.unitId) {
    return reject('NOT_ACTIVE');
  }
  const spell = ctx.spells?.get(cmd.spellId);
  if (!spell) {
    return reject('SPELL_UNKNOWN');
  }
  const castingTime = spell.castingTime.kind;
  if (castingTime !== 'action' && castingTime !== 'bonusAction') {
    return reject('SPELL_CASTING_TIME_UNSUPPORTED');
  }
  if (castingTime === 'action' && !actor.economy.action) {
    return reject('NO_ACTION');
  }
  if (castingTime === 'bonusAction' && !actor.economy.bonusAction) {
    return reject('NO_BONUS_ACTION');
  }

  const sourceSelection = selectSpellSource(actor, spell.id, cmd.sourceId);
  if (!sourceSelection.ok) {
    return reject(sourceSelection.reason);
  }
  const slotSelection = selectSpellSlot(actor, spell, {
    slotLevel: cmd.slotLevel,
    slotPoolId: cmd.slotPoolId,
  });
  if (!slotSelection.ok) {
    return reject(slotSelection.reason);
  }
  if (slotSelection.slotLevel > 0 && actor.economy.spellSlotUsed) {
    return reject('SPELL_SLOT_USED_THIS_TURN');
  }
  const vsm = checkSpellComponents(actor, spell);
  if (!vsm.ok) {
    return reject(vsm.reason ?? 'VSM_FAILED');
  }

  const kind = spell.targeting.kind;
  if (kind === 'area' && cmd.aims !== undefined) {
    return reject('INVALID_TARGETING_ARGS');
  }
  if (kind === 'unit' || kind === 'units') {
    if (cmd.areaAim !== undefined) {
      return reject('INVALID_TARGETING_ARGS');
    }
  } else if (kind === 'self' && (cmd.aims !== undefined || cmd.areaAim !== undefined)) {
    return reject('INVALID_TARGETING_ARGS');
  }

  const ability = sourceSelection.source.ability;
  const abilityMod = abilityModValue(actor, ability);
  const casterLevel = Math.max(1, totalLevel(actor));
  const targetingResult = resolveSpellTargeting(
    state,
    spell,
    {
      casterId: actor.id,
      aims: cmd.aims,
      areaAim: cmd.areaAim,
      slotLevel: slotSelection.slotLevel,
      casterLevel,
      sourceId: sourceSelection.source.classId,
      abilityMod,
    },
    { maps: ctx.maps },
  );
  if (!targetingResult.ok) {
    return reject(targetingResult.reason);
  }

  const economy: CreatureState['economy'] = {
    ...actor.economy,
    ...(castingTime === 'action' ? { action: false } : { bonusAction: false }),
    ...(slotSelection.slotLevel > 0 ? { spellSlotUsed: true } : {}),
  };
  let spent: CreatureState = { ...actor, economy };
  if (
    slotSelection.slotLevel > 0 &&
    slotSelection.slotPoolId !== null &&
    spent.tier === 'character' &&
    spent.spellcasting
  ) {
    const poolId = slotSelection.slotPoolId;
    const slotLevel = slotSelection.slotLevel;
    spent = {
      ...spent,
      spellcasting: {
        ...spent.spellcasting,
        slots: spent.spellcasting.slots.map((pool) =>
          pool.id === poolId
            ? {
                ...pool,
                levels: pool.levels.map((entry) =>
                  entry.level === slotLevel ? { ...entry, used: entry.used + 1 } : entry,
                ),
              }
            : pool,
        ),
      },
    };
  }

  const committed: GameState = {
    ...state,
    units: state.units.map((unit) => (unit.id === actor.id ? spent : unit)),
  };

  const areaContext = targetingResult.targeting.area;
  const castEvent: GameEvent = {
    kind: 'SpellCast',
    casterId: actor.id,
    spellId: spell.id,
    spellName: spell.name,
    baseLevel: spell.level,
    slotLevel: slotSelection.slotLevel,
    slotPoolId: slotSelection.slotPoolId,
    sourceId: sourceSelection.source.classId,
    targets: [...targetingResult.targeting.targets],
    aims: targetingResult.targeting.aims,
    area: targetingResult.targeting.areaSnapshot,
    areaOrigin: areaContext
      ? { x: areaContext.origin.x, y: areaContext.origin.y, z: areaContext.origin.z }
      : null,
    areaCells: areaContext
      ? areaContext.cells.map((cell) => ({ x: cell.x, y: cell.y, z: cell.z }))
      : [],
  };
  // unit/units 法术未命中任何生物时仍消耗资源并播放瞄准动画，但不执行目标 clause。
  if (
    (kind === 'unit' || kind === 'units') &&
    targetingResult.targeting.targets.length === 0
  ) {
    return { accepted: true, state: committed, events: [castEvent] };
  }

  const executed = executeSpellEffects({
    state: committed,
    spell,
    casterId: actor.id,
    sourceId: sourceSelection.source.classId,
    ability,
    slotLevel: slotSelection.slotLevel,
    upcast: spell.level === 0 ? 0 : slotSelection.slotLevel - spell.level,
    casterLevel,
    abilityMod,
    targeting: targetingResult.targeting,
    castEvent,
    effects: ctx.effects,
    services: {
      conditions: ctx.conditions,
      areaEffects: ctx.areaEffects,
      maps: ctx.maps,
    },
  });

  return {
    accepted: true,
    state: executed.state,
    events: [castEvent, ...executed.events],
  };
}
