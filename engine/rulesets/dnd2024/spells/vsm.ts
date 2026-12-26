import type { CreatureState } from '../../../../shared/state.ts';
import type { SpellDefinition } from '../../../../shared/spell.ts';

export interface VsmCheck {
  ok: boolean;
  reason: string | null;
  verbal: boolean;
  somatic: boolean;
  material: boolean;
}

const INCAPACITATING_CONDITIONS = new Set([
  'incapacitated',
  'stunned',
  'paralyzed',
  'unconscious',
  'petrified',
]);

function conditionShortName(conditionId: string): string {
  return conditionId.split('.').at(-1) ?? conditionId;
}

function blocksVerbal(caster: CreatureState): boolean {
  return caster.conditions.some((condition) => {
    const name = conditionShortName(condition.conditionId);
    return INCAPACITATING_CONDITIONS.has(name) || name === 'silenced';
  });
}

function blocksSomatic(caster: CreatureState): boolean {
  return caster.conditions.some((condition) =>
    INCAPACITATING_CONDITIONS.has(conditionShortName(condition.conditionId)),
  );
}

function freeHandAvailable(caster: CreatureState): boolean {
  const usedHands = caster.equipment.reduce((sum, item) => sum + item.hands, 0);
  return usedHands < 2;
}

function materialAvailable(caster: CreatureState, spell: SpellDefinition): boolean {
  const material = spell.components.material;
  if (!material) {
    return true;
  }
  if (material.itemId) {
    return caster.equipment.some((item) => item.itemId === material.itemId);
  }
  return material.costGp === 0;
}

/**
 * 施法 VSM 结构检测（纯函数，不取 RNG/不写状态）。
 * - 失能类 conditionId 会阻断 verbal/somatic；
 * - somatic 需要至少一只空闲手（装备 hands 合计 < 2）；
 * - 普通材料（无 itemId、costGp=0）视为可用；指定物品需已装备；高价值材料无物品则缺失。
 */
export function checkSpellComponents(
  caster: CreatureState,
  spell: SpellDefinition,
): VsmCheck {
  const { verbal, somatic, material } = spell.components;
  const verbalOk = !verbal || !blocksVerbal(caster);
  const somaticOk =
    !somatic || (!blocksSomatic(caster) && freeHandAvailable(caster));
  const materialOk = !material || materialAvailable(caster, spell);

  let reason: string | null = null;
  if (!verbalOk) {
    reason = 'VSM_VERBAL_BLOCKED';
  } else if (!somaticOk) {
    reason = blocksSomatic(caster) ? 'VSM_SOMATIC_BLOCKED' : 'VSM_SOMATIC_NO_FREE_HAND';
  } else if (!materialOk) {
    reason = 'VSM_MATERIAL_MISSING';
  }
  return {
    ok: verbalOk && somaticOk && materialOk,
    reason,
    verbal: verbalOk,
    somatic: somaticOk,
    material: materialOk,
  };
}
