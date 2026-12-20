import type {
  CreatureState,
  GameState,
  Position,
  SpellOption,
  SpellSlotOption,
} from '../../../../shared/state.ts';
import { isCreature } from '../../../../shared/state.ts';
import type {
  SpellAction,
  SpellDefinition,
} from '../../../../shared/spell.ts';
import type { MapRegistry } from '../../../core/map/contract.ts';
import type { SpellRegistry } from '../../../core/spells/contract.ts';
import { abilityModValue, totalLevel } from '../derive/index.ts';
import { locateGrid } from '../grid.ts';
import { isHostile } from '../identity.ts';
import { propagationOf, spellRangeCells } from '../propagation.ts';
import { sourceSpellIds } from './access.ts';
import { resolveSpellTargeting } from './targeting.ts';
import { checkSpellComponents } from './vsm.ts';

interface LegalGeometry {
  targets: string[];
  areaOrigins: Position[];
  rangeCells: Position[];
  areaCandidates: string[];
  effectKind: SpellOption['effectKind'];
}

function inferEffectKind(spell: SpellDefinition): SpellOption['effectKind'] {
  let harm = false;
  let heal = false;
  const visit = (actions: SpellAction[]): void => {
    for (const action of actions) {
      if (action.op === 'damage') {
        harm = true;
      } else if (action.op === 'heal') {
        heal = true;
      } else if (action.op === 'forEach') {
        visit(action.actions);
      }
    }
  };
  for (const clause of spell.effects) {
    if (clause.actions) {
      visit(clause.actions);
    }
  }
  return harm ? 'harm' : heal ? 'heal' : 'other';
}

function isAimDependentArea(spell: SpellDefinition): boolean {
  if (spell.targeting.kind !== 'area') {
    return false;
  }
  const area = spell.targeting.area;
  return (
    (area.shape === 'cone' && area.axisDeg === 'aimed') ||
    (area.shape === 'cube' && area.direction === 'aimed')
  );
}

function areaCandidatesFor(
  state: GameState,
  actor: CreatureState,
  spell: SpellDefinition,
): string[] {
  if (spell.targeting.kind !== 'area') {
    return [];
  }
  const affects = spell.targeting.area.affects;
  return state.units
    .filter((unit) => {
      if (!isCreature(unit) || unit.status !== 'active') {
        return false;
      }
      if (affects === 'allies') {
        return !isHostile(actor, unit);
      }
      if (affects === 'enemies') {
        return isHostile(actor, unit);
      }
      return true;
    })
    .map((unit) => unit.id)
    .sort();
}

function legalGeometry(
  state: GameState,
  actor: CreatureState,
  spell: SpellDefinition,
  sourceId: string,
  abilityMod: number,
  casterLevel: number,
  maps: MapRegistry,
): LegalGeometry {
  const geometry: LegalGeometry = {
    targets: [],
    areaOrigins: [],
    rangeCells: [],
    areaCandidates: [],
    effectKind: inferEffectKind(spell),
  };
  const target = spell.targeting;
  if (target.kind === 'self') {
    return geometry;
  }
  const requestBase = {
    casterId: actor.id,
    slotLevel: spell.level,
    casterLevel,
    sourceId,
    abilityMod,
  };
  const propagation = propagationOf(spell);
  if (target.kind === 'unit' || target.kind === 'units') {
    geometry.rangeCells = spellRangeCells(
      state,
      actor,
      target.rangeFt,
      propagation,
      maps,
      true,
    );
    for (const unit of state.units) {
      if (!isCreature(unit) || unit.status !== 'active') {
        continue;
      }
      const resolved = resolveSpellTargeting(
        state,
        spell,
        { ...requestBase, targets: [unit.id] },
        { maps },
      );
      if (resolved.ok) {
        geometry.targets.push(unit.id);
      }
    }
    return geometry;
  }
  geometry.areaCandidates = areaCandidatesFor(state, actor, spell);
  const location = locateGrid(state, maps);
  if (!location) {
    return geometry;
  }
  if (spell.targeting.kind === 'area' && isAimDependentArea(spell)) {
    const area = spell.targeting.area;
    if (area.origin.kind === 'selected' && area.rangeFt !== undefined) {
      geometry.areaOrigins = spellRangeCells(
        state,
        actor,
        area.rangeFt,
        propagation,
        maps,
        true,
      );
    }
    return geometry;
  }
  for (let y = 0; y < location.layer.height; y += 1) {
    for (let x = 0; x < location.layer.width; x += 1) {
      const resolved = resolveSpellTargeting(
        state,
        spell,
        {
          ...requestBase,
          areaAim: { origin: { x, y, z: state.map.layerZ } },
        },
        { maps },
      );
      if (resolved.ok) {
        geometry.areaOrigins.push({ x, y });
      }
    }
  }
  return geometry;
}

function targetingProblem(
  spell: SpellDefinition,
  geometry: LegalGeometry,
): string | null {
  if ((spell.targeting.kind === 'unit' || spell.targeting.kind === 'units') && geometry.targets.length === 0) {
    return 'NO_VALID_TARGET';
  }
  if (spell.targeting.kind === 'area' && geometry.areaOrigins.length === 0) {
    return 'NO_VALID_ORIGIN';
  }
  return null;
}

function baseProblem(
  actor: CreatureState,
  spell: SpellDefinition,
): string | null {
  if (spell.duration.kind !== 'instant') {
    return 'SPELL_DURATION_UNSUPPORTED';
  }
  if (spell.castingTime.kind === 'reaction') {
    return 'SPELL_CASTING_TIME_UNSUPPORTED';
  }
  if (spell.castingTime.kind === 'action' && !actor.economy.action) {
    return 'NO_ACTION';
  }
  if (spell.castingTime.kind === 'bonusAction' && !actor.economy.bonusAction) {
    return 'NO_BONUS_ACTION';
  }
  const vsm = checkSpellComponents(actor, spell);
  if (!vsm.ok) {
    return vsm.reason ?? 'VSM_FAILED';
  }
  return null;
}

function inferResolution(spell: SpellDefinition): SpellOption['resolution'] {
  const visit = (actions: SpellAction[]): SpellOption['resolution'] | undefined => {
    for (const action of actions) {
      if (action.op === 'damage' && action.resolution) {
        if (action.resolution.kind === 'attack') {
          return { kind: 'attack', ability: null, onSuccess: null };
        }
        return {
          kind: 'save',
          ability: action.resolution.ability,
          onSuccess: action.resolution.onSuccess,
        };
      }
      if (action.op === 'forEach') {
        const nested = visit(action.actions);
        if (nested) {
          return nested;
        }
      }
    }
    return undefined;
  };
  for (const clause of spell.effects) {
    if (!clause.actions) {
      continue;
    }
    const found = visit(clause.actions);
    if (found) {
      return found;
    }
  }
  return null;
}

function optionArea(spell: SpellDefinition): SpellOption['area'] {
  if (spell.targeting.kind !== 'area') {
    return null;
  }
  const area = spell.targeting.area;
  const base = {
    shape: area.shape,
    radiusFt: area.shape === 'sphere' ? area.radiusFt : null,
    sizeFt: area.shape === 'cube' ? area.sizeFt : null,
    lengthFt: area.shape === 'cone' ? area.lengthFt : null,
    affects: area.affects,
    originKind: area.origin.kind,
  };
  if (area.shape === 'cube') {
    return {
      ...base,
      direction:
        area.direction === 'aimed' ? null : area.direction,
      directionMode: area.direction === 'aimed' ? 'aimed' : 'fixed',
      axisDeg: null,
      axisMode: null,
      spreadDeg: null,
      includeOrigin: false,
      metric: null,
    };
  }
  if (area.shape === 'cone') {
    return {
      ...base,
      direction: null,
      directionMode: null,
      axisDeg: typeof area.axisDeg === 'number' ? area.axisDeg : null,
      axisMode: typeof area.axisDeg === 'number' ? 'fixed' : area.axisDeg,
      spreadDeg: area.spreadDeg,
      includeOrigin: area.includeOrigin ?? false,
      metric: null,
    };
  }
  return {
    ...base,
    direction: null,
    directionMode: null,
    axisDeg: null,
    axisMode: null,
    spreadDeg: null,
    includeOrigin: false,
    metric: area.shape === 'sphere' ? (area.metric ?? 'euclidean') : null,
  };
}

function optionFor(
  spell: SpellDefinition,
  sourceId: string,
  slotOptions: SpellSlotOption[],
  disabledReason: string | null,
  geometry: LegalGeometry,
): SpellOption {
  const targeting = spell.targeting;
  return {
    spellId: spell.id,
    name: spell.name,
    description: spell.description ?? null,
    school: spell.school,
    baseLevel: spell.level,
    castingTime: spell.castingTime.kind as 'action' | 'bonusAction' | 'reaction',
    sourceId,
    available: disabledReason === null,
    disabledReason,
    components: {
      verbal: spell.components.verbal,
      somatic: spell.components.somatic,
      materialText: spell.components.material?.text ?? null,
      materialCostGp: spell.components.material?.costGp ?? null,
    },
    duration: {
      kind: spell.duration.kind,
      amount: spell.duration.kind === 'timed' ? spell.duration.amount : null,
      unit: spell.duration.kind === 'timed' ? spell.duration.unit : null,
    },
    concentration: spell.concentration === true,
    ritual: spell.ritual === true,
    targeting: {
      kind: targeting.kind,
      maxTargets: targeting.kind === 'units' ? targeting.maxTargets : null,
      rangeFt:
        targeting.kind === 'unit' || targeting.kind === 'units'
          ? targeting.rangeFt
          : targeting.kind === 'area'
            ? (targeting.area.rangeFt ?? null)
            : null,
    },
    area: optionArea(spell),
    resolution: inferResolution(spell),
    effectKind: geometry.effectKind,
    slotOptions,
    rangeCells: geometry.rangeCells,
    targets: geometry.targets,
    areaOrigins: geometry.areaOrigins,
    areaCandidates: geometry.areaCandidates,
  };
}

export function buildSpellOptions(
  state: GameState,
  actor: CreatureState,
  maps: MapRegistry,
  spells: SpellRegistry | undefined,
): SpellOption[] {
  if (!spells || actor.tier !== 'character' || !actor.spellcasting) {
    return [];
  }
  const options: SpellOption[] = [];
  const casterLevel = Math.max(1, totalLevel(actor));
  for (const source of actor.spellcasting.sources) {
    const abilityMod = abilityModValue(actor, source.ability);
    for (const spellId of sourceSpellIds(source)) {
      const spell = spells.get(spellId);
      if (!spell) {
        continue;
      }
      const castingKind = spell.castingTime.kind;
      if (castingKind !== 'action' && castingKind !== 'bonusAction' && castingKind !== 'reaction') {
        continue;
      }
      const geometry = legalGeometry(
        state,
        actor,
        spell,
        source.classId,
        abilityMod,
        casterLevel,
        maps,
      );
      const base = baseProblem(actor, spell);
      const targetProblem = targetingProblem(spell, geometry);
      const sharedProblem = base ?? targetProblem;
      const slotOptions: SpellSlotOption[] = [];

      if (spell.level === 0) {
        slotOptions.push({
          poolId: null,
          slotLevel: 0,
          upcast: 0,
          remaining: 0,
          available: sharedProblem === null,
          disabledReason: sharedProblem,
        });
      } else {
        const availableSlots: Array<{
          poolId: string;
          slotLevel: number;
          remaining: number;
        }> = [];
        for (const pool of actor.spellcasting.slots) {
          for (const entry of pool.levels) {
            if (entry.level >= spell.level) {
              availableSlots.push({
                poolId: pool.id,
                slotLevel: entry.level,
                remaining: Math.max(0, entry.max - entry.used),
              });
            }
          }
        }
        availableSlots.sort(
          (a, b) =>
            a.slotLevel - b.slotLevel ||
            (a.poolId < b.poolId ? -1 : a.poolId > b.poolId ? 1 : 0),
        );
        if (availableSlots.length === 0) {
          slotOptions.push({
            poolId: null,
            slotLevel: spell.level,
            upcast: 0,
            remaining: 0,
            available: false,
            disabledReason: sharedProblem ?? 'NO_SLOT',
          });
        } else {
          for (const slot of availableSlots) {
            const slotProblem =
              slot.remaining <= 0
                ? 'NO_SLOT'
                : actor.economy.spellSlotUsed
                  ? 'SPELL_SLOT_USED_THIS_TURN'
                  : null;
            const disabledReason = sharedProblem ?? slotProblem;
            slotOptions.push({
              poolId: slot.poolId,
              slotLevel: slot.slotLevel,
              upcast: slot.slotLevel - spell.level,
              remaining: slot.remaining,
              available: disabledReason === null,
              disabledReason,
            });
          }
        }
      }

      const firstAvailable = slotOptions.find((slot) => slot.available);
      const disabledReason = firstAvailable
        ? null
        : (slotOptions[0]?.disabledReason ?? sharedProblem ?? 'NO_SLOT');
      options.push(
        optionFor(spell, source.classId, slotOptions, disabledReason, geometry),
      );
    }
  }
  return options;
}
