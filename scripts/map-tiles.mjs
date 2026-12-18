#!/usr/bin/env node
// 地图 .tiles 二进制负载工具（RLE + 可选 gzip）：
//   node scripts/map-tiles.mjs encode maps/goblin_warren.json -o maps/goblin_warren.tiles [--gzip]
//   node scripts/map-tiles.mjs decode maps/goblin_warren.tiles -o /tmp/map.debug.json [--map maps/goblin_warren.json]
//   node scripts/map-tiles.mjs verify maps/goblin_warren.json
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';

import {
  decodeTileFile,
  encodeTileFile,
} from '../engine/content/map-codec.ts';
import { compileMapDefinition } from '../engine/content/map-loader.ts';
import {
  createObjectRegistry,
  loadObjectRegistryFromDirectory,
} from '../engine/content/object-loader.ts';
import { MapDefinitionSchema } from '../shared/map.ts';

function fail(message) {
  console.error(`map-tiles: ${message}`);
  process.exit(1);
}

function objectsForMap(mapPath) {
  const objectsDir = join(dirname(mapPath), '..', 'objects');
  return existsSync(objectsDir)
    ? loadObjectRegistryFromDirectory(objectsDir)
    : createObjectRegistry([]);
}

function compiledFromMap(mapPath) {
  const raw = JSON.parse(readFileSync(mapPath, 'utf8'));
  const definition = MapDefinitionSchema.parse(raw);
  if (definition.tiles) {
    fail('encode/verify expects an inline author map (no tiles reference)');
  }
  return {
    definition,
    map: compileMapDefinition(definition, { objects: objectsForMap(mapPath) }),
  };
}

function planesInput(map) {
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

function planeToOverlays(values, cols, rows, ids, valueKey) {
  const counts = new Map();
  for (const value of values) {
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  let baseIndex = 0;
  let best = -1;
  for (const [value, count] of counts) {
    if (count > best) {
      best = count;
      baseIndex = value;
    }
  }
  const overlays = [];
  for (let y = 0; y < rows; y += 1) {
    let x = 0;
    while (x < cols) {
      const value = values[y * cols + x] ?? 0;
      if (value === baseIndex) {
        x += 1;
        continue;
      }
      let end = x;
      while (end + 1 < cols && values[y * cols + end + 1] === value) {
        end += 1;
      }
      overlays.push({
        from: [x, y],
        to: [end, y],
        [valueKey]: ids[value],
      });
      x = end + 1;
    }
  }
  return { base: ids[baseIndex], overlays };
}

function parseArgs(argv) {
  const command = argv[0];
  const positional = [];
  let output = null;
  let mapPath = null;
  let gzip = false;
  for (let index = 1; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '-o') {
      output = argv[index + 1] ?? null;
      index += 1;
    } else if (arg === '--map') {
      mapPath = argv[index + 1] ?? null;
      index += 1;
    } else if (arg === '--gzip') {
      gzip = true;
    } else if (arg.startsWith('-')) {
      fail(`unknown option ${arg}`);
    } else {
      positional.push(arg);
    }
  }
  return { command, positional, output, mapPath, gzip };
}

const args = parseArgs(process.argv.slice(2));

if (args.command === 'encode') {
  const mapPath = args.positional[0];
  if (!mapPath || !args.output) fail('usage: encode <map.json> -o <out.tiles> [--gzip]');
  const { map } = compiledFromMap(mapPath);
  const compression = args.gzip ? 'gzip' : 'none';
  const { bytes, hash } = encodeTileFile(
    planesInput(map),
    compression,
    args.gzip ? (data) => gzipSync(data) : undefined,
  );
  writeFileSync(args.output, bytes);
  const ref = {
    file: basename(args.output),
    formatVersion: 1,
    compression,
    hash,
  };
  console.log(JSON.stringify({ ok: true, output: args.output, bytes: bytes.byteLength, hash, tiles: ref }, null, 2));
} else if (args.command === 'decode') {
  const tilesPath = args.positional[0];
  if (!tilesPath) fail('usage: decode <map.tiles> -o <out.json> [--map <map.json>]');
  const mapPath = args.mapPath ?? tilesPath.replace(/\.tiles$/, '.json');
  if (!existsSync(mapPath)) fail(`map JSON not found for decode: ${mapPath} (pass --map)`);
  const definition = MapDefinitionSchema.parse(JSON.parse(readFileSync(mapPath, 'utf8')));
  const decoded = decodeTileFile(readFileSync(tilesPath), (bytes) => gunzipSync(bytes));
  if (
    decoded.width !== definition.grid.width ||
    decoded.height !== definition.grid.height ||
    decoded.tileFt !== definition.grid.tileFt ||
    decoded.layers.length !== definition.layers.length
  ) {
    fail('tile header does not match map JSON');
  }
  const groundIds = definition.tilesets.ground.map((tile) => tile.id);
  const wallIds = definition.tilesets.walls.map((tile) => tile.id);
  const out = {
    ...definition,
    layers: [...definition.layers]
      .sort((a, b) => a.z - b.z)
      .map((layer) => {
        const planes = decoded.layers.find((candidate) => candidate.z === layer.z);
        if (!planes) fail(`decoded tiles missing layer z=${layer.z}`);
        const width = decoded.width;
        const height = decoded.height;
        return {
          ...layer,
          ground: planeToOverlays(planes.ground, width, height, groundIds, 'tile'),
          walls: {
            horizontal: planeToOverlays(
              planes.horizontal,
              width,
              height + 1,
              wallIds,
              'wall',
            ),
            vertical: planeToOverlays(
              planes.vertical,
              width + 1,
              height,
              wallIds,
              'wall',
            ),
          },
        };
      }),
  };
  delete out.tiles;
  const text = `${JSON.stringify(out, null, 2)}\n`;
  if (args.output) writeFileSync(args.output, text);
  else process.stdout.write(text);
  if (args.output) {
    console.log(JSON.stringify({ ok: true, output: args.output, hash: decoded.hash }, null, 2));
  }
} else if (args.command === 'verify') {
  const mapPath = args.positional[0];
  if (!mapPath) fail('usage: verify <map.json>');
  const definition = MapDefinitionSchema.parse(JSON.parse(readFileSync(mapPath, 'utf8')));
  if (definition.tiles) {
    const tilesPath = join(dirname(mapPath), definition.tiles.file);
    if (!existsSync(tilesPath)) fail(`tile file missing: ${tilesPath}`);
    const decoded = decodeTileFile(readFileSync(tilesPath), (bytes) => gunzipSync(bytes));
    const ok =
      decoded.width === definition.grid.width &&
      decoded.height === definition.grid.height &&
      decoded.tileFt === definition.grid.tileFt &&
      decoded.groundTypeCount === definition.tilesets.ground.length &&
      decoded.wallTypeCount === definition.tilesets.walls.length &&
      decoded.layers.length === definition.layers.length &&
      decoded.compression === definition.tiles.compression &&
      decoded.hash === definition.tiles.hash;
    if (!ok) fail('packed tile file does not match map JSON manifest');
    console.log(JSON.stringify({ ok: true, storage: 'binary', hash: decoded.hash }, null, 2));
  } else {
    const { map } = compiledFromMap(mapPath);
    const { hash } = encodeTileFile(planesInput(map), 'none');
    console.log(JSON.stringify({ ok: true, storage: 'inline', rleHash: hash }, null, 2));
  }
} else {
  fail('commands: encode | decode | verify');
}
