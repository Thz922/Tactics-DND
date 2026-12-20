import type { GameState, Ruleset } from '../../shared/state.ts';
import { DEFAULT_CAMPAIGN_ID, RULESET } from '../../shared/ruleset.ts';
import { loadBuiltinContent, type PackContent } from '../content/pack-content.ts';
import { dnd2024Probes } from '../rulesets/dnd2024/probes/index.ts';
import {
  createEncounterFromCampaign,
  createEncounterStartFromCampaign,
  type StartedEncounter,
} from './campaign-encounter.ts';

/**
 * 演示遭遇已改由 pack 内 campaign 驱动；保留 createEncounter 与 ID 常量
 * 供现有冒烟/旧调用方使用。
 */
export const SCENARIO = {
  id: 'demo.duel',
  campaignId: DEFAULT_CAMPAIGN_ID,
} as const;

export const HERO_ID = 'pc.hero';
export const GOBLIN_ID = 'npc.goblin';

export function createEncounter(
  seed: number,
  ruleset: Ruleset = RULESET,
  content?: PackContent,
  campaignId: string = SCENARIO.campaignId,
): GameState {
  const resolved = content ?? loadBuiltinContent({ probes: dnd2024Probes });
  return createEncounterFromCampaign(seed, ruleset, resolved, campaignId);
}

export function createEncounterStart(
  seed: number,
  ruleset: Ruleset = RULESET,
  content?: PackContent,
  campaignId: string = SCENARIO.campaignId,
): StartedEncounter {
  const resolved = content ?? loadBuiltinContent({ probes: dnd2024Probes });
  return createEncounterStartFromCampaign(seed, ruleset, resolved, campaignId);
}
