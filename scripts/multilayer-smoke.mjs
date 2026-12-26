// 多层地图适配冒烟：传送点、跨层寻路、3D 区域/传播、跨层移动与地图投影。
//   npm run smoke:multilayer
import { MapDefinitionSchema } from '../shared/map.ts';
import { loadBuiltinContent } from '../engine/content/pack-content.ts';
import { compileMapDefinition, MapLoadError } from '../engine/content/map-loader.ts';
import { createMapRegistry } from '../engine/core/map/contract.ts';
import { resolveAreaCells } from '../engine/core/area/index.ts';
import { createBattleEngine } from '../engine/core/loop/engine.ts';
import { createDnd2024Ruleset } from '../engine/rulesets/dnd2024/index.ts';
import { buildMapView } from '../engine/core/map/contract.ts';
import {
  findPath,
  reachableCells,
  withinRangeFt,
} from '../engine/rulesets/dnd2024/grid.ts';
import {
  hasLineOfEffect,
  propagationRangeFailure,
  spellRangeCells,
} from '../engine/rulesets/dnd2024/propagation.ts';
import { resolveCampaignSpawn } from '../engine/core/campaigns/spawn.ts';
import { createEncounterStartFromCampaign } from '../engine/scenarios/campaign-encounter.ts';
import { dnd2024Probes } from '../engine/rulesets/dnd2024/probes/index.ts';

function assert(condition, message) {
  if (!condition) {
    throw new Error(`MULTILAYER SMOKE FAILED: ${message}`);
  }
}

const content = loadBuiltinContent({ probes: dnd2024Probes });

function fixtureDefinition(overrides = {}) {
  return MapDefinitionSchema.parse({
    kind: 'map',
    schemaVersion: 9,
    id: 'test.map.multilayer',
    version: 1,
    name: 'Multilayer Fixture',
    grid: { width: 4, height: 4, tileFt: 5, diagonal: 'flat', diagonalCorners: 'blocked' },
    tilesets: {
      ground: [
        { id: 'floor', walkable: true, costFt: 5, heightFt: 0, blocksSight: false },
        {
          id: 'void',
          walkable: false,
          heightFt: null,
          blocksSight: false,
          opaque: false,
        },
      ],
      walls: [
        { id: 'none', heightFt: 0, blocksMovement: false, blocksSight: false },
        {
          id: 'low',
          heightFt: 3,
          blocksMovement: true,
          blocksSight: true,
          material: 'stone',
        },
        {
          id: 'solid',
          heightFt: null,
          blocksMovement: true,
          blocksSight: true,
          material: 'stone',
        },
      ],
    },
    layers: [
      {
        z: 1,
        name: 'Ground',
        heightFt: 10,
        elevationFt: 0,
        ground: { base: 'floor', overlays: [] },
        walls: {
          horizontal: {
            base: 'none',
            overlays: [{ from: [0, 2], to: [1, 2], wall: 'low' }],
          },
          vertical: { base: 'none', overlays: [] },
        },
        portals: [
          { id: 'p_free', x: 0, y: 0, target: { x: 3, y: 3, z: 2 }, cost: 0 },
          {
            id: 'p_height',
            x: 1,
            y: 0,
            target: { x: 1, y: 3, z: 2 },
            cost: { op: 'mul', args: [{ ref: '$layerHeight' }, 2] },
          },
          {
            id: 'p_l2',
            x: 0,
            y: 1,
            target: { x: 3, y: 1, z: 2 },
            cost: { op: 'ceil', args: [{ ref: '$l2Distance' }] },
          },
        ],
      },
      {
        z: 2,
        name: 'Upper',
        heightFt: 10,
        ground: {
          base: 'floor',
          overlays: [{ at: [2, 2], tile: 'void' }],
        },
        walls: { horizontal: { base: 'none', overlays: [] }, vertical: { base: 'none', overlays: [] } },
      },
    ],
    ...overrides,
  });
}

const map = compileMapDefinition(fixtureDefinition(), { objects: content.objects });
const maps = createMapRegistry([map]);

// 1) 地图投影与编译
{
  const view = buildMapView(map);
  assert(view.layers.length === 2, 'MapView projects all layers');
  assert(view.layers[0].z === 1 && view.layers[1].z === 2, 'MapView layers sorted by z');
  assert(view.layers[1].elevationFt === 10, 'elevationFt defaults to accumulated layer height');
  assert(view.groundTiles.find((tile) => tile.id === 'void')?.opaque === false, 'opaque false preserved');
  assert(map.portals.length === 3, 'three portals compiled');
  assert(map.portals.find((p) => p.id === 'p_free')?.costFt === 0, 'portal default/zero cost = 0');
  assert(map.portals.find((p) => p.id === 'p_height')?.costFt === 20, 'layerHeight variable evaluates to 20');
  assert(map.portals.find((p) => p.id === 'p_l2')?.costFt === 19, 'l2Distance ceil evaluates to 19');
  assert(map.layerByZ.get(1)?.portals[0]?.to.z === 2, 'portal target layer recorded');
  const bad = fixtureDefinition();
  bad.layers[0].portals = [
    { id: 'bad', x: 0, y: 0, target: { x: 1, y: 1 }, cost: { ref: '$unknown' } },
  ];
  let rejected = false;
  try {
    compileMapDefinition(bad, { objects: content.objects });
  } catch (error) {
    rejected = error instanceof MapLoadError;
  }
  assert(rejected, 'invalid portal expression rejected at load');
  const badNonInt = fixtureDefinition();
  badNonInt.layers[0].portals = [
    { id: 'bad2', x: 0, y: 0, target: { x: 1, y: 1 }, cost: { ref: '$l2Distance' } },
  ];
  rejected = false;
  try {
    compileMapDefinition(badNonInt, { objects: content.objects });
  } catch (error) {
    rejected = error instanceof MapLoadError;
  }
  assert(rejected, 'non-integer portal cost rejected');
}

// 2) 跨层寻路、单向传送与移动事件
const base = createEncounterStartFromCampaign(
  1,
  '2024',
  content,
  'dnd_5e.campaign.goblin_warren',
).state;
const actorTemplate = base.units.find((unit) => unit.tier === 'character');
assert(actorTemplate, 'fixture actor available');
const actor = {
  ...actorTemplate,
  position: { x: 0, y: 0, z: 1 },
  economy: {
    ...actorTemplate.economy,
    movementFt: 20,
    action: true,
    bonusAction: true,
    reaction: true,
    spellSlotUsed: false,
  },
};
const testState = {
  ...base,
  phase: 'turn',
  outcome: null,
  round: 1,
  order: [actor.id],
  activeIndex: 0,
  pending: [],
  map: { id: map.definition.id, version: 1, objects: [] },
  units: [actor],
};
const engine = createBattleEngine(
  createDnd2024Ruleset({
    maps,
    spells: content.spells,
    effects: content.effects,
    items: content.items,
    characters: content.characters,
  }),
  { effects: content.effects },
);

{
  assert(withinRangeFt({ x: 0, y: 0, z: 1 }, { x: 1, y: 1, z: 1 }, 5, 5, map), '3D range same layer diagonal 5ft');
  assert(
    !withinRangeFt({ x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: 2 }, 5, 5, map),
    '3D range rejects 10ft elevation for 5ft range',
  );
  const reachable = reachableCells(testState, actor, maps);
  assert(
    reachable.some((cell) => cell.x === 3 && cell.y === 3 && cell.z === 2),
    'reachableCells actively includes cross-layer portal targets',
  );
  assert(
    reachable.some((cell) => cell.x === 1 && cell.y === 3 && cell.z === 2),
    'reachableCells includes portal with layerHeight cost within budget',
  );
  assert(
    reachable.some((cell) => cell.x === 3 && cell.y === 1 && cell.z === 2),
    'reachableCells includes portal with l2Distance ceil cost 19 within 20ft budget',
  );
  const freePath = findPath(
    testState,
    { x: 0, y: 0, z: 1 },
    { x: 3, y: 3, z: 2 },
    20,
    actor.id,
    maps,
  );
  assert(freePath && freePath.costFt === 0, 'zero-cost portal path succeeds');
  assert(freePath.portals.length === 1 && freePath.portals[0].portalId === 'p_free', 'portal traversal recorded');
  assert(freePath.path.at(-1).z === 2, 'path ends on target layer');
  assert(
    findPath(testState, { x: 3, y: 3, z: 2 }, { x: 0, y: 0, z: 1 }, 20, actor.id, maps) === null,
    'portal is one-way',
  );
  const move = engine.applyCommand(testState, {
    kind: 'Move',
    unitId: actor.id,
    to: { x: 3, y: 3, z: 2 },
  });
  assert(move.accepted, `cross-layer move accepted: ${move.reason}`);
  const movedEvent = move.events.find((event) => event.kind === 'Moved');
  assert(movedEvent && movedEvent.kind === 'Moved', 'Move emits Moved event');
  assert(movedEvent.path.at(-1).z === 2, 'Moved path carries z');
  assert(movedEvent.portals?.length === 1 && movedEvent.portals[0].portalId === 'p_free', 'Moved records portal traversal');
  assert(movedEvent.distanceFt === 15 + 10, 'Moved distance adds planar jump + elevation diff');
  assert(
    move.state.units[0].position.z === 2 &&
      move.state.units[0].position.x === 3 &&
      move.state.units[0].position.y === 3,
    'moved unit position on upper layer',
  );
}

// 3) 3D 区域几何
{
  const grid = {
    width: map.width,
    height: map.height,
    tileFt: map.tileFt,
    layers: map.layers.map((layer) => ({
      z: layer.z,
      elevationFt: layer.elevationFt,
      heightFt: layer.heightFt,
    })),
  };
  const origin = { x: 0, y: 0, z: 1 };
  const sphere = resolveAreaCells({ shape: 'sphere', radiusFt: 10, metric: 'euclidean' }, grid, origin);
  assert(sphere.ok, '3D sphere resolves');
  assert(
    sphere.geometry.cells.some((cell) => cell.x === 0 && cell.y === 0 && cell.z === 2),
    '3D sphere includes upper cell at vertical radius',
  );
  assert(
    !sphere.geometry.cells.some((cell) => cell.x === 1 && cell.y === 0 && cell.z === 2),
    '3D sphere excludes upper diagonal beyond radius',
  );
  const cube10 = resolveAreaCells({ shape: 'cube', sizeFt: 10, direction: 'E' }, grid, origin);
  assert(cube10.ok && !cube10.geometry.cells.some((cell) => cell.z === 2), 'cube vertical span excludes 10ft upper layer when size=10 ([0,10))');
  const cube15 = resolveAreaCells({ shape: 'cube', sizeFt: 15, direction: 'E' }, grid, origin);
  assert(cube15.ok && cube15.geometry.cells.some((cell) => cell.z === 2), 'cube 15ft includes upper layer at 10ft elevation');
  const flatCone = resolveAreaCells(
    { shape: 'cone', lengthFt: 10, axisDeg: 0, elevationDeg: 0, spreadDeg: 90, includeOrigin: false },
    grid,
    { x: 0, y: 1, z: 1 },
  );
  assert(flatCone.ok && flatCone.geometry.elevationDeg === 0, 'cone elevationDeg recorded');
  assert(
    flatCone.geometry.cells.some((cell) => cell.x === 0 && cell.y === 0 && cell.z === 1) &&
      !flatCone.geometry.cells.some((cell) => cell.z === 2),
    'horizontal cone stays on origin layer',
  );
  const upCone = resolveAreaCells(
    { shape: 'cone', lengthFt: 15, axisDeg: 0, elevationDeg: 70, spreadDeg: 90, includeOrigin: false },
    grid,
    { x: 0, y: 1, z: 1 },
  );
  assert(upCone.ok, 'pitched cone resolves');
  assert(
    upCone.geometry.cells.some((cell) => cell.x === 0 && cell.y === 0 && cell.z === 2),
    'pitched-up cone includes upper-layer cell',
  );
  assert(
    !upCone.geometry.cells.some((cell) => cell.x === 0 && cell.y === 0 && cell.z === 1),
    'pitched-up cone excludes same-layer cell outside cone',
  );
}

// 4) 传播：simultaneous L2 / ray 3D / path 跨层高程叠加
{
  const simultaneous = { mode: 'simultaneous', ignoreWallsBelowFt: 0 };
  assert(
    propagationRangeFailure(
      testState,
      { position: { x: 0, y: 0, z: 1 } },
      { x: 1, y: 0, z: 2 },
      10,
      simultaneous,
      maps,
    ) === 'OUT_OF_RANGE',
    'simultaneous xyz L2 10ft rejects sqrt(5^2+10^2)',
  );
  assert(
    propagationRangeFailure(
      testState,
      { position: { x: 0, y: 0, z: 1 } },
      { x: 1, y: 0, z: 2 },
      12,
      simultaneous,
      maps,
    ) === null,
    'simultaneous xyz L2 12ft accepts sqrt(5^2+10^2)',
  );
  const cells = spellRangeCells(testState, { position: { x: 0, y: 0, z: 1 } }, 11, simultaneous, maps, true);
  assert(cells.some((cell) => cell.z === 2 && cell.x === 0 && cell.y === 0), 'simultaneous rangeCells include directly-above cell at L2 10ft');

  const ray = { mode: 'ray', ignoreWallsBelowFt: 0 };
  assert(
    !hasLineOfEffect(testState, map, { x: 0, y: 1, z: 1 }, { x: 0, y: 3, z: 1 }, ray),
    '3D ray blocked by low wall on origin layer',
  );
  assert(
    hasLineOfEffect(testState, map, { x: 2, y: 1, z: 1 }, { x: 2, y: 3, z: 1 }, ray),
    '3D ray passes open column',
  );
  assert(
    hasLineOfEffect(testState, map, { x: 1, y: 1, z: 1 }, { x: 1, y: 1, z: 2 }, ray),
    '3D ray reaches directly above cell without blockers',
  );

  const pathRule = { mode: 'path', ignoreWallsBelowFt: 0 };
  assert(
    propagationRangeFailure(
      testState,
      { position: { x: 0, y: 0, z: 1 } },
      { x: 3, y: 3, z: 2 },
      10,
      pathRule,
      maps,
    ) === null,
    'path propagation across portal adds 10ft elevation within 10ft budget',
  );
  assert(
    propagationRangeFailure(
      testState,
      { position: { x: 0, y: 0, z: 1 } },
      { x: 3, y: 3, z: 2 },
      5,
      pathRule,
      maps,
    ) === 'OUT_OF_RANGE',
    'path propagation across portal rejects 10ft elevation over 5ft budget',
  );
}

// 5) spawn 层解析与默认层
{
  const layer1 = map.layerByZ.get(1);
  assert(layer1, 'layer 1 exists');
  const spawn2 = resolveCampaignSpawn({ x: 2, y: 1, z: 2 }, map, layer1);
  assert(spawn2.ok && spawn2.z === 2 && spawn2.x === 2 && spawn2.y === 1, 'spawn z selects upper layer');
  const spawnDefault = resolveCampaignSpawn({ x: 2, y: 1 }, map, layer1);
  assert(spawnDefault.ok && spawnDefault.z === 1, 'spawn without z defaults to campaign layer');
  const spawnVoid = resolveCampaignSpawn({ x: 2, y: 2, z: 2 }, map, layer1);
  assert(!spawnVoid.ok, 'spawn on opaque:false non-walkable cell rejected');
}

// 6) 内置双层高塔测试地图与战役
{
  const tower = content.maps.get('dnd_5e.map.two_story_tower');
  assert(tower, 'tower test map loaded');
  assert(tower.width === 16 && tower.height === 16 && tower.tileFt === 5, 'tower map is 16x16 at 5ft/block');
  const towerView = buildMapView(tower);
  assert(towerView.layers.length === 2, 'tower map has two layers');
  const [towerZ1, towerZ2] = towerView.layers;
  assert(towerZ1 && towerZ2, 'tower layers z=1 and z=2 exist');
  assert(towerZ1.elevationFt === 0 && towerZ2.elevationFt === 10, 'tower elevations are 0ft and 10ft');

  // 地面/边界墙沿东西向轴线（y ↔ 15-y）对称。
  for (const layer of towerView.layers) {
    for (let y = 0; y < 16; y += 1) {
      for (let x = 0; x < 16; x += 1) {
        assert(
          layer.ground[y * 16 + x] === layer.ground[(15 - y) * 16 + x],
          `tower ground mirrors across east-west axis at (${x},${y},z=${layer.z})`,
        );
      }
    }
    for (let y = 0; y <= 16; y += 1) {
      for (let x = 0; x < 16; x += 1) {
        assert(
          layer.horizontalWalls[y * 16 + x] === layer.horizontalWalls[(16 - y) * 16 + x],
          `tower horizontal walls mirror at (${x},${y},z=${layer.z})`,
        );
      }
    }
    for (let y = 0; y < 16; y += 1) {
      for (let x = 0; x <= 16; x += 1) {
        assert(
          layer.verticalWalls[y * 17 + x] === layer.verticalWalls[(15 - y) * 17 + x],
          `tower vertical walls mirror at (${x},${y},z=${layer.z})`,
        );
      }
    }
  }

  const groundId = (layer, x, y) => towerView.groundTiles[layer.ground[y * 16 + x]]?.id;
  assert(
    groundId(towerZ2, 2, 2) === 'void' &&
      towerView.groundTiles[towerZ2.ground[2 * 16 + 2]]?.opaque === false,
    'upper layer west/center is transparent void',
  );
  assert(groundId(towerZ2, 4, 0) === 'tower_upper' && groundId(towerZ2, 15, 3) === 'tower_upper', 'north gallery overlay');
  assert(groundId(towerZ2, 4, 15) === 'tower_upper' && groundId(towerZ2, 15, 12) === 'tower_upper', 'south gallery overlay');
  assert(groundId(towerZ2, 12, 4) === 'tower_upper' && groundId(towerZ2, 15, 11) === 'tower_upper', 'east gallery overlay');
  assert(groundId(towerZ1, 3, 5) === 'tower_pillar' && groundId(towerZ1, 3, 10) === 'tower_pillar', 'symmetric pillar pair');
  assert(groundId(towerZ1, 5, 6) === 'tower_wall' && groundId(towerZ1, 5, 9) === 'tower_wall', 'symmetric wall pair');
  assert(
    groundId(towerZ1, 5, 4) === 'tower_stairs' &&
      groundId(towerZ2, 5, 3) === 'tower_stairs' &&
      groundId(towerZ1, 5, 11) === 'tower_stairs' &&
      groundId(towerZ2, 5, 12) === 'tower_stairs',
    'two staircases mark both floors',
  );
  assert(
    tower.portals.length === 4 &&
      tower.portals.every((portal) => portal.costFt === 10),
    'four stair portals cost layer height (10ft)',
  );
  const northUp = tower.portals.find((portal) => portal.id === 'stairs_north_up');
  const northDown = tower.portals.find((portal) => portal.id === 'stairs_north_down');
  const southUp = tower.portals.find((portal) => portal.id === 'stairs_south_up');
  const southDown = tower.portals.find((portal) => portal.id === 'stairs_south_down');
  assert(
    northUp && northDown && southUp && southDown &&
      northUp.from.z === 1 && northUp.to.z === 2 &&
      northDown.from.z === 2 && northDown.to.z === 1 &&
      southUp.from.z === 1 && southUp.to.z === 2 &&
      southDown.from.z === 2 && southDown.to.z === 1,
    'stair pairs connect both directions',
  );
  const doorWallOpen = (y) =>
    towerView.wallTiles[towerZ1.verticalWalls[y * 17]]?.blocksMovement === false;
  assert(doorWallOpen(7) && doorWallOpen(8), 'west doorway is open on both rows');

  const campaign = content.campaigns.get('dnd_5e.campaign.tower_ambush');
  assert(campaign, 'tower ambush campaign loaded');
  assert(campaign.players.length === 2 && campaign.enemies.length === 6, 'campaign has 2 players and 6 enemies');
  const started = createEncounterStartFromCampaign(20261212, '2024', content, 'dnd_5e.campaign.tower_ambush');
  const towerState = started.state;
  assert(towerState.units.length === 8, 'tower encounter instantiates 8 units');
  const pcTairitsu = towerState.units.find((unit) => unit.id === 'pc.tairitsu');
  const pcMilk = towerState.units.find((unit) => unit.id === 'pc.milk_d');
  assert(
    pcTairitsu && pcMilk &&
      pcTairitsu.position.x === 1 && pcTairitsu.position.y === 7 && pcTairitsu.position.z === 1 &&
      pcMilk.position.x === 1 && pcMilk.position.y === 8 && pcMilk.position.z === 1,
    'level-2 adventurers spawn inside the west doorway',
  );
  const archers = towerState.units.filter((unit) => unit.id.startsWith('npc.goblin_archer_'));
  assert(
    archers.length === 2 &&
      archers.every((unit) => unit.position.z === 2),
    'two goblin archers spawn on upper galleries',
  );
  const groundEnemies = towerState.units.filter(
    (unit) => unit.id.startsWith('npc.goblin_') && !unit.id.startsWith('npc.goblin_archer_'),
  );
  assert(
    groundEnemies.length === 4 && groundEnemies.every((unit) => unit.position.z === 1),
    'four ground goblins spawn around the doorway',
  );
  assert(
    towerState.map.objects.length === 2 &&
      towerState.map.objects.every((object) => object.open === true),
    'open double doors instantiated',
  );

  const northPath = findPath(towerState, pcTairitsu.position, { x: 5, y: 3, z: 2 }, 40, pcTairitsu.id, content.maps);
  assert(
    northPath && northPath.costFt === 40 && northPath.path.at(-1).z === 2 &&
      northPath.portals.length === 1 && northPath.portals[0].portalId === 'stairs_north_up',
    'north staircase path climbs from the ground floor',
  );
  assert(
    findPath(towerState, pcTairitsu.position, { x: 5, y: 3, z: 2 }, 30, pcTairitsu.id, content.maps) === null,
    'stair case climb exceeds 30ft budget from spawn',
  );
  const onLanding = {
    ...towerState,
    units: towerState.units.map((unit) =>
      unit.id === pcTairitsu.id ? { ...unit, position: { x: 5, y: 3, z: 2 } } : unit,
    ),
  };
  const downPath = findPath(onLanding, { x: 5, y: 3, z: 2 }, { x: 5, y: 4, z: 1 }, 10, pcTairitsu.id, content.maps);
  assert(
    downPath && downPath.costFt === 10 && downPath.portals[0]?.portalId === 'stairs_north_down',
    'north staircase descends back to the ground floor',
  );

  assert(
    withinRangeFt({ x: 1, y: 7, z: 1 }, { x: 1, y: 7, z: 2 }, 5, 5, tower) === false &&
      withinRangeFt({ x: 1, y: 7, z: 1 }, { x: 1, y: 7, z: 2 }, 10, 5, tower) === true,
    '3D range counts 10ft layer elevation',
  );
  const archerNorth = archers.find((unit) => unit.position.y === 2);
  const archerSouth = archers.find((unit) => unit.position.y === 13);
  assert(archerNorth && archerSouth, 'north and south archers exist');
  const ray = { mode: 'ray', ignoreWallsBelowFt: 0 };
  assert(
    withinRangeFt(archerNorth.position, pcTairitsu.position, 80, 5, tower) === true,
    'shortbow 80ft range crosses layers',
  );
  assert(
    hasLineOfEffect(towerState, tower, archerNorth.position, pcTairitsu.position, ray) === false &&
      hasLineOfEffect(towerState, tower, archerNorth.position, pcMilk.position, ray) === true &&
      hasLineOfEffect(towerState, tower, archerSouth.position, pcTairitsu.position, ray) === true &&
      hasLineOfEffect(towerState, tower, archerSouth.position, pcMilk.position, ray) === false,
    'upper gallery archers have mirrored 3D lines of effect',
  );
}

console.log('MULTILAYER SMOKE OK');
