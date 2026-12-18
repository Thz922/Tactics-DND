import type {
  CreatureState,
  SpellSlotLevel,
  SpellSlotPool,
  SpellcastingSource,
} from '../../../../shared/state.ts';
import type { SpellDefinition } from '../../../../shared/spell.ts';

export type SourceSelection =
  | { ok: true; source: SpellcastingSource }
  | { ok: false; reason: string };

export type SlotSelection =
  | { ok: true; slotPoolId: string | null; slotLevel: number; pool: SpellSlotPool | null; level: SpellSlotLevel | null }
  | { ok: false; reason: string };

/** 一个 source 实际可用的法术列表：有 prepared 时以 prepared 为准，否则用 known。 */
export function sourceSpellIds(source: SpellcastingSource): string[] {
  const list = source.prepared.length > 0 ? source.prepared : source.known;
  return [...new Set(list)].sort();
}

export function sourceProvidesSpell(source: SpellcastingSource, spellId: string): boolean {
  return sourceSpellIds(source).includes(spellId);
}

export function selectSpellSource(
  caster: CreatureState,
  spellId: string,
  requestedSourceId?: string,
): SourceSelection {
  if (caster.tier !== 'character' || !caster.spellcasting) {
    return { ok: false, reason: 'NO_SPELLCASTING' };
  }
  const sources = caster.spellcasting.sources;
  if (requestedSourceId !== undefined) {
    const source = sources.find((entry) => entry.classId === requestedSourceId);
    if (!source) {
      return { ok: false, reason: 'CAST_SOURCE_INVALID' };
    }
    if (!sourceProvidesSpell(source, spellId)) {
      return { ok: false, reason: 'SPELL_NOT_PREPARED' };
    }
    return { ok: true, source };
  }
  const matches = sources.filter((entry) => sourceProvidesSpell(entry, spellId));
  if (matches.length === 0) {
    return { ok: false, reason: 'SPELL_NOT_PREPARED' };
  }
  if (matches.length > 1) {
    return { ok: false, reason: 'CAST_SOURCE_REQUIRED' };
  }
  const source = matches[0];
  if (!source) {
    return { ok: false, reason: 'SPELL_NOT_PREPARED' };
  }
  return { ok: true, source };
}

export function selectSpellSlot(
  caster: CreatureState,
  spell: SpellDefinition,
  requested: { slotLevel?: number; slotPoolId?: string },
): SlotSelection {
  if (spell.level === 0) {
    if (requested.slotLevel !== undefined && requested.slotLevel !== 0) {
      return { ok: false, reason: 'SLOT_LEVEL_INVALID' };
    }
    if (requested.slotPoolId !== undefined) {
      return { ok: false, reason: 'SLOT_LEVEL_INVALID' };
    }
    return { ok: true, slotPoolId: null, slotLevel: 0, pool: null, level: null };
  }
  if (caster.tier !== 'character' || !caster.spellcasting) {
    return { ok: false, reason: 'NO_SPELLCASTING' };
  }
  const slotLevel = requested.slotLevel ?? spell.level;
  if (slotLevel < spell.level || slotLevel > 9) {
    return { ok: false, reason: 'SLOT_LEVEL_INVALID' };
  }
  const pools = caster.spellcasting.slots;
  if (requested.slotPoolId !== undefined) {
    const pool = pools.find((entry) => entry.id === requested.slotPoolId);
    if (!pool) {
      return { ok: false, reason: 'SLOT_POOL_INVALID' };
    }
    const level = pool.levels.find((entry) => entry.level === slotLevel);
    if (!level || level.used >= level.max) {
      return { ok: false, reason: 'NO_SLOT' };
    }
    return { ok: true, slotPoolId: pool.id, slotLevel, pool, level };
  }
  const candidates: Array<{ pool: SpellSlotPool; level: SpellSlotLevel }> = [];
  for (const pool of pools) {
    const level = pool.levels.find((entry) => entry.level === slotLevel);
    if (level && level.used < level.max) {
      candidates.push({ pool, level });
    }
  }
  if (candidates.length === 0) {
    return { ok: false, reason: 'NO_SLOT' };
  }
  if (candidates.length > 1) {
    return { ok: false, reason: 'SLOT_POOL_REQUIRED' };
  }
  const candidate = candidates[0];
  if (!candidate) {
    return { ok: false, reason: 'NO_SLOT' };
  }
  return {
    ok: true,
    slotPoolId: candidate.pool.id,
    slotLevel,
    pool: candidate.pool,
    level: candidate.level,
  };
}
