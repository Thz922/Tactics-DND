import { createBattleEngine } from '../../core/loop/engine.ts';
import type { MapRegistry } from '../../core/map/contract.ts';
import { createDnd2024Ruleset } from './index.ts';

/** 绑定地图注册表的 2024 引擎工厂；组合根应显式注入加载好的地图。 */
export function createDnd2024Engine(maps: MapRegistry) {
  return createBattleEngine(createDnd2024Ruleset({ maps }));
}
