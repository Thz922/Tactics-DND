import type { Control, GameEvent, GameState, Ruleset, UnitState } from '../../shared/state.ts';
import { emptyFogMemory } from '../../shared/fog.ts';
import { isCreature } from '../../shared/state.ts';
import { createBattleEngine } from '../core/loop/engine.ts';
import {
  instantiateObject,
  layerOf,
} from '../core/map/contract.ts';
import { resolveCampaignSpawn } from '../core/campaigns/spawn.ts';
import type { PackContent } from '../content/pack-content.ts';
import {
  instantiateCharacter,
  instantiateUnit,
} from '../rulesets/dnd2024/actors.ts';
import { attachEffect } from '../rulesets/dnd2024/effects/attach.ts';
import { createDnd2024Ruleset } from '../rulesets/dnd2024/index.ts';

export interface StartedEncounter {
  state: GameState;
  events: GameEvent[];
  campaignId: string;
}

/** 从 campaign 内容创建初始 GameState 并执行遭遇启动，返回初始事件供回放记录。 */
export function createEncounterStartFromCampaign(
  seed: number,
  ruleset: Ruleset,
  content: PackContent,
  campaignId: string,
): StartedEncounter {
  if (ruleset !== '2024') {
    throw new Error(`RULESET_NOT_IMPLEMENTED: ${ruleset}`);
  }
  const campaign = content.campaigns.get(campaignId);
  if (!campaign) {
    throw new Error(`CAMPAIGN_NOT_FOUND:${campaignId}`);
  }
  if (campaign.ruleset !== undefined && campaign.ruleset !== ruleset) {
    throw new Error(`CAMPAIGN_RULESET_MISMATCH:${campaign.id}`);
  }
  const map = content.maps.get(campaign.map.mapId);
  if (!map) {
    throw new Error(`MAP_NOT_FOUND:${campaign.map.mapId}`);
  }
  const layer = layerOf(map, campaign.map.layerZ);
  if (!layer) {
    throw new Error(`MAP_LAYER_NOT_FOUND:${campaign.map.mapId}@${campaign.map.layerZ}`);
  }

  const units: UnitState[] = [];
  campaign.players.forEach((actor, index) => {
    const character = content.characters.get(actor.characterId);
    if (!character) {
      throw new Error(`CHARACTER_NOT_FOUND:${actor.characterId}`);
    }
    const spawn = resolveCampaignSpawn(actor.spawn, map, layer);
    if (!spawn.ok) {
      throw new Error(`INVALID_SPAWN:${actor.id}:${spawn.reason}`);
    }
    const control: Control = {
      seatId: `seat-${index + 1}`,
      controller: 'player',
    };
    units.push(
      instantiateCharacter(
        character,
        {
          id: actor.id,
          faction: actor.faction ?? 'party',
          control,
          position: { x: spawn.x, y: spawn.y, z: spawn.z },
        },
        content,
      ),
    );
  });
  campaign.enemies.forEach((actor) => {
    const unit = content.units.get(actor.unitId);
    if (!unit) {
      throw new Error(`UNIT_NOT_FOUND:${actor.unitId}`);
    }
    const spawn = resolveCampaignSpawn(actor.spawn, map, layer);
    if (!spawn.ok) {
      throw new Error(`INVALID_SPAWN:${actor.id}:${spawn.reason}`);
    }
    const control: Control = { seatId: null, controller: 'ai' };
    units.push(
      instantiateUnit(
        unit,
        {
          id: actor.id,
          faction: actor.faction ?? 'enemy',
          control,
          position: { x: spawn.x, y: spawn.y, z: spawn.z },
        },
        content,
      ),
    );
  });
  const objects = map.layers
    .flatMap((entry) => entry.placements)
    .map(instantiateObject)
    .sort((a, b) => a.id.localeCompare(b.id));

  let base: GameState = {
    schemaVersion: 12,
    ruleset,
    seed,
    rng: { seed, counter: 0 },
    effectSeq: 0,
    conditionSeq: 0,
    areaSeq: 0,
    phase: 'initiative',
    outcome: null,
    round: 1,
    order: [],
    activeIndex: 0,
    promptSeq: 0,
    probeSeq: 0,
    probes: [],
    map: {
      id: map.definition.id,
      version: map.definition.version,
      objects,
      areas: [],
    },
    units,
    pending: [],
    fog: emptyFogMemory(),
  };
  for (const unit of base.units) {
    if (!isCreature(unit)) {
      continue;
    }
    for (const equipped of unit.equipment) {
      const item = content.items.get(equipped.itemId);
      for (const entry of item?.effects ?? []) {
        if (!('effectId' in entry)) {
          continue;
        }
        const attached = attachEffect(
          base,
          content.effects,
          entry.effectId,
          unit.id,
          item?.id ?? null,
        );
        if (!attached.ok) {
          throw new Error(`ITEM_EFFECT_ATTACH_FAILED:${unit.id}:${attached.reason}`);
        }
        base = attached.state;
      }
    }
  }

  const engine = createBattleEngine(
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
  const started = engine.start(base);
  return { state: started.state, events: started.events, campaignId: campaign.id };
}

/** 兼容入口：只返回启动后的 GameState。 */
export function createEncounterFromCampaign(
  seed: number,
  ruleset: Ruleset,
  content: PackContent,
  campaignId: string,
): GameState {
  return createEncounterStartFromCampaign(seed, ruleset, content, campaignId).state;
}
