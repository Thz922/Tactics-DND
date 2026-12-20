import type {
  Command,
  CreatureState,
  GameEvent,
  GameState,
  LegalActions,
  Prompt,
} from '../../../shared/state.ts';
import { isCreature } from '../../../shared/state.ts';
import type {
  LifecycleEvent,
  Ruleset,
} from '../../core/loop/contract.ts';
import { advanceTurn } from '../../core/loop/lifecycle.ts';
import type { EffectRegistry } from '../../core/effects/contract.ts';
import type { CharacterRegistry, ItemRegistry } from '../../core/actors/contract.ts';
import type { MapRegistry } from '../../core/map/contract.ts';
import type { SpellRegistry } from '../../core/spells/contract.ts';
import { applyAttack } from './commands/attack.ts';
import { applyCastSpell } from './commands/cast-spell.ts';
import { applyAttachedEffects } from './effects/apply.ts';
import { applyMove } from './commands/move.ts';
import { derivedSheets } from './derive/index.ts';
import { rollInitiative as rollD20Initiative } from './initiative.ts';
import { legalActions } from './legal.ts';
import { dnd2024Probes } from './probes/index.ts';
import { respondToOpportunity } from './reactions/opportunity.ts';
import { activeUnit, isEligible, onTurnEnd, onTurnStart } from './turn.ts';

export type Dnd2024Ruleset = Ruleset<
  GameState,
  Command,
  GameEvent,
  LegalActions,
  Prompt,
  Record<string, unknown>
>;

/** 2024 规则：按玩家/非玩家存活方判定遭遇结果。 */
function checkOutcome(state: GameState): 'victory' | 'defeat' | null {
  const creatures = state.units.filter(
    (unit): unit is CreatureState => isCreature(unit) && unit.status === 'active',
  );
  if (creatures.length === 0) {
    return 'defeat';
  }
  const factions = new Set(creatures.map((unit) => unit.faction));
  if (factions.size > 1) {
    return null;
  }
  return creatures.some((unit) => unit.control.controller === 'player') ? 'victory' : 'defeat';
}

function toLifecycleEvent(event: LifecycleEvent): GameEvent {
  return event as GameEvent;
}

export interface Dnd2024Options {
  /** 只读编译地图注册表；组合根在启动时加载并注入。 */
  maps: MapRegistry;
  /** 只读法术注册表；施法命令与 legal 投影使用。 */
  spells?: SpellRegistry;
  /** 只读 Effect 注册表；法术 clause 的 effectId 引用使用。 */
  effects?: EffectRegistry;
  /** 只读物品注册表；DerivedSheet 的装备/武器/效果展示投影使用。 */
  items?: ItemRegistry;
  /** 只读角色定义注册表；DerivedSheet 的初始背包只读投影使用。 */
  characters?: CharacterRegistry;
}

/** 构造绑定到具体地图注册表的 2024 规则集；规则代码不读文件。 */
export function createDnd2024Ruleset(options: Dnd2024Options): Dnd2024Ruleset {
  const { maps, spells, effects, items, characters } = options;
  const ruleset: Dnd2024Ruleset = {
    id: '2024',

    rollInitiative(state) {
      const creatures = state.units.filter(isCreature);
      const result = rollD20Initiative(creatures, state.rng);
      return {
        state: { ...state, rng: result.rng },
        order: result.order,
        events: [{ kind: 'InitiativeRolled', rolls: result.rolls }],
      };
    },

    isEligible,

    onTurnStart(state, unitId) {
      return onTurnStart(state, unitId);
    },

    onTurnEnd(state) {
      return onTurnEnd(state);
    },

    checkOutcome,

    handleCommand(state, command) {
      switch (command.kind) {
        case 'Move':
          return applyMove(state, command, maps);
        case 'Attack':
          return applyAttack(state, command, maps);
        case 'CastSpell':
          return applyCastSpell(state, command, { maps, spells, effects });
        case 'EndTurn': {
          const actor = activeUnit(state);
          if (!actor || actor.status !== 'active' || actor.id !== command.unitId) {
            return { accepted: false, reason: 'NOT_ACTIVE' };
          }
          const advanced = advanceTurn(ruleset, state);
          if (!advanced.accepted) {
            return { accepted: false, reason: advanced.reason };
          }
          return { accepted: true, state: advanced.state, events: advanced.events };
        }
        default: {
          const unknown = command as { kind: string };
          return { accepted: false, reason: `UNKNOWN_COMMAND:${unknown.kind}` };
        }
      }
    },

    respond(state, frame, response) {
      return respondToOpportunity(state, frame, response.optionId);
    },

    legal(state) {
      return legalActions(state, maps, spells, { items, effects });
    },

    sheets(state) {
      return derivedSheets(state, { items, effects, characters });
    },

    lifecycleEvent: toLifecycleEvent,

    probes: dnd2024Probes,

    onEvent(state, event, _depth, runtime) {
      if (!runtime?.effects) {
        return { state, events: [] };
      }
      return applyAttachedEffects(state, event, runtime.effects);
    },

    probeSkippedEvent(info) {
      return {
        kind: 'ProbeSkipped',
        probeId: info.probeId,
        definitionId: info.definitionId,
        reason: info.reason,
      };
    },
  };
  return ruleset;
}
