import type { DerivedValue, UnitState } from '../../../../shared/state.ts';
import { isCreature } from '../../../../shared/state.ts';
import { abilityMod } from './abilities.ts';
import { combineParts, modifiersFor, type BasePart } from './modifiers.ts';

interface Candidate {
  value: number;
  sourceId: string;
  label: string;
}

/**
 * 5E AC：无甲 / 护甲 / 天生护甲 / 物件材质中只取一个最高「设定值」，
 * 再叠加盾牌与修正。护甲按 category 限制 DEX。
 */
export function armorClass(unit: UnitState): DerivedValue {
  const dex = isCreature(unit) ? abilityMod(unit.abilities.dex) : 0;
  const candidates: Candidate[] = [];

  if (isCreature(unit)) {
    candidates.push({ value: 10 + dex, sourceId: 'ac.unarmored', label: '无甲 10 + DEX' });

    for (const item of unit.equipment) {
      if (!item.armor) {
        continue;
      }
      // 重甲（dexCap 0）完全不加减 DEX；中甲上限 +2；轻甲/无甲用完整 DEX。
      const dexPart =
        item.armor.dexCap === 0
          ? 0
          : item.armor.dexCap === null
            ? dex
            : Math.min(dex, item.armor.dexCap);
      candidates.push({
        value: item.armor.baseAc + dexPart,
        sourceId: `ac.armor.${item.itemId}`,
        label: `${item.name} ${item.armor.baseAc}${dexPart !== 0 ? ` + ${dexPart}` : ''}`,
      });
    }

    if (unit.defenses.naturalAc !== null) {
      candidates.push({
        value: unit.defenses.naturalAc,
        sourceId: 'ac.natural',
        label: '天生护甲',
      });
    }
  } else {
    candidates.push({
      value: unit.defenses.naturalAc ?? 10,
      sourceId: 'ac.object',
      label: '物件 AC',
    });
  }

  candidates.sort((a, b) => b.value - a.value || (a.sourceId < b.sourceId ? -1 : 1));
  const best = candidates[0] as Candidate;

  const parts: BasePart[] = [
    { sourceId: best.sourceId, label: best.label, value: best.value },
  ];

  if (isCreature(unit)) {
    for (const item of unit.equipment) {
      if (item.shield) {
        parts.push({
          sourceId: `ac.shield.${item.itemId}`,
          label: item.name,
          value: item.shield.bonus,
        });
      }
    }
  }

  return combineParts(parts, modifiersFor(unit, 'ac', null));
}
