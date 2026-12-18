import type { Cell } from '../../../shared/area.ts';
import type {
  AreaGeometry,
  AreaGrid,
  GeometryResult,
  ResolvedShape,
} from './contract.ts';

const MAX_AREA_CELLS = 4096;

function inGrid(x: number, y: number, grid: AreaGrid): boolean {
  return x >= 0 && y >= 0 && x < grid.width && y < grid.height;
}

function finalize(
  shape: ResolvedShape['shape'],
  origin: Cell | null,
  cells: Array<{ x: number; y: number }>,
  grid: AreaGrid,
  meta: Partial<Pick<AreaGeometry, 'direction' | 'axisDeg' | 'spreadDeg'>>,
): GeometryResult {
  const seen = new Set<string>();
  const unique: Cell[] = [];
  for (const cell of cells) {
    const key = `${cell.x},${cell.y}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push({ x: cell.x, y: cell.y, z: grid.layerZ });
    }
  }
  if (unique.length === 0) {
    return { ok: false, reason: 'AREA_EMPTY' };
  }
  if (unique.length > MAX_AREA_CELLS) {
    return { ok: false, reason: 'AREA_TOO_LARGE' };
  }
  unique.sort((a, b) => (a.y === b.y ? a.x - b.x : a.y - b.y));
  return {
    ok: true,
    geometry: {
      origin,
      cells: unique,
      shape,
      direction: meta.direction ?? null,
      axisDeg: meta.axisDeg ?? null,
      spreadDeg: meta.spreadDeg ?? null,
    },
  };
}

function resolveSphere(
  origin: Cell,
  grid: AreaGrid,
  radiusFt: number,
  metric: 'euclidean' | 'chebyshev',
): Array<{ x: number; y: number }> {
  const step = grid.tileFt;
  const radiusCells = Math.ceil(radiusFt / step);
  const cells: Array<{ x: number; y: number }> = [];
  for (let dy = -radiusCells; dy <= radiusCells; dy += 1) {
    for (let dx = -radiusCells; dx <= radiusCells; dx += 1) {
      const inside =
        metric === 'chebyshev'
          ? Math.max(Math.abs(dx), Math.abs(dy)) * step <= radiusFt
          : (dx * step) * (dx * step) + (dy * step) * (dy * step) <= radiusFt * radiusFt;
      if (!inside) {
        continue;
      }
      const x = origin.x + dx;
      const y = origin.y + dy;
      if (inGrid(x, y, grid)) {
        cells.push({ x, y });
      }
    }
  }
  return cells;
}

function resolveCube(
  origin: Cell,
  grid: AreaGrid,
  n: number,
  direction: 'N' | 'E' | 'S' | 'W',
): Array<{ x: number; y: number }> {
  const vectors: Record<
    'N' | 'E' | 'S' | 'W',
    { f: [number, number]; r: [number, number] }
  > = {
    N: { f: [0, -1], r: [1, 0] },
    E: { f: [1, 0], r: [0, 1] },
    S: { f: [0, 1], r: [-1, 0] },
    W: { f: [-1, 0], r: [0, -1] },
  };
  const { f, r } = vectors[direction];
  const cells: Array<{ x: number; y: number }> = [];
  const jMin = -Math.floor((n - 1) / 2);
  const jMax = Math.floor(n / 2);
  for (let i = 1; i <= n; i += 1) {
    for (let j = jMin; j <= jMax; j += 1) {
      const x = origin.x + i * f[0] + j * r[0];
      const y = origin.y + i * f[1] + j * r[1];
      if (inGrid(x, y, grid)) {
        cells.push({ x, y });
      }
    }
  }
  return cells;
}

function resolveCone(
  origin: Cell,
  grid: AreaGrid,
  lengthFt: number,
  axisDeg: number,
  spreadDeg: number,
  includeOrigin: boolean,
): Array<{ x: number; y: number }> {
  const step = grid.tileFt;
  const lengthCells = Math.ceil(lengthFt / step);
  const theta = (axisDeg * Math.PI) / 180;
  const ax = Math.sin(theta);
  const ay = -Math.cos(theta);
  const phi = (spreadDeg / 2) * (Math.PI / 180);
  const cosSq = Math.cos(phi) * Math.cos(phi);
  const eps = 1e-9;
  const cells: Array<{ x: number; y: number }> = [];
  for (let dy = -lengthCells; dy <= lengthCells; dy += 1) {
    for (let dx = -lengthCells; dx <= lengthCells; dx += 1) {
      const x = origin.x + dx;
      const y = origin.y + dy;
      if (!inGrid(x, y, grid)) {
        continue;
      }
      if (dx === 0 && dy === 0) {
        if (includeOrigin) {
          cells.push({ x, y });
        }
        continue;
      }
      const distSqFt = (dx * step) * (dx * step) + (dy * step) * (dy * step);
      if (distSqFt > lengthFt * lengthFt) {
        continue;
      }
      const vSq = dx * dx + dy * dy;
      const dot = dx * ax + dy * ay;
      if (dot < 0) {
        continue;
      }
      if (dot * dot >= vSq * cosSq - eps) {
        cells.push({ x, y });
      }
    }
  }
  return cells;
}

function resolveRect(
  grid: AreaGrid,
  x: number,
  y: number,
  width: number,
  height: number,
): Array<{ x: number; y: number }> {
  const cells: Array<{ x: number; y: number }> = [];
  for (let row = y; row < y + height; row += 1) {
    for (let col = x; col < x + width; col += 1) {
      if (inGrid(col, row, grid)) {
        cells.push({ x: col, y: row });
      }
    }
  }
  return cells;
}

function resolveCircle(
  grid: AreaGrid,
  cx: number,
  cy: number,
  radiusFt: number,
  metric: 'euclidean' | 'chebyshev',
): Array<{ x: number; y: number }> {
  const step = grid.tileFt;
  const radiusCells = Math.ceil(radiusFt / step);
  const cells: Array<{ x: number; y: number }> = [];
  for (let dy = -radiusCells; dy <= radiusCells; dy += 1) {
    for (let dx = -radiusCells; dx <= radiusCells; dx += 1) {
      const x = cx + dx;
      const y = cy + dy;
      if (!inGrid(x, y, grid)) {
        continue;
      }
      const inside =
        metric === 'chebyshev'
          ? Math.max(Math.abs(dx), Math.abs(dy)) * step <= radiusFt
          : (dx * step) * (dx * step) + (dy * step) * (dy * step) <= radiusFt * radiusFt;
      if (inside) {
        cells.push({ x, y });
      }
    }
  }
  return cells;
}

/**
 * 形状 → 格子集合。纯函数：不解析 ValueExpr、不读 GameState、不取 RNG。
 * 效果/法术形状需要 originCell；rect/circle 使用自身的绝对坐标。
 */
export function resolveAreaCells(
  shape: ResolvedShape,
  grid: AreaGrid,
  originCell: Cell | null,
): GeometryResult {
  if (grid.width < 1 || grid.height < 1 || grid.tileFt < 1) {
    return { ok: false, reason: 'AREA_GRID_INVALID' };
  }
  if (shape.shape === 'rect') {
    if (shape.width < 1 || shape.height < 1 || shape.x < 0 || shape.y < 0) {
      return { ok: false, reason: 'AREA_INVALID' };
    }
    return finalize(
      'rect',
      null,
      resolveRect(grid, shape.x, shape.y, shape.width, shape.height),
      grid,
      {},
    );
  }
  if (shape.shape === 'circle') {
    if (shape.radiusFt < grid.tileFt || shape.radiusFt % grid.tileFt !== 0) {
      return { ok: false, reason: 'AREA_INVALID' };
    }
    return finalize(
      'circle',
      { x: shape.x, y: shape.y, z: grid.layerZ },
      resolveCircle(grid, shape.x, shape.y, shape.radiusFt, shape.metric),
      grid,
      {},
    );
  }
  if (!originCell) {
    return { ok: false, reason: 'AREA_ORIGIN_INVALID' };
  }
  if (!inGrid(originCell.x, originCell.y, grid)) {
    return { ok: false, reason: 'AREA_OUT_OF_BOUNDS' };
  }
  const origin: Cell = { x: originCell.x, y: originCell.y, z: grid.layerZ };

  switch (shape.shape) {
    case 'point':
      return finalize('point', origin, [{ x: origin.x, y: origin.y }], grid, {});
    case 'sphere': {
      if (shape.radiusFt < grid.tileFt || shape.radiusFt % grid.tileFt !== 0) {
        return { ok: false, reason: 'AREA_INVALID' };
      }
      return finalize(
        'sphere',
        origin,
        resolveSphere(origin, grid, shape.radiusFt, shape.metric),
        grid,
        {},
      );
    }
    case 'cube': {
      if (shape.sizeFt < grid.tileFt || shape.sizeFt % grid.tileFt !== 0) {
        return { ok: false, reason: 'AREA_INVALID' };
      }
      return finalize(
        'cube',
        origin,
        resolveCube(origin, grid, shape.sizeFt / grid.tileFt, shape.direction),
        grid,
        { direction: shape.direction },
      );
    }
    case 'cone': {
      if (
        shape.lengthFt < grid.tileFt ||
        shape.lengthFt % grid.tileFt !== 0 ||
        !Number.isInteger(shape.axisDeg) ||
        shape.axisDeg < 0 ||
        shape.axisDeg > 359 ||
        !Number.isInteger(shape.spreadDeg) ||
        shape.spreadDeg < 1 ||
        shape.spreadDeg > 180
      ) {
        return { ok: false, reason: 'AREA_INVALID' };
      }
      return finalize(
        'cone',
        origin,
        resolveCone(
          origin,
          grid,
          shape.lengthFt,
          shape.axisDeg,
          shape.spreadDeg,
          shape.includeOrigin,
        ),
        grid,
        { axisDeg: shape.axisDeg, spreadDeg: shape.spreadDeg },
      );
    }
  }
}
