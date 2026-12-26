import type { AreaEffectState } from '../../../../shared/area-effect.ts';
import type { LightingLevel } from '../../../../shared/fog.ts';
import type { GameState } from '../../../../shared/state.ts';
import type { AreaEffectRegistry } from '../../../core/areas/contract.ts';
import {
  layerOf,
  lightingAt,
  type CompiledLayer,
  type CompiledMap,
} from '../../../core/map/contract.ts';
import { areaContainsCell } from './members.ts';

const LIGHTING_SEVERITY: Record<LightingLevel, number> = {
  bright: 0,
  dim: 1,
  dark: 2,
};

interface LightingOverride {
  lighting: LightingLevel;
  priority: number;
  areaId: string;
}

/** 计算云 vision.lighting 覆盖后的有效光照；无云或云未声明光照时回退地图 tile 光照。 */
export function effectiveLightingAt(
  state: GameState,
  map: CompiledMap,
  layer: CompiledLayer,
  x: number,
  y: number,
  registry: AreaEffectRegistry | undefined,
): LightingLevel {
  void map;
  const base = lightingAt(layer, x, y);
  const areas = state.map.areas ?? [];
  if (!registry || areas.length === 0) {
    return base;
  }
  const overrides: LightingOverride[] = [];
  for (const area of areas) {
    const definition = registry.get(area.areaId);
    const lighting = definition?.vision?.lighting;
    if (!lighting || !areaContainsCell(area, { x, y, z: layer.z })) {
      continue;
    }
    overrides.push({
      lighting,
      priority: definition.vision?.priority ?? 0,
      areaId: area.id,
    });
  }
  if (overrides.length === 0) {
    return base;
  }
  overrides.sort(
    (a, b) =>
      b.priority - a.priority ||
      LIGHTING_SEVERITY[b.lighting] - LIGHTING_SEVERITY[a.lighting] ||
      (a.areaId < b.areaId ? -1 : a.areaId > b.areaId ? 1 : 0),
  );
  return overrides[0]!.lighting;
}

/** 某格是否被 blocksSight 区域云遮挡（战争迷雾视线专用，不影响攻击瞄准）。 */
export function areaBlocksSightCell(
  state: GameState,
  registry: AreaEffectRegistry | undefined,
  x: number,
  y: number,
  z: number,
): boolean {
  if (!registry) {
    return false;
  }
  for (const area of state.map.areas ?? []) {
    if (!areaContainsCell(area, { x, y, z })) {
      continue;
    }
    if (registry.get(area.areaId)?.vision?.blocksSight === true) {
      return true;
    }
  }
  return false;
}

/** 视线线段是否穿过 blocksSight 云格。 */
export function areaBlocksSightSegment(
  state: GameState,
  map: CompiledMap,
  registry: AreaEffectRegistry | undefined,
  from: { x: number; y: number; altFt: number },
  to: { x: number; y: number; altFt: number },
): boolean {
  const areas = state.map.areas ?? [];
  if (!registry || areas.length === 0) {
    return false;
  }
  const blocking = areas.filter(
    (area) => registry.get(area.areaId)?.vision?.blocksSight === true,
  );
  if (blocking.length === 0) {
    return false;
  }
  const layers = [...map.layers].sort((a, b) => a.z - b.z);
  const horizontal = Math.hypot(to.x - from.x, to.y - from.y);
  const altSpan = Math.abs(to.altFt - from.altFt);
  const samples = Math.min(
    4096,
    Math.max(
      16,
      Math.ceil(horizontal * 20) +
        Math.ceil((altSpan / Math.max(1, map.tileFt)) * 16),
    ),
  );
  for (let i = 0; i <= samples; i += 1) {
    const t = i / samples;
    const sx = from.x + (to.x - from.x) * t;
    const sy = from.y + (to.y - from.y) * t;
    const alt = from.altFt + (to.altFt - from.altFt) * t;
    const cx = Math.round(sx);
    const cy = Math.round(sy);
    for (const layer of layers) {
      if (alt < layer.elevationFt - 1e-7 || alt > layer.elevationFt + layer.heightFt + 1e-7) {
        continue;
      }
      for (const area of blocking) {
        if (areaContainsCell(area, { x: cx, y: cy, z: layer.z })) {
          return true;
        }
      }
    }
  }
  return false;
}

/** 当前单位位置所在层的有效光照快捷方式。 */
export function effectiveLightingAtCell(
  state: GameState,
  map: CompiledMap,
  x: number,
  y: number,
  z: number,
  registry: AreaEffectRegistry | undefined,
): LightingLevel {
  const layer = layerOf(map, z);
  if (!layer) {
    return 'bright';
  }
  return effectiveLightingAt(state, map, layer, x, y, registry);
}

/** 兼容类型导出。 */
export type AreaEffectStateRef = AreaEffectState;
