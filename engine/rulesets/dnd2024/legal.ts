import type {
  AttackOption,
  CreatureState,
  GameState,
  LegalActions,
} from '../../../shared/state.ts';
import { isCreature } from '../../../shared/state.ts';
import type { MapRegistry } from '../../core/map/contract.ts';
import type { SpellRegistry } from '../../core/spells/contract.ts';
import { weaponAction, weaponProjection, type WeaponContentContext } from './derive/index.ts';
import {
  mapTileFt,
  rangeCells as gridRangeCells,
  reachableCells,
  withinRangeFt,
} from './grid.ts';
import { isHostile } from './identity.ts';
import { buildSpellOptions } from './spells/options.ts';
import { activeUnit } from './turn.ts';

function targetsForRange(
  state: GameState,
  actor: CreatureState,
  rangeFt: number,
  tileFt: number,
): string[] {
  if (!actor.economy.action) {
    return [];
  }
  return state.units
    .filter(
      (unit) =>
        isCreature(unit) &&
        unit.status === 'active' &&
        unit.id !== actor.id &&
        isHostile(actor, unit) &&
        withinRangeFt(actor.position, unit.position, rangeFt, tileFt),
    )
    .map((unit) => unit.id);
}

/**
 * 2024 合法动作投影。UI 只消费这个结果，不自行推导规则。
 * 有待决提示或战斗已结束时锁定除 Respond 外的一切输入。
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
  const tileFt = mapTileFt(state, maps);
  const attackOptions: AttackOption[] = [];
  for (const action of actor.actions) {
    if (!action.attack) {
      continue;
    }
    const projection = weaponProjection(actor, action, content);
    if (!projection) {
      continue;
    }
    const targets = targetsForRange(state, actor, action.attack.rangeFt, tileFt);
    const disabledReason = !actor.economy.action
      ? 'NO_ACTION'
      : targets.length === 0
        ? 'NO_VALID_TARGET'
        : null;
    attackOptions.push({
      ...projection,
      available: disabledReason === null,
      disabledReason,
      rangeCells: gridRangeCells(state, actor, action.attack.rangeFt, maps),
      targets,
    });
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
