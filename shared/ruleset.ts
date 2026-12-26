import { hashState } from './hash.ts';
import type { Ruleset } from './state.ts';

/**
 * 内容描述符与握手用的 contentHash。
 *
 * 内容存储形式尚未定稿，本轮只有硬编码演示遭遇；因此哈希覆盖
 * "规则集 + 规则版本 + 演示场景版本"，保证：
 * - 规则版本不同 → 哈希不同 → 握手拒绝；
 * - 场景数值改动时，必须显式升 SCENARIO_VERSION，否则旧回放会静默失效。
 */

export const RULESET: Ruleset = '2024';
/** 规则版本；当前一切均未正式发布，保持 0。 */
export const RULES_VERSION = 0;
export const SCENARIO_ID = 'demo.duel';
export const SCENARIO_VERSION = 4;
export const DEFAULT_CAMPAIGN_ID = 'dnd_5e.campaign.goblin_warren';
export const CLIENT_VERSION = '0.0.1';

export function contentHash(ruleset: Ruleset = RULESET): string {
  return hashState({
    ruleset,
    rulesVersion: RULES_VERSION,
    scenarioId: SCENARIO_ID,
    scenarioVersion: SCENARIO_VERSION,
  });
}
