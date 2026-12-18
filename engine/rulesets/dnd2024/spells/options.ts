import type {
  CreatureState,
  GameState,
  Position,
  SpellOption,
} from '../../../../shared/state.ts';
import { isCreature } from '../../../../shared/state.ts';
import type { SpellDefinition } from '../../../../shared/spell.ts';
import type { MapRegistry } from '../../../core/map/contract.ts';
import type { SpellRegistry } from '../../../core/spells/contract.ts';
import { abilityModValue, totalLevel } from '../derive/index.ts';
import { locateGrid } from '../grid.ts';
import { sourceSpellIds } from './access.ts';
import { resolveSpellTargeting } from './targeting.ts';
import { checkSpellComponents } from './vsm.ts';

interface LegalGeometry {
  targets: string[];
  areaOrigins: Position[];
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
  const geometry: LegalGeometry = { targets: [], areaOrigins: [] };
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
  if (target.kind === 'unit' || target.kind === 'units') {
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
  const location = locateGrid(state, maps);
  if (!location) {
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

function optionFor(
  spell: SpellDefinition,
  sourceId: string,
  slotPoolId: string | null,
  slotLevel: number,
  disabledReason: string | null,
  geometry: LegalGeometry,
): SpellOption {
  const targeting = spell.targeting;
  return {
    spellId: spell.id,
    name: spell.name,
    castingTime: spell.castingTime.kind as 'action' | 'bonusAction' | 'reaction',
    sourceId,
    slotPoolId,
    slotLevel,
    available: disabledReason === null,
    disabledReason,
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
    targets: geometry.targets,
    areaOrigins: geometry.areaOrigins,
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

      if (spell.level === 0) {
        options.push(
          optionFor(
            spell,
            source.classId,
            null,
            0,
            base ?? targetProblem,
            geometry,
          ),
        );
        continue;
      }

      const slotLevels: Array<{ poolId: string; level: number; remaining: number }> = [];
      for (const pool of actor.spellcasting.slots) {
        for (const entry of pool.levels) {
          if (entry.level >= spell.level) {
            slotLevels.push({
              poolId: pool.id,
              level: entry.level,
              remaining: Math.max(0, entry.max - entry.used),
            });
          }
        }
      }
      if (slotLevels.length === 0) {
        options.push(
          optionFor(
            spell,
            source.classId,
            null,
            spell.level,
            base ?? 'NO_SLOT',
            geometry,
          ),
        );
        continue;
      }
      for (const slot of slotLevels) {
        const slotProblem =
          slot.remaining <= 0
            ? 'NO_SLOT'
            : actor.economy.spellSlotUsed
              ? 'SPELL_SLOT_USED_THIS_TURN'
              : null;
        options.push(
          optionFor(
            spell,
            source.classId,
            slot.poolId,
            slot.level,
            base ?? slotProblem ?? targetProblem,
            geometry,
          ),
        );
      }
    }
  }
  return options;
}
