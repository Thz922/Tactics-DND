import type { AimResult, AimPoint } from '../../../../shared/aim.ts';
import type { AreaContext, AreaSnapshot } from '../../../../shared/area.ts';
import type {
  AbilityKey,
  CreatureState,
  GameState,
} from '../../../../shared/state.ts';
import { isCreature } from '../../../../shared/state.ts';
import type { SpellDefinition } from '../../../../shared/spell.ts';
import type { MapRegistry } from '../../../core/map/contract.ts';
import { resolveDnd2024Area, type AreaRefValue } from '../area.ts';
import { abilityModValue, totalLevel } from '../derive/index.ts';
import { findUnit, locateGrid } from '../grid.ts';
import {
  activeCreatureIdsAtPosition,
  resolveSpellAimPoint,
} from './aim.ts';
import { aimPoint } from '../aim/space.ts';

export interface SpellAreaAim {
  origin?: AimPoint;
  direction?: 'N' | 'E' | 'S' | 'W';
  axisDeg?: number;
  elevationDeg?: number;
  targetId?: string;
}

export interface SpellTargetingRequest {
  casterId: string;
  /** unit/units 法术的请求目标点（unit 恰 1；units 1..maxTargets）。 */
  aims?: AimPoint[];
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
  aims: AimResult[];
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

/**
 * 只读目标解析：把请求点经统一瞄准器解析为最终落点/区域原点与目标单位。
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
  const location = locateGrid(state, ctx.maps);
  if (!location) {
    return { ok: false, reason: 'MAP_UNAVAILABLE' };
  }
  const { map } = location;

  const args: Record<string, unknown> = {
    ...(request.args ?? {}),
  };
  if (request.areaAim?.direction) {
    args.direction = request.areaAim.direction;
  }
  if (request.areaAim?.axisDeg !== undefined) {
    args.axisDeg = request.areaAim.axisDeg;
  }
  if (request.areaAim?.elevationDeg !== undefined) {
    args.elevationDeg = request.areaAim.elevationDeg;
  }

  let targets: string[] = [];
  let aims: AimResult[] = [];
  let area: AreaContext | null = null;
  let areaSnapshot: AreaSnapshot | null = null;

  if (spell.targeting.kind === 'self') {
    targets = [];
  } else if (spell.targeting.kind === 'unit' || spell.targeting.kind === 'units') {
    const requestedAims = request.aims ?? [];
    if (spell.targeting.kind === 'unit' && requestedAims.length !== 1) {
      return { ok: false, reason: 'CAST_TARGET_INVALID' };
    }
    if (
      spell.targeting.kind === 'units' &&
      (requestedAims.length < 1 || requestedAims.length > spell.targeting.maxTargets)
    ) {
      return { ok: false, reason: 'CAST_TARGET_INVALID' };
    }
    const seenTargets = new Set<string>();
    for (const requested of requestedAims) {
      const aim = resolveSpellAimPoint(
        state,
        map,
        caster.position,
        spell,
        spell.targeting.rangeFt,
        requested,
        true,
      );
      if (!aim) {
        return { ok: false, reason: 'OUT_OF_RANGE' };
      }
      aims.push(aim);
      const targetId = activeCreatureIdsAtPosition(state, map, aim.impact, aim.blockedBy?.kind === 'unit' ? aim.blockedBy.unitId ?? null : null)[0] ?? null;
      if (
        targetId &&
        (spell.targeting.kind === 'unit' || !seenTargets.has(targetId))
      ) {
        seenTargets.add(targetId);
        targets.push(targetId);
      }
    }
  } else {
    const areaSpec = spell.targeting.area;
    const baseZ = [...map.layers].sort((a, b) => a.z - b.z)[0]?.z ?? 1;
    const casterZ = caster.position.z ?? 1;
    const tokensForArea = {
      self: caster.id,
      target: null as string | null,
      targets: [] as string[],
      args,
    };
    const resolveRef = makeResolver(tokensForArea);
    let requested: AimPoint | null = null;
    if (areaSpec.origin.kind === 'selected') {
      const raw = request.areaAim?.origin;
      if (!raw) {
        return { ok: false, reason: 'AREA_AIM_REQUIRED' };
      }
      requested = { x: raw.x, y: raw.y, z: raw.z ?? casterZ };
    } else if (areaSpec.origin.kind === 'self') {
      requested = aimPoint(caster.position);
    } else if (areaSpec.origin.kind === 'unit') {
      const resolved = resolveRef(areaSpec.origin.unit.ref);
      if (!resolved || typeof resolved.unitId !== 'string') {
        return { ok: false, reason: 'AREA_ORIGIN_INVALID' };
      }
      const originUnit = findUnit(state, resolved.unitId);
      if (!originUnit) {
        return { ok: false, reason: 'AREA_ORIGIN_INVALID' };
      }
      requested = aimPoint(originUnit.position);
    } else {
      requested = {
        x: areaSpec.origin.cell.x,
        y: areaSpec.origin.cell.y,
        z: areaSpec.origin.cell.z ?? baseZ,
      };
    }
    const rangeFt = areaSpec.rangeFt ?? 0;
    const aim = resolveSpellAimPoint(
      state,
      map,
      caster.position,
      spell,
      rangeFt,
      requested,
      true,
    );
    if (!aim) {
      return { ok: false, reason: 'OUT_OF_RANGE' };
    }
    aims = [aim];
    const correctedOrigin = aim.impact;
    args.point = correctedOrigin;
    const areaResult = resolveDnd2024Area(state, areaSpec, {
      maps: ctx.maps,
      selfId: caster.id,
      resolveRef,
      aimedDirection: request.areaAim?.direction ?? null,
      aimedAxisDeg: request.areaAim?.axisDeg ?? null,
      aimedElevationDeg: request.areaAim?.elevationDeg ?? null,
      targetId: request.areaAim?.targetId ?? null,
      resolvedOrigin: correctedOrigin,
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
      aims,
      area,
      areaSnapshot,
      tokens,
    },
  };
}

