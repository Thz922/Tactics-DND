import type { Cell } from '../../../shared/area.ts';
import type {
  AreaUnit,
  TargetOptions,
  TargetResult,
} from './contract.ts';

const MAX_AREA_UNITS = 64;

function cellKey(cell: { x: number; y: number }): string {
  return `${cell.x},${cell.y}`;
}

/**
 * 把区域格映射到目标单位 id：候选由调用方先过滤（active/生物），
 * affects=allies/enemies 通过规则集提供的 isAlly 回调判断。
 * 结果按 id 升序、去重、最多 64 个；不做部分截断。
 */
export function selectAreaTargets(
  cells: Cell[],
  units: AreaUnit[],
  options: TargetOptions,
): TargetResult {
  if (options.affects !== 'all' && options.sourceId === null) {
    return { ok: false, reason: 'AREA_SOURCE_REQUIRED' };
  }
  const areaKeys = new Set(cells.map((cell) => cellKey(cell)));
  const byId = new Map<string, Set<string>>();
  for (const unit of units) {
    let keys = byId.get(unit.id);
    if (!keys) {
      keys = new Set<string>();
      byId.set(unit.id, keys);
    }
    for (const cell of unit.cells) {
      keys.add(cellKey(cell));
    }
  }
  const matched: string[] = [];
  for (const [id, keys] of byId) {
    let hit = false;
    for (const key of keys) {
      if (areaKeys.has(key)) {
        hit = true;
        break;
      }
    }
    if (!hit) {
      continue;
    }
    if (options.affects === 'allies') {
      if (!options.isAlly(options.sourceId ?? '', id)) {
        continue;
      }
    } else if (options.affects === 'enemies') {
      if (options.isAlly(options.sourceId ?? '', id)) {
        continue;
      }
    }
    matched.push(id);
  }
  matched.sort();
  if (matched.length > MAX_AREA_UNITS) {
    return { ok: false, reason: 'AREA_UNIT_LIMIT' };
  }
  return { ok: true, units: matched };
}
