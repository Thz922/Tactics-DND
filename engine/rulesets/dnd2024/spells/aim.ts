import type { AimOption, AimResult, AimPoint } from '../../../../shared/aim.ts';
import type { AreaSpec } from '../../../../shared/area.ts';
import type { GameState, Position } from '../../../../shared/state.ts';
import type { SpellDefinition } from '../../../../shared/spell.ts';
import type { CompiledMap } from '../../../core/map/contract.ts';
import {
  createAimResolver,
  idealAimCells,
  isIdealAimPoint,
} from '../aim/methods.ts';
import {
  activeCreaturesAtPoint,
  aimPoint,
} from '../aim/space.ts';
import type { PropagationRule } from '../propagation.ts';

export interface SpellAimBatch {
  method: ReturnType<typeof spellAimMethod>;
  requested: AimPoint[];
  aims: AimOption[];
}

export function spellAimMethod(
  spell: SpellDefinition,
): 'ray' | 'path' | 'simultaneous' {
  const mode = spell.propagation?.mode ?? 'simultaneous';
  return mode;
}

export function spellIgnoreWallsBelowFt(spell: SpellDefinition): number {
  return spell.propagation?.ignoreWallsBelowFt ?? 0;
}

export function spellAimParameters(spell: SpellDefinition) {
  return spell.propagation?.parameters;
}

/** 连续落点空间内所有存活生物（保持 state.units 顺序；法术允许自身空间）。 */
export function activeCreatureIdsAtPosition(
  state: GameState,
  map: CompiledMap,
  position: AimPoint,
  preferredUnitId: string | null = null,
): string[] {
  return activeCreaturesAtPoint(state, map, position, {
    preferredUnitId,
  }).map((unit) => unit.id);
}

/** 武器攻击落点空间内的存活生物：任意阵营，但排除攻击者自身。 */
export function activeCreatureIdsAtImpactForAttack(
  state: GameState,
  map: CompiledMap,
  impact: AimPoint,
  attackerId: string,
  preferredUnitId: string | null = null,
): string[] {
  return activeCreaturesAtPoint(state, map, impact, {
    excludeId: attackerId,
    preferredUnitId,
  }).map((unit) => unit.id);
}

export function resolveSpellAimPoint(
  state: GameState,
  map: CompiledMap,
  casterPosition: Position,
  spell: SpellDefinition,
  rangeFt: number,
  requested: AimPoint,
  includeOrigin = true,
): AimResult | null {
  const method = spellAimMethod(spell);
  if (
    !isIdealAimPoint(
      map,
      casterPosition,
      aimPoint(requested),
      method,
      rangeFt,
      includeOrigin,
      state,
    )
  ) {
    return null;
  }
  const resolver = createAimResolver({
    state,
    map,
    from: casterPosition,
    method,
    rangeFt,
    ignoreWallsBelowFt: spellIgnoreWallsBelowFt(spell),
    parameters: spellAimParameters(spell),
  });
  return resolver(aimPoint(requested));
}

export function spellIdealCells(
  state: GameState,
  map: CompiledMap,
  casterPosition: Position,
  spell: SpellDefinition,
  rangeFt: number,
  includeOrigin = true,
): Position[] {
  return idealAimCells(
    map,
    casterPosition,
    spellAimMethod(spell),
    rangeFt,
    includeOrigin,
    state,
  );
}

export function spellAimOptions(
  state: GameState,
  map: CompiledMap,
  casterPosition: Position,
  spell: SpellDefinition,
  rangeFt: number,
  cells: Position[],
  includeOrigin = true,
): { aims: AimOption[]; method: ReturnType<typeof spellAimMethod> } {
  const method = spellAimMethod(spell);
  const resolver = createAimResolver({
    state,
    map,
    from: casterPosition,
    method,
    rangeFt,
    ignoreWallsBelowFt: spellIgnoreWallsBelowFt(spell),
    parameters: spellAimParameters(spell),
  });
  const aims: AimOption[] = [];
  for (const cell of cells) {
    const requested = aimPoint(cell);
    if (
      !isIdealAimPoint(map, casterPosition, requested, method, rangeFt, includeOrigin, state)
    ) {
      continue;
    }
    const aim = resolver(requested);
    aims.push({
      ...aim,
      targetIds: activeCreatureIdsAtPosition(
        state,
        map,
        aim.impact,
        aim.blockedBy?.kind === 'unit' ? aim.blockedBy.unitId ?? null : null,
      ),
    });
  }
  return { aims, method };
}

/** 兼容类型导出，避免未使用告警。 */
export type SpellPropagationRule = PropagationRule;

export type SpellAreaSpec = AreaSpec;
