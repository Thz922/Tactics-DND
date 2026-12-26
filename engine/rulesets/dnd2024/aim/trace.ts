import type { AimBlocker, AimEdge } from '../../../../shared/aim.ts';
import type { GameState, Position } from '../../../../shared/state.ts';
import {
  layerOf,
  type CompiledLayer,
  type CompiledMap,
} from '../../../core/map/contract.ts';
import {
  crossingEdges,
  edgeClosedObjectBlocks,
  groundTileAt,
  heightIgnored,
  wallAt,
  type PropagationRule,
} from '../propagation.ts';
import type { TraceResult } from './contract.ts';

const EPS = 1e-9;
const MAX_TRACE_SAMPLES = 4096;

function inBounds(layer: CompiledLayer, x: number, y: number): boolean {
  return x >= 0 && y >= 0 && x < layer.width && y < layer.height;
}

function edgeOutOfBounds(
  layer: CompiledLayer,
  axis: 'horizontal' | 'vertical',
  x: number,
  y: number,
): boolean {
  if (axis === 'horizontal') {
    return x < 0 || x >= layer.width || y < 0 || y > layer.height;
  }
  return x < 0 || x > layer.width || y < 0 || y >= layer.height;
}

function edgeBlockerKind(
  state: GameState,
  map: CompiledMap,
  layer: CompiledLayer,
  axis: 'horizontal' | 'vertical',
  x: number,
  y: number,
  rule: PropagationRule,
  altitudeFt: number,
): 'boundary' | 'wall' | 'object' | null {
  if (edgeOutOfBounds(layer, axis, x, y)) {
    return 'boundary';
  }
  const relativeAltitude = altitudeFt - layer.elevationFt;
  if (relativeAltitude < -EPS || relativeAltitude > layer.heightFt + EPS) {
    return null;
  }
  const wall = wallAt(map, layer, axis, x, y);
  if (wall) {
    if (wall.blocksSight && !heightIgnored(wall.heightFt, rule)) {
      const heightFt = wall.heightFt ?? layer.heightFt;
      if (relativeAltitude <= heightFt + EPS) {
        return 'wall';
      }
    }
  }
  if (edgeClosedObjectBlocks(state, layer, { axis, x, y })) {
    return 'object';
  }
  return null;
}

function cellBlockerKind(
  state: GameState,
  map: CompiledMap,
  layer: CompiledLayer,
  x: number,
  y: number,
  rule: PropagationRule,
  altitudeFt: number,
): 'boundary' | 'object' | 'terrain' | null {
  if (!inBounds(layer, x, y)) {
    return 'boundary';
  }
  const relativeAltitude = altitudeFt - layer.elevationFt;
  if (relativeAltitude < -EPS || relativeAltitude > layer.heightFt + EPS) {
    return null;
  }
  const position: Position = { x, y, z: layer.z };
  if (edgeClosedObjectBlocks(state, layer, null, position)) {
    return 'object';
  }
  const tile = groundTileAt(map, layer, position);
  if (!tile) {
    return 'terrain';
  }
  if (!tile.blocksSight || tile.opaque === false) {
    return null;
  }
  if (heightIgnored(tile.heightFt, rule)) {
    return null;
  }
  if (tile.heightFt !== null && relativeAltitude > tile.heightFt + EPS) {
    return null;
  }
  return 'terrain';
}

function layerForAltitude(
  layers: CompiledLayer[],
  altitudeFt: number,
  preferredZ: number,
): CompiledLayer | null {
  const active = layers.filter(
    (layer) =>
      altitudeFt >= layer.elevationFt - EPS &&
      altitudeFt <= layer.elevationFt + layer.heightFt + EPS,
  );
  if (active.length > 0) {
    return active.find((layer) => layer.z === preferredZ) ?? active[0] ?? null;
  }
  let best: CompiledLayer | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const layer of layers) {
    const dx = Math.max(layer.elevationFt - altitudeFt, altitudeFt - (layer.elevationFt + layer.heightFt), 0);
    if (dx < bestDistance) {
      bestDistance = dx;
      best = layer;
    }
  }
  return best;
}

function sameCell(a: Position, b: Position): boolean {
  return a.x === b.x && a.y === b.y && a.z === b.z;
}

function pushUnique(trajectory: Position[], cell: Position): void {
  const last = trajectory[trajectory.length - 1];
  if (!last || !sameCell(last, cell)) {
    trajectory.push({ ...cell });
  }
}

function ensureEndsAt(trajectory: Position[], cell: Position, source: Position): void {
  if (sameCell(cell, source)) {
    return;
  }
  const last = trajectory[trajectory.length - 1];
  if (!last || !sameCell(last, cell)) {
    trajectory.push({ ...cell });
  }
}

/**
 * 3D 直线/抛物线轨迹追踪：
 * - 沿来源→请求点采样，检查所有垂直区间覆盖样本高度的层；
 * - 边界墙/关闭边门按边阻挡，阻挡地形/占格物件按格阻挡；
 * - 抛物线通过 peakFt 给直线高度叠加 4*peak*t*(1-t)；
 * - 返回首次阻挡的落点/边与经过格（来源不含，包含最终落点）。
 */
export function traceLineAim(
  state: GameState,
  map: CompiledMap,
  from: Position,
  requested: Position,
  rule: PropagationRule,
  peakFt = 0,
): TraceResult {
  const fromZ = from.z ?? 1;
  const toZ = requested.z ?? 1;
  const fromLayer = layerOf(map, fromZ);
  const toLayer = layerOf(map, toZ);
  if (!fromLayer || !toLayer) {
    return {
      impact: { ...requested },
      impactEdge: null,
      blockedBy: null,
      trajectory: [{ ...requested }],
    };
  }
  if (sameCell({ ...from, z: fromZ }, { ...requested, z: toZ })) {
    return {
      impact: { ...requested, z: toZ },
      impactEdge: null,
      blockedBy: null,
      trajectory: [],
    };
  }

  const layers = [...map.layers].sort((a, b) => a.z - b.z);
  const startAlt = fromLayer.elevationFt;
  const endAlt = toLayer.elevationFt;
  const horizontalDistance = Math.hypot(requested.x - from.x, requested.y - from.y);
  const altSpan = Math.abs(endAlt - startAlt) + 4 * Math.max(0, peakFt);
  const samples = Math.min(
    MAX_TRACE_SAMPLES,
    Math.max(
      16,
      Math.ceil(horizontalDistance * 10) +
        Math.ceil((altSpan / Math.max(1, map.tileFt)) * 8),
    ),
  );
  const sourceCell: Position = { x: from.x, y: from.y, z: fromZ };
  const previousCell = new Map<number, { x: number; y: number }>();
  const trajectory: Position[] = [];

  const altitudeAt = (t: number): number =>
    startAlt + (endAlt - startAlt) * t + 4 * peakFt * t * (1 - t);

  for (let i = 0; i <= samples; i += 1) {
    const t = i / samples;
    const sx = from.x + (requested.x - from.x) * t;
    const sy = from.y + (requested.y - from.y) * t;
    const alt = altitudeAt(t);
    const cx = Math.round(sx);
    const cy = Math.round(sy);

    // 该样本落入的层（用于主要轨迹记录，并检查所有影响样本高度的层）。
    const mainLayer = layerForAltitude(layers, alt, toZ);
    const sampleCells: Array<{
      layer: CompiledLayer;
      cell: Position;
      prev: { x: number; y: number } | undefined;
    }> = [];
    for (const layer of layers) {
      if (alt < layer.elevationFt - EPS || alt > layer.elevationFt + layer.heightFt + EPS) {
        continue;
      }
      sampleCells.push({
        layer,
        cell: { x: cx, y: cy, z: layer.z },
        prev: previousCell.get(layer.z),
      });
    }

    if (i > 0) {
      // 先检查跨边（对角跨越时 crossingEdges 会同时检查保守侧边）。
      for (const entry of sampleCells) {
        if (!entry.prev) {
          continue;
        }
        for (const edge of crossingEdges(entry.prev, { x: entry.cell.x, y: entry.cell.y })) {
          const kind = edgeBlockerKind(
            state,
            map,
            entry.layer,
            edge.axis,
            edge.x,
            edge.y,
            rule,
            alt,
          );
          if (kind) {
            const impact: Position = { x: entry.prev.x, y: entry.prev.y, z: entry.layer.z };
            ensureEndsAt(trajectory, impact, sourceCell);
            const aimEdge: AimEdge = { axis: edge.axis, x: edge.x, y: edge.y };
            const blockedBy: AimBlocker = { kind, cell: null, edge: aimEdge };
            return { impact, impactEdge: aimEdge, blockedBy, trajectory };
          }
        }
      }
      // 再检查进入的格（含目标格上的障碍）。
      for (const entry of sampleCells) {
        if (i === 0) {
          continue;
        }
        const kind = cellBlockerKind(
          state,
          map,
          entry.layer,
          entry.cell.x,
          entry.cell.y,
          rule,
          alt,
        );
        if (kind) {
          const impact: Position = { ...entry.cell };
          ensureEndsAt(trajectory, impact, sourceCell);
          const blockedBy: AimBlocker = { kind, cell: impact, edge: null };
          return { impact, impactEdge: null, blockedBy, trajectory };
        }
      }
    }

    for (const entry of sampleCells) {
      previousCell.set(entry.layer.z, { x: entry.cell.x, y: entry.cell.y });
    }
    if (mainLayer) {
      const mainCell = { x: cx, y: cy, z: mainLayer.z };
      if (!sameCell(mainCell, sourceCell)) {
        pushUnique(trajectory, mainCell);
      }
    }
  }

  const impact: Position = { x: requested.x, y: requested.y, z: toZ };
  ensureEndsAt(trajectory, impact, sourceCell);
  return { impact, impactEdge: null, blockedBy: null, trajectory };
}

export interface VolumePoint {
  x: number;
  y: number;
  altFt: number;
}

export interface VolumeTraceResult {
  blocked: boolean;
  blockerCell: Position | null;
  blockerEdge: AimEdge | null;
}

/**
 * 通用三维视线采样追踪：用于战争迷雾的任意眼高/身体采样点连线。
 * 与 traceLineAim 共用同一套墙体/地形/物件阻挡判定；只回答是否被遮挡及首次阻挡格/边。
 */
export function traceVolumeBlocked(
  state: GameState,
  map: CompiledMap,
  from: VolumePoint,
  to: VolumePoint,
  rule: PropagationRule,
  startLayerZ = 1,
): VolumeTraceResult {
  const layers = [...map.layers].sort((a, b) => a.z - b.z);
  const startCell = { x: Math.round(from.x), y: Math.round(from.y), z: startLayerZ };
  const horizontalDistance = Math.hypot(to.x - from.x, to.y - from.y);
  const altSpan = Math.abs(to.altFt - from.altFt);
  const samples = Math.min(
    8192,
    Math.max(
      16,
      Math.ceil(horizontalDistance * 20) + Math.ceil((altSpan / Math.max(1, map.tileFt)) * 16),
    ),
  );
  const previousCell = new Map<number, { x: number; y: number }>();
  for (let i = 0; i <= samples; i += 1) {
    const t = i / samples;
    const sx = from.x + (to.x - from.x) * t;
    const sy = from.y + (to.y - from.y) * t;
    const alt = from.altFt + (to.altFt - from.altFt) * t;
    const cx = Math.round(sx);
    const cy = Math.round(sy);
    const sampleCells: Array<{ layer: CompiledLayer; prev: { x: number; y: number } | undefined }> =
      [];
    for (const layer of layers) {
      if (alt < layer.elevationFt - EPS || alt > layer.elevationFt + layer.heightFt + EPS) {
        continue;
      }
      sampleCells.push({ layer, prev: previousCell.get(layer.z) });
    }
    if (i > 0) {
      for (const entry of sampleCells) {
        if (!entry.prev) {
          continue;
        }
        if (entry.prev.x === cx && entry.prev.y === cy) {
          continue;
        }
        for (const edge of crossingEdges(entry.prev, { x: cx, y: cy })) {
          const kind = edgeBlockerKind(
            state,
            map,
            entry.layer,
            edge.axis,
            edge.x,
            edge.y,
            rule,
            alt,
          );
          if (kind) {
            return {
              blocked: true,
              blockerCell: { x: entry.prev.x, y: entry.prev.y, z: entry.layer.z },
              blockerEdge: { axis: edge.axis, x: edge.x, y: edge.y },
            };
          }
        }
      }
      for (const entry of sampleCells) {
        if (
          entry.layer.z === startCell.z &&
          cx === startCell.x &&
          cy === startCell.y
        ) {
          continue;
        }
        const kind = cellBlockerKind(state, map, entry.layer, cx, cy, rule, alt);
        if (kind) {
          return {
            blocked: true,
            blockerCell: { x: cx, y: cy, z: entry.layer.z },
            blockerEdge: null,
          };
        }
      }
    }
    for (const entry of sampleCells) {
      previousCell.set(entry.layer.z, { x: cx, y: cy });
    }
  }
  return { blocked: false, blockerCell: null, blockerEdge: null };
}
