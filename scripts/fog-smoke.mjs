// 战争迷雾冒烟：光照/视距、射线遮挡、身体暴露、记忆、先攻揭示、攻击不确定与事件投影。
//   npm run smoke:fog
import { compileMapDefinition } from '../engine/content/map-loader.ts';
import {
  createMapRegistry,
  layerOf,
  lightingAt,
} from '../engine/core/map/contract.ts';
import { hashState } from '../shared/hash.ts';
import { emptyFogMemory } from '../shared/fog.ts';
import { PROTOCOL_VERSION } from '../shared/protocol.ts';
import { REPLAY_FORMAT_VERSION } from '../shared/replay.ts';
import { GameStateSchema } from '../shared/state.ts';
import { createEncounter } from '../engine/scenarios/demo-duel.ts';
import { loadBuiltinContent } from '../engine/content/pack-content.ts';
import { dnd2024Probes } from '../engine/rulesets/dnd2024/probes/index.ts';
import { createBattleEngine } from '../engine/core/loop/engine.ts';
import { createDnd2024Ruleset } from '../engine/rulesets/dnd2024/index.ts';
import { updateFogMemory } from '../engine/rulesets/dnd2024/visibility/memory.ts';
import { buildFogView, projectFogEvents } from '../engine/rulesets/dnd2024/visibility/project.ts';
import { attackAimUncertain, readFogRules } from '../src/fog/view.ts';

function assert(condition, message) {
  if (!condition) {
    throw new Error(`FOG SMOKE FAILED: ${message}`);
  }
}

const content = loadBuiltinContent({ probes: dnd2024Probes });
const demo = createEncounter(20261212, '2024', content);
const heroTemplate = demo.units.find((unit) => unit.faction === 'party');
const enemyTemplate = demo.units.find((unit) => unit.faction !== 'party');
assert(heroTemplate && enemyTemplate, 'demo unit templates loaded');

const GROUND_TILES = [
  { id: 'floor', walkable: true, heightFt: null, blocksSight: false },
  { id: 'pillar', walkable: false, heightFt: 10, blocksSight: true },
];
const WALL_TILES = [
  { id: 'none', heightFt: null, blocksMovement: false, blocksSight: false },
  { id: 'full', heightFt: 10, blocksMovement: true, blocksSight: true },
];

function makeMap(id, { width = 16, height = 7, ambientLight, pillars = [], overlays = [] } = {}) {
  const definition = {
    kind: 'map',
    schemaVersion: 9,
    id,
    version: 1,
    name: id,
    grid: {
      width,
      height,
      tileFt: 5,
      diagonal: 'flat',
      diagonalCorners: 'blocked',
    },
    tilesets: { ground: GROUND_TILES, walls: WALL_TILES },
    layers: [
      {
        z: 1,
        ...(ambientLight === undefined ? {} : { ambientLight }),
        ground: {
          base: 'floor',
          overlays: [
            ...pillars.map(([x, y]) => ({ at: [x, y], tile: 'pillar' })),
            ...overlays,
          ],
        },
        walls: {
          horizontal: { base: 'none', overlays: [] },
          vertical: { base: 'none', overlays: [] },
        },
      },
    ],
  };
  return compileMapDefinition(definition, { objects: content.objects });
}

const brightMap = makeMap('test.bright', {
  pillars: [
    [4, 1],
    [4, 2],
    [4, 3],
    [4, 4],
  ],
});
const darkMap = makeMap('test.dark', {
  width: 16,
  height: 3,
  ambientLight: 'dark',
  overlays: [{ at: [14, 1], tile: 'floor', lighting: 'bright' }],
});
const defaultLightMap = makeMap('test.default_light', { width: 6, height: 3 });

function unitFrom(template, { id, x, y, z = 1, faction, name, senses }) {
  const unit = structuredClone(template);
  unit.id = id;
  unit.name = name ?? id;
  unit.faction = faction;
  unit.position = { x, y, z };
  if (faction !== 'party') {
    unit.control = { seatId: null, controller: 'ai' };
  }
  if (Array.isArray(unit.senses)) {
    unit.senses = senses ? structuredClone(senses) : [];
  }
  return unit;
}

function makeState(map, units, { order, activeIndex = 0 } = {}) {
  return {
    schemaVersion: 12,
    ruleset: '2024',
    seed: 20261212,
    rng: { seed: 20261212, counter: 0 },
    effectSeq: 0,
    conditionSeq: 0,
    areaSeq: 0,
    phase: 'turn',
    outcome: null,
    round: 1,
    order: order ?? units.map((unit) => unit.id),
    activeIndex,
    promptSeq: 0,
    probeSeq: 0,
    probes: [],
    map: { id: map.definition.id, version: map.definition.version, objects: [], areas: [] },
    units,
    pending: [],
    fog: emptyFogMemory(),
  };
}

function settle(map, previous, next, events = []) {
  return updateFogMemory(previous, next, events, map);
}

function cellOf(fog, x, y, z = 1) {
  return fog.cells.find((cell) => cell.x === x && cell.y === y && cell.z === z);
}

// 1) 光照字段解析与优先级
{
  const brightLayer = layerOf(brightMap, 1);
  const darkLayer = layerOf(darkMap, 1);
  const defaultLayer = layerOf(defaultLightMap, 1);
  assert(lightingAt(brightLayer, 0, 0) === 'bright', 'default lighting is bright');
  assert(lightingAt(defaultLayer, 2, 1) === 'bright', 'omitted ambientLight defaults to bright');
  assert(lightingAt(darkLayer, 0, 0) === 'dark', 'layer ambientLight=dark applied');
  assert(lightingAt(darkLayer, 14, 1) === 'bright', 'ground overlay lighting overrides ambient');
  assert(lightingAt(darkLayer, 13, 1) === 'dark', 'non-overlay cells stay dark');
}

// 2) 明亮区域：无限视距 + 墙体遮挡 + 障碍格可见 + 部分覆盖 + 身体暴露（任一眼点→身体点）
const hero = unitFrom(heroTemplate, { id: 'pc.hero', x: 1, y: 0, faction: 'party' });
const visibleGoblin = unitFrom(enemyTemplate, {
  id: 'npc.visible',
  x: 7,
  y: 0,
  faction: 'enemy',
  name: 'Visible Goblin',
});
const hiddenGoblin = unitFrom(enemyTemplate, {
  id: 'npc.hidden',
  x: 8,
  y: 3,
  faction: 'enemy',
  name: 'Hidden Goblin',
});
const cornerGoblin = unitFrom(enemyTemplate, {
  id: 'npc.corner',
  x: 5,
  y: 5,
  faction: 'enemy',
  name: 'Corner Goblin',
});
const cornerObserver = unitFrom(heroTemplate, {
  id: 'pc.corner_eye',
  x: 1,
  y: 3,
  faction: 'party',
  name: 'Corner Eye',
});
const brightLife = makeState(
  brightMap,
  [hero, cornerObserver, visibleGoblin, hiddenGoblin, cornerGoblin],
  {
    order: ['pc.hero', 'pc.corner_eye', 'npc.visible', 'npc.hidden', 'npc.corner'],
  },
);
const brightFogged = settle(brightMap, brightLife, brightLife);
const brightFog = buildFogView(brightFogged, brightMap);

assert(cellOf(brightFog, 10, 0)?.coverage === 1, 'bright open cell far away is fully visible');
assert(
  cellOf(brightFog, 4, 3)?.coverage > 0,
  'pillar cell itself is seen (obstacle cell counts as revealed)',
);
assert(
  !cellOf(brightFog, 8, 3) || cellOf(brightFog, 8, 3).coverage === 0,
  'cell directly behind the pillar wall is fully blocked',
);
const cornerCell = cellOf(brightFog, 5, 5);
assert(
  cornerCell && cornerCell.coverage > 0 && cornerCell.coverage < 1,
  `corner cell should be partially visible (coverage=${cornerCell?.coverage})`,
);
assert(
  brightFog.units.some((entry) => entry.unitId === 'npc.corner' && entry.knowledge === 'visible'),
  'unit on partially visible corner cell is exposed by any visible body sample ray',
);
assert(
  !brightFog.units.some((entry) => entry.unitId === 'npc.hidden'),
  'unit fully blocked behind pillar wall is not exposed',
);
assert(
  brightFog.units.some((entry) => entry.unitId === 'npc.visible'),
  'visible goblin in the open is exposed',
);

// 2b) 队伍视野并集：第二名观察者从柱后另一侧看见隐藏单位
const hero2 = unitFrom(heroTemplate, { id: 'pc.hero2', x: 9, y: 1, faction: 'party' });
const unionLife = makeState(brightMap, [hero, hero2, hiddenGoblin], {
  order: ['pc.hero', 'pc.hero2', 'npc.hidden'],
});
const unionFog = buildFogView(settle(brightMap, unionLife, unionLife), brightMap);
assert(
  unionFog.units.some((entry) => entry.unitId === 'npc.hidden' && entry.knowledge === 'visible'),
  'party vision union exposes unit visible from second observer',
);

// 3) 黑暗区域：无感官仅自身格；黑暗视觉 60 尺边界；多感官取最大；明亮覆盖区无限视距
const darkObserver = unitFrom(heroTemplate, { id: 'pc.dark', x: 1, y: 1, faction: 'party' });
const darkEnemyFar = unitFrom(enemyTemplate, {
  id: 'npc.far',
  x: 12,
  y: 1,
  faction: 'enemy',
});
let darkLife = makeState(darkMap, [darkObserver, darkEnemyFar]);
let darkFog = buildFogView(settle(darkMap, darkLife, darkLife), darkMap);
assert(cellOf(darkFog, 1, 1)?.coverage === 1, 'observer own cell visible even in darkness');
assert(!cellOf(darkFog, 2, 1) || cellOf(darkFog, 2, 1).coverage === 0, 'no senses => adjacent dark cell unseen');
assert(!darkFog.units.some((entry) => entry.unitId === 'npc.far'), 'no senses => distant dark unit hidden');

const darkVisionObserver = unitFrom(heroTemplate, {
  id: 'pc.dark',
  x: 1,
  y: 1,
  faction: 'party',
  senses: [{ kind: 'darkvision', rangeFt: 60 }],
});
const nearEnemy = unitFrom(enemyTemplate, { id: 'npc.near', x: 10, y: 1, faction: 'enemy' });
const edgeEnemy = unitFrom(enemyTemplate, { id: 'npc.edge', x: 13, y: 1, faction: 'enemy' });
const brightOverlayEnemy = unitFrom(enemyTemplate, { id: 'npc.far', x: 14, y: 1, faction: 'enemy' });
darkLife = makeState(darkMap, [
  darkVisionObserver,
  nearEnemy,
  edgeEnemy,
  brightOverlayEnemy,
]);
darkFog = buildFogView(settle(darkMap, darkLife, darkLife), darkMap);
assert(cellOf(darkFog, 9, 1)?.coverage > 0, 'darkvision 60ft reveals dark cells within ~50ft');
assert(!cellOf(darkFog, 14, 0) || cellOf(darkFog, 14, 0).coverage === 0, 'darkvision limit stops far dark cell');
assert(darkFog.units.some((entry) => entry.unitId === 'npc.near'), 'darkvision exposes unit within 60ft');
assert(darkFog.units.some((entry) => entry.unitId === 'npc.edge'), 'exactly 60ft body sample exposed');

// 上面 far 位于明亮覆盖格 (14,1)，普通视觉无限，理应可见
assert(darkFog.units.some((entry) => entry.unitId === 'npc.far'), 'bright-lit overlay cell is visible past dark distance with normal vision');

const multiSenseObserver = unitFrom(heroTemplate, {
  id: 'pc.dark',
  x: 1,
  y: 1,
  faction: 'party',
  senses: [
    { kind: 'darkvision', rangeFt: 30 },
    { kind: 'blindsight', rangeFt: 80 },
  ],
});
const multiEnemy = unitFrom(enemyTemplate, { id: 'npc.multi', x: 14, y: 1, faction: 'enemy' });
// 将 (14,1) 的明亮覆盖移除，使用完全黑暗的 (12,1) 目标并检查 80 尺感官覆盖 30 尺感官
const multiState = makeState(darkMap, [multiSenseObserver, multiEnemy]);
// 把敌人挪到 (12,1) 的纯黑暗格
multiState.units[1].position = { x: 12, y: 1, z: 1 };
const multiFog = buildFogView(settle(darkMap, multiState, multiState), darkMap);
assert(multiFog.units.some((entry) => entry.unitId === 'npc.multi'), 'multiple senses use maximum range');

// 4) 记忆：离开视野后保留最后影像；隐藏移动/状态变化不更新；旧探索格变记忆
let memoryPrev = brightFogged;
let memoryLife = brightFogged;
const seenView = buildFogView(brightFogged, brightMap);
assert(seenView.units.some((entry) => entry.unitId === 'npc.visible' && entry.knowledge === 'visible'), 'visible goblin seen initially');
assert(cellOf(seenView, 2, 0)?.state === 'visible', 'open cell visible before leaving');

function movedState(base, changes) {
  return {
    ...base,
    units: base.units.map((unit) => (changes[unit.id] ? { ...unit, ...changes[unit.id] } : unit)),
    map: base.map,
    fog: base.fog,
  };
}

const hiddenMove = movedState(memoryLife, {
  'npc.visible': { position: { x: 8, y: 3, z: 1 } },
});
const hiddenEvent = {
  kind: 'Moved',
  unitId: 'npc.visible',
  from: { x: 7, y: 0, z: 1 },
  path: [{ x: 8, y: 3, z: 1 }],
  costFt: 30,
  distanceFt: 30,
};
memoryLife = settle(brightMap, memoryPrev, hiddenMove, [hiddenEvent]);
memoryPrev = hiddenMove;
const rememberedView = buildFogView(memoryLife, brightMap);
const ghost = rememberedView.units.find((entry) => entry.unitId === 'npc.visible');
assert(ghost && ghost.knowledge === 'remembered', 'goblin leaving vision becomes remembered ghost');
assert(
  ghost.profile.position.x === 7 && ghost.profile.position.y === 0,
  'remembered ghost stays at last seen position, not hidden current position',
);
assert(!('hp' in ghost.profile), 'fog profile never includes HP');
assert(!('abilities' in ghost.profile), 'fog profile never includes ability stats');
assert(Array.isArray(ghost.profile.equipment), 'fog profile carries equipment names for blurred display');

// 隐藏期间再次移动：幽灵位置不更新
const hiddenMove2 = movedState(memoryLife, {
  'npc.visible': { position: { x: 8, y: 4, z: 1 }, status: 'dead' },
});
memoryLife = settle(
  brightMap,
  memoryPrev,
  hiddenMove2,
  [
    {
      kind: 'Moved',
      unitId: 'npc.visible',
      from: { x: 8, y: 3, z: 1 },
      path: [{ x: 8, y: 4, z: 1 }],
      costFt: 5,
      distanceFt: 5,
    },
  ],
);
memoryPrev = hiddenMove2;
const stillGhost = buildFogView(memoryLife, brightMap).units.find((entry) => entry.unitId === 'npc.visible');
assert(
  stillGhost?.knowledge === 'remembered' &&
    stillGhost.profile.position.x === 7 &&
    stillGhost.profile.position.y === 0 &&
    stillGhost.profile.status === 'active',
  'hidden movement/death does not update remembered ghost',
);

// 观察者离开后旧格变记忆
const heroMoved = movedState(memoryPrev, {
  'pc.hero': { position: { x: 10, y: 6, z: 1 } },
  'pc.corner_eye': { position: { x: 10, y: 5, z: 1 } },
});
const afterLeave = settle(brightMap, memoryPrev, heroMoved, [
  {
    kind: 'Moved',
    unitId: 'pc.hero',
    from: { x: 1, y: 0, z: 1 },
    path: [{ x: 10, y: 6, z: 1 }],
    costFt: 5,
    distanceFt: 5,
  },
  {
    kind: 'Moved',
    unitId: 'pc.corner_eye',
    from: { x: 1, y: 3, z: 1 },
    path: [{ x: 10, y: 5, z: 1 }],
    costFt: 5,
    distanceFt: 5,
  },
]);
const leaveView = buildFogView(afterLeave, brightMap);
const oldCell = cellOf(leaveView, 2, 0);
assert(oldCell && oldCell.state === 'remembered' && oldCell.coverage === 0, 'previously seen cell becomes remembered after leaving vision');
const singleHeroState = makeState(brightMap, [hero]);
  const singleView = buildFogView(settle(brightMap, singleHeroState, singleHeroState), brightMap);
  assert(
    (cellOf(singleView, 8, 3)?.state ?? 'unseen') === 'unseen',
    'never seen cell behind wall remains unseen',
  );

// 动态物件最后目击快照（隐藏后状态变化不回写）
{
  const door = {
    id: 'obj.door',
    objectId: 'dnd_5e.object.door',
    contentVersion: 1,
    x: 3,
    y: 0,
    z: 1,
    edge: null,
    status: 'active',
    hp: 18,
    baseMaxHp: 18,
    open: false,
    locked: false,
  };
  const withDoor = { ...brightLife, map: { ...brightLife.map, objects: [door] } };
  const doorSeen = settle(brightMap, withDoor, withDoor);
  assert(doorSeen.fog.visibleObjectIds.includes('obj.door'), 'visible door recorded in visibleObjectIds');
  const heroGone = movedState(doorSeen, {
    'pc.hero': { position: { x: 10, y: 6, z: 1 } },
    'pc.corner_eye': { position: { x: 10, y: 5, z: 1 } },
    'npc.visible': { position: { x: 10, y: 0, z: 1 } },
  });
  heroGone.map = { ...heroGone.map, objects: [{ ...door, open: true }] };
  const doorHidden = settle(brightMap, doorSeen, heroGone, []);
  const doorView = buildFogView(doorHidden, brightMap).objects.find((entry) => entry.id === 'obj.door');
  assert(doorView && doorView.open === false, 'hidden door keeps last seen open state');
}

// 5) 先攻揭示：可见但未行动不列出；视野内行动后保留；隐藏行动不揭示
{
  const initHero = unitFrom(heroTemplate, { id: 'pc.hero', x: 1, y: 0, faction: 'party' });
  const initVisible = unitFrom(enemyTemplate, { id: 'npc.visible', x: 7, y: 0, faction: 'enemy' });
  const initHidden = unitFrom(enemyTemplate, { id: 'npc.hidden', x: 8, y: 3, faction: 'enemy' });
  let life = makeState(brightMap, [initHero, initVisible, initHidden], {
    order: ['pc.hero', 'npc.visible', 'npc.hidden'],
  });
  life = settle(brightMap, life, life);
  let view = buildFogView(life, brightMap);
  assert(view.knownInitiative.includes('pc.hero'), 'party always in known initiative');
  assert(!view.knownInitiative.includes('npc.visible'), 'visible but unacted enemy not in initiative');
  assert(!view.knownInitiative.includes('npc.hidden'), 'hidden unacted enemy not in initiative');

  let prev = life;
  let next = { ...life, fog: life.fog };
  let after = settle(brightMap, prev, next, [{ kind: 'TurnEnded', unitId: 'npc.hidden' }]);
  assert(!buildFogView(after, brightMap).knownInitiative.includes('npc.hidden'), 'hidden enemy turn action does not reveal initiative');

  prev = after;
  next = { ...after, fog: after.fog };
  after = settle(brightMap, prev, next, [{ kind: 'TurnEnded', unitId: 'npc.visible' }]);
  view = buildFogView(after, brightMap);
  assert(view.knownInitiative.includes('npc.visible'), 'enemy acting in live vision is added to initiative');
  assert(view.knownInitiative.includes('pc.hero') && !view.knownInitiative.includes('npc.hidden'), 'only observed actors revealed');

  // 揭示后离开视野仍留在先攻栏（幽灵）
  const movedAway = movedState(after, { 'npc.visible': { position: { x: 8, y: 3, z: 1 } } });
  const stillRevealed = settle(brightMap, after, movedAway, [
    { kind: 'Moved', unitId: 'npc.visible', from: { x: 7, y: 0, z: 1 }, path: [{ x: 8, y: 3, z: 1 }], costFt: 30, distanceFt: 30 },
  ]);
  view = buildFogView(stillRevealed, brightMap);
  assert(view.knownInitiative.includes('npc.visible'), 'revealed enemy stays in initiative after leaving vision');
  assert(view.units.find((entry) => entry.unitId === 'npc.visible')?.knowledge === 'remembered', 'revealed enemy becomes ghost');

  const rules = readFogRules({ '2024': { full_map_vision: false, show_all_initiative: true } });
  assert(rules.fullVision === false && rules.showAllInitiative === true, 'rule options read correctly');
  const defaults = readFogRules({ '2024': {} });
  assert(defaults.fullVision === true && defaults.showAllInitiative === false, 'rule defaults full vision on / all initiative off');
}

// 6) 攻击不确定性：可见直达格实线；未完全可见/未探索/被修正格虚线；全图视野只看修正
{
  const view = buildFogView(brightFogged, brightMap);
  const directVisible = {
    requested: { x: 5, y: 0, z: 1 },
    impact: { x: 5, y: 0, z: 1 },
    impactEdge: null,
    blockedBy: null,
  };
  const directHidden = {
    requested: { x: 8, y: 3, z: 1 },
    impact: { x: 8, y: 3, z: 1 },
    impactEdge: null,
    blockedBy: null,
  };
  const corrected = {
    requested: { x: 8, y: 3, z: 1 },
    impact: { x: 4, y: 3, z: 1 },
    impactEdge: { axis: 'horizontal', x: 4, y: 3 },
    blockedBy: { kind: 'terrain', cell: { x: 4, y: 3, z: 1 }, edge: null },
  };
  assert(cellOf(view, 5, 0)?.coverage === 1, 'direct visible test cell fully visible');
  assert(!attackAimUncertain(directVisible, view, false), 'visible direct cell not uncertain under fog');
  assert(attackAimUncertain(directVisible, view, true) === false, 'visible direct cell not uncertain under full vision');
  assert(attackAimUncertain(directHidden, view, false), 'partially/not visible cell uncertain under fog');
  assert(!attackAimUncertain(directHidden, view, true), 'hidden cell direct aim certain under full vision');
  assert(attackAimUncertain(corrected, view, false), 'corrected aim uncertain under fog');
  assert(attackAimUncertain(corrected, view, true), 'corrected aim uncertain under full vision');

  const rememberedState = afterLeave;
  const rememberedView = buildFogView(rememberedState, brightMap);
  const rememberedDirect = {
    requested: { x: 2, y: 0, z: 1 },
    impact: { x: 2, y: 0, z: 1 },
    impactEdge: null,
    blockedBy: null,
  };
  assert(cellOf(rememberedView, 2, 0)?.state === 'remembered', 'test cell is remembered');
  assert(attackAimUncertain(rememberedDirect, rememberedView, false), 'remembered cell uncertain under fog');
}

// 7) 迷雾事件投影：隐藏单位行为不可见；可见来源指向隐藏目标时去除目标/落点/数值
{
  const heroAt = unitFrom(heroTemplate, { id: 'pc.hero', x: 1, y: 0, faction: 'party' });
  const sneaky = unitFrom(enemyTemplate, { id: 'npc.sneaky', x: 8, y: 3, faction: 'enemy' });
  let base = makeState(brightMap, [heroAt, sneaky], { order: ['pc.hero', 'npc.sneaky'] });
  base = settle(brightMap, base, base);

  const hiddenAim = {
    method: 'ranged',
    requested: { x: 1, y: 0, z: 1 },
    impact: { x: 1, y: 0, z: 1 },
    impactEdge: null,
    blockedBy: null,
    trajectory: [{ x: 1, y: 0, z: 1 }],
  };
  const hiddenAttack = [
    { kind: 'AttackAimed', attackerId: 'npc.sneaky', actionId: 'a', aim: hiddenAim, targetId: 'pc.hero' },
    { kind: 'AttackRolled', attackerId: 'npc.sneaky', targetId: 'pc.hero', d20: 15, total: 18, ac: 15, hit: true, critical: false },
    { kind: 'DamageDealt', sourceId: 'npc.sneaky', targetId: 'pc.hero', amount: 5, hpAfter: 10, critical: false, damageType: 'piercing' },
  ];
  assert(projectFogEvents(base, base, hiddenAttack).length === 0, 'hidden enemy attack events are fully projected out');

  const heroAimHidden = {
    method: 'ranged',
    requested: { x: 8, y: 3, z: 1 },
    impact: { x: 8, y: 3, z: 1 },
    impactEdge: null,
    blockedBy: null,
    trajectory: [{ x: 8, y: 3, z: 1 }],
  };
  const heroAttack = [
    { kind: 'AttackAimed', attackerId: 'pc.hero', actionId: 'a', aim: heroAimHidden, targetId: 'npc.sneaky' },
    { kind: 'AttackRolled', attackerId: 'pc.hero', targetId: 'npc.sneaky', d20: 12, total: 15, ac: 13, hit: true, critical: false },
    { kind: 'DamageDealt', sourceId: 'pc.hero', targetId: 'npc.sneaky', amount: 4, hpAfter: 5, critical: false, damageType: 'piercing' },
  ];
  const projected = projectFogEvents(base, base, heroAttack);
  assert(projected.length === 1 && projected[0].kind === 'AttackAimed', 'hidden target roll/damage removed from fog events');
  assert(projected[0].targetId === null && projected[0].resultHidden === true, 'hidden target id/result redacted');
  assert(
    projected[0].aim.impact.x === 8 &&
      projected[0].aim.impact.y === 3 &&
      projected[0].aim.trajectory.length === 0 &&
      projected[0].aim.blockedBy === null,
    'hidden target impact/blocker/trajectory redacted to requested cell',
  );

  // 可见来源攻击完全不可见格（即使没有目标 id）也必须遮蔽实际修正落点/阻挡
  const blockedIntoFog = {
    method: 'ranged',
    requested: { x: 8, y: 3, z: 1 },
    impact: { x: 4, y: 3, z: 1 },
    impactEdge: { axis: 'horizontal', x: 4, y: 3 },
    blockedBy: { kind: 'wall', cell: null, edge: { axis: 'horizontal', x: 4, y: 3 } },
    trajectory: [{ x: 4, y: 3, z: 1 }],
  };
  const fogAimEvents = projectFogEvents(base, base, [
    { kind: 'AttackAimed', attackerId: 'pc.hero', actionId: 'a', aim: blockedIntoFog, targetId: null },
  ]);
  assert(
    fogAimEvents.length === 1 &&
      fogAimEvents[0].resultHidden === true &&
      fogAimEvents[0].aim.blockedBy === null &&
      fogAimEvents[0].aim.impact.x === 8 &&
      fogAimEvents[0].aim.trajectory.length === 0,
    'aim into fully unseen cell redacts correction/blocker even without target id',
  );
  // 完全可见格的直接落点事件保留原样（不误标结果未知）
  const visibleDirectAim = {
    method: 'ranged',
    requested: { x: 5, y: 0, z: 1 },
    impact: { x: 5, y: 0, z: 1 },
    impactEdge: null,
    blockedBy: null,
    trajectory: [{ x: 5, y: 0, z: 1 }],
  };
  const visibleDirectEvents = projectFogEvents(base, base, [
    { kind: 'AttackAimed', attackerId: 'pc.hero', actionId: 'a', aim: visibleDirectAim, targetId: null },
  ]);
  assert(
    visibleDirectEvents.length === 1 && visibleDirectEvents[0].resultHidden === undefined,
    'fully visible direct aim keeps its result in fog events',
  );

  // 可见敌人移动保留
  const visibleGoblinState = makeState(brightMap, [heroAt, visibleGoblin], {
    order: ['pc.hero', 'npc.visible'],
  });
  const settledVisible = settle(brightMap, visibleGoblinState, visibleGoblinState);
  const goblinMoved = movedState(settledVisible, {
    'npc.visible': { position: { x: 6, y: 0, z: 1 } },
  });
  const moveEvent = {
    kind: 'Moved',
    unitId: 'npc.visible',
    from: { x: 7, y: 0, z: 1 },
    path: [{ x: 6, y: 0, z: 1 }],
    costFt: 5,
    distanceFt: 5,
  };
  const visibleMoved = settle(brightMap, settledVisible, goblinMoved, [moveEvent]);
  assert(projectFogEvents(settledVisible, visibleMoved, [moveEvent]).length === 1, 'visible enemy movement kept in fog events');

  const hiddenMovedState = movedState(brightFogged, { 'npc.hidden': { position: { x: 8, y: 4, z: 1 } } });
  const hiddenMoved = settle(brightMap, brightFogged, hiddenMovedState, [
    { kind: 'Moved', unitId: 'npc.hidden', from: { x: 8, y: 3, z: 1 }, path: [{ x: 8, y: 4, z: 1 }], costFt: 5, distanceFt: 5 },
  ]);
  assert(
    projectFogEvents(brightFogged, hiddenMoved, [
      { kind: 'Moved', unitId: 'npc.hidden', from: { x: 8, y: 3, z: 1 }, path: [{ x: 8, y: 4, z: 1 }], costFt: 5, distanceFt: 5 },
    ]).length === 0,
    'hidden enemy movement projected out',
  );
}

// 8) 确定性、状态 schema、版本与开局钩子
{
  const again = settle(brightMap, brightLife, brightLife);
  assert(hashState(again) === hashState(brightFogged), 'fog memory deterministic for same state');
  assert(again.rng.counter === brightLife.rng.counter, 'fog update consumes no RNG');
  GameStateSchema.parse(again);
  assert(PROTOCOL_VERSION === 25, 'protocol version 25');
  assert(REPLAY_FORMAT_VERSION === 5, 'replay format version 5');
  assert(demo.schemaVersion === 12, 'encounter state schema version 12');
  assert(
    demo.fog.explored.length > 0 && demo.fog.visibleUnitIds.length > 0,
    'engine.start initializes fog memory for campaign encounter',
  );

  // 真实命令路径：engine.applyCommand 的提交后钩子更新迷雾记忆（而非仅直接调用纯函数）。
  const registry = createMapRegistry([
    ...content.maps.ids().map((id) => content.maps.get(id)),
    brightMap,
  ]);
  const localEngine = createBattleEngine(
    createDnd2024Ruleset({
      maps: registry,
      spells: content.spells,
      effects: content.effects,
      conditions: content.conditions,
      areaEffects: content.areaEffects,
      items: content.items,
      characters: content.characters,
    }),
    { effects: content.effects },
  );
  const commandHero = unitFrom(heroTemplate, { id: 'pc.hero', x: 1, y: 0, faction: 'party' });
  const commandGoblin = unitFrom(enemyTemplate, { id: 'npc.visible', x: 7, y: 0, faction: 'enemy' });
  const commandState = makeState(brightMap, [commandHero, commandGoblin], {
    order: ['pc.hero', 'npc.visible'],
  });
  const ended = localEngine.applyCommand(commandState, { kind: 'EndTurn', unitId: 'pc.hero' });
  assert(ended.accepted, 'EndTurn accepted by engine');
  assert(
    ended.state.fog.visibleUnitIds.includes('pc.hero') &&
      ended.state.fog.visibleUnitIds.includes('npc.visible') &&
      ended.state.fog.explored.length > 0,
    'engine hook initializes/updates fog memory after accepted command',
  );
  GameStateSchema.parse(ended.state);
}

console.log('FOG SMOKE OK');
