import type { Cell } from '../../../shared/area.ts';
import type { AimPoint } from '../../../shared/point.ts';
import type {
  AreaGeometry,
  AreaGrid,
  AreaLayerInfo,
  GeometryResult,
  ResolvedShape,
} from './contract.ts';

const MAX_AREA_CELLS = 4096;
const EPS = 1e-7;

function inGrid(x: number, y: number, grid: AreaGrid): boolean {
  return x >= 0 && y >= 0 && x < grid.width && y < grid.height;
}

function sortedLayers(grid: AreaGrid): AreaLayerInfo[] {
  return [...grid.layers].sort((a, b) => a.z - b.z);
}

function altitudeAtZ(grid: AreaGrid, z: number): number {
  const layers = sortedLayers(grid);
  for (let i = 0; i < layers.length - 1; i += 1) {
    const a = layers[i]!;
    const b = layers[i + 1]!;
    if (z <= b.z) {
      return a.elevationFt + ((z - a.z) / (b.z - a.z || 1)) * (b.elevationFt - a.elevationFt);
    }
  }
  const top = layers[layers.length - 1]!;
  return top.elevationFt + (z - top.z) * top.heightFt;
}

function logicalLayer(grid: AreaGrid, z: number): AreaLayerInfo {
  const layers = sortedLayers(grid);
  let picked = layers[0]!;
  for (const layer of layers) {
    if (layer.z <= z + 1e-9) {
      picked = layer;
    }
  }
  return picked;
}

function finalize(
  shape: ResolvedShape['shape'],
  origin: AimPoint | null,
  cells: Array<{ x: number; y: number; z: number }>,
  grid: AreaGrid,
  meta: Partial<Pick<AreaGeometry, 'direction' | 'axisDeg' | 'elevationDeg' | 'spreadDeg' | 'widthFt' | 'heightFt'>>,
): GeometryResult {
  const seen = new Set<string>();
  const unique: Cell[] = [];
  for (const cell of cells) {
    if (!grid.layers.some((layer) => layer.z === cell.z)) {
      continue;
    }
    const key = `${cell.x},${cell.y},${cell.z}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push({ x: cell.x, y: cell.y, z: cell.z });
    }
  }
  if (unique.length === 0) {
    return { ok: false, reason: 'AREA_EMPTY' };
  }
  if (unique.length > MAX_AREA_CELLS) {
    return { ok: false, reason: 'AREA_TOO_LARGE' };
  }
  unique.sort((a, b) =>
    a.z === b.z ? (a.y === b.y ? a.x - b.x : a.y - b.y) : a.z - b.z,
  );
  return {
    ok: true,
    geometry: {
      origin,
      cells: unique,
      shape,
      direction: meta.direction ?? null,
      axisDeg: meta.axisDeg ?? null,
      elevationDeg: meta.elevationDeg ?? null,
      spreadDeg: meta.spreadDeg ?? null,
      widthFt: meta.widthFt ?? null,
      heightFt: meta.heightFt ?? null,
    },
  };
}

function allCells(grid: AreaGrid): Array<{ x: number; y: number; z: number; layer: AreaLayerInfo }> {
  const out: Array<{ x: number; y: number; z: number; layer: AreaLayerInfo }> = [];
  for (const layer of sortedLayers(grid)) {
    for (let y = 0; y < grid.height; y += 1) {
      for (let x = 0; x < grid.width; x += 1) {
        out.push({ x, y, z: layer.z, layer });
      }
    }
  }
  return out;
}

function inRadius(
  dxFt: number,
  dyFt: number,
  verticalFt: number,
  radiusFt: number,
  metric: 'euclidean' | 'chebyshev',
): boolean {
  return metric === 'chebyshev'
    ? Math.max(Math.abs(dxFt), Math.abs(dyFt), Math.abs(verticalFt)) <= radiusFt + EPS
    : dxFt * dxFt + dyFt * dyFt + verticalFt * verticalFt <= radiusFt * radiusFt + EPS;
}

function areaOriginCell(origin: AimPoint, grid: AreaGrid): Cell {
  return {
    x: Math.floor(origin.x + 0.5 + 1e-12),
    y: Math.floor(origin.y + 0.5 + 1e-12),
    z: logicalLayer(grid, origin.z).z,
  };
}

/**
 * 形状 → 3D 格子集合。纯函数：不解析 ValueExpr、不读 GameState、不取 RNG。
 * origin 为连续瞄准点；整数格心是特例，受影响格按格心是否落入连续区域判定。
 */
export function resolveAreaCells(
  shape: ResolvedShape,
  grid: AreaGrid,
  originPoint: AimPoint | null,
): GeometryResult {
  if (grid.width < 1 || grid.height < 1 || grid.tileFt < 1 || grid.layers.length < 1) {
    return { ok: false, reason: 'AREA_GRID_INVALID' };
  }
  const baseLayer = sortedLayers(grid)[0]!;
  const step = grid.tileFt;
  if (shape.shape === 'rect') {
    if (shape.width < 1 || shape.height < 1 || shape.x < 0 || shape.y < 0) {
      return { ok: false, reason: 'AREA_INVALID' };
    }
    const cells: Array<{ x: number; y: number; z: number }> = [];
    for (let row = shape.y; row < shape.y + shape.height; row += 1) {
      for (let col = shape.x; col < shape.x + shape.width; col += 1) {
        if (inGrid(col, row, grid)) {
          cells.push({ x: col, y: row, z: baseLayer.z });
        }
      }
    }
    return finalize('rect', null, cells, grid, {});
  }
  if (shape.shape === 'circle') {
    if (shape.radiusFt < step || shape.radiusFt % step !== 0) {
      return { ok: false, reason: 'AREA_INVALID' };
    }
    const origin: AimPoint = { x: shape.x, y: shape.y, z: baseLayer.z };
    const cells: Array<{ x: number; y: number; z: number }> = [];
    const radiusCells = Math.ceil(shape.radiusFt / step);
    for (let dy = -radiusCells; dy <= radiusCells; dy += 1) {
      for (let dx = -radiusCells; dx <= radiusCells; dx += 1) {
        const x = shape.x + dx;
        const y = shape.y + dy;
        if (!inGrid(x, y, grid)) {
          continue;
        }
        const horizontal = (shape.metric === 'chebyshev'
          ? Math.max(Math.abs(dx), Math.abs(dy))
          : Math.hypot(dx, dy)) * step;
        if (horizontal <= shape.radiusFt + EPS) {
          cells.push({ x, y, z: baseLayer.z });
        }
      }
    }
    return finalize('circle', origin, cells, grid, {});
  }
  if (!originPoint) {
    return { ok: false, reason: 'AREA_ORIGIN_INVALID' };
  }
  const origin: AimPoint = { ...originPoint };
  const layersSorted = sortedLayers(grid);
  if (
    origin.x < -0.5 - EPS ||
    origin.x > grid.width - 0.5 + EPS ||
    origin.y < -0.5 - EPS ||
    origin.y > grid.height - 0.5 + EPS ||
    origin.z < layersSorted[0]!.z - EPS ||
    origin.z > layersSorted[layersSorted.length - 1]!.z + 1 + EPS
  ) {
    return { ok: false, reason: 'AREA_OUT_OF_BOUNDS' };
  }
  const originAlt = altitudeAtZ(grid, origin.z);
  const originCell = areaOriginCell(origin, grid);
  if (!inGrid(originCell.x, originCell.y, grid)) {
    return { ok: false, reason: 'AREA_OUT_OF_BOUNDS' };
  }
  const cells = allCells(grid);
  if (shape.shape === 'point') {
    return finalize(
      'point',
      origin,
      inGrid(originCell.x, originCell.y, grid) ? [originCell] : [],
      grid,
      {},
    );
  }
  const resultCells: Array<{ x: number; y: number; z: number }> = [];
  if (shape.shape === 'sphere' || shape.shape === 'emanation') {
    if (shape.radiusFt < step || shape.radiusFt % step !== 0) {
      return { ok: false, reason: 'AREA_INVALID' };
    }
    for (const cell of cells) {
      const dx = (cell.x - origin.x) * step;
      const dy = (cell.y - origin.y) * step;
      const dz = cell.layer.elevationFt - originAlt;
      if (inRadius(dx, dy, dz, shape.radiusFt, shape.metric)) {
        resultCells.push({ x: cell.x, y: cell.y, z: cell.z });
      }
    }
    return finalize(shape.shape, origin, resultCells, grid, {});
  }
  if (shape.shape === 'cylinder') {
    if (
      shape.radiusFt < step || shape.radiusFt % step !== 0 ||
      shape.heightFt < step || shape.heightFt % step !== 0
    ) {
      return { ok: false, reason: 'AREA_INVALID' };
    }
    for (const cell of cells) {
      const layer = cell.layer;
      const verticalOverlap =
        layer.elevationFt <= originAlt + shape.heightFt + EPS &&
        layer.elevationFt + layer.heightFt >= originAlt - EPS;
      if (!verticalOverlap) {
        continue;
      }
      const dx = (cell.x - origin.x) * step;
      const dy = (cell.y - origin.y) * step;
      const horizontal = shape.metric === 'chebyshev'
        ? Math.max(Math.abs(dx), Math.abs(dy))
        : Math.hypot(dx, dy);
      if (horizontal <= shape.radiusFt + EPS) {
        resultCells.push({ x: cell.x, y: cell.y, z: cell.z });
      }
    }
    return finalize('cylinder', origin, resultCells, grid, { heightFt: shape.heightFt });
  }
  if (shape.shape === 'cube') {
    if (shape.sizeFt < step || shape.sizeFt % step !== 0) {
      return { ok: false, reason: 'AREA_INVALID' };
    }
    const n = shape.sizeFt / step;
    const vectors: Record<'N' | 'E' | 'S' | 'W', { f: [number, number]; r: [number, number] }> = {
      N: { f: [0, -1], r: [1, 0] },
      E: { f: [1, 0], r: [0, 1] },
      S: { f: [0, 1], r: [-1, 0] },
      W: { f: [-1, 0], r: [0, -1] },
    };
    const { f, r } = vectors[shape.direction];
    const jMin = -Math.floor((n - 1) / 2);
    const jMax = Math.floor(n / 2);
    for (const cell of cells) {
      const layer = cell.layer;
      if (
        layer.elevationFt < originAlt - EPS ||
        layer.elevationFt >= originAlt + shape.sizeFt - EPS
      ) {
        continue;
      }
      const dxFt = (cell.x - origin.x) * step;
      const dyFt = (cell.y - origin.y) * step;
      const forward = dxFt * f[0] + dyFt * f[1];
      const lateral = dxFt * r[0] + dyFt * r[1];
      if (
        forward > step / 2 - EPS &&
        forward <= shape.sizeFt + step / 2 + EPS &&
        lateral >= jMin * step - step / 2 - EPS &&
        lateral <= jMax * step + step / 2 + EPS
      ) {
        resultCells.push({ x: cell.x, y: cell.y, z: cell.z });
      }
    }
    return finalize('cube', origin, resultCells, grid, { direction: shape.direction });
  }
  const elevationDeg = shape.elevationDeg ?? 0;
  if (
    !Number.isInteger(shape.axisDeg) || shape.axisDeg < 0 || shape.axisDeg > 359 ||
    !Number.isInteger(elevationDeg) || elevationDeg < -89 || elevationDeg > 89
  ) {
    return { ok: false, reason: 'AREA_INVALID' };
  }
  const theta = (shape.axisDeg * Math.PI) / 180;
  const elevation = (elevationDeg * Math.PI) / 180;
  const axisX = Math.sin(theta) * Math.cos(elevation);
  const axisY = -Math.cos(theta) * Math.cos(elevation);
  const axisZ = Math.sin(elevation);
  if (shape.shape === 'cone') {
    if (
      shape.lengthFt < step || shape.lengthFt % step !== 0 ||
      !Number.isInteger(shape.spreadDeg) || shape.spreadDeg < 1 || shape.spreadDeg > 180
    ) {
      return { ok: false, reason: 'AREA_INVALID' };
    }
    const cosSq = Math.cos((shape.spreadDeg / 2) * (Math.PI / 180)) ** 2;
    for (const cell of cells) {
      const dx = (cell.x - origin.x) * step;
      const dy = (cell.y - origin.y) * step;
      const dz = cell.layer.elevationFt - originAlt;
      const distSq = dx * dx + dy * dy + dz * dz;
      if (distSq <= EPS) {
        if (shape.includeOrigin) {
          resultCells.push({ x: cell.x, y: cell.y, z: cell.z });
        }
        continue;
      }
      if (distSq > shape.lengthFt * shape.lengthFt + EPS) {
        continue;
      }
      const dot = dx * axisX + dy * axisY + dz * axisZ;
      if (dot < 0) {
        continue;
      }
      if (dot * dot >= distSq * cosSq - EPS) {
        resultCells.push({ x: cell.x, y: cell.y, z: cell.z });
      }
    }
    return finalize('cone', origin, resultCells, grid, {
      axisDeg: shape.axisDeg,
      elevationDeg,
      spreadDeg: shape.spreadDeg,
    });
  }
  // line
  if (
    shape.lengthFt < step || shape.lengthFt % step !== 0 ||
    shape.widthFt < step || shape.widthFt % step !== 0
  ) {
    return { ok: false, reason: 'AREA_INVALID' };
  }
  const halfWidth = shape.widthFt / 2;
  for (const cell of cells) {
    const dx = (cell.x - origin.x) * step;
    const dy = (cell.y - origin.y) * step;
    const dz = cell.layer.elevationFt - originAlt;
    const distSq = dx * dx + dy * dy + dz * dz;
    if (distSq <= EPS) {
      if (shape.includeOrigin) {
        resultCells.push({ x: cell.x, y: cell.y, z: cell.z });
      }
      continue;
    }
    const dot = dx * axisX + dy * axisY + dz * axisZ;
    if (dot <= 0 || dot > shape.lengthFt + EPS) {
      continue;
    }
    const perpendicular = Math.sqrt(Math.max(0, distSq - dot * dot));
    if (perpendicular <= halfWidth + EPS) {
      resultCells.push({ x: cell.x, y: cell.y, z: cell.z });
    }
  }
  return finalize('line', origin, resultCells, grid, {
    axisDeg: shape.axisDeg,
    elevationDeg,
    widthFt: shape.widthFt,
  });
}

export type { AreaLayerInfo };
