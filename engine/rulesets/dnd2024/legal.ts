import type { AimOption } from '../../../shared/aim.ts';
import type {
  AttackOption,
  CreatureState,
  GameState,
  LegalActions,
  Position,
} from '../../../shared/state.ts';
import { isCreature } from '../../../shared/state.ts';
import type { CompiledMap, MapRegistry } from '../../core/map/contract.ts';
import type { SpellRegistry } from '../../core/spells/contract.ts';
import { createAimResolver, idealAimCells } from './aim/methods.ts';
import { weaponAction, weaponMethod, weaponProjection, type WeaponContentContext } from './derive/index.ts';
import { locateGrid, reachableCells } from './grid.ts';
import { isHostile } from './identity.ts';
import { activeCreatureIdsAtImpactForAttack } from './spells/aim.ts';
import { buildSpellOptions } from './spells/options.ts';
import { activeUnit } from './turn.ts';

function targetsForAttack(
  state: GameState,
  actor: CreatureState,
  aims: readonly AimOption[],
): string[] {
  if (!actor.economy.action) {
    return [];
  }
  const targetSet = new Set(aims.flatMap((aim) => aim.targetIds));
  return state.units
    .filter(
      (unit) =>
        isCreature(unit) &&
        unit.status === 'active' &&
        unit.id !== actor.id &&
        isHostile(actor, unit) &&
        targetSet.has(unit.id),
    )
    .map((unit) => unit.id);
}

function attackAimsFor(
  state: GameState,
  actor: CreatureState,
  map: CompiledMap,
  rangeFt: number,
  method: 'melee' | 'ranged' | 'thrown',
  parameters: AttackOption['parameters'],
): { cells: Position[]; aims: AimOption[] } {
  const cells = idealAimCells(map, actor.position, method, rangeFt, false, state);
  const resolver = createAimResolver({
    state,
    map,
    from: actor.position,
    method,
    rangeFt,
    ignoreWallsBelowFt: 0,
    parameters,
  });
  const aims = cells.map((cell) => {
    const aim = resolver(cell);
    return {
      ...aim,
      targetIds: activeCreatureIdsAtImpactForAttack(
        state,
        map,
        aim.impact,
        actor.id,
        aim.blockedBy?.kind === 'unit' ? aim.blockedBy.unitId ?? null : null,
      ),
    };
  });
  return { cells: aims.map((aim) => aim.requested), aims };
}

/**
 * 2024 合法动作投影。UI 只消费这个结果，不自行推导规则。
 * 攻击选项以理想范围内每个请求落点为投影单元；法术同理。
 */
export function legalActions(
  state: GameState,
  maps: MapRegistry,
  spells?: SpellRegistry,
  content: WeaponContentContext = {},
): LegalActions {
  const actor = activeUnit(state);

  if (!actor || state.pending.length > 0 || state.phase === 'ended') {
    return {
      actorId: actor?.id ?? null,
      moveCells: [],
      attackTargets: [],
      attackOptions: [],
      spellOptions: [],
      canEndTurn: false,
    };
  }

  const moveCells = reachableCells(state, actor, maps);
  const location = locateGrid(state, maps);
  const attackOptions: AttackOption[] = [];
  if (location) {
    for (const action of actor.actions) {
      if (!action.attack) {
        continue;
      }
      const projection = weaponProjection(actor, action, content);
      if (!projection) {
        continue;
      }
      const method = weaponMethod(action.attack);
      const { cells, aims } = attackAimsFor(
        state,
        actor,
        location.map,
        action.attack.rangeFt,
        method,
        projection.parameters,
      );
      const targets = targetsForAttack(state, actor, aims);
      const disabledReason = !actor.economy.action
        ? 'NO_ACTION'
        : cells.length === 0
          ? 'NO_VALID_AIM'
          : null;
      attackOptions.push({
        ...projection,
        method,
        available: disabledReason === null,
        disabledReason,
        rangeCells: cells,
        targets,
        aims,
      });
    }
  }

  const defaultAction = weaponAction(actor);
  const defaultOption = defaultAction
    ? attackOptions.find((option) => option.actionId === defaultAction.id)
    : undefined;
  const attackTargets = defaultOption?.targets ?? [];
  const spellOptions = buildSpellOptions(state, actor, maps, spells);
  return {
    actorId: actor.id,
    moveCells,
    attackTargets,
    attackOptions,
    spellOptions,
    canEndTurn: true,
  };
}
