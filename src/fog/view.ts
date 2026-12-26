import type { AimOption } from '../../shared/aim.ts';
import type { FogCellView, FogView } from '../../shared/fog.ts';
import type { RuleOptionValue } from '../../shared/player-state.ts';
import type { Position, UnitState } from '../../shared/state.ts';

export const FULL_MAP_VISION_OPTION = 'full_map_vision';
export const SHOW_ALL_INITIATIVE_OPTION = 'show_all_initiative';

export interface FogRuleOptions {
  fullVision: boolean;
  showAllInitiative: boolean;
}

export type FogRulesByRuleset = Record<string, Record<string, RuleOptionValue>>;

function toggle(
  options: Record<string, RuleOptionValue> | undefined,
  id: string,
  fallback: boolean,
): boolean {
  const value = options?.[id];
  return typeof value === 'boolean' ? value : fallback;
}

/** 从已持久化的规则选项读取本任务的展示规则；两项均为本地展示开关，不进入引擎结算。 */
export function readFogRules(
  ruleOptions: FogRulesByRuleset | undefined,
  ruleset = '2024',
): FogRuleOptions {
  const options = ruleOptions?.[ruleset];
  return {
    fullVision: toggle(options, FULL_MAP_VISION_OPTION, true),
    showAllInitiative: toggle(options, SHOW_ALL_INITIATIVE_OPTION, false),
  };
}

export function positionKey(position: Position): string {
  return `${position.z ?? 1},${position.y},${position.x}`;
}

export function fogCellAt(
  fog: FogView | null | undefined,
  position: { x: number; y: number; z?: number },
): FogCellView | null {
  if (!fog) {
    return null;
  }
  const x = Math.floor(position.x + 0.5 + 1e-12);
  const y = Math.floor(position.y + 0.5 + 1e-12);
  const pz = position.z ?? 1;
  const layerZ = fog.cells.reduce<number | null>(
    (picked, cell) => (cell.z <= pz + 1e-9 && (picked === null || cell.z > picked) ? cell.z : picked),
    null,
  );
  const z = layerZ ?? Math.min(...fog.cells.map((cell) => cell.z));
  return fog.cells.find((cell) => cell.x === x && cell.y === y && cell.z === z) ?? null;
}

export function fogCoverage(fog: FogView | null | undefined, position: Position): number {
  return fogCellAt(fog, position)?.coverage ?? 0;
}

export function fogCellFullyVisible(
  fog: FogView | null | undefined,
  position: Position,
): boolean {
  return fogCoverage(fog, position) >= 1 - 1e-9;
}

/** 攻击请求格是否需要虚线黄框：落点被修正/阻挡，或迷雾下不能确认该格完全实时可见。 */
export function attackAimUncertain(
  aim: Pick<AimOption, 'requested' | 'impact' | 'blockedBy' | 'impactEdge'>,
  fog: FogView | null | undefined,
  fullVision: boolean,
): boolean {
  const corrected =
    aim.blockedBy !== null ||
    aim.impactEdge !== null ||
    aim.impact.x !== aim.requested.x ||
    aim.impact.y !== aim.requested.y ||
    (aim.impact.z ?? 1) !== (aim.requested.z ?? 1);
  if (corrected) {
    return true;
  }
  return !fullVision && !fogCellFullyVisible(fog, aim.requested);
}

export type UnitKnowledge = 'own' | 'enemy-visible' | 'enemy-remembered' | 'enemy-hidden';

export function unitKnowledge(
  unit: UnitState,
  fog: FogView | null | undefined,
  fullVision: boolean,
): UnitKnowledge {
  if (unit.faction === 'party') {
    return 'own';
  }
  if (fullVision || !fog) {
    return 'enemy-visible';
  }
  const entry = fog.units.find((candidate) => candidate.unitId === unit.id);
  if (!entry) {
    return 'enemy-hidden';
  }
  return entry.knowledge === 'remembered' ? 'enemy-remembered' : 'enemy-visible';
}

/** 迷雾下当前实时可见的敌人集合；全图视野返回 null 表示不限制。 */
export function visibleUnitIds(fog: FogView | null | undefined, fullVision: boolean): Set<string> | null {
  if (fullVision || !fog) {
    return null;
  }
  return new Set(
    fog.units.filter((unit) => unit.knowledge === 'visible').map((unit) => unit.unitId),
  );
}

export function actorVisibleUnderFog(
  actorId: string | null,
  fog: FogView | null | undefined,
  fullVision: boolean,
): boolean {
  if (!actorId) {
    return false;
  }
  if (fullVision || !fog) {
    return true;
  }
  return fog.units.some((unit) => unit.unitId === actorId && unit.knowledge === 'visible');
}
