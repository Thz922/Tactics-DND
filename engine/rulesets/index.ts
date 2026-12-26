import type { GameEngine } from '../net/hub.ts';
import { createBattleEngine } from '../core/loop/engine.ts';
import type { PackContent } from '../content/pack-content.ts';
import { createEncounter, createEncounterStart } from '../scenarios/demo-duel.ts';
import { createDnd2024Ruleset } from './dnd2024/index.ts';

export interface RulesetBundle {
  createEngine(content: PackContent): GameEngine;
  createEncounter(
    seed: number,
    ruleset: '2014' | '2024',
    content: PackContent,
    campaignId?: string,
  ): ReturnType<typeof createEncounter>;
  createEncounterStart(
    seed: number,
    ruleset: '2014' | '2024',
    content: PackContent,
    campaignId?: string,
  ): ReturnType<typeof createEncounterStart>;
}

/**
 * 组合根使用的显式规则集清单（编译期静态映射）。
 * 通用循环 engine/core/loop 不得引用本文件；只有组合根（engine/main.ts 等）可以选具体规则集。
 */
export const RULESET_BUNDLES: Record<'2024', RulesetBundle> = {
  '2024': {
    createEngine(content) {
      return createBattleEngine(
        createDnd2024Ruleset({
          maps: content.maps,
          spells: content.spells,
          effects: content.effects,
          conditions: content.conditions,
          areaEffects: content.areaEffects,
          items: content.items,
          characters: content.characters,
        }),
        {
          effects: content.effects,
        },
      );
    },
    createEncounter(seed, ruleset, content, campaignId) {
      return createEncounter(seed, ruleset, content, campaignId);
    },
    createEncounterStart(seed, ruleset, content, campaignId) {
      return createEncounterStart(seed, ruleset, content, campaignId);
    },
  },
};
