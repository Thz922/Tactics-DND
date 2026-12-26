import type {
  CreatureState,
  DerivedBreakdownEntry,
  DerivedValue,
  Modifier,
  RollBonusEntry,
  UnitState,
} from '../../../../shared/state.ts';
import { isCreature } from '../../../../shared/state.ts';

export type ModifierTarget = Modifier['target'];

/** 收集来自装备、状态、效果的修正；同 id 只保留第一次出现的定义。 */
export function collectModifiers(unit: UnitState): Modifier[] {
  const raw: Modifier[] = [...unit.effects.flatMap((effect) => effect.modifiers)];

  if (isCreature(unit)) {
    raw.push(...unit.equipment.flatMap((item) => item.modifiers));
    raw.push(...unit.conditions.flatMap((condition) => condition.modifiers));
  }

  const seen = new Set<string>();
  return raw.filter((modifier) => {
    if (seen.has(modifier.id)) {
      return false;
    }
    seen.add(modifier.id);
    return true;
  });
}

export function modifiersFor(
  unit: UnitState,
  target: ModifierTarget,
  appliesTo: string | null,
): Modifier[] {
  return collectModifiers(unit).filter(
    (modifier) =>
      modifier.target === target &&
      (modifier.appliesTo === null ||
        modifier.appliesTo === 'all' ||
        modifier.appliesTo === appliesTo),
  );
}

interface StackedAdds {
  total: number;
  entries: DerivedBreakdownEntry[];
}

/**
 * 5E 加值叠加：同 bonusType 不叠加（取最高加值与最差减值），untyped 可叠加。
 * 结算顺序：set（按 id 排序，后者覆盖）→ min/max → add。
 */
function applyStackedAdds(modifiers: Modifier[]): StackedAdds {
  const typed = new Map<string, Modifier[]>();
  const untyped: Modifier[] = [];

  for (const modifier of modifiers) {
    if (modifier.op !== 'add') {
      continue;
    }
    if (modifier.bonusType === 'untyped') {
      untyped.push(modifier);
      continue;
    }
    const group = typed.get(modifier.bonusType) ?? [];
    group.push(modifier);
    typed.set(modifier.bonusType, group);
  }

  const selected: Modifier[] = [...untyped];

  for (const group of typed.values()) {
    const positive = group.filter((modifier) => modifier.value > 0);
    const negative = group.filter((modifier) => modifier.value < 0);
    if (positive.length > 0) {
      selected.push(
        positive.reduce((best, candidate) => (candidate.value > best.value ? candidate : best)),
      );
    }
    if (negative.length > 0) {
      selected.push(
        negative.reduce((worst, candidate) => (candidate.value < worst.value ? candidate : worst)),
      );
    }
  }

  selected.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  return {
    total: selected.reduce((sum, modifier) => sum + modifier.value, 0),
    entries: selected.map(toEntry),
  };
}

function toEntry(modifier: Modifier): DerivedBreakdownEntry {
  return {
    sourceId: modifier.id,
    label: modifier.id,
    op: modifier.op,
    value: modifier.value,
    bonusType: modifier.bonusType,
  };
}

/** 把 base 与目标修正合成 DerivedValue；set 在 min/max 前，add 在最后。 */
export function combine(
  base: number,
  baseLabel: string,
  baseSourceId: string,
  modifiers: Modifier[],
): DerivedValue {
  const breakdown: DerivedBreakdownEntry[] = [
    { sourceId: baseSourceId, label: baseLabel, op: 'base', value: base },
  ];

  let current = base;

  const sets = modifiers
    .filter((modifier) => modifier.op === 'set')
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  // set 是「替换」语义：存在 set 时忽略 add，保证 grappled 的 speed=0 不会被加值抵消。
  const hasSet = sets.length > 0;
  for (const modifier of sets) {
    current = modifier.value;
    breakdown.push(toEntry(modifier));
  }

  for (const modifier of modifiers) {
    if (modifier.op === 'min') {
      current = Math.min(current, modifier.value);
      breakdown.push(toEntry(modifier));
    } else if (modifier.op === 'max') {
      current = Math.max(current, modifier.value);
      breakdown.push(toEntry(modifier));
    }
  }

  if (!hasSet) {
    const stacked = applyStackedAdds(modifiers);
    current += stacked.total;
    breakdown.push(...stacked.entries);
  }

  return { final: Math.trunc(current), breakdown };
}

export interface BasePart {
  sourceId: string;
  label: string;
  value: number;
}

/** 与 combine 相同，但允许把基础值拆成多项（能力调整值、熟练、盾牌…）。 */
export function combineParts(parts: BasePart[], modifiers: Modifier[]): DerivedValue {
  const base = parts.reduce((sum, part) => sum + part.value, 0);
  const combined = combine(base, '基础', 'base', modifiers);
  const granular: DerivedBreakdownEntry[] = parts.map((part) => ({
    sourceId: part.sourceId,
    label: part.label,
    op: 'base',
    value: part.value,
  }));
  return { final: combined.final, breakdown: [...granular, ...combined.breakdown.slice(1)] };
}

/**
 * 把派生值明细归一为可逐项累加的检定加值列表：
 * 只取 base/add 中非 0 的条目；若其和与 final 不一致（set/min/max 等），
 * 追加差额项确保各项之和始终等于最终加值。
 */
export function rollBonusEntries(value: DerivedValue): RollBonusEntry[] {
  const entries: RollBonusEntry[] = value.breakdown
    .filter(
      (entry) =>
        (entry.op === 'base' || entry.op === 'add') && entry.value !== 0,
    )
    .map((entry) => ({
      sourceId: entry.sourceId,
      label: entry.label,
      value: entry.value,
    }));
  const listed = entries.reduce((sum, entry) => sum + entry.value, 0);
  const remainder = value.final - listed;
  if (remainder !== 0) {
    const label = entries.length === 0 ? '调整值' : '其他修正';
    entries.push({ sourceId: 'bonus.other', label, value: remainder });
  }
  return entries;
}

/** 生物/物件的通用读取：物件没有能力值，调用方需先 isCreature。 */
export function asCreature(unit: UnitState): CreatureState | null {
  return isCreature(unit) ? unit : null;
}
