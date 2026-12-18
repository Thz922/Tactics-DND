import type { GameState, LegalActions } from '../../../shared/state.ts';
import { isCreature } from '../../../shared/state.ts';
import type { MapRegistry } from '../../core/map/contract.ts';
import type { SpellRegistry } from '../../core/spells/contract.ts';
import { weaponAction } from './derive/index.ts';
import { distanceFt, reachableCells } from './grid.ts';
import { isHostile } from './identity.ts';
import { buildSpellOptions } from './spells/options.ts';
import { activeUnit } from './turn.ts';

/**
 * 2024 合法动作投影。UI 只消费这个结果，不自行推导规则。
 * 有待决提示或战斗已结束时锁定除 Respond 外的一切输入。
 */
export function legalActions(
  state: GameState,
  maps: MapRegistry,
  spells?: SpellRegistry,
): LegalActions {
  const actor = activeUnit(state);

  if (!actor || state.pending.length > 0 || state.phase === 'ended') {
    return {
      actorId: actor?.id ?? null,
      moveCells: [],
      attackTargets: [],
      spellOptions: [],
      canEndTurn: false,
    };
  }

  const moveCells = reachableCells(state, actor, maps);
  const rangeFt = weaponAction(actor)?.attack?.rangeFt ?? 5;

  const attackTargets = actor.economy.action
    ? state.units
        .filter(
          (unit) =>
            isCreature(unit) &&
            unit.status === 'active' &&
            unit.id !== actor.id &&
            isHostile(actor, unit) &&
            distanceFt(actor.position, unit.position) <= rangeFt,
        )
        .map((unit) => unit.id)
    : [];

  const spellOptions = buildSpellOptions(state, actor, maps, spells);
  return { actorId: actor.id, moveCells, attackTargets, spellOptions, canEndTurn: true };
}
