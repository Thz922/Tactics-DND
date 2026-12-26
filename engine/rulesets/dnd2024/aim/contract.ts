import type { AimBlocker, AimEdge, AimMethod, AimParameters, AimPoint, AimResult } from '../../../../shared/aim.ts';
import type { Position } from '../../../../shared/state.ts';
import type { PropagationRule } from '../propagation.ts';

export interface AimRequest {
  method: AimMethod;
  from: Position | AimPoint;
  requested: AimPoint;
  rangeFt: number;
  /** 是否允许来源格作为请求点（法术通常允许；武器不允许）。 */
  includeOrigin?: boolean;
  /** ray/path 法术的墙高忽略阈值；武器为 0。 */
  ignoreWallsBelowFt?: number;
  /** 可选轨迹参数。 */
  parameters?: AimParameters;
}

export interface TraceResult {
  impact: Position;
  impactEdge: AimEdge | null;
  blockedBy: AimBlocker | null;
  trajectory: Position[];
}

export type AimResolver = (requested: AimPoint) => AimResult;

export function rayRule(ignoreWallsBelowFt = 0): PropagationRule {
  return { mode: 'ray', ignoreWallsBelowFt };
}

export function pathRule(ignoreWallsBelowFt = 0): PropagationRule {
  return { mode: 'path', ignoreWallsBelowFt };
}

export function zOfPosition(position: { z?: number }): number {
  return position.z ?? 1;
}

export function aimGridKey(position: { x: number; y: number; z?: number }): string {
  return `${zOfPosition(position)},${position.x},${position.y}`;
}

export function sameAimPosition(a: { x: number; y: number; z?: number }, b: { x: number; y: number; z?: number }): boolean {
  return Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9 && Math.abs(zOfPosition(a) - zOfPosition(b)) < 1e-9;
}

export function rayCellKey(x: number, y: number, z: number): string {
  return `${z},${x},${y}`;
}
