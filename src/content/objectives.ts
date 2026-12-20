import type { VictoryObjective } from '../../shared/catalog.ts';

/**
 * 前端通用胜利目标文案解析：战役数据给出 kind/text，
 * 具体文本模板留在 UI 层，便于不同战役类型复用。
 */
const OBJECTIVE_TEMPLATES: Record<string, string> = {
  defeat_all: '击败所有敌人',
  survive: '在遭遇中存活',
  custom: '完成战役目标',
};

export function describeVictoryObjective(
  objective: VictoryObjective | null | undefined,
): string {
  if (!objective) {
    return '—';
  }
  if (objective.text && objective.text.trim().length > 0) {
    return objective.text.trim();
  }
  return OBJECTIVE_TEMPLATES[objective.kind] ?? '完成战役目标';
}
