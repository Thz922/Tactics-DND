import { resolveAreaCells, type ResolvedShape } from '../../engine/core/area/index.ts';
import type { MapView } from '../../shared/map.ts';
import type {
  AttackOption,
  Position,
  SpellOption,
  UnitState,
} from '../../shared/state.ts';

/**
 * 通用可选中格/目标视觉投影（纯函数，无 DOM/Phaser 依赖）。
 * BoardScene 只负责把这里的 tone/cells/units/outline 画成棋盘遮罩；
 * 后续物品等攻击方式只需新增 SelectionVisualSource 分支/构建器。
 */

export type VisualCellTone = 'selectable' | 'poi' | 'affected';
export type VisualUnitTone = 'hostile' | 'heal';

export interface ConeOutlineVisual {
  origin: Position;
  axisDeg: number;
  spreadDeg: number;
  lengthCells: number;
}

export interface SelectionVisuals {
  cells: Array<{ tone: VisualCellTone; cells: Position[] }>;
  units: Array<{ tone: VisualUnitTone; unitIds: string[] }>;
  coneOutline?: ConeOutlineVisual;
}

export interface SelectionVisualContext {
  map: MapView;
  actorId: string | null;
  units: UnitState[];
  hoveredCell: Position | null;
  selectedOrigin: Position | null;
  axisDeg: number | null;
}

export type SelectionVisualSource =
  | { kind: 'attack'; option: AttackOption }
  | { kind: 'spell'; option: SpellOption };

function samePosition(a: Position, b: Position): boolean {
  return a.x === b.x && a.y === b.y;
}

function cellKey(position: Position): string {
  return `${position.x},${position.y}`;
}

function emptyVisuals(): SelectionVisuals {
  return { cells: [], units: [] };
}

function buildAttackVisuals(
  option: AttackOption,
  _context: SelectionVisualContext,
): SelectionVisuals {
  const visuals = emptyVisuals();
  if (option.rangeCells.length > 0) {
    visuals.cells.push({
      tone: 'selectable',
      cells: option.rangeCells.map((cell) => ({ x: cell.x, y: cell.y })),
    });
  }
  if (option.targets.length > 0) {
    visuals.units.push({ tone: 'hostile', unitIds: [...option.targets] });
  }
  return visuals;
}

function areaShapeFor(
  option: SpellOption,
  context: SelectionVisualContext,
): ResolvedShape | null {
  const area = option.area;
  if (!area) {
    return null;
  }
  if (area.shape === 'point') {
    return { shape: 'point' };
  }
  if (area.shape === 'sphere') {
    if (area.radiusFt === null) {
      return null;
    }
    return {
      shape: 'sphere',
      radiusFt: area.radiusFt,
      metric: area.metric ?? 'euclidean',
    };
  }
  if (area.shape === 'cube') {
    if (area.sizeFt === null || area.directionMode === 'aimed' || area.direction === null) {
      return null;
    }
    return { shape: 'cube', sizeFt: area.sizeFt, direction: area.direction };
  }
  if (area.lengthFt === null || area.spreadDeg === null) {
    return null;
  }
  const axisDeg =
    area.axisMode === 'aimed'
      ? (context.axisDeg ?? area.axisDeg ?? 0)
      : (area.axisDeg ?? 0);
  return {
    shape: 'cone',
    lengthFt: area.lengthFt,
    axisDeg,
    spreadDeg: area.spreadDeg,
    includeOrigin: area.includeOrigin,
  };
}

function buildSpellVisuals(
  option: SpellOption,
  context: SelectionVisualContext,
): SelectionVisuals {
  const visuals = emptyVisuals();
  const targeting = option.targeting;
  if (targeting.kind === 'self') {
    return visuals;
  }
  if (targeting.kind === 'unit' || targeting.kind === 'units') {
    if (option.rangeCells.length > 0) {
      visuals.cells.push({
        tone: 'selectable',
        cells: option.rangeCells.map((cell) => ({ x: cell.x, y: cell.y })),
      });
    }
    if (option.targets.length > 0) {
      visuals.units.push({
        tone: option.effectKind === 'heal' ? 'heal' : 'hostile',
        unitIds: [...option.targets],
      });
    }
    return visuals;
  }

  if (option.areaOrigins.length > 0) {
    visuals.cells.push({
      tone: 'poi',
      cells: option.areaOrigins.map((cell) => ({ x: cell.x, y: cell.y })),
    });
  }
  const area = option.area;
  if (!area) {
    return visuals;
  }
  const hoveredIsLegal =
    context.hoveredCell !== null &&
    option.areaOrigins.some((cell) => samePosition(cell, context.hoveredCell as Position));
  const effectiveOrigin: Position | null = hoveredIsLegal
    ? { x: context.hoveredCell!.x, y: context.hoveredCell!.y }
    : context.selectedOrigin !== null &&
        option.areaOrigins.some((cell) => samePosition(cell, context.selectedOrigin as Position))
      ? { x: context.selectedOrigin.x, y: context.selectedOrigin.y }
      : null;
  if (!effectiveOrigin) {
    return visuals;
  }
  const shape = areaShapeFor(option, context);
  if (!shape) {
    return visuals;
  }
  const resolved = resolveAreaCells(
    shape,
    {
      width: context.map.width,
      height: context.map.height,
      tileFt: context.map.tileFt,
      layerZ: context.map.layerZ,
    },
    { x: effectiveOrigin.x, y: effectiveOrigin.y, z: context.map.layerZ },
  );
  if (!resolved.ok) {
    return visuals;
  }
  const affectedCells = resolved.geometry.cells.map((cell) => ({ x: cell.x, y: cell.y }));
  if (affectedCells.length > 0) {
    visuals.cells.push({ tone: 'affected', cells: affectedCells });
  }
  const affectedKeys = new Set(affectedCells.map(cellKey));
  const unitIds = option.areaCandidates.filter((unitId) => {
    const unit = context.units.find((entry) => entry.id === unitId);
    return unit !== undefined && affectedKeys.has(cellKey(unit.position));
  });
  if (unitIds.length > 0) {
    visuals.units.push({
      tone: option.effectKind === 'heal' ? 'heal' : 'hostile',
      unitIds,
    });
  }
  if (
    area.shape === 'cone' &&
    shape.shape === 'cone' &&
    area.lengthFt !== null &&
    area.spreadDeg !== null
  ) {
    visuals.coneOutline = {
      origin: { x: effectiveOrigin.x, y: effectiveOrigin.y },
      axisDeg: shape.axisDeg,
      spreadDeg: area.spreadDeg,
      lengthCells: area.lengthFt / context.map.tileFt,
    };
  }
  return visuals;
}

export function buildSelectionVisuals(
  source: SelectionVisualSource | null,
  context: SelectionVisualContext,
): SelectionVisuals {
  if (!source) {
    return emptyVisuals();
  }
  if (source.kind === 'attack') {
    return buildAttackVisuals(source.option, context);
  }
  return buildSpellVisuals(source.option, context);
}
