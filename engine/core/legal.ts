import type { GameState, LegalActions } from '../../shared/state.ts';
import { isCreature } from '../../shared/state.ts';
import { weaponAction } from './derive/index.ts';
import { distanceFt, reachableCells } from './grid.ts';
import { isHostile } from './identity.ts';
import { activeUnit } from './turn.ts';

/**
 * 合法动作投影。UI 只消费这个结果，不自行推导规则。
 * 有待决提示时锁定除 Respond 外的一切输入。
 */
export function legalActions(state: GameState): LegalActions {
  const actor = activeUnit(state);

  if (!actor || state.pending !== null) {
    return {
      actorId: actor?.id ?? null,
      moveCells: [],
      attackTargets: [],
      canEndTurn: false,
    };
  }

  const moveCells = reachableCells(state, actor);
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

  return { actorId: actor.id, moveCells, attackTargets, canEndTurn: true };
}
