// 连续瞄准/碰撞/寻路/区域管线与 2024 形状补充冒烟：
//   npm run smoke:continuous
import { compileMapDefinition } from '../engine/content/map-loader.ts';
import { loadBuiltinContent } from '../engine/content/pack-content.ts';
import { dnd2024Probes } from '../engine/rulesets/dnd2024/probes/index.ts';
import { createEncounterStart } from '../engine/scenarios/demo-duel.ts';
import { resolveAim, isIdealAimPoint } from '../engine/rulesets/dnd2024/aim/methods.ts';
import {
  altitudeAtZ,
  zAtAltitude,
  validAimPoint,
  logicalLayerForZ,
} from '../engine/rulesets/dnd2024/aim/space.ts';
import { resolveAreaCells } from '../engine/core/area/index.ts';
import { resolveDnd2024Area } from '../engine/rulesets/dnd2024/area.ts';
import { AttackCommandSchema, CastSpellCommandSchema } from '../shared/state.ts';
import { AreaSpecSchema } from '../shared/area.ts';
import { SpellDefinitionSchema } from '../shared/spell.ts';
import { ItemDefinitionSchema } from '../shared/item.ts';

function assert(cond, msg) {
  if (!cond) throw new Error(`CONTINUOUS AIM SMOKE FAILED: ${msg}`);
}
const near = (a, b, eps = 1e-4) => Math.abs(a - b) <= eps;

const content = loadBuiltinContent({ probes: dnd2024Probes });
const demo = createEncounterStart(20261212, '2024', content).state;
const heroTpl = demo.units.find((u) => u.faction === 'party');
const enemyTpl = demo.units.find((u) => u.faction !== 'party');

const GROUND = [
  { id: 'floor', walkable: true, heightFt: null, blocksSight: false },
  { id: 'pillar', walkable: false, heightFt: 10, blocksSight: true },
];
const WALLS = [
  { id: 'none', heightFt: null, blocksMovement: false, blocksSight: false },
  { id: 'full', heightFt: 10, blocksMovement: true, blocksSight: true },
  { id: 'low', heightFt: 5, blocksMovement: true, blocksSight: true },
];

function makeMap(id, { width = 10, height = 6, pillars = [], verticalWalls = [], horizontalWalls = [] } = {}) {
  const def = {
    kind: 'map', schemaVersion: 9, id, version: 1, name: id,
    grid: { width, height, tileFt: 5, diagonal: 'flat', diagonalCorners: 'blocked' },
    tilesets: { ground: GROUND, walls: WALLS },
    layers: [{
      z: 1, heightFt: 10, elevationFt: 0,
      ground: { base: 'floor', overlays: pillars.map(([x, y]) => ({ at: [x, y], tile: 'pillar' })) },
      walls: {
        horizontal: { base: 'none', overlays: horizontalWalls.map(([x, y, wall = 'full']) => ({ at: [x, y], wall })) },
        vertical: { base: 'none', overlays: verticalWalls.map(([x, y, wall = 'full']) => ({ at: [x, y], wall })) },
      },
    }],
  };
  return compileMapDefinition(def, { objects: content.objects });
}

function unitFrom(tpl, id, x, y, z = 1, status = 'active') {
  const u = structuredClone(tpl);
  u.id = id; u.name = id; u.position = { x, y, z }; u.status = status;
  return u;
}
function makeState(map, units) {
  return {
    ...structuredClone(demo),
    schemaVersion: 12, phase: 'turn', round: 1, order: units.map((u) => u.id), activeIndex: 0,
    conditionSeq: 0, areaSeq: 0,
    map: { id: map.definition.id, version: 1, objects: [], areas: [] }, units, pending: [], probes: [],
  };
}

// 1) 连续坐标/高度映射
{
  const tower = content.maps.get('dnd_5e.map.two_story_tower');
  assert(near(altitudeAtZ(tower, 1), 0), 'ground layer z=1 altitude 0');
  assert(near(altitudeAtZ(tower, 2), 10), 'upper layer z=2 altitude 10');
  assert(near(altitudeAtZ(tower, 1.5), 5), 'fractional z interpolates between layer elevations');
  assert(near(zAtAltitude(tower, 5), 1.5), 'zAtAltitude is inverse of altitudeAtZ');
  assert(near(altitudeAtZ(tower, 2.5), 15), 'above top layer extends by top layer height');
  assert(logicalLayerForZ(tower, 1.4)?.z === 1 && logicalLayerForZ(tower, 2.4)?.z === 2, 'logical layer ownership');
  assert(validAimPoint(tower, { x: 3.25, y: 4.5, z: 1.25 }), 'fractional point in bounds valid');
  assert(!validAimPoint(tower, { x: 20, y: 1, z: 1 }), 'out-of-bounds point invalid');
  assert(AttackCommandSchema.safeParse({ kind: 'Attack', unitId: 'a', target: { x: 3.25, y: 2.5, z: 1.25 } }).success, 'Attack schema accepts decimal target');
  assert(CastSpellCommandSchema.safeParse({ kind: 'CastSpell', unitId: 'a', spellId: 's', aims: [{ x: 3.25, y: 2.5, z: 1 }], areaAim: { origin: { x: 1.5, y: 2.25, z: 1 } } }).success, 'CastSpell schema accepts decimal aims/origin');

  // 空洞层格（无 tile 且无单位）不可选为落点；有 tile 或有单位则允许。
  const emptyTower = { ...demo, map: { id: tower.definition.id, version: tower.definition.version, objects: [] }, units: [] };
  assert(
    !isIdealAimPoint(tower, { x: 8, y: 7, z: 1 }, { x: 2.25, y: 2.25, z: 2 }, 'ranged', 60, false, emptyTower),
    'fractional request inside empty upper-layer void cell rejected',
  );
  assert(
    isIdealAimPoint(tower, { x: 8, y: 7, z: 1 }, { x: 2.25, y: 2.25, z: 1 }, 'ranged', 60, false, emptyTower),
    'fractional request on tiled ground floor below the hole accepted',
  );
  assert(
    isIdealAimPoint(tower, { x: 8, y: 7, z: 1 }, { x: 8.25, y: 2.25, z: 2 }, 'ranged', 60, false, emptyTower),
    'fractional request inside tiled upper gallery accepted',
  );
  const voidUnitTower = {
    ...emptyTower,
    units: [unitFrom(heroTpl, 'pc.void', 2, 2, 2)],
  };
  assert(
    isIdealAimPoint(tower, { x: 8, y: 7, z: 1 }, { x: 2.25, y: 2.25, z: 2 }, 'ranged', 60, false, voidUnitTower),
    'void cell occupied by a unit accepts fractional landing point',
  );
  assert(
    !isIdealAimPoint(tower, { x: 8, y: 7, z: 1 }, { x: 3.25, y: 2.25, z: 2 }, 'ranged', 60, false, voidUnitTower),
    'adjacent empty void cell stays rejected when another void cell has a unit',
  );
}

// 2) 小数请求点与精确墙/单位碰撞
{
  const open = makeMap('test.open');
  const source = unitFrom(heroTpl, 'pc.src', 1, 2);
  let st = makeState(open, [source]);
  const decimals = { x: 5.25, y: 2.5, z: 1 };
  const direct = resolveAim(st, open, { method: 'ranged', from: source.position, requested: decimals, rangeFt: 60 });
  assert(near(direct.impact.x, 5.25) && near(direct.impact.y, 2.5) && direct.blockedBy === null, 'decimal target lands exactly at requested point');
  assert(direct.trajectory.length === 2 && near(direct.trajectory[1].x, 5.25), 'straight trajectory uses continuous endpoints');
  assert(isIdealAimPoint(open, source.position, decimals, 'ranged', 60, false, st), 'decimal target in ideal range accepted');
  assert(!isIdealAimPoint(open, source.position, { x: 20.2, y: 1, z: 1 }, 'ranged', 60, false, st), 'out-of-map decimal target rejected');
  assert(!isIdealAimPoint(open, source.position, { x: 1.2, y: 2, z: 1 }, 'ranged', 60, false, st), 'weapon still rejects source cell point');

  // 单位阻挡：整格实体，撞到边界即停；友方/敌方都阻挡，死亡不阻挡
  const wallMap = makeMap('test.wall', { verticalWalls: [[5, 2, 'full']] });
  st = makeState(wallMap, [source]);
  const wallAim = resolveAim(st, wallMap, { method: 'ranged', from: source.position, requested: { x: 8, y: 2, z: 1 }, rangeFt: 60 });
  assert(wallAim.blockedBy?.kind === 'wall' && wallAim.blockedBy.edge?.axis === 'vertical' && wallAim.blockedBy.edge.x === 5, 'vertical wall edge blocks ray');
  assert(near(wallAim.impact.x, 4.5) && near(wallAim.impact.y, 2), 'wall impact is exact continuous intersection, not a cell center');
  assert(near(wallAim.collision.point.x, 4.5), 'collision stage records exact point');

  const enemy = unitFrom(enemyTpl, 'npc.blocker', 5, 2);
  st = makeState(open, [source, enemy]);
  const unitAim = resolveAim(st, open, { method: 'ranged', from: source.position, requested: { x: 8, y: 2, z: 1 }, rangeFt: 60 });
  assert(unitAim.blockedBy?.kind === 'unit' && unitAim.blockedBy.unitId === 'npc.blocker', 'active unit blocks ray');
  assert(near(unitAim.impact.x, 4.5), 'unit impact is entry boundary in continuous coordinates');
  assert(isIdealAimPoint(open, source.position, { x: 5.25, y: 2.25, z: 1 }, 'ranged', 60, false, st), 'decimal target near unit cell valid');

  const ally = unitFrom(heroTpl, 'pc.ally', 4, 2);
  st = makeState(open, [source, ally, enemy]);
  const allyAim = resolveAim(st, open, { method: 'ranged', from: source.position, requested: { x: 8, y: 2, z: 1 }, rangeFt: 60 });
  assert(allyAim.blockedBy?.kind === 'unit' && allyAim.blockedBy.unitId === 'pc.ally', 'friendly active unit blocks ray first');
  assert(near(allyAim.impact.x, 3.5), 'first blocker boundary chosen');

  const dead = unitFrom(heroTpl, 'pc.dead', 4, 2, 1, 'dead');
  st = makeState(open, [source, dead, enemy]);
  const deadAim = resolveAim(st, open, { method: 'ranged', from: source.position, requested: { x: 8, y: 2, z: 1 }, rangeFt: 60 });
  assert(deadAim.blockedBy?.unitId === 'npc.blocker', 'dead units do not block trajectories');
}

// 3) 抛物线参数 arcHeightRatio
{
  const wallMap = makeMap('test.lowwall', { horizontalWalls: [[2, 3, 'low']] });
  const source = unitFrom(heroTpl, 'pc.thrower', 2, 1);
  const st = makeState(wallMap, [source]);
  const requested = { x: 2, y: 4, z: 1 };
  const lowArc = resolveAim(st, wallMap, { method: 'thrown', from: source.position, requested, rangeFt: 30, parameters: { arcHeightRatio: 0.2 } });
  assert(lowArc.blockedBy?.kind === 'wall' && near(lowArc.impact.y, 2.5), 'low thrown arc is blocked at wall intersection');
  const highArc = resolveAim(st, wallMap, { method: 'thrown', from: source.position, requested, rangeFt: 30, parameters: { arcHeightRatio: 0.6 } });
  assert(highArc.blockedBy === null && near(highArc.impact.y, 4), 'higher arcHeightRatio clears low wall and lands at target');
  assert(highArc.trajectory.length > 2 && highArc.trajectory.some((p) => !Number.isInteger(p.z) || !Number.isInteger(p.y)), 'arc trajectory stored as continuous samples');
}

// 4) 连续寻路：绕过障碍、曲线参数、不可达最近落点（小数）
{
  const map = makeMap('test.path', { pillars: [[3, 1], [3, 2], [3, 3]] });
  const source = unitFrom(heroTpl, 'pc.path', 1, 2);
  const st = makeState(map, [source]);
  const target = { x: 6, y: 2, z: 1 };
  const lineAim = resolveAim(st, map, {
    method: 'path', from: source.position, requested: target, rangeFt: 60, includeOrigin: true,
    parameters: { path: { style: 'line', sampleStepFt: 2.5 } },
  });
  assert(lineAim.blockedBy === null && near(lineAim.impact.x, 6) && near(lineAim.impact.y, 2), `path reaches target around pillar wall: ${JSON.stringify({impact:lineAim.impact,block:lineAim.blockedBy,traj:lineAim.trajectory})}`);
  assert(lineAim.trajectory.length >= 3, 'path trajectory has continuous waypoints');
  const curveAim = resolveAim(st, map, {
    method: 'path', from: source.position, requested: target, rangeFt: 60, includeOrigin: true,
    parameters: { path: { style: 'curve', curveTension: 0.8, sampleStepFt: 2.5 } },
  });
  assert(curveAim.blockedBy === null && near(curveAim.impact.x, 6), 'curved path reaches target');
  assert(JSON.stringify(curveAim.trajectory) !== JSON.stringify(lineAim.trajectory), 'curve style produces a smoothed trajectory distinct from line style');
  assert(curveAim.trajectory.some((p) => Math.abs(p.x - Math.round(p.x)) > 1e-3 && Math.abs(p.y - Math.round(p.y)) > 1e-3), 'curved path is not restricted to cell centers');

  const blockedMap = makeMap('test.pathblocked', { pillars: [[5, 2]] });
  const s2 = unitFrom(heroTpl, 'pc.path2', 1, 2);
  const st2 = makeState(blockedMap, [s2]);
  const nearest = resolveAim(st2, blockedMap, {
    method: 'path', from: s2.position, requested: { x: 5.2, y: 2, z: 1 }, rangeFt: 60, includeOrigin: true,
    parameters: { path: { style: 'line' } },
  });
  assert(nearest.blockedBy?.kind === 'path', 'path into blocked cell corrects to nearest reachable point');
  assert(nearest.impact.x > 5.2 && nearest.impact.x < 6 && Math.abs(nearest.impact.x - 5.5) < 1e-3, 'nearest reachable landing point is continuous projection onto adjacent cell boundary');
  assert(!Number.isInteger(nearest.impact.x), 'path correction can produce decimal impact coordinates');
  const budgetAim = resolveAim(st, map, {
    method: 'path', from: source.position, requested: target, rangeFt: 5, includeOrigin: true,
  });
  assert(budgetAim.blockedBy?.kind === 'path' && budgetAim.impact.x <= 2.6, 'path budget limitation selects nearest reachable point');
}

// 5) 连续区域与新面积形状
{
  const grid = { width: 10, height: 10, tileFt: 5, layers: [{ z: 1, elevationFt: 0, heightFt: 10 }] };
  const centre = { x: 4, y: 4, z: 1 };
  const euclidInt = resolveAreaCells({ shape: 'sphere', radiusFt: 20, metric: 'euclidean' }, grid, centre);
  assert(euclidInt.ok && euclidInt.geometry.cells.length === 49, 'integer-origin sphere geometry remains compatible');
  const fracSphere = resolveAreaCells({ shape: 'sphere', radiusFt: 10, metric: 'euclidean' }, grid, { x: 2.5, y: 2.5, z: 1 });
  const fracKeys = new Set(fracSphere.ok ? fracSphere.geometry.cells.map((c) => `${c.x},${c.y}`) : []);
  assert(fracSphere.ok && fracKeys.has('2,2') && !fracKeys.has('2,0'), 'fractional origin sphere uses continuous cell-center distances');
  assert(fracSphere.geometry.origin?.x === 2.5, 'area geometry keeps continuous origin');

  const line = resolveAreaCells({ shape: 'line', lengthFt: 15, widthFt: 5, axisDeg: 90, includeOrigin: false }, grid, { x: 1, y: 2, z: 1 });
  assert(line.ok, 'line area resolves');
  const lineKeys = new Set(line.geometry.cells.map((c) => `${c.x},${c.y}`));
  assert(lineKeys.has('2,2') && lineKeys.has('4,2') && !lineKeys.has('1,2') && !lineKeys.has('5,2') && !lineKeys.has('2,1'), 'line area shape covers length/width in direction only');

  const cylinder = resolveAreaCells({ shape: 'cylinder', radiusFt: 10, heightFt: 10, metric: 'euclidean' }, grid, { x: 3, y: 3, z: 1 });
  assert(cylinder.ok && cylinder.geometry.heightFt === 10 && cylinder.geometry.cells.length === 13, 'cylinder area shape captures radius and height metadata');
  const emanation = resolveAreaCells({ shape: 'emanation', radiusFt: 10, metric: 'euclidean' }, grid, { x: 3, y: 3, z: 1 });
  assert(emanation.ok && emanation.geometry.cells.length === 13, 'emanation shape resolves around continuous origin');

  const selfSpec = AreaSpecSchema.parse({ shape: 'emanation', origin: { kind: 'self' }, affects: 'all', radiusFt: 10 });
  const tower = content.maps.get('dnd_5e.map.two_story_tower');
  const areaState = { ...demo, map: { id: tower.definition.id, version: tower.definition.version, objects: [] }, units: [unitFrom(heroTpl, 'pc.self', 3, 3)] };
  const area = resolveDnd2024Area(areaState, selfSpec, {
    maps: content.maps, selfId: 'pc.self', resolveRef: () => null,
  });
  assert(area.ok && area.context.origin.x === 3 && area.context.origin.y === 3 && area.context.cells.length > 0, 'self-origin emanation resolves from caster without selected aim');

  const lineSpec = AreaSpecSchema.parse({ shape: 'line', origin: { kind: 'self' }, affects: 'all', lengthFt: 30, widthFt: 5, axisDeg: 0 });
  assert(lineSpec.shape === 'line', 'line area spec parses');
  const cylinderSpec = AreaSpecSchema.parse({ shape: 'cylinder', origin: { kind: 'self' }, affects: 'all', radiusFt: 10, heightFt: 20 });
  assert(cylinderSpec.shape === 'cylinder', 'cylinder area spec parses');
}

// 6) 内容参数与版本
{
  const spell = SpellDefinitionSchema.parse({
    kind: 'spell', schemaVersion: 9, id: 'test.spell.path_curve', version: 1, name: 'Path Curve',
    level: 1, school: 'evocation', castingTime: { kind: 'action', count: 1 },
    components: { verbal: true, somatic: true, material: null }, targeting: { kind: 'unit', rangeFt: 30 },
    duration: { kind: 'instant' }, propagation: { mode: 'path', parameters: { path: { style: 'curve', curveTension: 0.5 } } },
    effects: [{ id: 'heal', actions: [{ op: 'heal', target: { ref: '$target' }, amount: { base: '1d8' } }] }],
  });
  assert(spell.propagation.parameters.path.style === 'curve', 'spell propagation trajectory parameters parse');
  const item = ItemDefinitionSchema.parse({
    kind: 'item', schemaVersion: 9, id: 'test.item.throw', version: 1, name: 'Test Throw', category: 'weapon',
    weapon: { category: 'simple', kind: 'melee', ability: 'str', damage: { dice: '1d4', type: 'piercing' }, rangeFt: 5, thrown: { normalFt: 20, longFt: 60 }, parameters: { arcHeightRatio: 0.5 } },
  });
  assert(Math.abs(item.weapon.parameters.arcHeightRatio - 0.5) < 1e-9, 'weapon trajectory parameters parse');
}

console.log('CONTINUOUS AIM SMOKE OK');
