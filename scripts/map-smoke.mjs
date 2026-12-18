// 地图/物件/二进制 tile 端到端冒烟（无测试框架）：
//   npm run smoke:map
// 验证 base+overlay 解码、RLE 二进制往返、物件实例、墙体/门/宝箱/困难地形寻路与确定性。
import { gunzipSync, gzipSync } from 'node:zlib';

import { createBattleEngine } from '../engine/core/loop/engine.ts';
import {
  instantiateObject,
  layerOf,
} from '../engine/core/map/contract.ts';
import {
  decodeTileFile,
  encodeTileFile,
} from '../engine/content/map-codec.ts';
import { compileMapDefinition, MapLoadError } from '../engine/content/map-loader.ts';
import { loadBuiltinContent } from '../engine/content/pack-content.ts';
import { createDnd2024Ruleset } from '../engine/rulesets/dnd2024/index.ts';
import { findPath, isInside, isOccupied } from '../engine/rulesets/dnd2024/grid.ts';
import { dnd2024Probes } from '../engine/rulesets/dnd2024/probes/index.ts';
import { createEncounter, GOBLIN_ID, HERO_ID } from '../engine/scenarios/demo-duel.ts';
import { hashState } from '../shared/hash.ts';
import { MapDefinitionSchema } from '../shared/map.ts';

function assert(condition, message) {
  if (!condition) {
    throw new Error(`MAP SMOKE FAILED: ${message}`);
  }
}

function tilesInput(map) {
  return {
    width: map.width,
    height: map.height,
    tileFt: map.tileFt,
    groundTypeCount: map.groundTiles.length,
    wallTypeCount: map.wallTiles.length,
    layers: map.layers.map((layer) => ({
      z: layer.z,
      ground: layer.ground,
      horizontal: layer.horizontalWalls,
      vertical: layer.verticalWalls,
    })),
  };
}

function packedDefinition(definition, ref) {
  return MapDefinitionSchema.parse({
    ...definition,
    tiles: ref,
    layers: definition.layers.map((layer) => {
      const copy = { ...layer };
      delete copy.ground;
      delete copy.walls;
      return copy;
    }),
  });
}

const content = loadBuiltinContent({ probes: dnd2024Probes });
const maps = content.maps;
const map = maps.get('dnd_5e.map.goblin_warren');
assert(map, 'builtin map loaded');
const layer = layerOf(map, 1);
assert(layer, 'map layer z=1 exists');
assert(map.width === 12 && map.height === 12, 'grid dimensions 12x12');

// 1) base + overlays 展开结果
assert(map.groundTiles[layer.ground[0]].id === 'wall', 'corner is wall overlay');
assert(map.groundTiles[layer.ground[2 * 12 + 2]].id === 'stone', 'interior is stone base');
assert(map.groundTiles[layer.ground[7 * 12 + 5]].id === 'rubble', 'rubble rect overlay applied');
assert(map.groundTiles[layer.ground[6 * 12 + 6]].id === 'stone', 'outside rubble rect remains stone');
assert(
  map.wallTiles[layer.horizontalWalls[0]].id === 'stone_full',
  'top horizontal boundary wall applied',
);
assert(
  map.wallTiles[layer.horizontalWalls[1 * 12 + 2]].id === 'none',
  'inner horizontal edge remains none',
);

// 2) 物件实例与出生点
const encounterDefault = createEncounter(20261212, '2024', content);
const chest = encounterDefault.map.objects.find((object) => object.id === 'obj.chest1');
const door = encounterDefault.map.objects.find((object) => object.id === 'obj.door1');
assert(chest && chest.hp === 10 && chest.open === false && chest.locked === true, 'chest instance initialized');
assert(door && door.hp === 18 && door.edge === 'N' && door.open === false, 'door instance initialized');
const hero = encounterDefault.units.find((unit) => unit.id === HERO_ID);
const goblin = encounterDefault.units.find((unit) => unit.id === GOBLIN_ID);
assert(hero && goblin, 'units created');
assert(hero.position.x === 2 && hero.position.y === 2, 'hero on map spawn');
assert(goblin.position.x === 5 && goblin.position.y === 5, 'goblin on map spawn');
assert(isInside(encounterDefault, hero.position, maps), 'hero spawn inside map');
assert(!isOccupied(encounterDefault, hero.position, HERO_ID, maps), 'hero spawn not occupied');

// 3) 阻挡：地面不可通行、宝箱占格、关闭/打开的门、困难地形
{
  const state = encounterDefault;
  assert(isOccupied(state, { x: 4, y: 4 }, HERO_ID, maps), 'chest cell occupied');
  assert(
    findPath(state, { x: 3, y: 4 }, { x: 4, y: 4 }, 30, HERO_ID, maps) === null,
    'cannot enter chest cell',
  );
  assert(
    findPath(state, { x: 1, y: 1 }, { x: 0, y: 1 }, 30, HERO_ID, maps) === null,
    'cannot enter wall ground',
  );
  assert(
    findPath(state, { x: 6, y: 4 }, { x: 6, y: 5 }, 10, HERO_ID, maps) === null,
    'closed door blocks direct step within 10ft',
  );
  const openState = {
    ...state,
    map: {
      ...state.map,
      objects: state.map.objects.map((object) =>
        object.id === 'obj.door1' ? { ...object, open: true } : object,
      ),
    },
  };
  const throughDoor = findPath(
    openState,
    { x: 6, y: 4 },
    { x: 6, y: 5 },
    10,
    HERO_ID,
    maps,
  );
  assert(throughDoor && throughDoor.costFt === 5 && throughDoor.path.length === 1, 'open door allows direct step');
  assert(
    findPath(state, { x: 6, y: 6 }, { x: 6, y: 7 }, 5, HERO_ID, maps) === null,
    'rubble costs 10ft so 5ft budget is insufficient',
  );
  const rubble = findPath(state, { x: 6, y: 6 }, { x: 6, y: 7 }, 10, HERO_ID, maps);
  assert(rubble && rubble.costFt === 10, 'rubble entry costs 10ft');
}

// 4) 仅由边界墙阻挡的独立小地图（地面全部可走）
{
  const smallDef = MapDefinitionSchema.parse({
    kind: 'map',
    schemaVersion: 7,
    id: 'test.map.wall_only',
    version: 1,
    name: 'Wall Only',
    grid: { width: 2, height: 2, tileFt: 5, diagonal: 'flat', diagonalCorners: 'blocked' },
    tilesets: {
      ground: [
        { id: 'floor', walkable: true, costFt: 5, heightFt: 0, blocksSight: false },
      ],
      walls: [
        { id: 'none', heightFt: 0, blocksMovement: false, blocksSight: false },
        { id: 'solid', heightFt: null, blocksMovement: true, blocksSight: true },
      ],
    },
    layers: [
      {
        z: 1,
        ground: { base: 'floor', overlays: [] },
        walls: {
          horizontal: {
            base: 'none',
            overlays: [{ at: [0, 1], wall: 'solid' }],
          },
          vertical: { base: 'none', overlays: [] },
        },
      },
    ],
  });
  const small = compileMapDefinition(smallDef, { objects: content.objects });
  const smallState = {
    ...encounterDefault,
    map: { id: small.definition.id, version: 1, layerZ: 1, objects: [] },
    units: [],
  };
  const smallMaps = {
    get(id) {
      return id === small.definition.id ? small : undefined;
    },
    ids() {
      return [small.definition.id];
    },
  };
  assert(
    findPath(smallState, { x: 0, y: 0 }, { x: 0, y: 1 }, 5, 'mover', smallMaps) === null,
    'boundary wall blocks direct step',
  );
  const detour = findPath(smallState, { x: 0, y: 0 }, { x: 0, y: 1 }, 15, 'mover', smallMaps);
  assert(detour && detour.costFt === 15 && detour.path.length === 3, 'wall can be bypassed around');
}

// 5) RLE 二进制负载：inline / none / gzip 解码一致；损坏与错误 hash 被拒绝
{
  const input = tilesInput(map);
  const plain = encodeTileFile(input, 'none');
  const decodedPlain = decodeTileFile(plain.bytes);
  assert(decodedPlain.hash === plain.hash, 'plain hash stable');
  const gz = encodeTileFile(input, 'gzip', (bytes) => gzipSync(bytes));
  const decodedGz = decodeTileFile(gz.bytes, (bytes) => gunzipSync(bytes));
  assert(decodedGz.hash === gz.hash && gz.hash === plain.hash, 'gzip preserves logical hash');

  const inlineArr = tilesInput(map).layers[0];
  for (const [label, encoded] of [
    ['none', plain],
    ['gzip', gz],
  ]) {
    const definition = packedDefinition(map.definition, {
      file: 'goblin_warren.tiles',
      formatVersion: 1,
      compression: label,
      hash: encoded.hash,
    });
    const compiled = compileMapDefinition(definition, {
      objects: content.objects,
      readTiles: () => encoded.bytes,
    });
    for (const key of ['ground', 'horizontal', 'vertical']) {
      assert(
        compiled.layers[0][key === 'horizontal' ? 'horizontalWalls' : key === 'vertical' ? 'verticalWalls' : key].every(
          (value, index) => value === inlineArr[key][index],
        ),
        `${label} packed layer ${key} matches inline`,
      );
    }
    assert(
      compiled.layers[0].placements.length === layer.placements.length,
      `${label} packed placements match inline`,
    );
  }

  // 损坏文件（翻转末尾字节）
  const corrupted = new Uint8Array(plain.bytes);
  corrupted[corrupted.length - 1] ^= 0xff;
  let corruptedRejected = false;
  try {
    decodeTileFile(corrupted);
  } catch {
    corruptedRejected = true;
  }
  assert(corruptedRejected, 'corrupted binary rejected');

  // 错误 manifest hash
  const badDefinition = packedDefinition(map.definition, {
    file: 'goblin_warren.tiles',
    formatVersion: 1,
    compression: 'none',
    hash: '00000000',
  });
  let badHashRejected = false;
  try {
    compileMapDefinition(badDefinition, {
      objects: content.objects,
      readTiles: () => plain.bytes,
    });
  } catch (error) {
    badHashRejected = error instanceof MapLoadError && error.message.includes('hash mismatch');
  }
  assert(badHashRejected, 'manifest hash mismatch rejected');
}

// 6) 引擎移动/合法动作读取地图；确定性
{
  const engine = createBattleEngine(createDnd2024Ruleset({ maps }), {
    effects: content.effects,
  });
  const run = () => {
    let state = createEncounter(20261212, '2024', content);
    const legal = engine.legal(state);
    assert(!legal.moveCells.some((cell) => cell.x === 4 && cell.y === 4), 'chest cell not in legal moves');
    assert(!legal.moveCells.some((cell) => cell.x >= 11 || cell.y >= 11), 'wall border not reachable');
    const move = engine.applyCommand(state, {
      kind: 'Move',
      unitId: HERO_ID,
      to: { x: 5, y: 4 },
    });
    assert(move.accepted, `move rejected: ${move.reason ?? ''}`);
    state = move.state;
    return { state, hash: move.hash, events: JSON.stringify(move.events) };
  };
  const first = run();
  const second = run();
  assert(first.hash === second.hash && hashState(first.state) === first.hash, 'same hash across runs');
  assert(first.events === second.events, 'same event sequence across runs');
  console.log('MAP SMOKE OK', first.hash);
}

// 避免未使用 import 提示（instantiateObject 由场景使用，这里再显式验证一次）
assert(instantiateObject(layer.placements[0]).baseMaxHp > 0, 'placement instantiation available');
