import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { extname, join, relative } from 'node:path';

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
  maps: 'map',
  effects: 'effect',
  triggers: 'trigger',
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
};

const ASSET_EXTS = ['.svg', '.png', '.webp'];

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

function decodeGrid(encoded, size, file, path) {
  if (!isPlainObject(encoded)) {
    addError('INVALID_GRID', 'grid field must be an object', file, path);
    return null;
  }
  const { encoding, data } = encoded;
  if (encoding === 'array') {
    if (!Array.isArray(data) || data.length !== size) {
      addError('RLE_LENGTH_MISMATCH', `array length must be ${size}`, file, `${path}.data`);
      return null;
    }
    return data;
  }
  if (encoding === 'rle') {
    if (!Array.isArray(data)) {
      addError('INVALID_GRID', 'rle data must be an array', file, `${path}.data`);
      return null;
    }
    const result = [];
    data.forEach((pair, index) => {
      if (!Array.isArray(pair) || pair.length !== 2) {
        addError('INVALID_GRID', 'rle segment must be [value, count]', file, `${path}.data[${index}]`);
        return;
      }
      const [value, count] = pair;
      if (!Number.isInteger(value) || !Number.isInteger(count) || value < 0 || count <= 0) {
        addError('INVALID_GRID', 'rle value must be a non-negative integer and count a positive integer', file, `${path}.data[${index}]`);
        return;
      }
      for (let i = 0; i < count; i += 1) result.push(value);
    });
    if (result.length !== size) {
      addError('RLE_LENGTH_MISMATCH', `rle expands to ${result.length}, expected ${size}`, file, `${path}.data`);
      return null;
    }
    return result;
  }
  addError('INVALID_GRID', 'encoding must be "array" or "rle"', file, `${path}.encoding`);
  return null;
}

function checkTileIndex(values, limit, file, path) {
  if (!values) return;
  values.forEach((value, index) => {
    if (!Number.isInteger(value) || value < 0 || value >= limit) {
      addError('INVALID_TILE_INDEX', `tile index ${value} out of range 0..${limit - 1}`, file, `${path}[${index}]`);
    }
  });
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
  }

  if (kind === 'item') {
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
    const actions = Array.isArray(entity.actions) ? entity.actions : [];
    walkActions(actions, (action, path) => {
      if (action?.op === 'useEffect' && action.effectId) {
        checkRef('effect', action.effectId, file, `${path}.effectId`);
      }
    });
  }

  if (kind === 'map') {
    const width = entity.grid?.width;
    const height = entity.grid?.height;
    const size = Number.isInteger(width) && Number.isInteger(height) ? width * height : null;
    if (!size) {
      addError('MAP_DIMENSIONS', 'grid.width and grid.height must be integers', file, 'grid');
    }
    const groundTiles = entity.tilesets?.ground;
    const wallTiles = entity.tilesets?.walls;
    if (!Array.isArray(groundTiles) || groundTiles.length === 0) {
      addError('INVALID_TILESET', 'tilesets.ground must be a non-empty array', file, 'tilesets.ground');
    }
    if (!Array.isArray(wallTiles) || wallTiles.length === 0) {
      addError('INVALID_TILESET', 'tilesets.walls must be a non-empty array', file, 'tilesets.walls');
    }
    if (Array.isArray(wallTiles) && wallTiles[0]?.id !== 'none') {
      addWarning('INVALID_TILESET', 'tilesets.walls[0] is conventionally "none"', file, 'tilesets.walls[0].id');
    }

    const layers = Array.isArray(entity.layers) ? entity.layers : [];
    if (layers.length === 0) addError('INVALID_MAP', 'layers must be non-empty', file, 'layers');
    const zSeen = new Set();
    layers.forEach((layer, layerIndex) => {
      const layerPath = `layers[${layerIndex}]`;
      if (zSeen.has(layer.z)) addError('INVALID_MAP', `duplicate layer z: ${layer.z}`, file, `${layerPath}.z`);
      zSeen.add(layer.z);

      const ground = size
        ? decodeGrid(layer.ground, size, file, `${layerPath}.ground`)
        : null;
      if (ground && Array.isArray(groundTiles)) checkTileIndex(ground, groundTiles.length, file, `${layerPath}.ground`);

      const wallGrids = {};
      for (const direction of ['N', 'E', 'S', 'W']) {
        const grid = size
          ? decodeGrid(layer.walls?.[direction], size, file, `${layerPath}.walls.${direction}`)
          : null;
        if (grid && Array.isArray(wallTiles)) checkTileIndex(grid, wallTiles.length, file, `${layerPath}.walls.${direction}`);
        wallGrids[direction] = grid;
      }

      if (size && wallGrids.N && wallGrids.S) {
        for (let y = 1; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            const index = y * width + x;
            if (wallGrids.N[index] !== wallGrids.S[(y - 1) * width + x]) {
              addError('WALL_EDGE_MISMATCH', `N(${x},${y}) !== S(${x},${y - 1})`, file, `${layerPath}.walls`);
            }
          }
        }
      }
      if (size && wallGrids.E && wallGrids.W) {
        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width - 1; x += 1) {
            const index = y * width + x;
            if (wallGrids.E[index] !== wallGrids.W[y * width + x + 1]) {
              addError('WALL_EDGE_MISMATCH', `E(${x},${y}) !== W(${x + 1},${y})`, file, `${layerPath}.walls`);
            }
          }
        }
      }

      const objectCells = new Set();
      const objects = Array.isArray(layer.objects) ? layer.objects : [];
      objects.forEach((object, objectIndex) => {
        const objectPath = `${layerPath}.objects[${objectIndex}]`;
        if (!Number.isInteger(object.x) || !Number.isInteger(object.y) || object.x < 0 || object.y < 0 || object.x >= width || object.y >= height) {
          addError('OBJECT_PLACEMENT_INVALID', 'object placement is out of bounds', file, objectPath);
        } else if (!object.edge) {
          objectCells.add(`${object.x},${object.y}`);
        }
        if (object.edge && !['N', 'E', 'S', 'W'].includes(object.edge)) {
          addError('OBJECT_PLACEMENT_INVALID', 'edge must be N/E/S/W', file, `${objectPath}.edge`);
        }
        if (object.objectId) {
          checkRef('object', object.objectId, file, `${objectPath}.objectId`);
          const content = byKind.object.get(object.objectId)?.entity;
          if (content) {
            if (object.edge && content.occupiesCell) {
              addError('OBJECT_PLACEMENT_CONFLICT', 'edge placement cannot use an occupiesCell object', file, objectPath);
            }
            if (!object.edge && content.blocksEdge && !content.occupiesCell) {
              addError('OBJECT_PLACEMENT_CONFLICT', 'cell placement cannot use an edge-only object', file, objectPath);
            }
          }
        } else {
          addError('OBJECT_PLACEMENT_INVALID', 'objectId is required', file, objectPath);
        }
      });

      const spawns = Array.isArray(layer.spawns) ? layer.spawns : [];
      spawns.forEach((spawn, spawnIndex) => {
        const spawnPath = `${layerPath}.spawns[${spawnIndex}]`;
        if (!Number.isInteger(spawn.x) || !Number.isInteger(spawn.y) || spawn.x < 0 || spawn.y < 0 || spawn.x >= width || spawn.y >= height) {
          addError('SPAWN_INVALID', 'spawn is out of bounds', file, spawnPath);
        } else {
          if (objectCells.has(`${spawn.x},${spawn.y}`)) {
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
    const found = ASSET_EXTS.some((ext) => existsSync(join(packRoot, 'assets', dir, `${name}${ext}`)));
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
  assetRefs: assetRefs.length,
  errors,
  warnings,
};

console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
