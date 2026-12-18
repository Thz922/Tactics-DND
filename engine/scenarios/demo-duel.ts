import type { GameState, Ruleset } from '../../shared/state.ts';
import { RULESET } from '../../shared/ruleset.ts';
import { loadBuiltinContent, type PackContent } from '../content/pack-content.ts';
import { dnd2024Probes } from '../rulesets/dnd2024/probes/index.ts';
import { createEncounterFromCampaign } from './campaign-encounter.ts';

/**
 * 演示遭遇已改由 pack 内 campaign 驱动；保留 createEncounter 与 ID 常量
 * 供现有冒烟/旧调用方使用。
 */
export const SCENARIO = {
  id: 'demo.duel',
  campaignId: 'dnd_5e.campaign.goblin_warren',
} as const;

export const HERO_ID = 'pc.hero';
export const GOBLIN_ID = 'npc.goblin';

export function createEncounter(
  seed: number,
  ruleset: Ruleset = RULESET,
  content?: PackContent,
): GameState {
  const resolved = content ?? loadBuiltinContent({ probes: dnd2024Probes });
  return createEncounterFromCampaign(seed, ruleset, resolved, SCENARIO.campaignId);
}
