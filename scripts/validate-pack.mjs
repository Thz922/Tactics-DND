import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, extname, join, relative } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { decodeTileFile } from '../engine/content/map-codec.ts';
import { checkValueScope } from '../engine/content/value-scope.ts';
import {
  diceCountOfTerms,
  parseDiceExpression,
} from '../engine/core/dice/index.ts';
import { SpellDefinitionSchema } from '../shared/spell.ts';
import { AnimationDefinitionSchema } from '../shared/animation.ts';
import { UnitDefinitionSchema, CharacterDefinitionSchema } from '../shared/actor.ts';
import { ItemDefinitionSchema } from '../shared/item.ts';
import { CampaignDefinitionSchema } from '../shared/campaign.ts';
import { ConditionDefinitionSchema } from '../shared/condition.ts';
import { AreaEffectDefinitionSchema } from '../shared/area-effect.ts';

/**
 * Sample resource-pack sanity checker.
 *
 * This is NOT the production content loader. It checks the parts the sample
 * pack relies on: manifest/envelope shape, IDs, references, map grid lengths,
 * and presentation asset keys.
 *
 * Usage:
 *   node scripts/validate-pack.mjs [packDir]
 * If no packDir is given, the bundled sample is checked.
 */

const DEFAULT_PACK = 'packs/builtin/dnd_5e';
const cliArgs = process.argv.slice(2).filter((arg) => !arg.startsWith('-'));
const packRoot = cliArgs.length > 0 ? cliArgs[cliArgs.length - 1] : DEFAULT_PACK;

const KINDS = {
  units: 'unit',
  characters: 'character',
  items: 'item',
  objects: 'object',
  spells: 'spell',
  conditions: 'condition',
  area_effects: 'area_effect',
  maps: 'map',
  effects: 'effect',
  triggers: 'trigger',
  campaigns: 'campaign',
};

const MANIFEST_FIELDS = new Set([
  'packFormat',
  'schemaVersion',
  'astVersion',
  'id',
  'version',
  'name',
  'ruleset',
  'priority',
  'dependencies',
  'overrides',
  'license',
  'authors',
  'description',
]);

const ASSET_DIRS = {
  token: 'tokens',
  tile: 'tiles',
  wall: 'walls',
  bg: 'backgrounds',
  item: 'items',
  object: 'objects',
  map: 'maps',
  ui: 'ui',
  animation: 'animations',
  area: 'areas',
  condition: 'conditions',
};

const ASSET_EXTS = ['.svg', '.png', '.webp'];
const ANIMATION_ASSET_EXTS = ['.json'];

const SPELL_ROOTS = new Set(['self', 'source', 'target', 'targets', 'area', 'args', 'spell']);
const errors = [];
const warnings = [];
const counts = Object.fromEntries(Object.values(KINDS).map((kind) => [kind, 0]));
const entities = new Map(); // id -> { entity, file, kind }
const byKind = Object.fromEntries(Object.values(KINDS).map((kind) => [kind, new Map()]));
const entityFiles = [];

function addError(code, message, file, path) {
  errors.push({ code, message, ...(file ? { file } : {}), ...(path ? { path } : {}) });
}

function addWarning(code, message, file, path) {
  warnings.push({ code, message, ...(file ? { file } : {}), ...(path ? { path } : {}) });
}

function rel(file) {
  return relative(process.cwd(), file).replaceAll('\\', '/');
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    addError('INVALID_JSON', `failed to parse JSON: ${error.message}`, rel(file));
    return null;
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function walkStrings(value, visit, path = '') {
  if (typeof value === 'string') {
    visit(value, path);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => walkStrings(item, visit, `${path}[${index}]`));
    return;
  }
  if (isPlainObject(value)) {
    for (const [key, child] of Object.entries(value)) {
      walkStrings(child, visit, path ? `${path}.${key}` : key);
    }
  }
}

function checkId(packId, kind, id, file) {
  if (typeof id !== 'string' || !id.startsWith(`${packId}.${kind}.`)) {
    addError('INVALID_ID', `id must start with "${packId}.${kind}."`, file, 'id');
    return false;
  }
  if (!/^[a-z][a-z0-9_]*$/.test(id.slice(`${packId}.${kind}.`.length))) {
    addError('INVALID_ID', 'id suffix must be snake_case', file, 'id');
    return false;
  }
  return true;
}

function checkRef(kind, id, file, path) {
  if (typeof id !== 'string' || id.length === 0) {
    addError('MISSING_REFERENCE', `missing ${kind} reference`, file, path);
    return;
  }
  if (!byKind[kind].has(id)) {
    addError('MISSING_REFERENCE', `unknown ${kind} id: ${id}`, file, path);
  }
}

function checkBackpack(backpack, file, path) {
  if (!isPlainObject(backpack)) return;
  const entries = backpack.entries;
  if (!Array.isArray(entries)) {
    addError('INVALID_BACKPACK', 'backpack.entries must be an array', file, `${path}.entries`);
    return;
  }
  entries.forEach((entry, index) => {
    if (!isPlainObject(entry)) {
      addError('INVALID_BACKPACK', 'backpack entry must be an object', file, `${path}.entries[${index}]`);
      return;
    }
    checkRef('item', entry.itemId, file, `${path}.entries[${index}].itemId`);
    if (entry.container) {
      checkBackpack(entry.container, file, `${path}.entries[${index}].container`);
    }
  });
}

function isCoord(value) {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    Number.isInteger(value[0]) &&
    Number.isInteger(value[1])
  );
}

/** base + 有序 overlay（矩形/单点）→ 行主序 tile 索引数组。 */
function paintPlane(plane, cols, rows, ids, valueKey, file, path, codePrefix) {
  if (!isPlainObject(plane)) {
    addError(`${codePrefix}_INVALID`, 'plane must be an object', file, path);
    return null;
  }
  const data = new Int32Array(cols * rows);
  const base = ids.get(plane.base);
  if (base === undefined) {
    addError(`${codePrefix}_INVALID`, `unknown base tile: ${plane.base}`, file, `${path}.base`);
    data.fill(0);
  } else {
    data.fill(base);
  }
  if (!Array.isArray(plane.overlays)) {
    addError(`${codePrefix}_INVALID`, 'overlays must be an array', file, `${path}.overlays`);
    return data;
  }
  plane.overlays.forEach((overlay, index) => {
    const overlayPath = `${path}.overlays[${index}]`;
    if (!isPlainObject(overlay)) {
      addError(`${codePrefix}_INVALID`, 'overlay must be an object', file, overlayPath);
      return;
    }
    let x1;
    let y1;
    let x2;
    let y2;
    if ('at' in overlay) {
      if (!isCoord(overlay.at)) {
        addError(`${codePrefix}_INVALID`, 'at must be [x, y]', file, `${overlayPath}.at`);
        return;
      }
      [x1, y1] = overlay.at;
      x2 = x1;
      y2 = y1;
    } else if ('from' in overlay && 'to' in overlay) {
      if (!isCoord(overlay.from) || !isCoord(overlay.to)) {
        addError(`${codePrefix}_INVALID`, 'from/to must be [x, y]', file, overlayPath);
        return;
      }
      [x1, y1] = overlay.from;
      [x2, y2] = overlay.to;
      if (x1 > x2 || y1 > y2) {
        addError(`${codePrefix}_INVALID`, 'rect from must be <= to', file, overlayPath);
        return;
      }
    } else {
      addError(`${codePrefix}_INVALID`, 'overlay needs at or from/to', file, overlayPath);
      return;
    }
    const tileId = overlay[valueKey];
    const tileIndex = typeof tileId === 'string' ? ids.get(tileId) : undefined;
    if (tileIndex === undefined) {
      addError(`${codePrefix}_INVALID`, `unknown tile: ${String(tileId)}`, file, `${overlayPath}.${valueKey}`);
      return;
    }
    if (x1 < 0 || y1 < 0 || x2 >= cols || y2 >= rows) {
      addError(`${codePrefix}_OUT_OF_BOUNDS`, 'overlay coordinates out of bounds', file, overlayPath);
      return;
    }
    for (let y = y1; y <= y2; y += 1) {
      data.fill(tileIndex, y * cols + x1, y * cols + x2 + 1);
    }
  });
  return data;
}

function canonicalEdge(x, y, edge) {
  if (edge === 'N') return `h:${x}:${y}`;
  if (edge === 'S') return `h:${x}:${y + 1}`;
  if (edge === 'W') return `v:${x}:${y}`;
  return `v:${x + 1}:${y}`;
}

// ---------------------------------------------------------------------------
// Manifest
// ---------------------------------------------------------------------------

if (!existsSync(packRoot) || !statSync(packRoot).isDirectory()) {
  addError('PACK_NOT_FOUND', `pack directory not found: ${packRoot}`);
}

const manifestPath = join(packRoot, 'pack.json');
const manifest = existsSync(manifestPath) ? readJson(manifestPath) : null;

if (!manifest) {
  if (!errors.some((error) => error.code === 'PACK_NOT_FOUND')) {
    addError('INVALID_MANIFEST', 'pack.json is missing or unreadable', rel(manifestPath));
  }
} else {
  for (const key of MANIFEST_FIELDS) {
    if (!(key in manifest)) {
      if (['name', 'ruleset', 'priority', 'dependencies', 'overrides', 'license', 'authors', 'description'].includes(key)) {
        continue;
      }
      addError('INVALID_MANIFEST', `missing required field: ${key}`, rel(manifestPath), key);
    }
  }
  for (const key of Object.keys(manifest)) {
    if (!MANIFEST_FIELDS.has(key)) {
      addError('INVALID_MANIFEST', `unknown manifest field: ${key}`, rel(manifestPath), key);
    }
  }
  if (manifest.packFormat !== 1) {
    addError('UNSUPPORTED_VERSION', 'packFormat must be 1', rel(manifestPath), 'packFormat');
  }
  if (!Number.isInteger(manifest.schemaVersion)) {
    addError('INVALID_MANIFEST', 'schemaVersion must be an integer', rel(manifestPath), 'schemaVersion');
  }
  if (!Number.isInteger(manifest.astVersion)) {
    addError('INVALID_MANIFEST', 'astVersion must be an integer', rel(manifestPath), 'astVersion');
  }
  if (typeof manifest.id !== 'string' || !/^[a-z][a-z0-9_]*$/.test(manifest.id)) {
    addError('INVALID_ID', 'pack id must match [a-z][a-z0-9_]*', rel(manifestPath), 'id');
  }
  if (typeof manifest.version !== 'string' || manifest.version.length === 0) {
    addError('INVALID_MANIFEST', 'version must be a non-empty string', rel(manifestPath), 'version');
  }
  if (manifest.ruleset !== '2014' && manifest.ruleset !== '2024') {
    addError('INVALID_MANIFEST', 'ruleset must be "2014" or "2024"', rel(manifestPath), 'ruleset');
  }
  if (!Array.isArray(manifest.dependencies)) {
    addError('INVALID_MANIFEST', 'dependencies must be an array', rel(manifestPath), 'dependencies');
  }
  if (!Array.isArray(manifest.overrides)) {
    addError('INVALID_MANIFEST', 'overrides must be an array', rel(manifestPath), 'overrides');
  }
  if (!isPlainObject(manifest.license) || typeof manifest.license.id !== 'string') {
    addError('INVALID_MANIFEST', 'license must be an object with an id', rel(manifestPath), 'license');
  }
}

// ---------------------------------------------------------------------------
// Entities
// ---------------------------------------------------------------------------

for (const [dirName, kind] of Object.entries(KINDS)) {
  const dir = join(packRoot, dirName);
  if (!existsSync(dir) || !statSync(dir).isDirectory()) continue;
  for (const entry of readdirSync(dir).sort()) {
    if (!entry.endsWith('.json')) continue;
    const file = join(dir, entry);
    entityFiles.push(file);
    const data = readJson(file);
    if (!data) continue;

    if (!isPlainObject(data)) {
      addError('INVALID_SCHEMA', 'entity must be a JSON object', rel(file));
      continue;
    }
    if (data.kind !== kind) {
      addError('KIND_MISMATCH', `expected kind "${kind}", got "${data.kind}"`, rel(file), 'kind');
      continue;
    }
    if (manifest && data.schemaVersion !== manifest.schemaVersion) {
      addError('UNSUPPORTED_VERSION', `schemaVersion must equal manifest (${manifest.schemaVersion})`, rel(file), 'schemaVersion');
    }
    if (!Number.isInteger(data.version) || data.version <= 0) {
      addError('INVALID_SCHEMA', 'version must be a positive integer', rel(file), 'version');
    }
    if (typeof data.name !== 'string' || data.name.length === 0) {
      addError('INVALID_SCHEMA', 'name must be a non-empty string', rel(file), 'name');
    }
    if (manifest && 'ruleset' in data && data.ruleset !== manifest.ruleset) {
      addError('INVALID_SCHEMA', 'entity ruleset must match manifest', rel(file), 'ruleset');
    }
    if (manifest && checkId(manifest.id, kind, data.id, rel(file))) {
      if (entities.has(data.id)) {
        addError('DUPLICATE_ID', `duplicate id: ${data.id}`, rel(file), 'id');
      } else {
        entities.set(data.id, { entity: data, file: rel(file), kind });
        byKind[kind].set(data.id, { entity: data, file: rel(file) });
        counts[kind] += 1;
      }
    }
  }
}

// ---------------------------------------------------------------------------
// References
// ---------------------------------------------------------------------------

for (const { entity, file, kind } of entities.values()) {
  if (kind === 'unit' || kind === 'character') {
    if (kind === 'unit') reportZod(UnitDefinitionSchema, entity, file, 'INVALID_UNIT');
    if (kind === 'character') reportZod(CharacterDefinitionSchema, entity, file, 'INVALID_CHARACTER');
    if (kind === 'character') {
      checkRef('unit', entity.unitId, file, 'unitId');
    }
    if (Array.isArray(entity.equipment)) {
      entity.equipment.forEach((entry, index) => {
        checkRef('item', entry?.itemId, file, `equipment[${index}].itemId`);
      });
    } else if (entity.equipment !== undefined) {
      addError('INVALID_SCHEMA', 'equipment must be an array', file, 'equipment');
    }
    if (entity.backpack) checkBackpack(entity.backpack, file, 'backpack');
    if (kind === 'character' && isPlainObject(entity.spellcasting)) {
      const sources = Array.isArray(entity.spellcasting.sources) ? entity.spellcasting.sources : [];
      const classIds = new Set();
      sources.forEach((source, sourceIndex) => {
        if (isPlainObject(source)) {
          classIds.add(source.classId);
          (Array.isArray(source.known) ? source.known : []).forEach((spellId, index) =>
            checkRef('spell', spellId, file, `spellcasting.sources[${sourceIndex}].known[${index}]`),
          );
          (Array.isArray(source.prepared) ? source.prepared : []).forEach((spellId, index) =>
            checkRef('spell', spellId, file, `spellcasting.sources[${sourceIndex}].prepared[${index}]`),
          );
        }
      });
      const poolIds = new Set();
      (Array.isArray(entity.spellcasting.slots) ? entity.spellcasting.slots : []).forEach((pool, poolIndex) => {
        if (!isPlainObject(pool)) return;
        if (poolIds.has(pool.id)) {
          addError('INVALID_CHARACTER', `duplicate spell slot pool ${pool.id}`, file, `spellcasting.slots[${poolIndex}].id`);
        }
        poolIds.add(pool.id);
        if (pool.classId !== null && !classIds.has(pool.classId)) {
          addError('INVALID_CHARACTER', `unknown spellcasting source ${pool.classId}`, file, `spellcasting.slots[${poolIndex}].classId`);
        }
      });
    }
  }

  if (kind === 'item') {
    reportZod(ItemDefinitionSchema, entity, file, 'INVALID_ITEM');
    if (Array.isArray(entity.effects)) {
      entity.effects.forEach((effect, index) => {
        if (isPlainObject(effect) && typeof effect.effectId === 'string') {
          checkRef('effect', effect.effectId, file, `effects[${index}].effectId`);
        } else if (!isPlainObject(effect) || !Array.isArray(effect.actions)) {
          addError('INVALID_SCHEMA', 'effect entry must have effectId or actions', file, `effects[${index}]`);
        }
      });
    } else if (entity.effects !== undefined) {
      addError('INVALID_SCHEMA', 'effects must be an array', file, 'effects');
    }
  }

  if (kind === 'object') {
    if (entity.backpack) checkBackpack(entity.backpack, file, 'backpack');
    if (Array.isArray(entity.interactions)) {
      entity.interactions.forEach((interaction, index) => {
        if (interaction?.effectId) checkRef('effect', interaction.effectId, file, `interactions[${index}].effectId`);
        if (interaction?.triggerId) checkRef('trigger', interaction.triggerId, file, `interactions[${index}].triggerId`);
      });
    }
  }

  if (kind === 'effect') {
    validateEffectEntity(entity, file);
  }

  if (kind === 'condition') {
    validateConditionEntity(entity, file);
  }

  if (kind === 'area_effect') {
    validateAreaEffectEntity(entity, file);
  }

  if (kind === 'spell') {
    validateSpellEntity(entity, file);
  }

  if (kind === 'campaign') {
    validateCampaignEntity(entity, file);
  }

  if (kind === 'map') {
    const width = entity.grid?.width;
    const height = entity.grid?.height;
    const dimsOk =
      Number.isInteger(width) &&
      Number.isInteger(height) &&
      width > 0 &&
      height > 0 &&
      width <= 256 &&
      height <= 256;
    if (!dimsOk) {
      addError('MAP_DIMENSIONS', 'grid.width and grid.height must be integers 1..256', file, 'grid');
    }
    const groundTiles = entity.tilesets?.ground;
    const wallTiles = entity.tilesets?.walls;
    const groundIds = new Map();
    const wallIds = new Map();
    if (!Array.isArray(groundTiles) || groundTiles.length === 0) {
      addError('INVALID_TILESET', 'tilesets.ground must be a non-empty array', file, 'tilesets.ground');
    } else {
      groundTiles.forEach((tile, index) => {
        if (typeof tile?.id !== 'string' || tile.id.length === 0) {
          addError('INVALID_TILESET', 'ground tile id is required', file, `tilesets.ground[${index}].id`);
        } else if (groundIds.has(tile.id)) {
          addError('INVALID_TILESET', `duplicate ground tile id: ${tile.id}`, file, `tilesets.ground[${index}].id`);
        } else {
          groundIds.set(tile.id, index);
        }
      });
    }
    if (!Array.isArray(wallTiles) || wallTiles.length === 0) {
      addError('INVALID_TILESET', 'tilesets.walls must be a non-empty array', file, 'tilesets.walls');
    } else {
      wallTiles.forEach((tile, index) => {
        if (typeof tile?.id !== 'string' || tile.id.length === 0) {
          addError('INVALID_TILESET', 'wall tile id is required', file, `tilesets.walls[${index}].id`);
        } else if (wallIds.has(tile.id)) {
          addError('INVALID_TILESET', `duplicate wall tile id: ${tile.id}`, file, `tilesets.walls[${index}].id`);
        } else {
          wallIds.set(tile.id, index);
        }
      });
    }
    if (Array.isArray(wallTiles) && wallTiles[0]?.id !== 'none') {
      addWarning('INVALID_TILESET', 'tilesets.walls[0] is conventionally "none"', file, 'tilesets.walls[0].id');
    }

    const layers = Array.isArray(entity.layers) ? entity.layers : [];
    if (layers.length === 0) addError('INVALID_MAP', 'layers must be non-empty', file, 'layers');
    const external = isPlainObject(entity.tiles);
    let decodedTiles = null;
    if (external) {
      const tiles = entity.tiles;
      if (
        typeof tiles.file !== 'string' ||
        !/^[A-Za-z0-9_.-]+\.tiles$/.test(tiles.file) ||
        tiles.formatVersion !== 1 ||
        !['none', 'gzip'].includes(tiles.compression) ||
        typeof tiles.hash !== 'string' ||
        !/^[0-9a-f]{8}$/.test(tiles.hash)
      ) {
        addError('TILES_MANIFEST_INVALID', 'invalid tiles reference', file, 'tiles');
      } else {
        const tileFile = join(dirname(file), tiles.file);
        if (!existsSync(tileFile)) {
          addError('TILES_FILE_MISSING', `tile file not found: ${tiles.file}`, file, 'tiles.file');
        } else {
          try {
            const decoded = decodeTileFile(readFileSync(tileFile), (bytes) => gunzipSync(bytes));
            if (
              !dimsOk ||
              decoded.width !== width ||
              decoded.height !== height ||
              decoded.tileFt !== entity.grid?.tileFt ||
              decoded.groundTypeCount !== groundTiles.length ||
              decoded.wallTypeCount !== wallTiles.length ||
              decoded.layers.length !== layers.length
            ) {
              addError('TILES_HEADER_INVALID', 'tile header does not match map metadata', file, 'tiles');
            }
            if (decoded.compression !== tiles.compression) {
              addError('TILES_HEADER_INVALID', 'compression does not match manifest', file, 'tiles.compression');
            }
            if (decoded.hash !== tiles.hash) {
              addError('TILES_HASH_MISMATCH', `hash mismatch: file ${decoded.hash}, manifest ${tiles.hash}`, file, 'tiles.hash');
            }
            decodedTiles = decoded;
          } catch (error) {
            addError('TILES_FILE_INVALID', error instanceof Error ? error.message : String(error), file, 'tiles.file');
          }
        }
      }
    }

    const zSeen = new Set();
    const placementIds = new Set();
    layers.forEach((layer, layerIndex) => {
      const layerPath = `layers[${layerIndex}]`;
      if (zSeen.has(layer.z)) addError('INVALID_MAP', `duplicate layer z: ${layer.z}`, file, `${layerPath}.z`);
      zSeen.add(layer.z);

      let ground = null;
      let horizontalWalls = null;
      let verticalWalls = null;
      if (external) {
        if (layer.ground !== undefined || layer.walls !== undefined) {
          addError('TILES_SOURCE_CONFLICT', 'layer must not inline ground/walls when tiles is used', file, layerPath);
        }
        const decodedLayer = decodedTiles?.layers?.find((candidate) => candidate.z === layer.z);
        if (decodedLayer) {
          ground = decodedLayer.ground;
          horizontalWalls = decodedLayer.horizontal;
          verticalWalls = decodedLayer.vertical;
        }
      } else if (dimsOk) {
        if (!isPlainObject(layer.ground)) {
          addError('INVALID_GRID', 'layer.ground is required', file, `${layerPath}.ground`);
        } else {
          ground = paintPlane(layer.ground, width, height, groundIds, 'tile', file, `${layerPath}.ground`, 'GROUND');
        }
        if (!isPlainObject(layer.walls)) {
          addError('INVALID_GRID', 'layer.walls is required', file, `${layerPath}.walls`);
        } else {
          horizontalWalls = paintPlane(
            layer.walls.horizontal,
            width,
            height + 1,
            wallIds,
            'wall',
            file,
            `${layerPath}.walls.horizontal`,
            'WALL',
          );
          verticalWalls = paintPlane(
            layer.walls.vertical,
            width + 1,
            height,
            wallIds,
            'wall',
            file,
            `${layerPath}.walls.vertical`,
            'WALL',
          );
        }
      }

      const occupiedCells = new Set();
      const occupiedEdges = new Set();
      const objects = Array.isArray(layer.objects) ? layer.objects : [];
      objects.forEach((object, objectIndex) => {
        const objectPath = `${layerPath}.objects[${objectIndex}]`;
        if (placementIds.has(object.id)) {
          addError('DUPLICATE_PLACEMENT_ID', `duplicate placement id: ${object.id}`, file, `${objectPath}.id`);
        }
        placementIds.add(object.id);
        const inBounds =
          dimsOk &&
          Number.isInteger(object.x) &&
          Number.isInteger(object.y) &&
          object.x >= 0 &&
          object.y >= 0 &&
          object.x < width &&
          object.y < height;
        if (!inBounds) {
          addError('OBJECT_PLACEMENT_INVALID', 'object placement is out of bounds', file, objectPath);
          return;
        }
        if (object.edge && !['N', 'E', 'S', 'W'].includes(object.edge)) {
          addError('OBJECT_PLACEMENT_INVALID', 'edge must be N/E/S/W', file, `${objectPath}.edge`);
        }
        if (typeof object.objectId !== 'string') {
          addError('OBJECT_PLACEMENT_INVALID', 'objectId is required', file, objectPath);
          return;
        }
        checkRef('object', object.objectId, file, `${objectPath}.objectId`);
        const content = byKind.object.get(object.objectId)?.entity;
        if (content) {
          if (object.edge) {
            if (!content.blocksEdge || content.occupiesCell) {
              addError('OBJECT_PLACEMENT_CONFLICT', 'edge placement requires blocksEdge object', file, objectPath);
            }
            const key = canonicalEdge(object.x, object.y, object.edge);
            if (occupiedEdges.has(key)) {
              addError('OBJECT_PLACEMENT_CONFLICT', `duplicate object on edge ${key}`, file, objectPath);
            }
            occupiedEdges.add(key);
          } else {
            if (!content.occupiesCell || content.blocksEdge) {
              addError('OBJECT_PLACEMENT_CONFLICT', 'cell placement requires occupiesCell object', file, objectPath);
            }
            const key = `${object.x},${object.y}`;
            if (occupiedCells.has(key)) {
              addError('OBJECT_PLACEMENT_CONFLICT', `duplicate object on cell ${key}`, file, objectPath);
            }
            occupiedCells.add(key);
          }
        }
      });

      const spawns = Array.isArray(layer.spawns) ? layer.spawns : [];
      spawns.forEach((spawn, spawnIndex) => {
        const spawnPath = `${layerPath}.spawns[${spawnIndex}]`;
        if (!dimsOk || !Number.isInteger(spawn.x) || !Number.isInteger(spawn.y) || spawn.x < 0 || spawn.y < 0 || spawn.x >= width || spawn.y >= height) {
          addError('SPAWN_INVALID', 'spawn is out of bounds', file, spawnPath);
        } else {
          if (occupiedCells.has(`${spawn.x},${spawn.y}`)) {
            addError('SPAWN_INVALID', 'spawn cell is occupied by a cell object', file, spawnPath);
          }
          if (ground && Array.isArray(groundTiles)) {
            const tile = groundTiles[ground[spawn.y * width + spawn.x]];
            if (!tile || tile.walkable === false) {
              addError('SPAWN_INVALID', 'spawn cell is not walkable', file, spawnPath);
            }
          }
        }
        if (typeof spawn.ref === 'string') {
          if (!byKind.character.has(spawn.ref) && !byKind.unit.has(spawn.ref)) {
            addError('SPAWN_REF_MISSING', `unknown character/unit id: ${spawn.ref}`, file, `${spawnPath}.ref`);
          }
        } else {
          addError('SPAWN_INVALID', 'spawn ref is required', file, `${spawnPath}.ref`);
        }
      });

      const triggers = Array.isArray(layer.triggers) ? layer.triggers : [];
      triggers.forEach((trigger, triggerIndex) => {
        if (trigger?.triggerId) checkRef('trigger', trigger.triggerId, file, `${layerPath}.triggers[${triggerIndex}].triggerId`);
        else addError('TRIGGER_REF_MISSING', 'triggerId is required', file, `${layerPath}.triggers[${triggerIndex}]`);
      });
    });
  }
}

function reportZod(schema, entity, file, code) {
  const parsed = schema.safeParse(entity);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const location = issue.path.length > 0 ? issue.path.join('.') : '<root>';
      addError(code, issue.message, file, location);
    }
    return null;
  }
  return parsed.data;
}

function validateCampaignEntity(entity, file) {
  const campaign = reportZod(CampaignDefinitionSchema, entity, file, 'INVALID_CAMPAIGN');
  if (!campaign) return;
  const mapEntry = byKind.map.get(campaign.map.mapId);
  if (!mapEntry) {
    addError('MISSING_REFERENCE', `unknown map ${campaign.map.mapId}`, file, 'map.mapId');
  } else {
    const layers = Array.isArray(mapEntry.entity.layers) ? mapEntry.entity.layers : [];
    const layer = layers.find((entry) => entry.z === campaign.map.layerZ);
    if (!layer) {
      addError('INVALID_CAMPAIGN', `map layer z=${campaign.map.layerZ} not found`, file, 'map.layerZ');
    } else {
      const spawns = Array.isArray(layer.spawns) ? layer.spawns : [];
      const ids = new Set();
      const cells = new Set();
      const checkActor = (actor, path, kind) => {
        if (ids.has(actor.id)) addError('INVALID_CAMPAIGN', `duplicate actor id ${actor.id}`, file, `${path}.id`);
        ids.add(actor.id);
        if (kind === 'player') checkRef('character', actor.characterId, file, `${path}.characterId`);
        else checkRef('unit', actor.unitId, file, `${path}.unitId`);
        let x;
        let y;
        if ('spawnRef' in actor.spawn) {
          const matches = spawns.filter((spawn) => spawn.ref === actor.spawn.spawnRef);
          if (matches.length !== 1) {
            addError('INVALID_CAMPAIGN', `spawnRef must match exactly one map spawn: ${actor.spawn.spawnRef}`, file, `${path}.spawn.spawnRef`);
            return;
          }
          x = matches[0].x;
          y = matches[0].y;
        } else {
          x = actor.spawn.x;
          y = actor.spawn.y;
        }
        const width = mapEntry.entity.grid?.width;
        const height = mapEntry.entity.grid?.height;
        if (Number.isInteger(width) && Number.isInteger(height) && (x < 0 || y < 0 || x >= width || y >= height)) {
          addError('INVALID_CAMPAIGN', 'actor spawn out of bounds', file, `${path}.spawn`);
          return;
        }
        const key = `${x},${y}`;
        if (cells.has(key)) addError('INVALID_CAMPAIGN', `duplicate actor position ${key}`, file, `${path}.spawn`);
        cells.add(key);
      };
      campaign.players.forEach((actor, index) => checkActor(actor, `players[${index}]`, 'player'));
      campaign.enemies.forEach((actor, index) => checkActor(actor, `enemies[${index}]`, 'enemy'));
    }
  }
  const downloadIds = new Set();
  campaign.requirements.downloads.forEach((download, index) => {
    if (downloadIds.has(download.id)) {
      addError('INVALID_CAMPAIGN', `duplicate download id ${download.id}`, file, `requirements.downloads[${index}].id`);
    }
    downloadIds.add(download.id);
  });
}

function validateSpellEntity(entity, file) {
  const parsed = SpellDefinitionSchema.safeParse(entity);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const location = issue.path.length > 0 ? issue.path.join('.') : '<root>';
      addError('INVALID_SPELL', issue.message, file, location);
    }
    return;
  }
  const spell = parsed.data;
  if (spell.ruleset !== undefined && spell.ruleset !== '2024') {
    addError('INVALID_SPELL', `unsupported ruleset ${spell.ruleset}`, file, 'ruleset');
  }
  const material = spell.components.material;
  if (material?.itemId) checkRef('item', material.itemId, file, 'components.material.itemId');
  const clauseIds = new Set();

  const checkExpr = (expr, path, vars) => {
    const scopeErrors = [];
    checkValueScope(expr, path, scopeErrors, SPELL_ROOTS, vars);
    for (const message of scopeErrors) addError('INVALID_SPELL_SCOPE', message, file, path);
  };

  const checkAmount = (amount, path, vars) => {
    if (typeof amount === 'string') {
      const dice = parseDiceExpression(amount);
      if (!dice.ok) addError('INVALID_SCALING', `invalid dice expression: ${dice.reason}`, file, path);
      return;
    }
    if (amount && typeof amount === 'object' && 'base' in amount) {
      const base = parseDiceExpression(amount.base);
      if (!base.ok) addError('INVALID_SCALING', `invalid base dice: ${base.reason}`, file, `${path}.base`);
      const baseDice = base.ok ? diceCountOfTerms(base.terms) : 0;
      if (amount.bonus !== undefined) checkExpr(amount.bonus, `${path}.bonus`, vars);
      if (!amount.scaling) return;
      if (amount.scaling.metric === 'slotLevel') {
        if (spell.level < 1) addError('INVALID_SCALING', 'slotLevel scaling requires level >= 1', file, `${path}.scaling`);
        const step = parseDiceExpression(amount.scaling.perStep);
        if (!step.ok) addError('INVALID_SCALING', `invalid perStep dice: ${step.reason}`, file, `${path}.scaling.perStep`);
        const maxSteps = Math.max(0, 9 - spell.level);
        if (baseDice + (step.ok ? diceCountOfTerms(step.terms) : 0) * maxSteps > 400) {
          addError('INVALID_SCALING', 'scaled dice exceed limit', file, path);
        }
      } else {
        if (spell.level !== 0) addError('INVALID_SCALING', 'characterLevel scaling requires a cantrip', file, `${path}.scaling`);
        let previous = 0;
        amount.scaling.thresholds.forEach((threshold, index) => {
          if (threshold <= previous) addError('INVALID_SCALING', 'thresholds must be strictly increasing', file, `${path}.scaling.thresholds[${index}]`);
          previous = threshold;
        });
        const step = parseDiceExpression(amount.scaling.perStep);
        if (!step.ok) addError('INVALID_SCALING', `invalid perStep dice: ${step.reason}`, file, `${path}.scaling.perStep`);
      }
      return;
    }
    checkExpr(amount, path, vars);
  };

  const checkActions = (actions, path, vars) => {
    actions.forEach((action, index) => {
      const actionPath = `${path}[${index}]`;
      if (action.op === 'damage') {
        checkExpr(action.target, `${actionPath}.target`, vars);
        action.parts.forEach((part, partIndex) =>
          checkAmount(part.amount, `${actionPath}.parts[${partIndex}].amount`, vars),
        );
      } else if (action.op === 'heal') {
        checkExpr(action.target, `${actionPath}.target`, vars);
        checkAmount(action.amount, `${actionPath}.amount`, vars);
      } else if (validateSharedActionOp(action, file, actionPath)) {
        // extended action op validated above
      } else if (action.op === 'forEach') {
        const over = action.over;
        const okOver =
          over && typeof over === 'object' && 'ref' in over &&
          (over.ref === '$area.units' || over.ref === '$targets');
        if (!okOver) addError('INVALID_SPELL', 'spell forEach over must be $area.units or $targets', file, `${actionPath}.over`);
        checkExpr(over, `${actionPath}.over`, vars);
        if (vars.has(action.as)) addError('INVALID_SPELL', `loop variable $${action.as} already bound`, file, `${actionPath}.as`);
        const next = new Set(vars);
        next.add(action.as);
        checkActions(action.actions, `${actionPath}.actions`, next);
      }
    });
  };

  spell.effects.forEach((clause, index) => {
    const path = `effects[${index}]`;
    if (clauseIds.has(clause.id)) addError('INVALID_SPELL', `duplicate clause id ${clause.id}`, file, `${path}.id`);
    clauseIds.add(clause.id);
    if (clause.condition !== undefined) checkExpr(clause.condition, `${path}.condition`, new Set());
    if (clause.actions) checkActions(clause.actions, `${path}.actions`, new Set());
    if (clause.effectId) checkRef('effect', clause.effectId, file, `${path}.effectId`);
  });
}

function validateTriggerNode(node, file, path) {
  if (!isPlainObject(node)) {
    addError('INVALID_TRIGGER', 'trigger node must be an object', file, path);
    return;
  }
  if ('event' in node) {
    const events = Array.isArray(node.event) ? node.event : [node.event];
    if (events.length === 0 || events.some((event) => typeof event !== 'string' || event.length === 0)) {
      addError('INVALID_TRIGGER', 'trigger leaf event must be a non-empty string or array', file, `${path}.event`);
    }
    return;
  }
  if (node.op === 'all' || node.op === 'any') {
    if (!Array.isArray(node.args) || node.args.length === 0) {
      addError('INVALID_TRIGGER', `trigger ${node.op} requires non-empty args`, file, `${path}.args`);
      return;
    }
    node.args.forEach((child, index) => validateTriggerNode(child, file, `${path}.args[${index}]`));
    return;
  }
  if (node.op === 'not') {
    validateTriggerNode(node.arg, file, `${path}.arg`);
    return;
  }
  addError('INVALID_TRIGGER', 'trigger node must be a leaf or all/any/not group', file, path);
}

function validateAmountExpr(amount, file, path) {
  if (typeof amount === 'string' && amount.trim().length > 0) return;
  if (isPlainObject(amount)) return;
  addError('INVALID_AMOUNT_EXPR', 'amount must be a dice expression string or value expression object', file, path);
}


function validateSharedActionOp(action, file, path) {
  if (!isPlainObject(action) || typeof action.op !== 'string') {
    addError('INVALID_SCHEMA', 'action must be an object with op', file, path);
    return true;
  }
  switch (action.op) {
    case 'applyCondition':
      if (typeof action.conditionId !== 'string') addError('INVALID_SCHEMA', 'applyCondition requires conditionId', file, `${path}.conditionId`);
      else checkRef('condition', action.conditionId, file, `${path}.conditionId`);
      if (isPlainObject(action.duration) && action.duration.kind === 'instant') {
        addError('INVALID_SCHEMA', 'persistent condition duration cannot be instant', file, `${path}.duration`);
      }
      return true;
    case 'changeConditionLevel':
      if (typeof action.conditionId !== 'string') addError('INVALID_SCHEMA', 'changeConditionLevel requires conditionId', file, `${path}.conditionId`);
      else checkRef('condition', action.conditionId, file, `${path}.conditionId`);
      if (action.mode !== undefined && action.mode !== 'set' && action.mode !== 'add') addError('INVALID_SCHEMA', 'changeConditionLevel mode must be set or add', file, `${path}.mode`);
      return true;
    case 'removeCondition':
      if (typeof action.conditionId !== 'string') addError('INVALID_SCHEMA', 'removeCondition requires conditionId', file, `${path}.conditionId`);
      else checkRef('condition', action.conditionId, file, `${path}.conditionId`);
      return true;
    case 'createAreaEffect':
      if (typeof action.areaId !== 'string') addError('INVALID_SCHEMA', 'createAreaEffect requires areaId', file, `${path}.areaId`);
      else checkRef('area_effect', action.areaId, file, `${path}.areaId`);
      if (action.duration && action.duration.kind === 'instant') addError('INVALID_SCHEMA', 'persistent area effect duration cannot be instant', file, `${path}.duration`);
      return true;
    case 'moveAreaEffect':
    case 'removeAreaEffect':
    case 'pushUnit':
    case 'damageObject':
      return true;
    default:
      return false;
  }
}

function validateConditionEntity(entity, file) {
  const parsed = reportZod(ConditionDefinitionSchema, entity, file, 'INVALID_CONDITION');
  if (!parsed) return;
  parsed.levels.forEach((level, levelIndex) => {
    level.rules.forEach((rule, ruleIndex) => {
      const path = `levels[${levelIndex}].rules[${ruleIndex}]`;
      validateTriggerNode(rule.trigger, file, `${path}.trigger`);
      walkActions(rule.actions, (action, actionPath) => {
        validateSharedActionOp(action, file, actionPath);
      }, `${path}.actions`);
    });
  });
}

function validateAreaEffectEntity(entity, file) {
  const parsed = reportZod(AreaEffectDefinitionSchema, entity, file, 'INVALID_AREA_EFFECT');
  if (!parsed) return;
  parsed.rules.forEach((rule, ruleIndex) => {
    const path = `rules[${ruleIndex}]`;
    validateTriggerNode(rule.trigger, file, `${path}.trigger`);
    walkActions(rule.actions, (action, actionPath) => {
      validateSharedActionOp(action, file, actionPath);
    }, `${path}.actions`);
  });
}

function validateEffectEntity(entity, file) {
  validateTriggerNode(entity.trigger, file, 'trigger');
  if (!Array.isArray(entity.actions) || entity.actions.length === 0) {
    addError('INVALID_SCHEMA', 'effect actions must be a non-empty array', file, 'actions');
    return;
  }
  walkActions(entity.actions, (action, path) => {
    if (!isPlainObject(action) || typeof action.op !== 'string') {
      addError('INVALID_SCHEMA', 'action must be an object with op', file, path);
      return;
    }
    if (action.op === 'damage') {
      if (!Array.isArray(action.parts) || action.parts.length === 0) {
        addError('INVALID_SCHEMA', 'damage requires non-empty parts array', file, `${path}.parts`);
      } else {
        action.parts.forEach((part, index) => {
          if (!isPlainObject(part) || typeof part.damageType !== 'string' || part.damageType.length === 0) {
            addError('INVALID_SCHEMA', 'damage part requires damageType', file, `${path}.parts[${index}].damageType`);
          }
          validateAmountExpr(part?.amount, file, `${path}.parts[${index}].amount`);
        });
      }
      return;
    }
    if (action.op === 'heal') {
      validateAmountExpr(action.amount, file, `${path}.amount`);
      return;
    }
    if (action.op === 'forEach') {
      if (typeof action.as !== 'string' || !Array.isArray(action.actions) || !Number.isInteger(action.max)) {
        addError('INVALID_SCHEMA', 'forEach requires over/as/max/actions', file, path);
      }
      return;
    }
    if (action.op === 'useEffect' && action.effectId) {
      checkRef('effect', action.effectId, file, `${path}.effectId`);
      return;
    }
    if (validateSharedActionOp(action, file, path)) return;
    addError('UNSUPPORTED_ACTION', `unsupported effect action op ${action.op}`, file, `${path}.op`);
  });
}

function walkActions(actions, visit, path = 'actions') {
  if (!Array.isArray(actions)) return;
  actions.forEach((action, index) => {
    if (!isPlainObject(action)) return;
    const actionPath = `${path}[${index}]`;
    visit(action, actionPath);
    if (Array.isArray(action.actions)) walkActions(action.actions, visit, `${actionPath}.actions`);
    if (Array.isArray(action.args)) {
      for (const [key, value] of Object.entries(action.args)) {
        if (Array.isArray(value)) walkActions(value, visit, `${actionPath}.args.${key}`);
      }
    }
  });
}

// ---------------------------------------------------------------------------
// Animations (assets/animations/*.json)
// ---------------------------------------------------------------------------

const animations = [];
if (manifest && typeof manifest.id === 'string') {
  const animationDir = join(packRoot, 'assets', 'animations');
  if (existsSync(animationDir) && statSync(animationDir).isDirectory()) {
    const animationIds = new Set();
    for (const entry of readdirSync(animationDir).sort()) {
      if (!entry.toLowerCase().endsWith('.json')) continue;
      const file = join(animationDir, entry);
      const raw = readJson(file);
      if (!raw) continue;
      const parsed = reportZod(
        AnimationDefinitionSchema,
        raw,
        rel(file),
        'INVALID_ANIMATION',
      );
      if (!parsed) continue;
      const idPrefix = `${manifest.id}:animation.`;
      if (!parsed.id.startsWith(idPrefix)) {
        addError('INVALID_ID', `animation id must start with "${idPrefix}"`, rel(file), 'id');
      }
      const expectedName = entry.replace(/\.json$/i, '');
      if (parsed.id.slice(idPrefix.length) !== expectedName) {
        addError(
          'INVALID_ID',
          `animation file name must match id suffix "${expectedName}"`,
          rel(file),
          'id',
        );
      }
      if (animationIds.has(parsed.id)) {
        addError('DUPLICATE_ID', `duplicate animation id: ${parsed.id}`, rel(file), 'id');
        continue;
      }
      animationIds.add(parsed.id);
      animations.push({ animation: parsed, file: rel(file) });
    }
    for (const { animation, file } of animations) {
      for (const [index, trigger] of (animation.triggers ?? []).entries()) {
        if (!animationIds.has(trigger.animation)) {
          addError(
            'MISSING_REFERENCE',
            `unknown animation ${trigger.animation}`,
            file,
            `triggers[${index}].animation`,
          );
        }
      }
      for (const [index, binding] of (animation.bindings ?? []).entries()) {
        if (binding.kind === 'spell' && !byKind.spell.has(binding.id)) {
          addError('MISSING_REFERENCE', `unknown spell ${binding.id}`, file, `bindings[${index}].id`);
        } else if (binding.kind === 'effect' && !byKind.effect.has(binding.id)) {
          addError('MISSING_REFERENCE', `unknown effect ${binding.id}`, file, `bindings[${index}].id`);
        } else if (binding.kind === 'item' && !byKind.item.has(binding.id)) {
          addError('MISSING_REFERENCE', `unknown item ${binding.id}`, file, `bindings[${index}].id`);
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Assets
// ---------------------------------------------------------------------------

const assetRefs = [];
if (manifest && typeof manifest.id === 'string') {
  const seen = new Set();
  for (const { entity, file } of entities.values()) {
    walkStrings(entity, (value, path) => {
      if (!value.startsWith(`${manifest.id}:`)) return;
      if (seen.has(value)) return;
      seen.add(value);
      assetRefs.push({ key: value, file, path });
    });
  }
  for (const ref of assetRefs) {
    const key = ref.key.slice(manifest.id.length + 1);
    const dot = key.indexOf('.');
    if (dot <= 0) {
      addWarning('INVALID_ASSET_KEY', `asset key must be <prefix>.<name>: ${ref.key}`, ref.file, ref.path);
      continue;
    }
    const prefix = key.slice(0, dot);
    const name = key.slice(dot + 1);
    const dir = ASSET_DIRS[prefix];
    if (!dir) {
      addWarning('INVALID_ASSET_KEY', `unknown asset prefix "${prefix}" in ${ref.key}`, ref.file, ref.path);
      continue;
    }
    if (!/^[a-z][a-z0-9_]*$/.test(name)) {
      addWarning('INVALID_ASSET_KEY', `asset name must be snake_case: ${ref.key}`, ref.file, ref.path);
      continue;
    }
    const exts = prefix === 'animation' ? ANIMATION_ASSET_EXTS : ASSET_EXTS;
    const found = exts.some((ext) => existsSync(join(packRoot, 'assets', dir, `${name}${ext}`)));
    if (!found) {
      addWarning('ASSET_MISSING', `no asset file for ${ref.key} (looked in assets/${dir}/)`, ref.file, ref.path);
    }
  }
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

const result = {
  ok: errors.length === 0,
  pack: manifest?.id ?? null,
  version: manifest?.version ?? null,
  counts,
  totalEntities: Object.values(counts).reduce((sum, value) => sum + value, 0),
  animations: animations.length,
  assetRefs: assetRefs.length,
  errors,
  warnings,
};

console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
