import type { AreaContext, AreaSnapshot } from '../../../../shared/area.ts';
import type { AbilityKey, CreatureState, GameState } from '../../../../shared/state.ts';
import { isCreature } from '../../../../shared/state.ts';
import type { SpellDefinition } from '../../../../shared/spell.ts';
import type { MapRegistry } from '../../../core/map/contract.ts';
import { resolveDnd2024Area, type AreaRefValue } from '../area.ts';
import { abilityModValue, totalLevel } from '../derive/index.ts';
import { findUnit } from '../grid.ts';
import { propagationOf, propagationRangeFailure } from '../propagation.ts';

export interface SpellAreaAim {
  origin?: { x: number; y: number; z?: number };
  direction?: 'N' | 'E' | 'S' | 'W';
  axisDeg?: number;
  targetId?: string;
}

export interface SpellTargetingRequest {
  casterId: string;
  targets?: string[];
  areaAim?: SpellAreaAim;
  slotLevel?: number;
  casterLevel?: number;
  sourceId?: string | null;
  abilityMod?: number;
  args?: Record<string, unknown>;
}

export interface SpellToken {
  id: string;
  level: number;
  slotLevel: number;
  upcast: number;
  casterLevel: number;
  sourceId: string | null;
  abilityMod: number;
}

export interface SpellContextTokens {
  self: string;
  target: string | null;
  targets: string[];
  area: AreaContext | null;
  args: Record<string, unknown>;
  spell: SpellToken;
}

export interface ResolvedSpellTargeting {
  spellId: string;
  targets: string[];
  area: AreaContext | null;
  areaSnapshot: AreaSnapshot | null;
  tokens: SpellContextTokens;
}

export type SpellTargetingResult =
  | { ok: true; targeting: ResolvedSpellTargeting }
  | { ok: false; reason: string };

export interface SpellTargetingContext {
  maps: MapRegistry;
}

function lookupPath(value: unknown, segments: string[]): unknown {
  let current = value;
  for (const segment of segments) {
    if (
      typeof current !== 'object' ||
      current === null ||
      Array.isArray(current) ||
      !Object.prototype.hasOwnProperty.call(current, segment)
    ) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

function makeResolver(
  tokens: {
    self: string;
    target: string | null;
    targets: string[];
    args: Record<string, unknown>;
  },
): (ref: string) => AreaRefValue | null {
  return (ref: string): AreaRefValue | null => {
    if (!ref.startsWith('$')) {
      return null;
    }
    const [root, ...segments] = ref.slice(1).split('.');
    let raw: unknown;
    switch (root) {
      case 'self':
        raw = tokens.self;
        break;
      case 'source':
        raw = tokens.self;
        break;
      case 'target':
        raw = tokens.target;
        break;
      case 'targets':
        raw = tokens.targets;
        break;
      case 'args':
        raw = lookupPath(tokens.args, segments);
        break;
      default:
        return null;
    }
    if (root === 'targets' && segments.length > 0) {
      const index = Number(segments[0]);
      raw = Number.isInteger(index) && index >= 0 ? tokens.targets[index] : undefined;
    }
    if (typeof raw === 'string') {
      return { unitId: raw };
    }
    if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
      const record = raw as Record<string, unknown>;
      if (
        typeof record.x === 'number' &&
        typeof record.y === 'number' &&
        Number.isInteger(record.x) &&
        Number.isInteger(record.y) &&
        record.x >= 0 &&
        record.y >= 0
      ) {
        return {
          cell: {
            x: record.x,
            y: record.y,
            ...(typeof record.z === 'number' ? { z: record.z } : {}),
          },
        };
      }
    }
    return null;
  };
}

function casterSpellInfo(
  caster: CreatureState,
  request: SpellTargetingRequest,
): { casterLevel: number; sourceId: string | null; abilityMod: number } {
  let casterLevel = request.casterLevel;
  let sourceId = request.sourceId ?? null;
  let ability: AbilityKey | null = null;

  if (caster.tier === 'character') {
    if (casterLevel === undefined) {
      casterLevel = totalLevel(caster);
    }
    if (caster.spellcasting) {
      const source =
        (sourceId
          ? caster.spellcasting.sources.find((entry) => entry.classId === sourceId)
          : undefined) ?? caster.spellcasting.sources[0];
      if (source) {
        if (sourceId === null) {
          sourceId = source.classId;
        }
        ability = source.ability;
      }
    }
  } else {
    if (casterLevel === undefined) {
      casterLevel = 1;
    }
    if (caster.spellcasting) {
      ability = caster.spellcasting.ability;
    }
  }

  const abilityMod =
    request.abilityMod ??
    (ability ? abilityModValue(caster, ability) : 0);
  return { casterLevel: casterLevel ?? 1, sourceId, abilityMod };
}

function activeCreature(state: GameState, id: string): CreatureState | null {
  const unit = findUnit(state, id);
  return unit && isCreature(unit) && unit.status === 'active' ? unit : null;
}

/**
 * 只读目标解析：spell.targeting → 目标 id 列表 / 区域上下文 / 施法 token。
 * 不检查 VSM/环位/动作经济，不扣资源、不掷骰、不修改 GameState。
 */
export function resolveSpellTargeting(
  state: GameState,
  spell: SpellDefinition,
  request: SpellTargetingRequest,
  ctx: SpellTargetingContext,
): SpellTargetingResult {
  const caster = findUnit(state, request.casterId);
  if (!caster || !isCreature(caster) || caster.status !== 'active') {
    return { ok: false, reason: 'CAST_TARGET_INVALID' };
  }

  const slotLevel =
    spell.level === 0 ? 0 : (request.slotLevel ?? spell.level);
  if (spell.level === 0 && request.slotLevel !== undefined && request.slotLevel !== 0) {
    return { ok: false, reason: 'SLOT_LEVEL_INVALID' };
  }
  if (slotLevel < spell.level || slotLevel > 9) {
    return { ok: false, reason: 'SLOT_LEVEL_INVALID' };
  }
  const info = casterSpellInfo(caster, request);
  const propagation = propagationOf(spell);

  const args: Record<string, unknown> = {
    ...(request.args ?? {}),
  };
  if (request.areaAim?.origin) {
    args.point = request.areaAim.origin;
  }
  if (request.areaAim?.direction) {
    args.direction = request.areaAim.direction;
  }
  if (request.areaAim?.axisDeg !== undefined) {
    args.axisDeg = request.areaAim.axisDeg;
  }

  let targets: string[] = [];
  let area: AreaContext | null = null;
  let areaSnapshot: AreaSnapshot | null = null;

  if (spell.targeting.kind === 'self') {
    targets = [];
  } else if (spell.targeting.kind === 'unit' || spell.targeting.kind === 'units') {
    const requested = request.targets ?? [];
    if (spell.targeting.kind === 'unit' && requested.length !== 1) {
      return { ok: false, reason: 'CAST_TARGET_INVALID' };
    }
    if (
      spell.targeting.kind === 'units' &&
      (requested.length < 1 || requested.length > spell.targeting.maxTargets)
    ) {
      return { ok: false, reason: 'CAST_TARGET_INVALID' };
    }
    const seen = new Set<string>();
    for (const id of requested) {
      if (seen.has(id)) {
        return { ok: false, reason: 'CAST_TARGET_INVALID' };
      }
      seen.add(id);
      const target = activeCreature(state, id);
      if (!target) {
        return { ok: false, reason: 'CAST_TARGET_INVALID' };
      }
      const rangeFailure = propagationRangeFailure(
        state,
        caster,
        target.position,
        spell.targeting.rangeFt,
        propagation,
        ctx.maps,
      );
      if (rangeFailure !== null) {
        return { ok: false, reason: rangeFailure };
      }
      targets.push(id);
    }
  } else {
    const tokensForArea = {
      self: caster.id,
      target: request.targets?.[0] ?? null,
      targets: request.targets ?? [],
      args,
    };
    const areaResult = resolveDnd2024Area(state, spell.targeting.area, {
      maps: ctx.maps,
      selfId: caster.id,
      resolveRef: makeResolver(tokensForArea),
      aimedDirection: request.areaAim?.direction ?? null,
      aimedAxisDeg: request.areaAim?.axisDeg ?? null,
      targetId: request.areaAim?.targetId ?? request.targets?.[0] ?? null,
      originRangeCheck: (origin, rangeFt) =>
        propagationRangeFailure(state, caster, origin, rangeFt, propagation, ctx.maps),
    });
    if (!areaResult.ok) {
      return areaResult;
    }
    area = areaResult.context;
    areaSnapshot = areaResult.snapshot;
  }

  const spellToken: SpellToken = {
    id: spell.id,
    level: spell.level,
    slotLevel,
    upcast: spell.level === 0 ? 0 : slotLevel - spell.level,
    casterLevel: info.casterLevel,
    sourceId: info.sourceId,
    abilityMod: info.abilityMod,
  };
  const tokens: SpellContextTokens = {
    self: caster.id,
    target: targets[0] ?? null,
    targets,
    area,
    args,
    spell: spellToken,
  };
  return {
    ok: true,
    targeting: {
      spellId: spell.id,
      targets,
      area,
      areaSnapshot,
      tokens,
    },
  };
}
