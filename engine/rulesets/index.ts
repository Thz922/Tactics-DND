import type { GameEngine } from '../net/hub.ts';
import { createBattleEngine } from '../core/loop/engine.ts';
import type { PackContent } from '../content/pack-content.ts';
import { createEncounter } from '../scenarios/demo-duel.ts';
import { createDnd2024Ruleset } from './dnd2024/index.ts';

export interface RulesetBundle {
  createEngine(content: PackContent): GameEngine;
  createEncounter(
    seed: number,
    ruleset: '2014' | '2024',
    content: PackContent,
  ): ReturnType<typeof createEncounter>;
}

/**
 * 组合根使用的显式规则集清单（编译期静态映射）。
 * 通用循环 engine/core/loop 不得引用本文件；只有 main/TUI 可以选具体规则集。
 */
export const RULESET_BUNDLES: Record<'2024', RulesetBundle> = {
  '2024': {
    createEngine(content) {
      return createBattleEngine(
        createDnd2024Ruleset({
          maps: content.maps,
          spells: content.spells,
          effects: content.effects,
        }),
        {
          effects: content.effects,
        },
      );
    },
    createEncounter(seed, ruleset, content) {
      return createEncounter(seed, ruleset, content);
    },
  },
};
