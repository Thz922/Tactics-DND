import type {
  FogAreaView,
  FogCellView,
  FogObjectSnapshot,
  FogUnitView,
  FogView,
} from '../../../../shared/fog.ts';
import type { AimResult } from '../../../../shared/aim.ts';
import type { GameEvent, GameState, Position } from '../../../../shared/state.ts';
import { lightingAt, type CompiledMap } from '../../../core/map/contract.ts';
import { fogObjectSnapshot, fogUnitProfile } from './memory.ts';
import { visibilityCellKey } from './sight.ts';

/** 由权威状态与迷雾记忆生成客户端只读视图。 */
export function buildFogView(state: GameState, map: CompiledMap): FogView {
  const memory = state.fog;
  const coverageByKey = new Map<string, number>();
  for (const cell of memory.visibleCells) {
    coverageByKey.set(visibilityCellKey(cell.x, cell.y, cell.z), cell.coverage);
  }
  const exploredKeys = new Set(
    memory.explored.map((cell) => visibilityCellKey(cell.x, cell.y, cell.z ?? 1)),
  );

  const cells: FogCellView[] = [];
  const layers = [...map.layers].sort((a, b) => a.z - b.z);
  for (const layer of layers) {
    for (let y = 0; y < layer.height; y += 1) {
      for (let x = 0; x < layer.width; x += 1) {
        const key = visibilityCellKey(x, y, layer.z);
        const coverage = coverageByKey.get(key) ?? 0;
        const stateName = coverage > 0 ? 'visible' : exploredKeys.has(key) ? 'remembered' : 'unseen';
        cells.push({
          x,
          y,
          z: layer.z,
          state: stateName,
          coverage: stateName === 'visible' ? Math.max(0, Math.min(1, coverage)) : 0,
        });
      }
    }
  }

  const visibleUnitIds = new Set(memory.visibleUnitIds);
  const unitsById = new Map(state.units.map((unit) => [unit.id, unit]));
  const units: FogUnitView[] = [];
  for (const unit of state.units) {
    if (!visibleUnitIds.has(unit.id)) {
      continue;
    }
    units.push({
      unitId: unit.id,
      knowledge: 'visible',
      profile: fogUnitProfile(unit),
    });
  }
  for (const profile of memory.lastSeenUnits) {
    if (visibleUnitIds.has(profile.unitId)) {
      continue;
    }
    // 仅显示仍存在于当前权威状态中的已知单位（当前没有单位移除机制）。
    if (!unitsById.has(profile.unitId)) {
      continue;
    }
    units.push({
      unitId: profile.unitId,
      knowledge: 'remembered',
      profile: { ...profile, position: { ...profile.position } },
    });
  }
  units.sort((a, b) => a.unitId.localeCompare(b.unitId));

  const objectsById = new Map(state.map.objects.map((object) => [object.id, object]));
  const objects: FogObjectSnapshot[] = [];
  const visibleObjectIds = new Set(memory.visibleObjectIds);
  for (const id of memory.visibleObjectIds) {
    const object = objectsById.get(id);
    if (object) {
      objects.push(fogObjectSnapshot(object));
    }
  }
  for (const snapshot of memory.lastSeenObjects) {
    if (visibleObjectIds.has(snapshot.id)) {
      continue;
    }
    objects.push({ ...snapshot });
  }
  objects.sort((a, b) => a.id.localeCompare(b.id));

  const revealed = new Set(memory.revealedInitiative);
  const knownInitiative = state.order.filter((unitId) => {
    const unit = unitsById.get(unitId);
    return unit !== undefined && (unit.faction === 'party' || revealed.has(unitId));
  });

  const areas: FogAreaView[] = [];
  for (const area of state.map.areas ?? []) {
    const visibleCells = area.cells
      .filter((cell) => (coverageByKey.get(visibilityCellKey(cell.x, cell.y, cell.z ?? 1)) ?? 0) > 0)
      .map((cell) => ({ x: cell.x, y: cell.y, z: cell.z ?? 1 }));
    if (visibleCells.length > 0) {
      areas.push({
        areaInstanceId: area.id,
        areaId: area.areaId,
        cells: visibleCells,
      });
    }
  }

  return {
    cells,
    units,
    objects,
    areas,
    knownInitiative,
    revealedInitiative: [...memory.revealedInitiative],
  };
}

interface EventShape {
  kind: string;
  unitId?: string | null;
  attackerId?: string;
  casterId?: string;
  sourceId?: string | null;
  ownerId?: string | null;
  targetId?: string | null;
  path?: Position[];
  targets?: string[];
  aim?: AimResult;
  instanceId?: string;
  areaInstanceId?: string;
  otherAreaInstanceId?: string;
  objectId?: string | null;
  cells?: Position[];
  cell?: Position;
}

function observedUnits(prev: FogMemoryLike, next: FogMemoryLike): Set<string> {
  return new Set([...prev.visibleUnitIds, ...next.visibleUnitIds]);
}

interface FogMemoryLike {
  visibleUnitIds: string[];
  visibleCells: Array<{ x: number; y: number; z: number; coverage: number }>;
}

function containingFogCell(
  memory: FogMemoryLike,
  position: { x: number; y: number; z?: number },
): { x: number; y: number; z: number } {
  const x = Math.floor(position.x + 0.5 + 1e-12);
  const y = Math.floor(position.y + 0.5 + 1e-12);
  const pz = position.z ?? 1;
  const zs = [...new Set(memory.visibleCells.map((cell) => cell.z))].sort((a, b) => a - b);
  let z = zs[0] ?? 1;
  for (const candidate of zs) {
    if (candidate <= pz + 1e-9) {
      z = candidate;
    }
  }
  return { x, y, z };
}

function cellFullyObservedIn(memory: FogMemoryLike, position: { x: number; y: number; z?: number }): boolean {
  const target = containingFogCell(memory, position);
  return memory.visibleCells.some(
    (cell) => cell.coverage >= 1 - 1e-9 && cell.x === target.x && cell.y === target.y && cell.z === target.z,
  );
}

function cellObservedIn(memory: FogMemoryLike, position: { x: number; y: number; z?: number }): boolean {
  const target = containingFogCell(memory, position);
  return memory.visibleCells.some(
    (cell) => cell.coverage > 0 && cell.x === target.x && cell.y === target.y && cell.z === target.z,
  );
}

function redactedAim(aim: AimResult): AimResult {
  return {
    method: aim.method,
    requested: { ...aim.requested },
    impact: { ...aim.requested },
    impactEdge: null,
    blockedBy: null,
    trajectory: [],
  };
}

/**
 * 迷雾观察者视角的事件裁剪：隐藏单位行为不进入日志/动画；
 * 可见来源指向隐藏目标/落点时去除目标、修正落点、阻挡与数值信息。
 */
export function projectFogEvents(
  previousState: GameState,
  nextState: GameState,
  events: GameEvent[],
): GameEvent[] {
  const prev = previousState.fog;
  const next = nextState.fog;
  const observed = observedUnits(prev, next);
  const partyIds = new Set(
    nextState.units.filter((unit) => unit.faction === 'party').map((unit) => unit.id),
  );
  const isObserved = (unitId: string | null | undefined): boolean => {
    if (!unitId) {
      return false;
    }
    return partyIds.has(unitId) || observed.has(unitId);
  };
  const out: GameEvent[] = [];

  for (const raw of events) {
    const event = raw as unknown as EventShape;
    switch (event.kind) {
      case 'Moved': {
        const unitId = event.unitId ?? '';
        const was = prev.visibleUnitIds.includes(unitId) || partyIds.has(unitId);
        const now = next.visibleUnitIds.includes(unitId) || partyIds.has(unitId);
        // 进入视野的移动直接从新位置出现；离开视野的移动不播放隐藏路径。
        if (was && now) {
          out.push(raw);
        }
        break;
      }
      case 'TurnStarted':
      case 'TurnEnded':
      case 'RoundStarted':
      case 'RoundEnded':
      case 'EncounterStarted':
      case 'EncounterEnded':
      case 'InitiativeRolled': {
        const unitId = event.unitId;
        if (unitId === undefined || isObserved(unitId)) {
          out.push(raw);
        }
        break;
      }
      case 'AttackAimed': {
        const attackerId = event.attackerId ?? '';
        if (!isObserved(attackerId)) {
          break;
        }
        const targetId = event.targetId ?? null;
        const aim = event.aim as AimResult;
        const requestKnown = cellFullyObservedIn(prev, aim.requested) || cellFullyObservedIn(next, aim.requested);
        const impactKnown = cellObservedIn(prev, aim.impact) || cellObservedIn(next, aim.impact);
        const hiddenTarget = targetId !== null && !isObserved(targetId);
        if (hiddenTarget || !requestKnown || !impactKnown) {
          out.push({
            ...raw,
            targetId: null,
            aim: redactedAim(aim),
            resultHidden: true,
          } as GameEvent);
        } else {
          out.push(raw);
        }
        break;
      }
      case 'AttackRolled': {
        if (isObserved(event.attackerId) && isObserved(event.targetId)) {
          out.push(raw);
        }
        break;
      }
      case 'SpellCast': {
        const casterId = event.casterId ?? '';
        if (!isObserved(casterId)) {
          break;
        }
        const targets = (event.targets ?? []).filter((id) => isObserved(id));
        out.push({ ...raw, targets } as GameEvent);
        break;
      }
      case 'SpellAttackRolled':
      case 'SavingThrowRolled': {
        if (isObserved(event.casterId) && isObserved(event.targetId)) {
          out.push(raw);
        }
        break;
      }
      case 'DamageDealt':
      case 'HealingDone': {
        if (isObserved(event.sourceId) && isObserved(event.targetId)) {
          out.push(raw);
        }
        break;
      }
      case 'UnitDied': {
        if (isObserved(event.unitId)) {
          out.push(raw);
        }
        break;
      }
      case 'EffectTriggered': {
        if (isObserved(event.sourceId) || isObserved(event.targetId) || isObserved(event.ownerId)) {
          out.push(raw);
        }
        break;
      }
      case 'ConditionApplied':
      case 'ConditionLevelChanged':
      case 'ConditionRemoved': {
        if (isObserved(event.unitId)) {
          out.push(raw);
        }
        break;
      }
      case 'AreaEffectCreated':
      case 'AreaEffectMoved':
      case 'AreaEffectRemoved': {
        const cells = (event.cells ?? []).filter(
          (cell) => cellObservedIn(prev, cell) || cellObservedIn(next, cell),
        );
        if (cells.length > 0) {
          out.push({ ...(raw as object), cells } as GameEvent);
        }
        break;
      }
      case 'AreaEntered':
      case 'AreaLeft': {
        const cell = event.cell;
        const cellVisible =
          cell !== undefined && (cellObservedIn(prev, cell) || cellObservedIn(next, cell));
        const occupantVisible =
          event.unitId !== null && event.unitId !== undefined
            ? isObserved(event.unitId)
            : event.objectId !== null && event.objectId !== undefined
              ? cellVisible
              : false;
        if (cellVisible && occupantVisible) {
          out.push(raw);
        }
        break;
      }
      case 'AreaOverlapped': {
        const observedArea = (instanceId: string | undefined): boolean => {
          if (!instanceId) {
            return false;
          }
          for (const stateSource of [previousState, nextState]) {
            const area = (stateSource.map.areas ?? []).find((entry) => entry.id === instanceId);
            if (
              area &&
              area.cells.some(
                (cell) => cellObservedIn(prev, cell) || cellObservedIn(next, cell),
              )
            ) {
              return true;
            }
          }
          return false;
        };
        if (observedArea(event.areaInstanceId) || observedArea(event.otherAreaInstanceId)) {
          out.push(raw);
        }
        break;
      }
      case 'ObjectDamaged':
      case 'ObjectDestroyed': {
        const objectId = event.objectId ?? null;
        if (!objectId) {
          break;
        }
        const findObjectCell = (stateSource: GameState): Position | null => {
          const object = stateSource.map.objects.find((entry) => entry.id === objectId);
          return object ? { x: object.x, y: object.y, z: object.z } : null;
        };
        const cell = findObjectCell(previousState) ?? findObjectCell(nextState);
        if (cell && (cellObservedIn(prev, cell) || cellObservedIn(next, cell))) {
          out.push(raw);
        }
        break;
      }
      default:
        out.push(raw);
        break;
    }
  }
  return out;
}

/** 供规则文档/测试：当前格是否完全实时可见。 */
export function cellFullyVisible(state: GameState, position: Position): boolean {
  const z = position.z ?? 1;
  return state.fog.visibleCells.some(
    (cell) => cell.x === position.x && cell.y === position.y && cell.z === z && cell.coverage >= 1,
  );
}

export function cellCoverage(state: GameState, position: Position): number {
  const z = position.z ?? 1;
  return (
    state.fog.visibleCells.find(
      (cell) => cell.x === position.x && cell.y === position.y && cell.z === z,
    )?.coverage ?? 0
  );
}

export function mapLightingAt(map: CompiledMap, position: Position): string {
  const layer = map.layers.find((entry) => entry.z === (position.z ?? 1));
  return layer ? lightingAt(layer, position.x, position.y) : 'bright';
}
