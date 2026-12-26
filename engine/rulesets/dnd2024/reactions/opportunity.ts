import type { RngState } from '../../../../shared/rng.ts';
import type {
  CreatureState,
  GameEvent,
  GameState,
  Position,
  Prompt,
  UnitState,
} from '../../../../shared/state.ts';
import { isCreature } from '../../../../shared/state.ts';
import type {
  PendingFrame,
  RulesOutcome,
  Suspension,
} from '../../../core/loop/contract.ts';
import type { MapRegistry } from '../../../core/map/contract.ts';
import { isIdealAimPoint, resolveAim } from '../aim/methods.ts';
import { resolveAttack } from '../combat.ts';
import { weaponAction, weaponMethod } from '../derive/index.ts';
import { findUnit, locateGrid, mapTileFt, withinRangeFt } from '../grid.ts';
import { activeCreatureIdsAtImpactForAttack } from '../spells/aim.ts';
import { isHostile } from '../identity.ts';

/**
 * 借机攻击挂起数据。全部是纯 JSON：通用循环退出/重放后仍可恢复。
 * 真正写入状态时位于 PendingFrame.resume，并由通用层分配 prompt id。
 */
export type OpportunityData = {
  moverId: string;
  destination: Position;
  from: Position;
  path: Position[];
  costFt: number;
  distanceFt: number;
  portals?: Array<{ portalId: string; from: Position; to: Position }>;
  queue: string[];
  index: number;
};

function replaceUnits(state: GameState, replacements: UnitState[]): GameState {
  const byId = new Map(replacements.map((unit) => [unit.id, unit]));
  return {
    ...state,
    units: state.units.map((unit) => byId.get(unit.id) ?? unit),
  };
}

function initiativeIndex(state: GameState, unitId: string): number {
  const index = state.order.indexOf(unitId);
  return index === -1 ? Number.MAX_SAFE_INTEGER : index;
}

/**
 * 借机攻击反应者：敌对、存活、反应未用、有座位可回应、近战武器，
 * 且移动开始时在触及内、路径中途离开触及。按先攻顺序稳定排序。
 */
export function collectOpportunityReactors(
  state: GameState,
  mover: CreatureState,
  path: Position[],
  maps: MapRegistry,
): CreatureState[] {
  const tileFt = mapTileFt(state, maps);
  const map = maps.get(state.map.id);
  return state.units
    .filter(
      (unit): unit is CreatureState =>
        isCreature(unit) &&
        unit.status === 'active' &&
        unit.id !== mover.id &&
        unit.control.seatId !== null &&
        isHostile(unit, mover) &&
        unit.economy.reaction &&
        (() => {
          const attack = weaponAction(unit)?.attack;
          return attack !== undefined && attack !== null && weaponMethod(attack) === 'melee';
        })(),
    )
    .filter((unit) => {
      const rangeFt = weaponAction(unit)?.attack?.rangeFt ?? tileFt;
      return (
        withinRangeFt(unit.position, mover.position, rangeFt, tileFt, map) &&
        path.some((step) => !withinRangeFt(unit.position, step, rangeFt, tileFt, map))
      );
    })
    .sort((a, b) => initiativeIndex(state, a.id) - initiativeIndex(state, b.id));
}

function promptFor(state: GameState, data: OpportunityData): Omit<Prompt, 'id'> | null {
  const reactorId = data.queue[data.index];
  if (reactorId === undefined) {
    return null;
  }
  const reactor = findUnit(state, reactorId);
  if (!reactor || !isCreature(reactor) || reactor.control.seatId === null) {
    return null;
  }
  return {
    kind: 'OpportunityAttack',
    seat: reactor.control.seatId,
    reactorId,
    targetId: data.moverId,
    options: ['accept', 'decline'],
  };
}

/** 构造"移动停下、先问反应者"的挂起请求；无反应者时返回 null。 */
export function opportunitySuspension(
  state: GameState,
  mover: CreatureState,
  destination: Position,
  path: Position[],
  costFt: number,
  reactors: CreatureState[],
  from: Position = mover.position,
  distanceFt = 0,
  portals: Array<{ portalId: string; from: Position; to: Position }> = [],
): Suspension<Record<string, unknown>, Prompt> | null {
  const data: OpportunityData = {
    moverId: mover.id,
    destination,
    from: { ...from },
    path,
    costFt,
    distanceFt,
    portals,
    queue: reactors.map((reactor) => reactor.id),
    index: 0,
  };
  const prompt = promptFor(state, data);
  if (!prompt) {
    return null;
  }
  return { kind: 'OpportunityAttacks', prompt, resume: data };
}

function completeMove(
  state: GameState,
  data: OpportunityData,
  rng: RngState,
): { state: GameState; events: GameEvent[] } {
  const mover = findUnit(state, data.moverId);
  if (!mover || mover.status !== 'active' || !isCreature(mover)) {
    return { state: { ...state, rng }, events: [] };
  }

  const moved: CreatureState = {
    ...mover,
    position: { ...data.destination },
    economy: {
      ...mover.economy,
      movementFt: Math.max(0, mover.economy.movementFt - data.costFt),
    },
  };

  return {
    state: replaceUnits({ ...state, rng }, [moved]),
    events: [
      {
        kind: 'Moved',
        unitId: mover.id,
        from: data.from,
        path: data.path,
        costFt: data.costFt,
        distanceFt: data.distanceFt,
        portals: data.portals,
      },
    ],
  };
}

/**
 * 回答借机攻击 Prompt：接受才消耗反应；队列继续则重新挂起下一个反应者；
 * 队列结束才落地移动；移动者在队列中死亡则中止移动。
 */
export function respondToOpportunity(
  state: GameState,
  frame: PendingFrame<Record<string, unknown>, Prompt>,
  optionId: string,
  maps: MapRegistry,
): RulesOutcome<GameState, GameEvent, Prompt, Record<string, unknown>> {
  const fail = (reason: string) => ({ accepted: false as const, reason });
  const data = frame.resume as unknown as OpportunityData;

  if (optionId !== 'accept' && optionId !== 'decline') {
    return fail('INVALID_OPTION');
  }

  const reactorId = data.queue[data.index];
  if (reactorId === undefined) {
    return fail('INVALID_PROMPT');
  }
  const reactor = findUnit(state, reactorId);
  const mover = findUnit(state, data.moverId);
  if (!reactor || !isCreature(reactor) || !mover) {
    return fail('INVALID_PROMPT');
  }

  let nextState = state;
  let nextRng = state.rng;
  const events: GameEvent[] = [];

  if (optionId === 'accept') {
    const spent: CreatureState = {
      ...reactor,
      economy: { ...reactor.economy, reaction: false },
    };
    const action = weaponAction(spent);
    const location = locateGrid(state, maps);
    if (!action || !action.attack || !location) {
      return fail('INVALID_PROMPT');
    }
    const method = weaponMethod(action.attack);
    const rangeFt = action.attack.rangeFt;
    const requested: Position = { ...mover.position };
    if (!isIdealAimPoint(location.map, spent.position, requested, method, rangeFt, false, state)) {
      return fail('INVALID_PROMPT');
    }
    const aim = resolveAim(state, location.map, {
      method,
      from: spent.position,
      requested,
      rangeFt,
      includeOrigin: false,
      ignoreWallsBelowFt: 0,
      parameters: action.attack.parameters,
    });
    const targetId = activeCreatureIdsAtImpactForAttack(
      state,
      location.map,
      aim.impact,
      spent.id,
      aim.blockedBy?.kind === 'unit' ? aim.blockedBy.unitId ?? null : null,
    )[0] ?? null;
    const target = targetId ? (findUnit(state, targetId) ?? null) : null;
    events.push({
      kind: 'AttackAimed',
      attackerId: spent.id,
      actionId: action.id,
      aim,
      targetId: target?.id ?? null,
    });
    if (target && isCreature(target) && target.status === 'active') {
      const resolution = resolveAttack(spent, target, nextRng, action);
      nextRng = resolution.rng;
      events.push(...resolution.events);
      nextState = replaceUnits(nextState, [spent, resolution.target]);
      const movedNow = findUnit(nextState, mover.id);
      if (movedNow && movedNow.status !== 'active') {
        return {
          accepted: true,
          state: { ...nextState, rng: nextRng },
          events,
        };
      }
    } else {
      nextState = replaceUnits(nextState, [spent]);
    }
  }

  const nextIndex = data.index + 1;
  if (nextIndex < data.queue.length) {
    const nextData: OpportunityData = { ...data, index: nextIndex };
    const prompt = promptFor(nextState, nextData);
    if (prompt) {
      return {
        accepted: true,
        state: { ...nextState, rng: nextRng },
        events,
        suspend: { kind: 'OpportunityAttacks', prompt, resume: nextData },
      };
    }
  }

  const finished = completeMove(nextState, data, nextRng);
  return {
    accepted: true,
    state: finished.state,
    events: [...events, ...finished.events],
  };
}
