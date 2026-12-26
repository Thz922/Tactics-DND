import { resolveAreaCells, type ResolvedShape } from '../../engine/core/area/index.ts';
import type { AimBlocker, AimEdge, AimOption } from '../../shared/aim.ts';
import type { FogView } from '../../shared/fog.ts';
import type { MapView } from '../../shared/map.ts';
import type {
  AttackOption,
  Position,
  SpellOption,
  UnitState,
} from '../../shared/state.ts';
import {
  attackAimUncertain,
  fogCellFullyVisible,
  visibleUnitIds,
} from '../fog/view.ts';

/**
 * 通用可选中格/目标/瞄准预览视觉投影（纯函数，无 DOM/Phaser 依赖）。
 * BoardScene 只负责把这里的 tone/cells/units/outline/aim 画成棋盘遮罩。
 */

export type VisualCellTone = 'selectable' | 'poi' | 'affected' | 'uncertain';
export type VisualUnitTone = 'hostile' | 'heal';

export interface ConeOutlineVisual {
  origin: Position;
  axisDeg: number;
  elevationDeg: number;
  spreadDeg: number;
  lengthCells: number;
}

export interface AimPreviewVisual {
  requested: Position;
  impact: Position;
  impactEdge: AimEdge | null;
  blockedBy: AimBlocker | null;
  trajectory: Position[];
  selected: boolean;
  /** 迷雾遮蔽请求格时实际落点/轨迹未知（调试覆盖层不展示）。 */
  concealed?: boolean;
}

export interface SelectionVisuals {
  cells: Array<{ tone: VisualCellTone; cells: Position[] }>;
  units: Array<{ tone: VisualUnitTone; unitIds: string[] }>;
  coneOutline?: ConeOutlineVisual;
  aims?: AimPreviewVisual[];
}

export interface SelectionVisualContext {
  map: MapView;
  actorId: string | null;
  units: UnitState[];
  hoveredCell: Position | null;
  selectedOrigin: Position | null;
  selectedAim: Position | null;
  axisDeg: number | null;
  fog?: FogView | null;
  fullVision?: boolean;
}

export type SelectionVisualSource =
  | { kind: 'attack'; option: AttackOption }
  | { kind: 'spell'; option: SpellOption };

function samePosition(a: Position, b: Position): boolean {
  return a.x === b.x && a.y === b.y && (a.z ?? 1) === (b.z ?? 1);
}

function cellKey(position: Position): string {
  return `${position.x},${position.y},${position.z ?? 1}`;
}

function emptyVisuals(): SelectionVisuals {
  return { cells: [], units: [] };
}

function findAim(aims: readonly AimOption[], position: Position | null): AimOption | null {
  if (!position) {
    return null;
  }
  return (aims ?? []).find((aim) => samePosition(aim.requested, position)) ?? null;
}

function fogConceals(context: SelectionVisualContext, position: Position): boolean {
  return (
    !(context.fullVision ?? true) &&
    context.fog !== null &&
    context.fog !== undefined &&
    !fogCellFullyVisible(context.fog, position)
  );
}

function toPreview(
  aim: AimOption,
  selected: boolean,
  context: SelectionVisualContext,
): AimPreviewVisual {
  if (fogConceals(context, aim.requested)) {
    return {
      requested: { ...aim.requested },
      impact: { ...aim.requested },
      impactEdge: null,
      blockedBy: null,
      trajectory: [],
      selected,
      concealed: true,
    };
  }
  return {
    requested: { ...aim.requested },
    impact: { ...aim.impact },
    impactEdge: aim.impactEdge,
    blockedBy: aim.blockedBy,
    trajectory: aim.trajectory.map((cell) => ({ ...cell })),
    selected,
  };
}

function collectAimPreviews(
  aims: readonly AimOption[],
  context: SelectionVisualContext,
): AimPreviewVisual[] {
  const previews: AimPreviewVisual[] = [];
  const seen = new Set<string>();
  const hovered = findAim(aims, context.hoveredCell);
  if (hovered) {
    previews.push(toPreview(hovered, false, context));
    seen.add(cellKey(hovered.requested));
  }
  const selected = findAim(aims, context.selectedAim);
  if (selected && !seen.has(cellKey(selected.requested))) {
    previews.push(toPreview(selected, true, context));
  } else if (selected) {
    const entry = previews.find((preview) => samePosition(preview.requested, selected.requested));
    if (entry) {
      entry.selected = true;
    }
  }
  return previews;
}

function buildAttackVisuals(
  option: AttackOption,
  context: SelectionVisualContext,
): SelectionVisuals {
  const visuals = emptyVisuals();
  const fullVision = context.fullVision ?? true;
  const aimByKey = new Map(
    (option.aims ?? []).map((aim) => [cellKey(aim.requested), aim] as const),
  );
  const certain: Position[] = [];
  const uncertain: Position[] = [];
  const seenCells = new Set<string>();
  for (const cell of option.rangeCells) {
    const normalized = { x: cell.x, y: cell.y, z: cell.z ?? 1 };
    const key = cellKey(normalized);
    if (seenCells.has(key)) {
      continue;
    }
    seenCells.add(key);
    const aim = aimByKey.get(key);
    if (!aim || attackAimUncertain(aim, context.fog, fullVision)) {
      uncertain.push(normalized);
    } else {
      certain.push(normalized);
    }
  }
  if (certain.length > 0) {
    visuals.cells.push({ tone: 'selectable', cells: certain });
  }
  if (uncertain.length > 0) {
    visuals.cells.push({ tone: 'uncertain', cells: uncertain });
  }
  if (option.targets.length > 0) {
    const visible = visibleUnitIds(context.fog, fullVision);
    const targets = visible
      ? option.targets.filter((unitId) => visible.has(unitId))
      : option.targets;
    if (targets.length > 0) {
      visuals.units.push({ tone: 'hostile', unitIds: [...targets] });
    }
  }
  const aims = collectAimPreviews(option.aims ?? [], context);
  if (aims.length > 0) {
    visuals.aims = aims;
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
  if (area.shape === 'cylinder') {
    if (area.radiusFt === null || (area.heightFt ?? null) === null) {
      return null;
    }
    return {
      shape: 'cylinder',
      radiusFt: area.radiusFt,
      heightFt: area.heightFt ?? 5,
      metric: area.metric ?? 'euclidean',
    };
  }
  if (area.shape === 'emanation') {
    if (area.radiusFt === null) {
      return null;
    }
    return {
      shape: 'emanation',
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
  if (area.lengthFt === null) {
    return null;
  }
  const axisDeg =
    area.axisMode === 'aimed'
      ? (context.axisDeg ?? area.axisDeg ?? 0)
      : (area.axisDeg ?? 0);
  if (area.shape === 'line') {
    return {
      shape: 'line',
      lengthFt: area.lengthFt,
      widthFt: area.widthFt ?? 5,
      axisDeg,
      elevationDeg: area.elevationDeg ?? 0,
      includeOrigin: area.includeOrigin,
    };
  }
  if (area.spreadDeg === null) {
    return null;
  }
  return {
    shape: 'cone',
    lengthFt: area.lengthFt,
    axisDeg,
    elevationDeg: area.elevationDeg ?? 0,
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
        cells: option.rangeCells.map((cell) => ({ x: cell.x, y: cell.y, z: cell.z ?? 1 })),
      });
    }
    if (option.targets.length > 0) {
      const visible = visibleUnitIds(context.fog, context.fullVision ?? true);
      const targets = visible
        ? option.targets.filter((unitId) => visible.has(unitId))
        : option.targets;
      if (targets.length > 0) {
        visuals.units.push({
          tone: option.effectKind === 'heal' ? 'heal' : 'hostile',
          unitIds: [...targets],
        });
      }
    }
    const previews = collectAimPreviews(option.aims ?? [], context);
    if (previews.length > 0) {
      visuals.aims = previews;
    }
    return visuals;
  }

  if (option.areaOrigins.length > 0) {
    visuals.cells.push({
      tone: 'poi',
      cells: option.areaOrigins.map((cell) => ({ x: cell.x, y: cell.y, z: cell.z ?? 1 })),
    });
  }
  const area = option.area;
  if (!area) {
    return visuals;
  }
  const hoveredIsLegal =
    context.hoveredCell !== null &&
    option.areaOrigins.some((cell) => samePosition(cell, context.hoveredCell as Position));
  const selfUnit =
    area.originKind === 'self' && context.actorId !== null
      ? context.units.find((unit) => unit.id === context.actorId)
      : null;
  const requestedOrigin: Position | null = hoveredIsLegal
    ? { x: context.hoveredCell!.x, y: context.hoveredCell!.y, z: context.hoveredCell!.z ?? 1 }
    : context.selectedOrigin !== null &&
        option.areaOrigins.some((cell) => samePosition(cell, context.selectedOrigin as Position))
      ? {
          x: context.selectedOrigin.x,
          y: context.selectedOrigin.y,
          z: context.selectedOrigin.z ?? 1,
        }
      : selfUnit
        ? { x: selfUnit.position.x, y: selfUnit.position.y, z: selfUnit.position.z ?? 1 }
        : null;
  if (!requestedOrigin) {
    return visuals;
  }
  const aim = findAim(option.aims ?? [], requestedOrigin);
  const concealed = fogConceals(context, requestedOrigin);
  const effectiveOrigin: Position =
    aim && !concealed
      ? { x: aim.impact.x, y: aim.impact.y, z: aim.impact.z ?? 1 }
      : requestedOrigin;
  const previews: AimPreviewVisual[] = [];
  if (aim) {
    previews.push(toPreview(aim, !hoveredIsLegal, context));
  } else if (
    (context.selectedOrigin && samePosition(context.selectedOrigin, requestedOrigin)) ||
    area.originKind === 'self'
  ) {
    previews.push({
      requested: requestedOrigin,
      impact: effectiveOrigin,
      impactEdge: null,
      blockedBy: null,
      trajectory: [],
      selected: true,
    });
  }
  if (previews.length > 0) {
    visuals.aims = previews;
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
      layers: context.map.layers.map((layer) => ({
        z: layer.z,
        elevationFt: layer.elevationFt,
        heightFt: layer.heightFt,
      })),
    },
    effectiveOrigin,
  );
  if (!resolved.ok) {
    return visuals;
  }
  const affectedCells = resolved.geometry.cells.map((cell) => ({
    x: cell.x,
    y: cell.y,
    z: cell.z,
  }));
  if (affectedCells.length > 0) {
    visuals.cells.push({ tone: 'affected', cells: affectedCells });
  }
  const affectedKeys = new Set(affectedCells.map(cellKey));
  const visibleArea = visibleUnitIds(context.fog, context.fullVision ?? true);
  const unitIds = option.areaCandidates.filter((unitId) => {
    if (visibleArea && !visibleArea.has(unitId)) {
      return false;
    }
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
      origin: { x: effectiveOrigin.x, y: effectiveOrigin.y, z: effectiveOrigin.z },
      axisDeg: shape.axisDeg,
      elevationDeg: shape.elevationDeg ?? 0,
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
