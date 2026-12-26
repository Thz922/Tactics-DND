import type { AreaAffects, AreaMetric, Cell } from '../../../shared/area.ts';
import type { AimPoint } from '../../../shared/point.ts';

export type GeometryShape =
  | 'point'
  | 'sphere'
  | 'cube'
  | 'cone'
  | 'line'
  | 'cylinder'
  | 'emanation'
  | 'rect'
  | 'circle';

export interface AreaLayerInfo {
  z: number;
  elevationFt: number;
  heightFt: number;
}

export interface AreaGrid {
  width: number;
  height: number;
  tileFt: number;
  layers: AreaLayerInfo[];
}

export type CardinalDirection = 'N' | 'E' | 'S' | 'W';

export type ResolvedShape =
  | { shape: 'point' }
  | { shape: 'sphere'; radiusFt: number; metric: AreaMetric }
  | { shape: 'cube'; sizeFt: number; direction: CardinalDirection }
  | {
      shape: 'cone';
      lengthFt: number;
      axisDeg: number;
      elevationDeg?: number;
      spreadDeg: number;
      includeOrigin: boolean;
    }
  | {
      shape: 'line';
      lengthFt: number;
      widthFt: number;
      axisDeg: number;
      elevationDeg?: number;
      includeOrigin: boolean;
    }
  | {
      shape: 'cylinder';
      radiusFt: number;
      heightFt: number;
      metric: AreaMetric;
    }
  | {
      shape: 'emanation';
      radiusFt: number;
      metric: AreaMetric;
    }
  | { shape: 'rect'; x: number; y: number; width: number; height: number }
  | {
      shape: 'circle';
      x: number;
      y: number;
      radiusFt: number;
      metric: AreaMetric;
    };

export interface AreaGeometry {
  origin: AimPoint | null;
  cells: Cell[];
  shape: GeometryShape;
  direction: CardinalDirection | null;
  axisDeg: number | null;
  elevationDeg: number | null;
  spreadDeg: number | null;
  widthFt?: number | null;
  heightFt?: number | null;
}

export type GeometryResult =
  | { ok: true; geometry: AreaGeometry }
  | { ok: false; reason: string };

export interface AreaUnit {
  id: string;
  cells: Array<{ x: number; y: number; z?: number }>;
}

export type TargetResult =
  | { ok: true; units: string[] }
  | { ok: false; reason: string };

export interface TargetOptions {
  affects: AreaAffects;
  sourceId: string | null;
  isAlly: (sourceId: string, targetId: string) => boolean;
}
