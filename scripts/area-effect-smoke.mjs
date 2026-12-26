// 区域效果云（area_effect）冒烟：
//   npm run smoke:areas
// 覆盖示例法术创建云、时限/过期、进入离开、造风推移/吹散、火云条件与物件伤害、视野光照与确定性。
import { createBattleEngine } from '../engine/core/loop/engine.ts';
import { resolveProbe } from '../engine/core/probes/bus.ts';
import { loadBuiltinContent } from '../engine/content/pack-content.ts';
import { createDnd2024Ruleset } from '../engine/rulesets/dnd2024/index.ts';
import {
  createAreaEffect,
  moveAreaEffect,
  pushUnit,
  tickAreaDurations,
} from '../engine/rulesets/dnd2024/areas/mutations.ts';
import {
  effectiveLightingAt,
  areaBlocksSightSegment,
} from '../engine/rulesets/dnd2024/areas/vision.ts';
import { derivedSheetFor } from '../engine/rulesets/dnd2024/derive/index.ts';
import { dnd2024Probes } from '../engine/rulesets/dnd2024/probes/index.ts';
import { computePartyVisibility } from '../engine/rulesets/dnd2024/visibility/sight.ts';
import { projectFogEvents } from '../engine/rulesets/dnd2024/visibility/project.ts';
import { createEncounterStartFromCampaign } from '../engine/scenarios/campaign-encounter.ts';
import { hashState } from '../shared/hash.ts';
import { GameStateSchema } from '../shared/state.ts';

function assert(condition, message) {
  if (!condition) {
    throw new Error(`AREA EFFECT SMOKE FAILED: ${message}`);
  }
}

const content = loadBuiltinContent({ probes: dnd2024Probes });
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
  { effects: content.effects },
);

function freshCampaign(id, seed = 20261212) {
  return createEncounterStartFromCampaign(seed, '2024', content, id).state;
}

function activate(state, unitId) {
  return {
    ...state,
    order: [unitId, ...state.order.filter((id) => id !== unitId)],
    activeIndex: 0,
    phase: 'turn',
    pending: [],
    units: state.units.map((unit) =>
      unit.id === unitId && 'economy' in unit
        ? {
            ...unit,
            economy: {
              action: true,
              bonusAction: true,
              reaction: true,
              movementFt: unit.speed.walk,
              spellSlotUsed: false,
            },
          }
        : unit,
    ),
  };
}

function patchUnits(state, patches) {
  return {
    ...state,
    units: state.units.map((unit) => (patches[unit.id] ? patches[unit.id](unit) : unit)),
  };
}

function patchHasArea(state, x, y, z) {
  return (state.map.areas ?? []).some((area) =>
    area.cells.some((cell) => cell.x === x && cell.y === y && (cell.z ?? 1) === z),
  );
}

function resetCaster(state, unitId) {
  return {
    ...state,
    units: state.units.map((unit) =>
      unit.id === unitId && unit.tier === 'character'
        ? {
            ...unit,
            economy: {
              action: true,
              bonusAction: true,
              reaction: true,
              movementFt: unit.speed.walk,
              spellSlotUsed: false,
            },
            spellcasting: unit.spellcasting
              ? {
                  ...unit.spellcasting,
                  slots: unit.spellcasting.slots.map((pool) => ({
                    ...pool,
                    levels: pool.levels.map((entry) => ({ ...entry, used: 0 })),
                  })),
                }
              : unit.spellcasting,
          }
        : unit,
    ),
  };
}

// 1) 示例内容与定义
{
  assert(
    content.areaEffects.ids().join(',') ===
      'dnd_5e.area_effect.burning_ground,dnd_5e.area_effect.darkness,dnd_5e.area_effect.gust_of_wind',
    'three sample area effects loaded',
  );
  for (const id of ['darkness', 'gust_of_wind', 'ignite_floor']) {
    assert(content.spells.get(`dnd_5e.spell.${id}`), `sample spell ${id} loaded`);
  }
  const darkness = content.areaEffects.get('dnd_5e.area_effect.darkness');
  assert(darkness?.vision?.lighting === 'dark' && darkness.vision.blocksSight === true, 'darkness has dark lighting and blocksSight');
  const gust = content.areaEffects.get('dnd_5e.area_effect.gust_of_wind');
  assert(gust?.rules.length === 3 && gust.tags.includes('wind'), 'gust has push/disperse rules and wind tag');
}

// 2) 黑暗云：施法、时限、光照、视线与迷雾投影
{
  let state = activate(freshCampaign('dnd_5e.campaign.goblin_warren'), 'pc.mage');
  state = patchUnits(state, {
    'pc.mage': (unit) => ({ ...unit, position: { x: 3, y: 3, z: 1 } }),
  });
  const map = content.maps.get(state.map.id);
  const cast = engine.applyCommand(state, {
    kind: 'CastSpell',
    unitId: 'pc.mage',
    spellId: 'dnd_5e.spell.darkness',
    slotLevel: 2,
    slotPoolId: 'class.wizard',
    sourceId: 'wizard',
    areaAim: { origin: { x: 3, y: 3, z: 1 } },
  });
  assert(cast.accepted, `darkness cast accepted: ${cast.reason}`);
  assert(cast.events[0]?.kind === 'SpellCast', 'SpellCast event first');
  assert(cast.events.some((event) => event.kind === 'AreaEffectCreated' && event.areaId === 'dnd_5e.area_effect.darkness'), 'AreaEffectCreated emitted');
  const cloud = cast.state.map.areas[0];
  assert(cloud && cloud.areaId === 'dnd_5e.area_effect.darkness' && cloud.sourceId === 'pc.mage', 'darkness cloud persisted with source');
  assert(cloud.duration.kind === 'rounds' && cloud.duration.remaining === 100, '10 minute duration converts to 100 rounds');
  assert(cloud.cells.some((cell) => cell.x === 3 && cell.y === 3 && cell.z === 1), 'cloud covers cast origin cell');
  assert(cloud.cells.every((cell) => Math.max(Math.abs(cell.x - 3), Math.abs(cell.y - 3)) <= 4), 'cloud cells bounded by radius');
  assert(cloud.tags.includes('darkness') && cloud.tags.includes('obscurement'), 'cloud snapshots definition tags');
  const mage = cast.state.units.find((unit) => unit.id === 'pc.mage');
  assert(mage.economy.action === false && mage.economy.spellSlotUsed === true, 'darkness consumes action and slot');

  const layer = map.layers.find((entry) => entry.z === 1);
  assert(effectiveLightingAt(cast.state, map, layer, 3, 3, content.areaEffects) === 'dark', 'cloud cells use dark lighting');
  const outside = { x: 10, y: 10 };
  assert(effectiveLightingAt(cast.state, map, layer, outside.x, outside.y, content.areaEffects) === 'bright', 'outside cells keep base lighting');
  assert(
    areaBlocksSightSegment(
      cast.state,
      map,
      content.areaEffects,
      { x: 1, y: 3, altFt: 5 },
      { x: 8, y: 3, altFt: 5 },
    ),
    'sight segment crossing darkness is blocked',
  );
  const beforeView = computePartyVisibility(
    { ...cast.state, map: { ...cast.state.map, areas: [] } },
    map,
    content.conditions,
    content.areaEffects,
  );
  const afterView = computePartyVisibility(cast.state, map, content.conditions, content.areaEffects);
  assert(afterView.cells.length < beforeView.cells.length, 'darkness blocks sight rays and reduces fog coverage');
  const fog = engine.ruleset.fogView?.(cast.state);
  assert(fog && fog.areas.length === 1 && fog.areas[0].areaId === 'dnd_5e.area_effect.darkness', 'FogView exposes visible cloud parts');
  assert(fog.areas[0].cells.some((cell) => cell.x === 3 && cell.y === 3 && cell.z === 1), 'FogView cloud includes visible own cell');

  // 视觉投影事件裁剪：未观察区域 cell 被移除
  const event = cast.events.find((entry) => entry.kind === 'AreaEffectCreated');
  let unseen = null;
  for (let y = 0; y < map.height && !unseen; y += 1) {
    for (let x = 0; x < map.width && !unseen; x += 1) {
      const observed = cast.state.fog.visibleCells.some((cell) => cell.x === x && cell.y === y && cell.z === 1 && cell.coverage > 0);
      if (!observed) {
        unseen = { x, y, z: 1 };
      }
    }
  }
  if (event && unseen) {
    const projected = projectFogEvents(cast.state, cast.state, [
      { ...event, cells: [{ x: 3, y: 3, z: 1 }, unseen] },
    ]);
    assert(projected.length === 1 && projected[0].kind === 'AreaEffectCreated', 'observed cloud event retained');
    assert(!projected[0].cells.some((cell) => cell.x === unseen.x && cell.y === unseen.y), 'unobserved cloud cells trimmed from fog event');
  }
}

// 3) 造风：推动、回合开始触发、受阻停止、吹散火焰云
{
  let state = activate(freshCampaign('dnd_5e.campaign.tower_ambush'), 'pc.milk_d');
  state = patchUnits(state, {
    'pc.milk_d': (unit) => ({ ...unit, position: { x: 3, y: 8, z: 1 } }),
    'npc.goblin_minion_1': (unit) => ({ ...unit, position: { x: 5, y: 8, z: 1 } }),
    'npc.goblin_warrior_1': (unit) => ({ ...unit, position: { x: 12, y: 14, z: 1 } }),
    'npc.goblin_warrior_2': (unit) => ({ ...unit, position: { x: 13, y: 14, z: 1 } }),
    'pc.tairitsu': (unit) => ({ ...unit, position: { x: 14, y: 14, z: 1 } }),
  });
  state = {
    ...state,
    order: ['pc.milk_d', 'npc.goblin_minion_1', ...state.order.filter((id) => id !== 'pc.milk_d' && id !== 'npc.goblin_minion_1')],
    activeIndex: 0,
  };
  const minionBefore = state.units.find((unit) => unit.id === 'npc.goblin_minion_1');
  const cast = engine.applyCommand(state, {
    kind: 'CastSpell',
    unitId: 'pc.milk_d',
    spellId: 'dnd_5e.spell.gust_of_wind',
    slotLevel: 2,
    slotPoolId: 'class.sorcerer',
    sourceId: 'sorcerer',
    areaAim: { axisDeg: 90 },
  });
  assert(cast.accepted, `gust cast accepted: ${cast.reason}`);
  const cloud = cast.state.map.areas[0];
  assert(cloud && cloud.areaId === 'dnd_5e.area_effect.gust_of_wind', 'gust cloud persisted');
  assert(cloud.duration.kind === 'rounds' && cloud.duration.remaining === 10, '1 minute gust duration converts to 10 rounds');
  assert(cloud.cells.some((cell) => cell.x === 5 && cell.y === 8 && cell.z === 1), 'gust line covers minion cell');
  assert(cast.events.some((event) => event.kind === 'AreaEntered' && event.unitId === 'npc.goblin_minion_1' && event.initial === true), 'initial AreaEntered emitted');
  const movedEvents = cast.events.filter(
    (event) => event.kind === 'Moved' && event.unitId === 'npc.goblin_minion_1',
  );
  assert(movedEvents.length === 1 && movedEvents[0].forced === true, 'initial gust pushes minion once and marks forced');
  const pushed = cast.state.units.find((unit) => unit.id === 'npc.goblin_minion_1');
  assert(pushed.position.x === 8 && pushed.position.y === 8 && pushed.position.z === 1, 'minion pushed 15 feet east (3 cells)');
  assert(pushed.economy.movementFt === minionBefore.economy.movementFt, 'forced movement does not spend movement');
  assert(cast.state.pending.length === 0, 'forced movement creates no opportunity prompt');
  assert(cast.state.map.areas.length === 1, 'forced re-entry does not duplicate clouds');

  // TurnStarted: next actor is minion and still in line -> pushed again
  const ended = engine.applyCommand(cast.state, { kind: 'EndTurn', unitId: 'pc.milk_d' });
  assert(ended.accepted, `EndTurn accepted: ${ended.reason}`);
  assert(ended.events.some((event) => event.kind === 'TurnStarted' && event.unitId === 'npc.goblin_minion_1'), 'minion turn starts');
  const turnPush = ended.events.filter(
    (event) => event.kind === 'Moved' && event.unitId === 'npc.goblin_minion_1' && event.forced === true,
  );
  assert(turnPush.length === 1, 'gust pushes at start of turn');
  const pushedAgain = ended.state.units.find((unit) => unit.id === 'npc.goblin_minion_1');
  assert(pushedAgain.position.x === 11 && pushedAgain.position.y === 8, 'turn-start push moves minion another 15 feet');

  // 受阻停止：塔楼 (14,8) 是塔墙格，从 (12,8) 向右推 15 尺停在 (13,8)
  const tower = content.maps.get('dnd_5e.map.two_story_tower');
  const blockerState = patchUnits(freshCampaign('dnd_5e.campaign.tower_ambush'), {
    'npc.goblin_minion_1': (unit) => ({ ...unit, position: { x: 12, y: 8, z: 1 } }),
    'npc.goblin_warrior_1': (unit) => ({ ...unit, position: { x: 2, y: 14, z: 1 } }),
    'npc.goblin_warrior_2': (unit) => ({ ...unit, position: { x: 3, y: 14, z: 1 } }),
    'pc.milk_d': (unit) => ({ ...unit, position: { x: 1, y: 14, z: 1 } }),
    'pc.tairitsu': (unit) => ({ ...unit, position: { x: 4, y: 14, z: 1 } }),
  });
  const blocked = pushUnit(blockerState, tower, {
    targetId: 'npc.goblin_minion_1',
    origin: { x: 11, y: 8, z: 1 },
    distanceFt: 15,
  });
  assert(blocked.ok && blocked.events.length === 1 && blocked.events[0].kind === 'Moved' && blocked.events[0].forced === true, 'blocked push emits forced Moved');
  const stopped = blocked.state.units.find((unit) => unit.id === 'npc.goblin_minion_1');
  assert(stopped.position.x === 13 && stopped.position.y === 8, 'push stops before wall cell');

  // 云间重叠：造风云吹散火焰云
  let disperseState = activate(freshCampaign('dnd_5e.campaign.tower_ambush'), 'pc.milk_d');
  disperseState = patchUnits(disperseState, {
    'pc.milk_d': (unit) => ({ ...unit, position: { x: 3, y: 8, z: 1 } }),
    'npc.goblin_minion_1': (unit) => ({ ...unit, position: { x: 2, y: 14, z: 1 } }),
    'npc.goblin_minion_2': (unit) => ({ ...unit, position: { x: 1, y: 14, z: 1 } }),
    'npc.goblin_warrior_1': (unit) => ({ ...unit, position: { x: 4, y: 14, z: 1 } }),
    'npc.goblin_warrior_2': (unit) => ({ ...unit, position: { x: 5, y: 14, z: 1 } }),
    'pc.tairitsu': (unit) => ({ ...unit, position: { x: 6, y: 14, z: 1 } }),
  });
  const fire = createAreaEffect(disperseState, content.areaEffects, tower, {
    areaId: 'dnd_5e.area_effect.burning_ground',
    origin: { x: 5, y: 8, z: 1 },
    cells: [{ x: 5, y: 8, z: 1 }, { x: 6, y: 8, z: 1 }],
    sourceId: null,
    duration: { kind: 'rounds', remaining: 10 },
  });
  assert(fire.ok, 'fire cloud created for overlap test');
  const gustCast = engine.applyCommand(fire.state, {
    kind: 'CastSpell',
    unitId: 'pc.milk_d',
    spellId: 'dnd_5e.spell.gust_of_wind',
    slotLevel: 2,
    slotPoolId: 'class.sorcerer',
    sourceId: 'sorcerer',
    areaAim: { axisDeg: 90 },
  });
  assert(gustCast.accepted, `overlap gust accepted: ${gustCast.reason}`);
  assert(gustCast.events.some((event) => event.kind === 'AreaOverlapped'), 'AreaOverlapped event emitted');
  assert(
    gustCast.events.some(
      (event) => event.kind === 'AreaEffectRemoved' &&
        event.areaId === 'dnd_5e.area_effect.burning_ground' &&
        event.reason === 'dispersed',
    ),
    'gust disperses overlapping flame cloud',
  );
  assert(gustCast.state.map.areas.length === 1 && gustCast.state.map.areas[0].areaId === 'dnd_5e.area_effect.gust_of_wind', 'only gust cloud remains after dispersal');
}

// 4) 点燃地板：燃烧条件、木质物件伤害/摧毁、云移动与到期
{
  let state = activate(freshCampaign('dnd_5e.campaign.goblin_warren'), 'pc.mage');
  state = patchUnits(state, {
    'pc.mage': (unit) => ({ ...unit, position: { x: 2, y: 4, z: 1 } }),
    'npc.goblin': (unit) => ({ ...unit, position: { x: 4, y: 5, z: 1 } }),
  });
  state = {
    ...state,
    map: {
      ...state.map,
      objects: state.map.objects.map((object) =>
        object.id === 'obj.chest1' ? { ...object, hp: 1 } : object,
      ),
    },
  };
  const cast = engine.applyCommand(state, {
    kind: 'CastSpell',
    unitId: 'pc.mage',
    spellId: 'dnd_5e.spell.ignite_floor',
    slotLevel: 1,
    slotPoolId: 'class.wizard',
    sourceId: 'wizard',
    areaAim: { origin: { x: 4, y: 4, z: 1 } },
  });
  assert(cast.accepted, `ignite floor accepted: ${cast.reason}`);
  const cloud = cast.state.map.areas[0];
  assert(cloud && cloud.areaId === 'dnd_5e.area_effect.burning_ground', 'burning ground cloud persisted');
  assert(cloud.duration.kind === 'rounds' && cloud.duration.remaining === 10, 'ignite floor 1 minute cloud duration');
  assert(cloud.tags.includes('fire') && cloud.tags.includes('flame'), 'fire tags snapshotted');
  assert(cloud.cells.some((cell) => cell.x === 4 && cell.y === 4), 'cloud reaches chest cell');
  assert(cast.events.some((event) => event.kind === 'ObjectDamaged' && event.objectId === 'obj.chest1' && event.amount >= 1), 'wooden chest takes fire damage');
  assert(cast.events.some((event) => event.kind === 'ObjectDestroyed' && event.objectId === 'obj.chest1'), 'wooden chest destroyed at 0 HP');
  const chest = cast.state.map.objects.find((object) => object.id === 'obj.chest1');
  assert(chest && chest.hp === 0 && chest.status === 'destroyed', 'object state updated to destroyed');

  const goblin = cast.state.units.find((unit) => unit.id === 'npc.goblin');
  assert(goblin.conditions.some((condition) => condition.conditionId === 'dnd_5e.condition.burning' && condition.level === 1), 'creature in fire cloud catches Burning');
  assert(cast.events.some((event) => event.kind === 'ConditionApplied' && event.unitId === 'npc.goblin' && event.conditionId === 'dnd_5e.condition.burning'), 'ConditionApplied event for creature');
  const sheet = derivedSheetFor(goblin, {
    conditions: content.conditions,
    items: content.items,
    effects: content.effects,
    characters: content.characters,
  });
  assert(sheet.conditions.some((condition) => condition.conditionId === 'dnd_5e.condition.burning'), 'derived sheet shows Burning condition');

  const unitProbe = resolveProbe(dnd2024Probes, cast.state, 'engine.probe.unitInAreaEffect', {
    unit: 'npc.goblin',
    areaInstanceId: cloud.id,
  });
  assert(unitProbe.ok && unitProbe.value === true, 'unitInAreaEffect probe true for creature in cloud');
  const tagProbe = resolveProbe(dnd2024Probes, cast.state, 'engine.probe.areaEffectTag', {
    areaInstanceId: cloud.id,
    tag: 'fire',
  });
  assert(tagProbe.ok && tagProbe.value === true, 'areaEffectTag probe resolves cloud tags');
  const objectProbe = resolveProbe(dnd2024Probes, cast.state, 'engine.probe.objectInAreaEffect', {
    objectId: 'obj.chest1',
    areaInstanceId: cloud.id,
  });
  assert(objectProbe.ok && objectProbe.value === false, 'destroyed object no longer counted as active occupant');

  // 移动云：cells 差异产生离开事件
  const moved = moveAreaEffect(
    cast.state,
    content.areaEffects,
    content.maps.get(cast.state.map.id),
    {
      targetId: cloud.id,
      origin: { x: 9, y: 9, z: 1 },
      cells: [{ x: 9, y: 9, z: 1 }, { x: 9, y: 10, z: 1 }],
    },
  );
  assert(moved.ok && moved.state.map.areas[0].cells.every((cell) => cell.x === 9), 'moveAreaEffect updates cells');
  assert(moved.events.some((event) => event.kind === 'AreaEffectMoved' && event.instanceId === cloud.id), 'AreaEffectMoved event emitted');
  assert(moved.events.some((event) => event.kind === 'AreaLeft' && event.unitId === 'npc.goblin'), 'moving cloud emits AreaLeft for former occupant');

  // 时限到期
  const expiring = { ...cast.state, map: { ...cast.state.map, areas: [{ ...cloud, duration: { kind: 'rounds', remaining: 1 } }] } };
  const ticked = tickAreaDurations(expiring, content.areaEffects, { kind: 'round' });
  assert(ticked.events.length === 1 && ticked.events[0].kind === 'AreaEffectRemoved' && ticked.events[0].reason === 'expired', 'round boundary expires cloud');
  assert(ticked.state.map.areas.length === 0, 'expired cloud removed from map state');
}

// 5) 状态 schema 与确定性
{
  const run = () => {
    let state = activate(freshCampaign('dnd_5e.campaign.goblin_warren'), 'pc.mage');
    state = patchUnits(state, {
      'pc.mage': (unit) => ({ ...unit, position: { x: 2, y: 4, z: 1 } }),
      'npc.goblin': (unit) => ({ ...unit, position: { x: 4, y: 5, z: 1 } }),
    });
    const cast = engine.applyCommand(state, {
      kind: 'CastSpell',
      unitId: 'pc.mage',
      spellId: 'dnd_5e.spell.ignite_floor',
      slotLevel: 1,
      slotPoolId: 'class.wizard',
      sourceId: 'wizard',
      areaAim: { origin: { x: 4, y: 4, z: 1 } },
    });
    assert(cast.accepted, 'determinism ignite cast accepted');
    return { state: cast.state, events: JSON.stringify(cast.events), hash: hashState(cast.state) };
  };
  const first = run();
  const second = run();
  assert(first.hash === second.hash && first.events === second.events, 'area spell run deterministic');
  GameStateSchema.parse(first.state);
  void patchHasArea;
  void resetCaster;
}

console.log('AREA EFFECT SMOKE OK');
