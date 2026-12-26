import {
  emptyFogMemory,
  type FogMemory,
  type FogObjectSnapshot,
  type FogUnitProfile,
} from '../../../../shared/fog.ts';
import type { GameEvent, GameState, Position, UnitState } from '../../../../shared/state.ts';
import { isCreature } from '../../../../shared/state.ts';
import type { CompiledMap } from '../../../core/map/contract.ts';
import type { AreaEffectRegistry } from '../../../core/areas/contract.ts';
import type { ConditionRegistry } from '../../../core/conditions/contract.ts';
import { computePartyVisibility, visibilityCellKey } from './sight.ts';

function sortPositionKey(a: Position, b: Position): number {
  return (a.z ?? 1) - (b.z ?? 1) || a.y - b.y || a.x - b.x;
}

function samePosition(a: Position, b: Position): boolean {
  return a.x === b.x && a.y === b.y && (a.z ?? 1) === (b.z ?? 1);
}

export function fogUnitProfile(unit: UnitState): FogUnitProfile {
  return {
    unitId: unit.id,
    name: unit.name,
    faction: unit.faction,
    tier: unit.tier,
    size: unit.size,
    contentId: unit.contentId,
    status: unit.status,
    position: { x: unit.position.x, y: unit.position.y, z: unit.position.z ?? 1 },
    equipment: isCreature(unit)
      ? unit.equipment.map((equipped) => ({ slot: equipped.slot, name: equipped.name }))
      : [],
  };
}

export function fogObjectSnapshot(object: GameState['map']['objects'][number]): FogObjectSnapshot {
  return {
    id: object.id,
    objectId: object.objectId,
    contentVersion: object.contentVersion,
    x: object.x,
    y: object.y,
    z: object.z,
    edge: object.edge,
    status: object.status,
    open: object.open,
    locked: object.locked,
  };
}

interface EventLike {
  kind: string;
  unitId?: string;
  attackerId?: string;
  casterId?: string;
  path?: Position[];
}

/**
 * 提交后更新迷雾记忆：当前视野帧、已探索格、最后目击快照与先攻揭示。
 * 隐藏期间不更新任何最后目击信息；先攻只在非队伍单位的回合行动发生于实时视野内时揭示。
 */
export function updateFogMemory(
  previousState: GameState,
  nextState: GameState,
  events: GameEvent[],
  map: CompiledMap,
  conditions?: ConditionRegistry,
  areaEffects?: AreaEffectRegistry,
): GameState {
  const previous: FogMemory = previousState.fog ?? nextState.fog ?? emptyFogMemory();
  const visibility = computePartyVisibility(nextState, map, conditions, areaEffects);
  const explored = new Map<string, Position>();
  for (const cell of previous.explored) {
    const normalized: Position = { x: cell.x, y: cell.y, z: cell.z ?? 1 };
    explored.set(visibilityCellKey(normalized.x, normalized.y, normalized.z ?? 1), normalized);
  }
  for (const cell of visibility.cells) {
    explored.set(visibilityCellKey(cell.x, cell.y, cell.z), {
      x: cell.x,
      y: cell.y,
      z: cell.z,
    });
  }

  const visibleUnitIds = new Set(visibility.visibleUnitIds);
  const lastSeenUnitMap = new Map<string, FogUnitProfile>();
  for (const profile of previous.lastSeenUnits) {
    lastSeenUnitMap.set(profile.unitId, profile);
  }
  for (const unit of nextState.units) {
    if (visibleUnitIds.has(unit.id)) {
      lastSeenUnitMap.set(unit.id, fogUnitProfile(unit));
    }
  }

  const visibleObjectIds = new Set(visibility.visibleObjectIds);
  const lastSeenObjectMap = new Map<string, FogObjectSnapshot>();
  for (const snapshot of previous.lastSeenObjects) {
    lastSeenObjectMap.set(snapshot.id, snapshot);
  }
  for (const object of nextState.map.objects) {
    if (visibleObjectIds.has(object.id)) {
      lastSeenObjectMap.set(object.id, fogObjectSnapshot(object));
    }
  }

  // 先攻揭示：比较提交前后的实时视野与本次事件路径。
  const previousVisibleUnits = new Set(previous.visibleUnitIds);
  const previousVisibleCells = new Set(
    previous.visibleCells
      .filter((cell) => cell.coverage > 0)
      .map((cell) => visibilityCellKey(cell.x, cell.y, cell.z)),
  );
  const nextVisibleCells = new Set(
    visibility.cells.map((cell) => visibilityCellKey(cell.x, cell.y, cell.z)),
  );
  const revealed = new Set(previous.revealedInitiative);
  const unitFaction = new Map<string, string>();
  for (const unit of nextState.units) {
    unitFaction.set(unit.id, unit.faction);
  }
  const cellObserved = (cell: Position): boolean => {
    const key = visibilityCellKey(cell.x, cell.y, cell.z ?? 1);
    return previousVisibleCells.has(key) || nextVisibleCells.has(key);
  };
  const reveal = (unitId: string | undefined, extraPositions: Position[] = []): void => {
    if (!unitId) {
      return;
    }
    if (unitFaction.get(unitId) === 'party') {
      return;
    }
    if (!unitFaction.has(unitId)) {
      return;
    }
    if (
      previousVisibleUnits.has(unitId) ||
      visibleUnitIds.has(unitId) ||
      extraPositions.some((position) => cellObserved(position))
    ) {
      revealed.add(unitId);
    }
  };

  for (const raw of events) {
    const event = raw as unknown as EventLike;
    switch (event.kind) {
      case 'Moved': {
        const positions = [...(event.path ?? [])];
        const prevUnit = previousState.units.find((unit) => unit.id === event.unitId);
        if (prevUnit) {
          positions.unshift(prevUnit.position);
        }
        reveal(event.unitId, positions);
        break;
      }
      case 'AttackAimed':
      case 'AttackRolled':
        reveal(event.attackerId);
        break;
      case 'SpellCast':
        reveal(event.casterId);
        break;
      case 'TurnEnded':
        reveal(event.unitId);
        break;
      default:
        break;
    }
  }

  const lastSeenUnits = [...lastSeenUnitMap.values()].sort((a, b) =>
    a.unitId.localeCompare(b.unitId),
  );
  const lastSeenObjects = [...lastSeenObjectMap.values()].sort((a, b) =>
    a.id.localeCompare(b.id),
  );

  const fog: FogMemory = {
    visibleCells: visibility.cells,
    visibleUnitIds: visibility.visibleUnitIds,
    visibleObjectIds: visibility.visibleObjectIds,
    explored: [...explored.values()].sort(sortPositionKey),
    lastSeenUnits,
    lastSeenObjects,
    revealedInitiative: [...revealed].sort(),
  };

  // 未变化时复用对象，避免无意义哈希抖动。
  const unchanged =
    JSON.stringify(previous) === JSON.stringify(fog);
  return unchanged ? nextState : { ...nextState, fog };
}

export function fogCellVisible(memory: FogMemory, x: number, y: number, z: number): boolean {
  return memory.visibleCells.some(
    (cell) => cell.x === x && cell.y === y && cell.z === z && cell.coverage > 0,
  );
}

export function fogCellExplored(memory: FogMemory, position: Position): boolean {
  const memoryFog = memory;
  return memoryFog.explored.some((cell) => samePosition(cell, position));
}
