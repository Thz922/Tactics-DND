// 新战役 Muster Field Betrayal 端到端冒烟（无测试框架）：
//   npm run smoke:muster
// 验证 10ft 格距离/射程、墙数据、4 玩家/10 敌人开局、新法术与骑兵冲锋特性。
import { createBattleEngine } from '../engine/core/loop/engine.ts';
import { layerOf } from '../engine/core/map/contract.ts';
import { buildEngineCatalog } from '../engine/content/catalog.ts';
import { loadBuiltinContent } from '../engine/content/pack-content.ts';
import { createDnd2024Ruleset } from '../engine/rulesets/dnd2024/index.ts';
import { dnd2024Probes } from '../engine/rulesets/dnd2024/probes/index.ts';
import {
  propagationRangeFailure,
  spellRangeCells,
} from '../engine/rulesets/dnd2024/propagation.ts';
import { collectOpportunityReactors } from '../engine/rulesets/dnd2024/reactions/opportunity.ts';
import { resolveSpellTargeting } from '../engine/rulesets/dnd2024/spells/targeting.ts';
import { createEncounterFromCampaign } from '../engine/scenarios/campaign-encounter.ts';
import {
  findPath,
  mapTileFt,
  rangeCellsForFt,
  withinRangeFt,
} from '../engine/rulesets/dnd2024/grid.ts';
import { hashState } from '../shared/hash.ts';

function assert(condition, message) {
  if (!condition) {
    throw new Error(`MUSTER FIELD SMOKE FAILED: ${message}`);
  }
}

const CAMPAIGN_ID = 'dnd_5e.campaign.muster_field_betrayal';
const MAP_ID = 'dnd_5e.map.muster_field';
const content = loadBuiltinContent({ probes: dnd2024Probes });
const engine = createBattleEngine(
  createDnd2024Ruleset({
    maps: content.maps,
    spells: content.spells,
    effects: content.effects,
    items: content.items,
    characters: content.characters,
  }),
  { effects: content.effects },
);

function fresh(seed = 20261212) {
  return createEncounterFromCampaign(seed, '2024', content, CAMPAIGN_ID);
}

function patchUnits(state, patches) {
  return {
    ...state,
    units: state.units.map((unit) => {
      const patch = patches[unit.id];
      return patch ? patch(unit) : unit;
    }),
  };
}

function activate(state, unitId) {
  const order = [unitId, ...state.order.filter((id) => id !== unitId)];
  return {
    ...state,
    order,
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

function locate(state, unitId) {
  return state.units.find((unit) => unit.id === unitId);
}

// 1) 目录、地图与开局内容
{
  const catalog = buildEngineCatalog(content);
  const summary = catalog.campaigns.find((entry) => entry.id === CAMPAIGN_ID);
  assert(summary, 'new campaign appears in catalog');
  assert(
    summary.playerCount === 4 &&
      summary.enemyCount === 10 &&
      summary.map.width === 24 &&
      summary.map.height === 24 &&
      summary.map.tileFt === 10,
    'catalog projects 4 players / 10 enemies / 24x24 10ft map',
  );

  const map = content.maps.get(MAP_ID);
  assert(map && map.width === 24 && map.height === 24 && map.tileFt === 10, 'map compiled at 24x24 10ft');
  const layer = layerOf(map, 1);
  assert(layer, 'layer z=1 exists');
  const grass = map.groundTiles.find((tile) => tile.id === 'grass');
  const path = map.groundTiles.find((tile) => tile.id === 'path');
  const tallGrass = map.groundTiles.find((tile) => tile.id === 'tall_grass');
  assert(grass?.costFt === 10 && grass.walkable, 'grass costs 10ft');
  assert(path?.costFt === 10 && path.walkable, 'path costs 10ft');
  assert(tallGrass?.costFt === 20 && tallGrass.tags?.includes('difficult'), 'tall grass is difficult terrain (20ft)');
  const wallDef = map.wallTiles.find((tile) => tile.id === 'stone_wall_low');
  assert(
    wallDef && wallDef.heightFt === 5 && wallDef.blocksMovement && wallDef.blocksSight,
    'low stone wall is 5ft and blocks movement + sight',
  );
  const wallIndex = map.wallTiles.indexOf(wallDef);
  const noneIndex = map.wallTiles.findIndex((tile) => tile.id === 'none');
  const groundIndexAt = (x, y) => map.groundTiles[layer.ground[y * map.width + x]]?.id;
  assert(groundIndexAt(4, 0) === 'path' && groundIndexAt(7, 3) === 'tall_grass', 'ground overlays applied');
  assert(groundIndexAt(11, 11) === 'grass', 'party center is grass');
  // 水平墙平面：width × (height+1)，索引 y*width+x
  assert(layer.horizontalWalls[8 * map.width + 10] === wallIndex, 'interior horizontal wall exists at y=8 x=10');
  assert(layer.horizontalWalls[8 * map.width + 13] === wallIndex, 'interior horizontal wall spans to x=13');
  assert(layer.horizontalWalls[8 * map.width + 9] === noneIndex, 'wall has open gap west of x=10');
  assert(layer.horizontalWalls[0 * map.width + 0] === wallIndex, 'boundary top wall exists');
  // 垂直墙平面：(width+1) × height，索引 y*(width+1)+x
  assert(layer.verticalWalls[10 * (map.width + 1) + 15] === wallIndex, 'interior vertical wall exists at x=15 y=10');
  assert(layer.verticalWalls[14 * (map.width + 1) + 5] === wallIndex, 'interior vertical wall exists at x=5 y=14');
  assert(layer.verticalWalls[14 * (map.width + 1) + 4] === noneIndex, 'wall has open gap west of x=5');
  assert(layer.verticalWalls[0 * (map.width + 1) + 0] === wallIndex, 'boundary left wall exists');

  const state = fresh();
  assert(state.phase === 'turn', 'encounter started');
  const players = state.units.filter((unit) => unit.faction === 'party');
  const enemies = state.units.filter((unit) => unit.faction === 'enemy');
  assert(players.length === 4 && enemies.length === 10, '4 players and 10 enemies spawned');
  assert(state.map.id === MAP_ID, 'state points at new map');

  const expectedPlayers = {
    'pc.tairitsu': ['Tairitsu', 11, 11, 'dnd_5e.item.training_greatsword', 20],
    'pc.kokoro': ['Kokoro', 12, 11, 'dnd_5e.item.model_staff', 15],
    'pc.james_n': ['James.N', 11, 12, 'dnd_5e.item.training_maul', 25],
    'pc.milk_d': ['Milk.D', 12, 12, 'dnd_5e.item.model_staff', 12],
  };
  for (const [id, [name, x, y, weaponId, hp]] of Object.entries(expectedPlayers)) {
    const unit = locate(state, id);
    assert(unit && unit.name === name, `${id} name`);
    assert(unit.position.x === x && unit.position.y === y, `${id} center spawn`);
    assert(unit.hp === hp && unit.baseMaxHp === hp, `${id} level-2 hp`);
    const action = unit.actions.find((entry) => entry.id === `action.${weaponId}`);
    assert(action?.attack, `${id} equipped with ${weaponId}`);
  }
  const cavalry = locate(state, 'npc.cavalry_1');
  const infantry = locate(state, 'npc.infantry_1');
  assert(cavalry.name === 'Regular Calvary' && cavalry.baseMaxHp === 24 && cavalry.speed.walk === 50, 'cavalry stats');
  assert(cavalry.position.x === 5 && cavalry.position.y === 6, 'cavalry surround spawn');
  assert(
    cavalry.actions.some(
      (entry) =>
        entry.id === 'action.dnd_5e.item.cavalry_lance' &&
        entry.attack?.damageDice.count === 1 &&
        entry.attack.damageDice.faces === 8 &&
        entry.attack.rangeFt === 10,
    ),
    'cavalry lance 1d8 10ft reach',
  );
  assert(infantry.name === 'Regular Infantry' && infantry.baseMaxHp === 13, 'infantry stats');
  assert(
    infantry.actions.some(
      (entry) =>
        entry.id === 'action.dnd_5e.item.infantry_sword' &&
        entry.attack?.damageDice.count === 1 &&
        entry.attack.damageDice.faces === 6,
    ),
    'infantry sword 1d6',
  );
  const chargeProbes = state.probes.filter(
    (probe) => probe.definitionId === 'engine.probe.directionalMovedSince',
  );
  assert(chargeProbes.length === 6, 'all six cavalry attach directional movement probes');
  assert(
    chargeProbes.every((probe) => probe.ownerId.startsWith('npc.cavalry_')),
    'charge probes owned by cavalry',
  );
  console.log('content/map ok: 142 entities, 4 players, 10 enemies');
}

// 2) 10ft 格：距离、移动消耗、合法目标/射程与借机攻击
{
  const state = fresh();
  const map = content.maps.get(MAP_ID);
  const tileFt = mapTileFt(state, content.maps);
  assert(tileFt === 10, 'map tileFt detected');
  assert(withinRangeFt({ x: 0, y: 0 }, { x: 1, y: 1 }, 5, 10), '5ft reach reaches adjacent cell on 10ft grid');
  assert(!withinRangeFt({ x: 0, y: 0 }, { x: 2, y: 0 }, 5, 10), '5ft reach does not reach 2 cells away');
  assert(rangeCellsForFt(60, 10) === 6, '60ft range is 6 cells at 10ft/cell');
  assert(withinRangeFt({ x: 0, y: 0 }, { x: 6, y: 0 }, 60, 10), '6 cells within 60ft');
  assert(!withinRangeFt({ x: 0, y: 0 }, { x: 7, y: 0 }, 60, 10), '7 cells outside 60ft');
  assert(rangeCellsForFt(0, 10) === 0, 'zero range is zero cells');

  assert(findPath(state, { x: 11, y: 13 }, { x: 14, y: 13 }, 30, 'pc.tairitsu', content.maps)?.costFt === 30, '3 grass cells cost 30ft');
  assert(findPath(state, { x: 12, y: 9 }, { x: 13, y: 9 }, 20, 'pc.tairitsu', content.maps)?.costFt === 20, 'tall grass entry costs 20ft');
  assert(
    findPath(state, { x: 14, y: 11 }, { x: 15, y: 11 }, 10, 'pc.tairitsu', content.maps) === null,
    'interior low wall blocks direct 10ft step',
  );

  // 相邻近战：训练大剑 5ft 触及在 10ft 格上命中相邻目标
  const adjacent = activate(
    patchUnits(state, {
      'pc.kokoro': (unit) => ({ ...unit, position: { x: 10, y: 11 } }),
      'npc.infantry_1': (unit) => ({ ...unit, position: { x: 12, y: 11 } }),
    }),
    'pc.tairitsu',
  );
  const meleeLegal = engine.legal(adjacent);
  const greatsword = meleeLegal.attackOptions.find(
    (option) => option.actionId === 'action.dnd_5e.item.training_greatsword',
  );
  assert(
    greatsword &&
      greatsword.available &&
      greatsword.targets.includes('npc.infantry_1') &&
      greatsword.rangeCells.length === 8 &&
      greatsword.rangeCells.some((cell) => cell.x === 12 && cell.y === 11),
    'adjacent melee target is legal and rangeCells covers neighbors',
  );
  assert(
    !greatsword.rangeCells.some((cell) => cell.x === 11 && cell.y === 11),
    'weapon rangeCells excludes actor cell',
  );

  // 60ft 法术射程边界（Kokoro 在 12,11；cavalry_2 移到 6,11 = 6 格无遮挡；infantry_1 移到 12,4 = 7 格）
  const ranged = activate(
    patchUnits(state, {
      'pc.tairitsu': (unit) => ({ ...unit, position: { x: 10, y: 13 } }),
      'npc.cavalry_2': (unit) => ({ ...unit, position: { x: 6, y: 11 } }),
      'npc.infantry_1': (unit) => ({ ...unit, position: { x: 12, y: 4 } }),
    }),
    'pc.kokoro',
  );
  const spellLegal = engine.legal(ranged);
  const dartOption = spellLegal.spellOptions.find((option) => option.spellId === 'dnd_5e.spell.radiant_dart');
  assert(dartOption, 'radiant dart legal option exists');
  assert(dartOption.targets.includes('npc.cavalry_2'), 'target at 6 cells (60ft) is in range');
  assert(!dartOption.targets.includes('npc.infantry_1'), 'target at 7 cells (70ft) is out of range');
  assert(
    dartOption.effectKind === 'harm' &&
      dartOption.rangeCells.some((cell) => cell.x === 6 && cell.y === 11),
    'cantrip rangeCells uses 10ft tile width',
  );
  assert(
    dartOption.rangeCells.some((cell) => cell.x === 18 && cell.y === 11) &&
      dartOption.rangeCells.some((cell) => cell.x === 18 && cell.y === 12),
    'ray ideal rangeCells include cells behind the vertical wall x=15 (rows 10..12)',
  );
  const wallBlockedAim = dartOption.aims.find(
    (aim) => aim.requested.x === 18 && aim.requested.y === 11,
  );
  assert(
    wallBlockedAim &&
      wallBlockedAim.blockedBy?.kind === 'wall' &&
      Math.abs(wallBlockedAim.impact.x - 14.5) < 1e-4 &&
      wallBlockedAim.impact.y === 11 &&
      wallBlockedAim.impactEdge?.axis === 'vertical' &&
      wallBlockedAim.impactEdge.x === 15 &&
      wallBlockedAim.impactEdge.y === 11,
    'ray aim behind wall corrects impact to last free cell with wall edge',
  );

  // 借机攻击触及：Tairitsu(11,11) 对相邻 mover(12,11) 移动离开触发
  const oppState = patchUnits(state, {
    'npc.cavalry_1': (unit) => ({ ...unit, position: { x: 12, y: 11 } }),
  });
  const mover = locate(oppState, 'npc.cavalry_1');
  const reactors = collectOpportunityReactors(
    oppState,
    mover,
    [{ x: 13, y: 11 }, { x: 14, y: 11 }],
    content.maps,
  );
  assert(reactors.some((unit) => unit.id === 'pc.tairitsu'), '10ft-grid opportunity attack triggers at 1-cell reach');
  console.log('10ft grid/ranges ok');
}

// 3) 新法术：Radiant Dart / Healing Word / Magic Missile / Scorching Cone
{
  // Radiant Dart：Kokoro 对无遮挡的 cavalry_2 施放
  const dartState = activate(
    patchUnits(fresh(3), {
      'npc.cavalry_2': (unit) => ({ ...unit, position: { x: 14, y: 11 } }),
    }),
    'pc.kokoro',
  );
  const dart = engine.applyCommand(dartState, {
    kind: 'CastSpell',
    unitId: 'pc.kokoro',
    spellId: 'dnd_5e.spell.radiant_dart',
    sourceId: 'cleric',
    aims: [locate(dartState, 'npc.cavalry_2').position],
  });
  assert(dart.accepted, `radiant dart accepted: ${dart.reason}`);
  assert(
    dart.events.some((event) => event.kind === 'SpellCast') &&
      dart.events.some((event) => event.kind === 'SpellAttackRolled'),
    'radiant dart emits SpellCast + spell attack',
  );
  assert(
    content.spells.get('dnd_5e.spell.radiant_dart')?.presentation?.projectile === true,
    'radiant dart marked as projectile for wall-blocking tests',
  );

  // Healing Word：Kokoro 以附赠动作治疗低血量 Tairitsu
  const healState = activate(
    patchUnits(fresh(4), {
      'pc.tairitsu': (unit) => ({ ...unit, hp: 1 }),
    }),
    'pc.kokoro',
  );
  const heal = engine.applyCommand(healState, {
    kind: 'CastSpell',
    unitId: 'pc.kokoro',
    spellId: 'dnd_5e.spell.healing_word',
    slotLevel: 1,
    slotPoolId: 'class.cleric',
    sourceId: 'cleric',
    aims: [locate(healState, 'pc.tairitsu').position],
  });
  assert(heal.accepted, `healing word accepted: ${heal.reason}`);
  const healed = heal.events.find(
    (event) => event.kind === 'HealingDone' && event.targetId === 'pc.tairitsu',
  );
  assert(healed && healed.amount >= 4, `healing word repairs target: ${healed?.amount}`);
  const healer = locate(heal.state, 'pc.kokoro');
  assert(
    healer.economy.bonusAction === false &&
      healer.economy.action === true &&
      healer.economy.spellSlotUsed === true,
    'healing word spends bonus action + level-1 slot only',
  );
  assert(
    locate(heal.state, 'pc.tairitsu').hp === 1 + healed.amount,
    'healing word hp applied',
  );

  // Magic Missile：Milk.D 三目标自动命中
  const missileState = activate(fresh(5), 'pc.milk_d');
  const missile = engine.applyCommand(missileState, {
    kind: 'CastSpell',
    unitId: 'pc.milk_d',
    spellId: 'dnd_5e.spell.magic_missile',
    slotLevel: 1,
    slotPoolId: 'class.sorcerer',
    sourceId: 'sorcerer',
    aims: [
      locate(missileState, 'npc.infantry_1').position,
      locate(missileState, 'npc.infantry_2').position,
      locate(missileState, 'npc.infantry_3').position,
    ],
  });
  assert(missile.accepted, `magic missile accepted: ${missile.reason}`);
  const missileCast = missile.events.find((event) => event.kind === 'SpellCast');
  assert(
    missileCast &&
      missileCast.spellName === 'Magic Missile' &&
      missileCast.areaOrigin === null &&
      missileCast.areaCells.length === 0,
    'magic missile SpellCast carries English source name and empty area geometry',
  );
  const forceDamage = missile.events.filter(
    (event) => event.kind === 'DamageDealt' && event.damageType === 'force',
  );
  assert(
    forceDamage.length === 3 &&
      forceDamage.every((event) => event.amount >= 2 && event.amount <= 5) &&
      new Set(forceDamage.map((event) => event.targetId)).size === 3,
    'magic missile hits three selected targets for 1d4+1 each',
  );

  // Scorching Cone：Milk.D 选 POI + aimed 锥形，灼烧锥内两名步兵
  const coneState = activate(
    patchUnits(fresh(6), {
      'pc.kokoro': (unit) => ({ ...unit, position: { x: 10, y: 11 } }),
      'npc.infantry_1': (unit) => ({ ...unit, position: { x: 13, y: 9 } }),
      'npc.infantry_2': (unit) => ({ ...unit, position: { x: 14, y: 9 } }),
    }),
    'pc.milk_d',
  );
  const coneLegal = engine.legal(coneState).spellOptions.find(
    (option) => option.spellId === 'dnd_5e.spell.scorching_cone',
  );
  assert(
    coneLegal &&
      coneLegal.area?.shape === 'cone' &&
      coneLegal.area.axisMode === 'aimed' &&
      coneLegal.area.lengthFt === 30 &&
      coneLegal.areaOrigins.length > 0,
    'scorching cone legal option projects aimed cone geometry + origins',
  );
  const cone = engine.applyCommand(coneState, {
    kind: 'CastSpell',
    unitId: 'pc.milk_d',
    spellId: 'dnd_5e.spell.scorching_cone',
    slotLevel: 2,
    slotPoolId: 'class.sorcerer',
    sourceId: 'sorcerer',
    areaAim: { origin: { x: 12, y: 9 }, axisDeg: 90 },
  });
  assert(cone.accepted, `scorching cone accepted: ${cone.reason}`);
  assert(
    cone.events.some((event) => event.kind === 'SpellCast' && event.area?.shape === 'cone') &&
      cone.events.some((event) => event.kind === 'SavingThrowRolled'),
    'scorching cone emits spell cast + saving throws',
  );
  const fireDamage = cone.events.filter(
    (event) =>
      event.kind === 'DamageDealt' &&
      event.damageType === 'fire' &&
      ['npc.infantry_1', 'npc.infantry_2'].includes(event.targetId),
  );
  assert(fireDamage.length === 2, 'cone hits both positioned infantry');
  const milk = locate(cone.state, 'pc.milk_d');
  const level2 = milk.spellcasting.slots[0].levels.find((entry) => entry.level === 2);
  assert(level2?.used === 1, 'scorching cone spends level-2 slot');
  console.log('new spells ok');
}

// 3.5) 施法传播限制：ray / path / simultaneous 与墙高阈值
{
  assert(
    content.spells.get('dnd_5e.spell.radiant_dart')?.propagation?.mode === 'ray' &&
      content.spells.get('dnd_5e.spell.scorching_cone')?.propagation?.mode === 'ray' &&
      content.spells.get('dnd_5e.spell.healing_word')?.propagation?.mode === 'ray' &&
      content.spells.get('dnd_5e.spell.sorcerous_bolt')?.propagation?.mode === 'ray',
    'builtin new spells configure ray propagation',
  );
  assert(
    content.spells.get('dnd_5e.spell.cure_wounds')?.propagation?.mode === 'path',
    'cure wounds configures path propagation',
  );
  assert(
    content.spells.get('dnd_5e.spell.magic_missile')?.propagation?.mode === 'simultaneous',
    'magic missile configures simultaneous propagation',
  );

  // ray：5ft 石墙（y=8, x=10..13）阻挡目标、rangeCells 与区域落点
  const rayState = activate(
    patchUnits(fresh(21), {
      'pc.kokoro': (unit) => ({ ...unit, position: { x: 12, y: 9 } }),
      'npc.cavalry_2': (unit) => ({ ...unit, position: { x: 12, y: 7 } }),
      'npc.infantry_1': (unit) => ({ ...unit, position: { x: 12, y: 8 } }),
    }),
    'pc.kokoro',
  );
  const rayDart = engine
    .legal(rayState)
    .spellOptions.find((option) => option.spellId === 'dnd_5e.spell.radiant_dart');
  assert(rayDart, 'ray dart option exists');
  assert(
    !rayDart.targets.includes('npc.cavalry_2') &&
      rayDart.targets.includes('npc.infantry_1'),
    'ray spell blocks target behind 5ft wall and allows target in front',
  );
  assert(
    rayDart.rangeCells.some((cell) => cell.x === 12 && cell.y === 8) &&
      rayDart.rangeCells.some((cell) => cell.x === 12 && cell.y === 7) &&
      rayDart.rangeCells.some((cell) => cell.x === 12 && cell.y === 6),
    'ray ideal rangeCells include wall shadow cells',
  );
  const blockedAim = rayDart.aims.find(
    (aim) => aim.requested.x === 12 && aim.requested.y === 7,
  );
  assert(
    blockedAim &&
      blockedAim.blockedBy?.kind === 'unit' &&
      blockedAim.blockedBy.unitId === 'npc.infantry_1' &&
      blockedAim.impact.x === 12 &&
      Math.abs(blockedAim.impact.y - 8.5) < 1e-4 &&
      blockedAim.impactEdge === null,
    'ray aim toward wall-shadow target stops at the first blocking creature in front',
  );
  const blockedDart = engine.applyCommand(rayState, {
    kind: 'CastSpell',
    unitId: 'pc.kokoro',
    spellId: 'dnd_5e.spell.radiant_dart',
    sourceId: 'cleric',
    aims: [locate(rayState, 'npc.cavalry_2').position],
  });
  assert(
    blockedDart.accepted,
    `ray cast behind wall accepted with corrected impact: ${blockedDart.reason}`,
  );
  const blockedDartCast = blockedDart.events.find((event) => event.kind === 'SpellCast');
  assert(
    blockedDartCast &&
      blockedDartCast.aims[0]?.blockedBy?.kind === 'unit' &&
      blockedDartCast.aims[0]?.impact.x === 12 &&
      Math.abs(blockedDartCast.aims[0]?.impact.y - 8.5) < 1e-4 &&
      blockedDartCast.targets.includes('npc.infantry_1') &&
      !blockedDartCast.targets.includes('npc.cavalry_2'),
    'ray behind wall lands on last free cell and can hit a creature there',
  );

  // ray 区域落点：锥形 POI 在墙后被拒；墙前 POI 合法；区域内部不再逐格裁切
  const coneRayState = activate(
    patchUnits(fresh(22), {
      'pc.milk_d': (unit) => ({ ...unit, position: { x: 12, y: 9 } }),
      'npc.infantry_1': (unit) => ({ ...unit, position: { x: 12, y: 7 } }),
    }),
    'pc.milk_d',
  );
  const coneRay = engine
    .legal(coneRayState)
    .spellOptions.find((option) => option.spellId === 'dnd_5e.spell.scorching_cone');
  assert(
    coneRay &&
      coneRay.areaOrigins.some((cell) => cell.x === 12 && cell.y === 8) &&
      coneRay.areaOrigins.some((cell) => cell.x === 12 && cell.y === 7),
    'ray area ideal origins include cells behind the wall',
  );
  const coneBlockedAim = coneRay?.aims.find(
    (aim) => aim.requested.x === 12 && aim.requested.y === 7,
  );
  assert(
    coneBlockedAim &&
      coneBlockedAim.blockedBy?.kind === 'wall' &&
      coneBlockedAim.impact.x === 12 &&
      Math.abs(coneBlockedAim.impact.y - 7.5) < 1e-4,
    'ray area aim behind wall corrects origin to last free cell',
  );
  const blockedCone = engine.applyCommand(coneRayState, {
    kind: 'CastSpell',
    unitId: 'pc.milk_d',
    spellId: 'dnd_5e.spell.scorching_cone',
    slotLevel: 2,
    slotPoolId: 'class.sorcerer',
    sourceId: 'sorcerer',
    areaAim: { origin: { x: 12, y: 7 }, axisDeg: 0 },
  });
  assert(blockedCone.accepted, `cone POI behind wall accepted with corrected origin: ${blockedCone.reason}`);
  const blockedConeCast = blockedCone.events.find((event) => event.kind === 'SpellCast');
  assert(
    blockedConeCast &&
      blockedConeCast.areaOrigin?.x === 12 &&
      Math.abs((blockedConeCast.areaOrigin?.y ?? 0) - 7.5) < 1e-4 &&
      blockedConeCast.aims[0]?.blockedBy?.kind === 'wall' &&
      blockedCone.events.some(
        (event) => event.kind === 'SavingThrowRolled' && event.targetId === 'npc.infantry_1',
      ),
    'blocked cone resolves at corrected origin and affects the creature there',
  );
  const coneThroughWall = engine.applyCommand(coneRayState, {
    kind: 'CastSpell',
    unitId: 'pc.milk_d',
    spellId: 'dnd_5e.spell.scorching_cone',
    slotLevel: 2,
    slotPoolId: 'class.sorcerer',
    sourceId: 'sorcerer',
    areaAim: { origin: { x: 12, y: 9 }, axisDeg: 0 },
  });
  assert(
    coneThroughWall.accepted,
    `cone cast from legal POI in front of wall accepted: ${coneThroughWall.reason}`,
  );
  assert(
    coneThroughWall.events.some(
      (event) => event.kind === 'SavingThrowRolled' && event.targetId === 'npc.infantry_1',
    ),
    'area interior resolves simultaneously even when a wall lies inside the cone',
  );

  // path：相邻目标被墙隔开时不可达；同侧相邻可达
  const pathBlockedState = activate(
    patchUnits(fresh(23), {
      'pc.kokoro': (unit) => ({ ...unit, position: { x: 12, y: 8 } }),
      'pc.tairitsu': (unit) => ({ ...unit, position: { x: 12, y: 7 } }),
    }),
    'pc.kokoro',
  );
  const cureBlocked = engine
    .legal(pathBlockedState)
    .spellOptions.find((option) => option.spellId === 'dnd_5e.spell.cure_wounds');
  assert(
    cureBlocked &&
      !cureBlocked.targets.includes('pc.tairitsu') &&
      cureBlocked.rangeCells.some((cell) => cell.x === 12 && cell.y === 9) &&
      cureBlocked.rangeCells.some((cell) => cell.x === 12 && cell.y === 7),
    'path spell ideal range includes adjacent target across wall but target is not hittable',
  );
  const blockedCureAim = cureBlocked?.aims.find(
    (aim) => aim.requested.x === 12 && aim.requested.y === 7,
  );
  assert(
    blockedCureAim &&
      blockedCureAim.blockedBy?.kind === 'path' &&
      blockedCureAim.impact.x === 12 &&
      Math.abs(blockedCureAim.impact.y - 7.5) < 1e-3,
    'path aim across wall corrects to nearest reachable non-origin cell',
  );
  const blockedCure = engine.applyCommand(pathBlockedState, {
    kind: 'CastSpell',
    unitId: 'pc.kokoro',
    spellId: 'dnd_5e.spell.cure_wounds',
    slotLevel: 1,
    slotPoolId: 'class.cleric',
    sourceId: 'cleric',
    aims: [locate(pathBlockedState, 'pc.tairitsu').position],
  });
  assert(
    blockedCure.accepted,
    `path cast across wall accepted with corrected impact: ${blockedCure.reason}`,
  );
  const blockedCureCast = blockedCure.events.find((event) => event.kind === 'SpellCast');
  assert(
    blockedCureCast &&
      blockedCureCast.aims[0]?.blockedBy?.kind === 'path' &&
      blockedCureCast.aims[0]?.impact.x === 12 &&
      Math.abs(blockedCureCast.aims[0]?.impact.y - 7.5) < 1e-3 &&
      blockedCureCast.targets.includes('pc.kokoro') &&
      !blockedCureCast.targets.includes('pc.tairitsu') &&
      !blockedCure.events.some(
        (event) => event.kind === 'HealingDone' && event.targetId === 'pc.tairitsu',
      ),
    'path cast across wall lands on nearest reachable boundary in caster cell (self target; full HP no heal)',
  );
  const pathClearState = activate(
    patchUnits(fresh(24), {
      'pc.kokoro': (unit) => ({ ...unit, position: { x: 12, y: 8 } }),
      'pc.tairitsu': (unit) => ({ ...unit, position: { x: 11, y: 8 } }),
    }),
    'pc.kokoro',
  );
  const cureClear = engine
    .legal(pathClearState)
    .spellOptions.find((option) => option.spellId === 'dnd_5e.spell.cure_wounds');
  assert(
    cureClear?.targets.includes('pc.tairitsu'),
    'path spell reaches adjacent target through an open edge',
  );

  // path 成本：每步固定 tileFt（10ft），绕墙角计入步数，困难地形不增加消耗
  const pathRule = { mode: 'path', ignoreWallsBelowFt: 0 };
  const detourState = fresh(25);
  assert(
    propagationRangeFailure(
      detourState,
      { position: { x: 9, y: 8 } },
      { x: 10, y: 7 },
      10,
      pathRule,
      content.maps,
    ) === 'OUT_OF_RANGE',
    '10ft path range cannot cross wall corner within one step',
  );
  assert(
    propagationRangeFailure(
      detourState,
      { position: { x: 9, y: 8 } },
      { x: 10, y: 7 },
      20,
      pathRule,
      content.maps,
    ) === null,
    '20ft path range reaches around wall corner in two steps',
  );
  const detourCells = spellRangeCells(
    detourState,
    { position: { x: 9, y: 8 } },
    20,
    pathRule,
    content.maps,
    true,
  );
  assert(
    detourCells.some((cell) => cell.x === 10 && cell.y === 7),
    'path rangeCells include the detour cell',
  );
  assert(
    propagationRangeFailure(
      detourState,
      { position: { x: 6, y: 4 } },
      { x: 8, y: 4 },
      20,
      pathRule,
      content.maps,
    ) === null,
    'path cost uses fixed tileFt and ignores tall-grass costFt',
  );

  // simultaneous：多目标法术仍可在墙后选目标
  const missileWallState = activate(
    patchUnits(fresh(27), {
      'pc.milk_d': (unit) => ({ ...unit, position: { x: 12, y: 9 } }),
      'npc.cavalry_2': (unit) => ({ ...unit, position: { x: 12, y: 7 } }),
    }),
    'pc.milk_d',
  );
  const missileOption = engine
    .legal(missileWallState)
    .spellOptions.find((option) => option.spellId === 'dnd_5e.spell.magic_missile');
  assert(
    missileOption?.targets.includes('npc.cavalry_2'),
    'simultaneous spell ignores wall for target legality',
  );
  const missileThroughWall = engine.applyCommand(missileWallState, {
    kind: 'CastSpell',
    unitId: 'pc.milk_d',
    spellId: 'dnd_5e.spell.magic_missile',
    slotLevel: 1,
    slotPoolId: 'class.sorcerer',
    sourceId: 'sorcerer',
    aims: [locate(missileWallState, 'npc.cavalry_2').position],
  });
  assert(
    missileThroughWall.accepted,
    `simultaneous spell cast through wall accepted: ${missileThroughWall.reason}`,
  );

  // 墙高阈值：ignoreWallsBelowFt 只忽略严格低于阈值的墙
  const raySpell = content.spells.get('dnd_5e.spell.radiant_dart');
  assert(raySpell, 'radiant dart definition exists');
  const rayWallState = patchUnits(rayState, {
    'npc.infantry_1': (unit) => ({ ...unit, position: { x: 14, y: 8 } }),
  });
  const ignoredFiveFtWall = resolveSpellTargeting(
    rayWallState,
    { ...raySpell, propagation: { mode: 'ray', ignoreWallsBelowFt: 10 } },
    { casterId: 'pc.kokoro', aims: [locate(rayState, 'npc.cavalry_2').position], sourceId: 'cleric' },
    { maps: content.maps },
  );
  assert(
    ignoredFiveFtWall.ok,
    `ignoreWallsBelowFt=10 passes 5ft wall: ${ignoredFiveFtWall.reason}`,
  );
  const equalHeightWall = resolveSpellTargeting(
    rayWallState,
    { ...raySpell, propagation: { mode: 'ray', ignoreWallsBelowFt: 5 } },
    { casterId: 'pc.kokoro', aims: [locate(rayState, 'npc.cavalry_2').position], sourceId: 'cleric' },
    { maps: content.maps },
  );
  assert(
    equalHeightWall.ok &&
      equalHeightWall.targeting.aims[0]?.blockedBy?.kind === 'wall' &&
      equalHeightWall.targeting.aims[0]?.impact.x === 12 &&
      Math.abs(equalHeightWall.targeting.aims[0]?.impact.y - 7.5) < 1e-4 &&
      !equalHeightWall.targeting.targets.includes('npc.cavalry_2'),
    `wall height equal to threshold blocks: ${JSON.stringify({ok:equalHeightWall.ok, aim:equalHeightWall.ok?equalHeightWall.targeting.aims[0]:equalHeightWall.reason, targets:equalHeightWall.ok?equalHeightWall.targeting.targets:null})}`,
  );
  const ignoredRange = spellRangeCells(
    rayState,
    locate(rayState, 'pc.kokoro'),
    60,
    { mode: 'ray', ignoreWallsBelowFt: 10 },
    content.maps,
    true,
  );
  assert(
    ignoredRange.some((cell) => cell.x === 12 && cell.y === 7),
    'ignoreWallsBelowFt=10 includes cell behind 5ft wall in rangeCells',
  );
  console.log('spell propagation/wall blocking ok');
}

// 4) Regular Calvary 冲锋特性（方向移动 >=20ft -> 命中 +1d6 piercing）
{
  function chargeSetup(seed, start, targetPos) {
    let state = activate(fresh(seed), 'npc.cavalry_1');
    return patchUnits(state, {
      'npc.cavalry_1': (unit) => ({ ...unit, position: { ...start } }),
      'pc.tairitsu': (unit) => ({
        ...unit,
        position: { ...targetPos },
        hp: 60,
        baseMaxHp: 60,
        equipment: [],
        equipmentSlots: Object.fromEntries(
          Object.keys(unit.equipmentSlots ?? {}).map((key) => [key, null]),
        ),
        abilities: { ...unit.abilities, dex: 10 },
      }),
    });
  }

  function runLanceScenario(seed, start, targetPos, moves) {
    let state = chargeSetup(seed, start, targetPos);
    const events = [];
    for (const to of moves) {
      const move = engine.applyCommand(state, {
        kind: 'Move',
        unitId: 'npc.cavalry_1',
        to,
      });
      if (!move.accepted) {
        return { ok: false, reason: move.reason };
      }
      state = move.state;
      events.push(...move.events);
    }
    const attack = engine.applyCommand(state, {
      kind: 'Attack',
      unitId: 'npc.cavalry_1',
      target: locate(state, 'pc.tairitsu').position,
      actionId: 'action.dnd_5e.item.cavalry_lance',
    });
    if (!attack.accepted) {
      return { ok: false, reason: attack.reason };
    }
    return { ok: true, state: attack.state, events: [...events, ...attack.events] };
  }

  function findHit(scenario) {
    for (let seed = 1; seed <= 40; seed += 1) {
      const result = scenario(seed);
      if (!result.ok) {
        throw new Error(`MUSTER FIELD SMOKE FAILED: scenario rejected ${result.reason}`);
      }
      const roll = result.events.find((event) => event.kind === 'AttackRolled');
      if (roll?.hit) {
        return { seed, result };
      }
    }
    throw new Error('MUSTER FIELD SMOKE FAILED: no seed produced a hit');
  }

  function damageEventsOf(result) {
    const damage = result.events.filter((event) => event.kind === 'DamageDealt');
    assert(
      damage.every(
        (event) => typeof event.damageType === 'string' && event.damageType.length > 0,
      ),
      `every DamageDealt carries a damageType: ${JSON.stringify(damage)}`,
    );
    return damage;
  }

  function assertTargetHpDelta(result, targetId, initialHp, damageEvents) {
    const target = result.state.units.find((unit) => unit.id === targetId);
    assert(target, `target ${targetId} exists`);
    const total = damageEvents.reduce((sum, event) => sum + event.amount, 0);
    assert(
      target.hp === initialHp - total,
      `target ${targetId} HP delta matches DamageDealt sum (${initialHp}->${target.hp}, events=${total})`,
    );
  }

  // 4a) 直线移动 2 格 = 20ft：触发 +1d6（基础 1d8+STR piercing + 额外 1d6 piercing）
  const charged = findHit((seed) =>
    runLanceScenario(seed, { x: 3, y: 10 }, { x: 3, y: 13 }, [{ x: 3, y: 12 }]),
  );
  const moved = charged.result.events.find((event) => event.kind === 'Moved');
  assert(
    moved &&
      moved.from.x === 3 &&
      moved.from.y === 10 &&
      moved.path.length === 2 &&
      moved.costFt === 20 &&
      moved.distanceFt === 20,
    `Moved event carries from/path/cost/distanceFt: ${JSON.stringify(moved)}`,
  );
  const probe = charged.result.state.probes.find(
    (entry) =>
      entry.definitionId === 'engine.probe.directionalMovedSince' &&
      entry.ownerId === 'npc.cavalry_1',
  );
  assert(
    probe && probe.state.dirs['0,1'] === 20,
    `directional probe accumulates 20ft south: ${JSON.stringify(probe?.state)}`,
  );
  const chargedDamage = damageEventsOf(charged.result);
  assert(
    chargedDamage.length === 2 &&
      chargedDamage.every((event) => event.damageType === 'piercing'),
    `charged hit has base + extra piercing: ${JSON.stringify(chargedDamage)}`,
  );
  const [chargeBase, chargeExtra] = chargedDamage;
  assert(
    chargeBase.amount >= 3 && chargeBase.amount <= 18,
    `base lance damage includes 1d8+2: ${JSON.stringify(chargeBase)}`,
  );
  assert(
    chargeExtra.amount >= 1 && chargeExtra.amount <= 6,
    `charge deals extra 1d6 piercing: ${JSON.stringify(chargeExtra)}`,
  );
  assertTargetHpDelta(charged.result, 'pc.tairitsu', 60, chargedDamage);
  console.log(
    'charge hit seed',
    charged.seed,
    'base piercing',
    chargeBase.amount,
    'extra piercing',
    chargeExtra.amount,
  );

  // 4b) 只移动 1 格 = 10ft：不触发（仅基础武器 piercing）
  const shortMove = findHit((seed) =>
    runLanceScenario(seed, { x: 3, y: 11 }, { x: 3, y: 13 }, [{ x: 3, y: 12 }]),
  );
  const shortDamage = damageEventsOf(shortMove.result);
  assert(
    shortDamage.length === 1 &&
      shortDamage[0].damageType === 'piercing' &&
      shortDamage[0].amount >= 3 &&
      shortDamage[0].amount <= 18,
    `10ft move does not trigger charge: ${JSON.stringify(shortDamage)}`,
  );
  assertTargetHpDelta(shortMove.result, 'pc.tairitsu', 60, shortDamage);
  const shortProbe = shortMove.result.state.probes.find(
    (entry) =>
      entry.definitionId === 'engine.probe.directionalMovedSince' &&
      entry.ownerId === 'npc.cavalry_1',
  );
  assert(shortProbe?.state.dirs['0,1'] === 10, 'short move probe records 10ft');

  // 4c) 改变方向（East 10ft + South 10ft）：单方向最大 10ft，不触发
  const turned = findHit((seed) =>
    runLanceScenario(
      seed,
      { x: 2, y: 11 },
      { x: 3, y: 13 },
      [{ x: 3, y: 11 }, { x: 3, y: 12 }],
    ),
  );
  const turnedProbe = turned.result.state.probes.find(
    (entry) =>
      entry.definitionId === 'engine.probe.directionalMovedSince' &&
      entry.ownerId === 'npc.cavalry_1',
  );
  assert(
    turnedProbe &&
      turnedProbe.state.dirs['1,0'] === 10 &&
      turnedProbe.state.dirs['0,1'] === 10,
    `direction change splits accumulated movement: ${JSON.stringify(turnedProbe?.state)}`,
  );
  const turnedDamage = damageEventsOf(turned.result);
  assert(
    turnedDamage.length === 1 && turnedDamage[0].damageType === 'piercing',
    `direction change does not trigger charge: ${JSON.stringify(turnedDamage)}`,
  );
  assertTargetHpDelta(turned.result, 'pc.tairitsu', 60, turnedDamage);

  // 4d) 同方向跨多次 Move 累加（两次 1 格 South = 20ft）触发
  const accumulated = findHit((seed) =>
    runLanceScenario(
      seed,
      { x: 3, y: 10 },
      { x: 3, y: 13 },
      [{ x: 3, y: 11 }, { x: 3, y: 12 }],
    ),
  );
  const accumulatedDamage = damageEventsOf(accumulated.result);
  assert(
    accumulatedDamage.length === 2 &&
      accumulatedDamage.every((event) => event.damageType === 'piercing') &&
      accumulatedDamage[1].amount >= 1 &&
      accumulatedDamage[1].amount <= 6,
    `same-direction movement across multiple Move commands accumulates to 20ft and triggers charge: ${JSON.stringify(accumulatedDamage)}`,
  );
  assertTargetHpDelta(accumulated.result, 'pc.tairitsu', 60, accumulatedDamage);

  // 4f) 归属回归：多只骑兵已移动 20ft 但回合结束，其他单位攻击不得触发其冲锋额外伤害
  function advanceTo(state, unitId) {
    let current = state;
    for (let guard = 0; guard < 40; guard += 1) {
      if (current.phase !== 'turn' || current.pending.length > 0) {
        return null;
      }
      const activeId = current.order[current.activeIndex];
      if (activeId === unitId) {
        return current;
      }
      const ended = engine.applyCommand(current, { kind: 'EndTurn', unitId: activeId });
      if (!ended.accepted) {
        return null;
      }
      current = ended.state;
    }
    return null;
  }

  function staleChargeScenario(seed) {
    let state = fresh(seed);
    state = patchUnits(state, {
      'npc.cavalry_1': (unit) => ({ ...unit, position: { x: 3, y: 10 } }),
      'npc.cavalry_2': (unit) => ({ ...unit, position: { x: 4, y: 10 } }),
      'pc.tairitsu': (unit) => ({
        ...unit,
        position: { x: 10, y: 10 },
        abilities: { ...unit.abilities, dex: 10 },
      }),
      'npc.infantry_1': (unit) => ({
        ...unit,
        position: { x: 10, y: 9 },
        hp: 100,
        baseMaxHp: 100,
      }),
    });
    const movedCavalry = (unitId, from, to) => {
      state = advanceTo(state, unitId);
      if (!state) {
        return false;
      }
      state = patchUnits(state, { [unitId]: (unit) => ({ ...unit, position: { ...from } }) });
      const move = engine.applyCommand(state, { kind: 'Move', unitId, to });
      if (!move.accepted) {
        return false;
      }
      state = move.state;
      return true;
    };
    if (
      !movedCavalry('npc.cavalry_1', { x: 3, y: 10 }, { x: 3, y: 12 }) ||
      !movedCavalry('npc.cavalry_2', { x: 4, y: 10 }, { x: 4, y: 12 })
    ) {
      return { ok: false, reason: 'setup move rejected' };
    }
    state = advanceTo(state, 'pc.tairitsu');
    if (!state) {
      return { ok: false, reason: 'cannot reach tairitsu' };
    }
    const attack = engine.applyCommand(state, {
      kind: 'Attack',
      unitId: 'pc.tairitsu',
      target: locate(state, 'npc.infantry_1').position,
      actionId: 'action.dnd_5e.item.training_greatsword',
    });
    if (!attack.accepted) {
      return { ok: false, reason: attack.reason };
    }
    return { ok: true, state: attack.state, events: attack.events };
  }

  const stale = findHit(staleChargeScenario);
  for (const unitId of ['npc.cavalry_1', 'npc.cavalry_2']) {
    const staleProbe = stale.result.state.probes.find(
      (entry) =>
        entry.definitionId === 'engine.probe.directionalMovedSince' &&
        entry.ownerId === unitId,
    );
    assert(
      staleProbe?.state.dirs['0,1'] === 20,
      `${unitId} stale movement probe retained 20ft for regression scenario`,
    );
  }
  const staleDamage = damageEventsOf(stale.result);
  assert(
    staleDamage.length === 1 &&
      staleDamage[0].sourceId === 'pc.tairitsu' &&
      staleDamage[0].damageType === 'slashing' &&
      staleDamage[0].amount >= 3 &&
      staleDamage[0].amount <= 10,
    `non-owner attack must not trigger stale cavalry charge: ${JSON.stringify(staleDamage)}`,
  );
  assertTargetHpDelta(stale.result, 'npc.infantry_1', 100, staleDamage);
  console.log('stale charge regression seed', stale.seed, 'tairitsu slashing', staleDamage[0].amount);

  // 4e) 确定性：同种子/同命令 hash 相同
  const a = runLanceScenario(11, { x: 3, y: 10 }, { x: 3, y: 13 }, [{ x: 3, y: 12 }]);
  const b = runLanceScenario(11, { x: 3, y: 10 }, { x: 3, y: 13 }, [{ x: 3, y: 12 }]);
  assert(a.ok && b.ok && hashState(a.state) === hashState(b.state), 'charge scenario deterministic');
  console.log('cavalry charge ok');
}

console.log('MUSTER FIELD SMOKE OK');
