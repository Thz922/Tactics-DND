import type { AreaEffectRegistry } from '../../../core/areas/contract.ts';
import type { ConditionRegistry } from '../../../core/conditions/contract.ts';
import type { FogCellObservation } from '../../../../shared/fog.ts';
import type { GameState, Position, UnitState } from '../../../../shared/state.ts';
import { isCreature } from '../../../../shared/state.ts';
import { layerOf, type CompiledLayer, type CompiledMap } from '../../../core/map/contract.ts';
import { rayRule } from '../aim/contract.ts';
import { traceVolumeBlocked, type VolumePoint } from '../aim/trace.ts';
import { conditionHasVisionBlind } from '../conditions/mutations.ts';
import {
  areaBlocksSightSegment,
  effectiveLightingAt,
} from '../areas/vision.ts';
import {
  bodySamplePoints,
  cellFloorPoints,
  darkSightRangeFt,
  observerEyePoints,
  pointDistanceFt,
  type SightPoint,
} from './samples.ts';

export interface VisibilityFrame {
  /** 仅记录覆盖率大于 0 的格。 */
  cells: FogCellObservation[];
  visibleUnitIds: string[];
  visibleObjectIds: string[];
}

export function visibilityCellKey(x: number, y: number, z: number): string {
  return `${z},${y},${x}`;
}

function sortCells(cells: FogCellObservation[]): FogCellObservation[] {
  return cells.sort(
    (a, b) => a.z - b.z || a.y - b.y || a.x - b.x,
  );
}

interface Observer {
  unit: UnitState;
  layer: CompiledLayer;
  position: Position;
  /** 所有眼点（目标暴露）；第一个为中心眼点（格覆盖）。 */
  eyes: VolumePoint[];
  centerEye: VolumePoint;
  darkRangeFt: number;
}

function buildObservers(
  state: { units: UnitState[] },
  map: CompiledMap,
  conditions: ConditionRegistry | undefined,
): Observer[] {
  const observers: Observer[] = [];
  for (const unit of state.units) {
    if (
      !isCreature(unit) ||
      unit.status !== 'active' ||
      unit.faction !== 'party' ||
      conditionHasVisionBlind(unit, conditions)
    ) {
      continue;
    }
    const layer = layerOf(map, unit.position.z ?? 1);
    const eyes = observerEyePoints(unit.position, map, true);
    const centerEye = eyes[0];
    if (!layer || !centerEye) {
      continue;
    }
    observers.push({
      unit,
      layer,
      position: { x: unit.position.x, y: unit.position.y, z: unit.position.z ?? 1 },
      eyes,
      centerEye,
      darkRangeFt: darkSightRangeFt(unit),
    });
  }
  return observers;
}

/** 目标点是否在有效视距内：只有目标点所在格为 dark 时才按感官限距。 */
function withinSightRange(
  eye: VolumePoint,
  target: SightPoint,
  targetLayer: CompiledLayer,
  tileFt: number,
  darkRangeFt: number,
  state: GameState,
  map: CompiledMap,
  areaEffects: AreaEffectRegistry | undefined,
): boolean {
  const lighting = effectiveLightingAt(
    state,
    map,
    targetLayer,
    target.cell.x,
    target.cell.y,
    areaEffects,
  );
  if (lighting !== 'dark') {
    return true;
  }
  return pointDistanceFt(eye, target, tileFt) <= darkRangeFt + 1e-9;
}

function sameCell(a: Position, b: Position): boolean {
  return a.x === b.x && a.y === b.y && (a.z ?? 1) === (b.z ?? 1);
}

export function computePartyVisibility(
  state: GameState,
  map: CompiledMap,
  conditions?: ConditionRegistry,
  areaEffects?: AreaEffectRegistry,
): VisibilityFrame {
  const observers = buildObservers(state, map, conditions);
  const coverageByKey = new Map<string, FogCellObservation>();
  const rule = rayRule(0);

  const setCoverage = (x: number, y: number, z: number, coverage: number): void => {
    if (coverage <= 0) {
      return;
    }
    const key = visibilityCellKey(x, y, z);
    const existing = coverageByKey.get(key);
    if (!existing || coverage > existing.coverage) {
      coverageByKey.set(key, { x, y, z, coverage });
    }
  };

  // 队伍单位自身格始终已知/可见。
  for (const unit of state.units) {
    if (isCreature(unit) && unit.faction === 'party') {
      const z = unit.position.z ?? 1;
      setCoverage(unit.position.x, unit.position.y, z, 1);
    }
  }

  const layers = [...map.layers].sort((a, b) => a.z - b.z);
  for (const observer of observers) {
    // 格点覆盖：中心眼点 → 5 个地面采样点。
    for (const layer of layers) {
      for (let y = 0; y < layer.height; y += 1) {
        for (let x = 0; x < layer.width; x += 1) {
          const targetCell: Position = { x, y, z: layer.z };
          if (sameCell(targetCell, observer.position)) {
            setCoverage(x, y, layer.z, 1);
            continue;
          }
          const floorPoints = cellFloorPoints(targetCell, layer);
          let visibleCount = 0;
          for (const point of floorPoints) {
            if (!withinSightRange(observer.centerEye, point, layer, map.tileFt, observer.darkRangeFt, state, map, areaEffects)) {
              continue;
            }
            const traced = areaBlocksSightSegment(
              state,
              map,
              areaEffects,
              { x: observer.centerEye.x, y: observer.centerEye.y, altFt: observer.centerEye.altFt },
              { x: point.x, y: point.y, altFt: point.altFt },
            )
              ? { blocked: true, blockerCell: null, blockerEdge: null }
              : traceVolumeBlocked(
                  state,
                  map,
                  observer.centerEye,
                  point,
                  rule,
                  observer.layer.z,
                );
            if (!traced.blocked) {
              visibleCount += 1;
            } else if (
              traced.blockerEdge === null &&
              traced.blockerCell !== null &&
              traced.blockerCell.x === x &&
              traced.blockerCell.y === y &&
              traced.blockerCell.z === layer.z
            ) {
              // 障碍本身（石柱/地形格/占格物件）算该格已看见。
              visibleCount += 1;
            }
          }
          if (visibleCount > 0) {
            setCoverage(x, y, layer.z, visibleCount / floorPoints.length);
          }
        }
      }
    }
  }

  // 单位暴露：身体采样任一条眼点射线可见。
  const visibleUnitIds: string[] = [];
  for (const unit of state.units) {
    if (unit.faction === 'party') {
      visibleUnitIds.push(unit.id);
      continue;
    }
    if (!isCreature(unit)) {
      continue;
    }
    const targetPosition: Position = {
      x: unit.position.x,
      y: unit.position.y,
      z: unit.position.z ?? 1,
    };
    const targetLayer = layerOf(map, targetPosition.z);
    if (!targetLayer) {
      continue;
    }
    const targetPoints = bodySamplePoints(targetPosition, map);
    let exposed = false;
    for (const observer of observers) {
      if (sameCell(observer.position, targetPosition)) {
        exposed = true;
        break;
      }
      for (const eye of observer.eyes) {
        for (const target of targetPoints) {
          if (!withinSightRange(eye, target, targetLayer, map.tileFt, observer.darkRangeFt, state, map, areaEffects)) {
            continue;
          }
          const traced = areaBlocksSightSegment(
            state,
            map,
            areaEffects,
            { x: eye.x, y: eye.y, altFt: eye.altFt },
            { x: target.x, y: target.y, altFt: target.altFt },
          )
            ? { blocked: true, blockerCell: null, blockerEdge: null }
            : traceVolumeBlocked(
                state,
                map,
                eye,
                target,
                rule,
                observer.layer.z,
              );
          if (!traced.blocked) {
            exposed = true;
            break;
          }
        }
        if (exposed) {
          break;
        }
      }
      if (exposed) {
        break;
      }
    }
    if (exposed) {
      visibleUnitIds.push(unit.id);
    }
  }

  // 动态物件可见性：占格看格覆盖；边物件看相邻两格任一覆盖。
  const visibleObjectIds: string[] = [];
  for (const object of state.map.objects) {
    const z = object.z;
    let visible = (coverageByKey.get(visibilityCellKey(object.x, object.y, z))?.coverage ?? 0) > 0;
    if (!visible && object.edge) {
      const neighbor =
        object.edge === 'N'
          ? { x: object.x, y: object.y - 1 }
          : object.edge === 'S'
            ? { x: object.x, y: object.y + 1 }
            : object.edge === 'W'
              ? { x: object.x - 1, y: object.y }
              : { x: object.x + 1, y: object.y };
      visible = (coverageByKey.get(visibilityCellKey(neighbor.x, neighbor.y, z))?.coverage ?? 0) > 0;
    }
    if (visible) {
      visibleObjectIds.push(object.id);
    }
  }

  return {
    cells: sortCells([...coverageByKey.values()]),
    visibleUnitIds: visibleUnitIds.sort(),
    visibleObjectIds: visibleObjectIds.sort(),
  };
}
