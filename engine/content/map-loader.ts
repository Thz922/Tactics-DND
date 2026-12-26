import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

import {
  MapDefinitionSchema,
  type GroundPlane,
  type MapDefinition,
  type MapLayer,
  type WallOverlay,
  type WallPlane,
} from '../../shared/map.ts';
import type { MapEdge } from '../../shared/object.ts';
import {
  createMapRegistry,
  lightingIndexOf,
  type CompiledLayer,
  type CompiledMap,
  type CompiledPlacement,
  type CompiledPortal,
  type MapRegistry,
  type PlacementEdge,
} from '../core/map/contract.ts';
import {
  evaluatePortalCost,
  validatePortalCostExpr,
} from '../core/map/portal-cost.ts';
import { decodeTileFile } from './map-codec.ts';
import type { ObjectRegistry } from './object-loader.ts';

export interface MapLoadDeps {
  objects: ObjectRegistry;
  /** 可选的 spawn ref 合法集合（unit/character 内容 id）。 */
  refs?: ReadonlySet<string>;
}

export interface CompileMapOptions extends MapLoadDeps {
  readTiles?: (fileName: string) => Uint8Array;
}

export class MapLoadError extends Error {
  readonly errors: string[];

  constructor(errors: string[]) {
    super(`Map load failed:\n${errors.join('\n')}`);
    this.name = 'MapLoadError';
    this.errors = errors;
  }
}

function inBounds(x: number, y: number, width: number, height: number): boolean {
  return x >= 0 && y >= 0 && x < width && y < height;
}

function compileGroundPlane(
  plane: GroundPlane,
  width: number,
  height: number,
  groundIndex: Map<string, number>,
  path: string,
  errors: string[],
): Uint16Array {
  const data = new Uint16Array(width * height);
  const baseIndex = groundIndex.get(plane.base);
  if (baseIndex === undefined) {
    errors.push(`${path}.base: unknown ground tile ${plane.base}`);
  } else {
    data.fill(baseIndex);
  }
  plane.overlays.forEach((overlay, index) => {
    const overlayPath = `${path}.overlays[${index}]`;
    const tileIndex = groundIndex.get(overlay.tile);
    if (tileIndex === undefined) {
      errors.push(`${overlayPath}.tile: unknown ground tile ${overlay.tile}`);
    }
    let x1: number;
    let y1: number;
    let x2: number;
    let y2: number;
    if ('at' in overlay) {
      [x1, y1] = overlay.at;
      x2 = x1;
      y2 = y1;
    } else {
      [x1, y1] = overlay.from;
      [x2, y2] = overlay.to;
      if (x1 > x2 || y1 > y2) {
        errors.push(`${overlayPath}: rect from must be <= to`);
        return;
      }
    }
    if (!inBounds(x1, y1, width, height) || !inBounds(x2, y2, width, height)) {
      errors.push(`${overlayPath}: coordinates out of bounds`);
      return;
    }
    if (tileIndex === undefined) {
      return;
    }
    for (let y = y1; y <= y2; y += 1) {
      data.fill(tileIndex, y * width + x1, y * width + x2 + 1);
    }
  });
  return data;
}


function compileLightingPlane(
  plane: GroundPlane | undefined,
  layer: MapLayer,
  ground: Uint16Array,
  width: number,
  height: number,
  groundTiles: MapDefinition['tilesets']['ground'],
  groundIndex: Map<string, number>,
): Uint8Array {
  const ambient = lightingIndexOf(layer.ambientLight);
  const data = new Uint8Array(width * height);
  data.fill(ambient);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const tile = groundTiles[ground[y * width + x] ?? 0];
      if (tile?.lighting !== undefined) {
        data[y * width + x] = lightingIndexOf(tile.lighting);
      }
    }
  }
  if (!plane) {
    return data;
  }
  for (const overlay of plane.overlays) {
    if (overlay.lighting === undefined) {
      continue;
    }
    if (!groundIndex.has(overlay.tile)) {
      continue;
    }
    let x1: number;
    let y1: number;
    let x2: number;
    let y2: number;
    if ('at' in overlay) {
      [x1, y1] = overlay.at;
      x2 = x1;
      y2 = y1;
    } else {
      [x1, y1] = overlay.from;
      [x2, y2] = overlay.to;
    }
    if (x1 > x2 || y1 > y2 || !inBounds(x1, y1, width, height) || !inBounds(x2, y2, width, height)) {
      continue;
    }
    const level = lightingIndexOf(overlay.lighting);
    for (let y = y1; y <= y2; y += 1) {
      data.fill(level, y * width + x1, y * width + x2 + 1);
    }
  }
  return data;
}

function compileWallPlane(
  plane: WallPlane,
  cols: number,
  rows: number,
  wallIndex: Map<string, number>,
  path: string,
  errors: string[],
): Uint16Array {
  const data = new Uint16Array(cols * rows);
  const baseIndex = wallIndex.get(plane.base);
  if (baseIndex === undefined) {
    errors.push(`${path}.base: unknown wall tile ${plane.base}`);
  } else {
    data.fill(baseIndex);
  }
  plane.overlays.forEach((overlay: WallOverlay, index) => {
    const overlayPath = `${path}.overlays[${index}]`;
    const wallType = wallIndex.get(overlay.wall);
    if (wallType === undefined) {
      errors.push(`${overlayPath}.wall: unknown wall tile ${overlay.wall}`);
    }
    let x1: number;
    let y1: number;
    let x2: number;
    let y2: number;
    if ('at' in overlay) {
      [x1, y1] = overlay.at;
      x2 = x1;
      y2 = y1;
    } else {
      [x1, y1] = overlay.from;
      [x2, y2] = overlay.to;
      if (x1 > x2 || y1 > y2) {
        errors.push(`${overlayPath}: rect from must be <= to`);
        return;
      }
    }
    if (x1 < 0 || y1 < 0 || x2 >= cols || y2 >= rows) {
      errors.push(`${overlayPath}: coordinates out of bounds`);
      return;
    }
    if (wallType === undefined) {
      return;
    }
    for (let y = y1; y <= y2; y += 1) {
      data.fill(wallType, y * cols + x1, y * cols + x2 + 1);
    }
  });
  return data;
}

function boundaryFor(
  x: number,
  y: number,
  edge: MapEdge,
): PlacementEdge {
  switch (edge) {
    case 'N':
      return { axis: 'horizontal', x, y };
    case 'S':
      return { axis: 'horizontal', x, y: y + 1 };
    case 'W':
      return { axis: 'vertical', x, y };
    case 'E':
      return { axis: 'vertical', x: x + 1, y };
  }
}

function edgeKey(edge: PlacementEdge): string {
  return `${edge.axis}:${edge.x}:${edge.y}`;
}

export function compileMapDefinition(
  definition: MapDefinition,
  options: CompileMapOptions,
): CompiledMap {
  const errors: string[] = [];
  const { width, height } = definition.grid;

  const groundIndex = new Map<string, number>();
  definition.tilesets.ground.forEach((tile, index) => {
    if (groundIndex.has(tile.id)) {
      errors.push(`tilesets.ground[${index}]: duplicate id ${tile.id}`);
    }
    groundIndex.set(tile.id, index);
  });
  const wallIndex = new Map<string, number>();
  definition.tilesets.walls.forEach((tile, index) => {
    if (wallIndex.has(tile.id)) {
      errors.push(`tilesets.walls[${index}]: duplicate id ${tile.id}`);
    }
    wallIndex.set(tile.id, index);
  });

  const sortedLayers = [...definition.layers].sort((a, b) => a.z - b.z);
  const seenZ = new Set<number>();
  for (const layer of sortedLayers) {
    if (seenZ.has(layer.z)) {
      errors.push(`layers: duplicate z ${layer.z}`);
    }
    seenZ.add(layer.z);
  }

  const external = definition.tiles !== undefined;
  let decodedLayers: ReturnType<typeof decodeTileFile>['layers'] | null = null;

  if (external && definition.tiles) {
    const tiles = definition.tiles;
    if (!options.readTiles) {
      errors.push('tiles: no tile file reader configured');
    } else {
      let bytes: Uint8Array | null = null;
      try {
        bytes = options.readTiles(tiles.file);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        errors.push(`tiles.file: cannot read ${tiles.file} (${message})`);
      }
      if (bytes) {
        try {
          const decoded = decodeTileFile(bytes, (data) => gunzipSync(data));
          if (
            decoded.width !== width ||
            decoded.height !== height ||
            decoded.tileFt !== definition.grid.tileFt ||
            decoded.groundTypeCount !== definition.tilesets.ground.length ||
            decoded.wallTypeCount !== definition.tilesets.walls.length ||
            decoded.layers.length !== sortedLayers.length
          ) {
            errors.push('tiles: header does not match map metadata');
          }
          if (decoded.compression !== tiles.compression) {
            errors.push('tiles: compression does not match map manifest');
          }
          if (decoded.hash !== tiles.hash) {
            errors.push(`tiles: hash mismatch (file ${decoded.hash}, manifest ${tiles.hash})`);
          }
          for (const layer of sortedLayers) {
            const match = decoded.layers.find((candidate) => candidate.z === layer.z);
            if (!match) {
              errors.push(`tiles: missing layer z=${layer.z}`);
            }
          }
          if (errors.length === 0) {
            decodedLayers = decoded.layers;
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          errors.push(`tiles: ${message}`);
        }
      }
    }
  }

  const compiledLayers: CompiledLayer[] = [];
  const placementIds = new Set<string>();
  const refs = options.refs;
  const layerElevationByZ = new Map<number, { heightFt: number; elevationFt: number }>();
  let previousElevation = 0;
  for (const layer of sortedLayers) {
    const heightFt = layer.heightFt ?? 10;
    const elevationFt = layer.elevationFt ?? previousElevation;
    previousElevation = elevationFt + heightFt;
    layerElevationByZ.set(layer.z, { heightFt, elevationFt });
  }

  for (const layer of sortedLayers) {
    const layerPath = `layers[z=${layer.z}]`;
    let ground: Uint16Array;
    let horizontalWalls: Uint16Array;
    let verticalWalls: Uint16Array;

    if (external) {
      if (layer.ground || layer.walls) {
        errors.push(`${layerPath}: inline ground/walls conflict with tiles reference`);
      }
      const match = decodedLayers?.find((candidate) => candidate.z === layer.z);
      ground = match ? match.ground : new Uint16Array(width * height);
      horizontalWalls = match
        ? match.horizontal
        : new Uint16Array(width * (height + 1));
      verticalWalls = match
        ? match.vertical
        : new Uint16Array((width + 1) * height);
    } else {
      if (!layer.ground) {
        errors.push(`${layerPath}.ground: required when tiles is absent`);
        ground = new Uint16Array(width * height);
      } else {
        ground = compileGroundPlane(
          layer.ground,
          width,
          height,
          groundIndex,
          `${layerPath}.ground`,
          errors,
        );
      }
      if (!layer.walls) {
        errors.push(`${layerPath}.walls: required when tiles is absent`);
        horizontalWalls = new Uint16Array(width * (height + 1));
        verticalWalls = new Uint16Array((width + 1) * height);
      } else {
        horizontalWalls = compileWallPlane(
          layer.walls.horizontal,
          width,
          height + 1,
          wallIndex,
          `${layerPath}.walls.horizontal`,
          errors,
        );
        verticalWalls = compileWallPlane(
          layer.walls.vertical,
          width + 1,
          height,
          wallIndex,
          `${layerPath}.walls.vertical`,
          errors,
        );
      }
    }

    const layerMeta = layerElevationByZ.get(layer.z) ?? { heightFt: 10, elevationFt: 0 };
    const heightFt = layerMeta.heightFt;
    const elevationFt = layerMeta.elevationFt;
    const lighting = compileLightingPlane(
      layer.ground,
      layer,
      ground,
      width,
      height,
      definition.tilesets.ground,
      groundIndex,
    );

    const placements: CompiledPlacement[] = [];
    const occupiedCells = new Set<string>();
    const occupiedEdges = new Set<string>();
    for (const [index, placement] of (layer.objects ?? []).entries()) {
      const placementPath = `${layerPath}.objects[${index}]`;
      if (placementIds.has(placement.id)) {
        errors.push(`${placementPath}.id: duplicate placement id ${placement.id}`);
      }
      placementIds.add(placement.id);
      if (!inBounds(placement.x, placement.y, width, height)) {
        errors.push(`${placementPath}: placement out of bounds`);
        continue;
      }
      const objectDef = options.objects.get(placement.objectId);
      if (!objectDef) {
        errors.push(`${placementPath}.objectId: unknown object ${placement.objectId}`);
        continue;
      }
      let boundary: PlacementEdge | null = null;
      if (placement.edge) {
        if (!objectDef.blocksEdge || objectDef.occupiesCell) {
          errors.push(
            `${placementPath}.edge: edge placement requires blocksEdge object`,
          );
        }
        boundary = boundaryFor(placement.x, placement.y, placement.edge);
        const key = edgeKey(boundary);
        if (occupiedEdges.has(key)) {
          errors.push(`${placementPath}: duplicate object on edge ${key}`);
        }
        occupiedEdges.add(key);
      } else {
        if (!objectDef.occupiesCell || objectDef.blocksEdge) {
          errors.push(
            `${placementPath}: cell placement requires occupiesCell object`,
          );
        }
        const key = `${placement.x},${placement.y}`;
        if (occupiedCells.has(key)) {
          errors.push(`${placementPath}: duplicate object on cell ${key}`);
        }
        occupiedCells.add(key);
      }
      placements.push({
        id: placement.id,
        objectId: objectDef.id,
        contentVersion: objectDef.version,
        name: objectDef.name,
        z: layer.z,
        x: placement.x,
        y: placement.y,
        edge: placement.edge ?? null,
        objectType: objectDef.objectType,
        occupiesCell: objectDef.occupiesCell,
        blocksEdge: objectDef.blocksEdge,
        initialOpen: placement.state?.open ?? objectDef.initialState.open,
        initialLocked: placement.state?.locked ?? objectDef.initialState.locked,
        baseMaxHp: objectDef.defenses.baseMaxHp,
        naturalAc: objectDef.defenses.naturalAc,
        immunities: [...objectDef.defenses.immunities],
        material: objectDef.material,
        damageThreshold: objectDef.defenses.damageThreshold,
        boundary,
      });
    }

    const spawns = layer.spawns ?? [];
    for (const [index, spawn] of spawns.entries()) {
      const spawnPath = `${layerPath}.spawns[${index}]`;
      if (!inBounds(spawn.x, spawn.y, width, height)) {
        errors.push(`${spawnPath}: spawn out of bounds`);
        continue;
      }
      if (refs && !refs.has(spawn.ref)) {
        errors.push(`${spawnPath}.ref: unknown content id ${spawn.ref}`);
      }
      if (occupiedCells.has(`${spawn.x},${spawn.y}`)) {
        errors.push(`${spawnPath}: spawn cell occupied by object`);
      }
      const tile = definition.tilesets.ground[ground[spawn.y * width + spawn.x] ?? 0];
      if (!tile || !tile.walkable) {
        errors.push(`${spawnPath}: spawn cell is not walkable`);
      }
    }

    compiledLayers.push({
      z: layer.z,
      name: layer.name ?? null,
      heightFt,
      elevationFt,
      width,
      height,
      ground,
      lighting,
      horizontalWalls,
      verticalWalls,
      spawns: spawns.map((spawn) => ({ ...spawn })),
      placements,
      portals: [],
    });
  }

  if (errors.length > 0) {
    throw new MapLoadError(errors);
  }

  const layerByZ = new Map<number, CompiledLayer>();
  for (const layer of compiledLayers) {
    layerByZ.set(layer.z, layer);
  }

  const portalIds = new Set<string>();
  const allPortals: CompiledPortal[] = [];
  for (const rawLayer of sortedLayers) {
    const layer = layerByZ.get(rawLayer.z);
    if (!layer) {
      continue;
    }
    for (const [index, rawPortal] of (rawLayer.portals ?? []).entries()) {
      const portalPath = `layers[z=${rawLayer.z}].portals[${index}]`;
      if (portalIds.has(rawPortal.id)) {
        errors.push(`${portalPath}.id: duplicate portal id ${rawPortal.id}`);
        continue;
      }
      portalIds.add(rawPortal.id);
      if (!inBounds(rawPortal.x, rawPortal.y, width, height)) {
        errors.push(`${portalPath}: source out of bounds`);
        continue;
      }
      const targetZ = rawPortal.target.z ?? rawLayer.z;
      if (!inBounds(rawPortal.target.x, rawPortal.target.y, width, height)) {
        errors.push(`${portalPath}.target: target out of bounds`);
        continue;
      }
      const targetLayer = layerByZ.get(targetZ);
      if (!targetLayer) {
        errors.push(`${portalPath}.target.z: unknown layer z=${targetZ}`);
        continue;
      }
      const sourceTile = definition.tilesets.ground[layer.ground[rawPortal.y * width + rawPortal.x] ?? 0];
      const targetTile =
        definition.tilesets.ground[targetLayer.ground[rawPortal.target.y * width + rawPortal.target.x] ?? 0];
      if (!sourceTile || !sourceTile.walkable) {
        errors.push(`${portalPath}: source cell is not walkable`);
        continue;
      }
      if (!targetTile || !targetTile.walkable) {
        errors.push(`${portalPath}.target: target cell is not walkable`);
        continue;
      }
      const cost = rawPortal.cost ?? 0;
      const validation = validatePortalCostExpr(cost);
      if (validation) {
        errors.push(`${portalPath}.cost: ${validation}`);
        continue;
      }
      const layerHeight = Math.abs(targetLayer.elevationFt - layer.elevationFt);
      const dxFt = (rawPortal.target.x - rawPortal.x) * definition.grid.tileFt;
      const dyFt = (rawPortal.target.y - rawPortal.y) * definition.grid.tileFt;
      const dzFt = targetLayer.elevationFt - layer.elevationFt;
      const l2Distance = Math.hypot(dxFt, dyFt, dzFt);
      const evaluated = evaluatePortalCost(cost, { layerHeight, l2Distance });
      if (!evaluated.ok) {
        errors.push(`${portalPath}.cost: ${evaluated.reason}`);
        continue;
      }
      const compiled: CompiledPortal = {
        id: rawPortal.id,
        from: { x: rawPortal.x, y: rawPortal.y, z: layer.z },
        to: { x: rawPortal.target.x, y: rawPortal.target.y, z: targetZ },
        cost,
        costFt: evaluated.value,
      };
      layer.portals.push(compiled);
      allPortals.push(compiled);
    }
  }

  if (errors.length > 0) {
    throw new MapLoadError(errors);
  }

  return {
    definition,
    width,
    height,
    tileFt: definition.grid.tileFt,
    diagonal: definition.grid.diagonal,
    diagonalCorners: definition.grid.diagonalCorners,
    groundTiles: definition.tilesets.ground.map((tile) => ({ ...tile })),
    wallTiles: definition.tilesets.walls.map((tile) => ({ ...tile })),
    layers: compiledLayers,
    layerByZ,
    portals: allPortals,
  };
}

function layerHasInlinePlanes(layer: MapLayer): boolean {
  return layer.ground !== undefined || layer.walls !== undefined;
}

export function loadMapRegistryFromDirectory(
  directory: string,
  deps: MapLoadDeps,
): MapRegistry {
  const files = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => entry.name)
    .sort();

  const errors: string[] = [];
  const maps: CompiledMap[] = [];

  for (const file of files) {
    const path = join(directory, file);
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(path, 'utf8'));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push(`${file}: invalid JSON (${message})`);
      continue;
    }
    const parsed = MapDefinitionSchema.safeParse(raw);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const location = issue.path.length > 0 ? issue.path.join('.') : '<root>';
        errors.push(`${file}: ${location}: ${issue.message}`);
      }
      continue;
    }
    const definition = parsed.data;
    const external = definition.tiles !== undefined;
    const hasInline = definition.layers.some(layerHasInlinePlanes);
    if (!external && definition.layers.some((layer) => !layer.ground || !layer.walls)) {
      errors.push(`${file}: inline layers must define ground and walls`);
      continue;
    }
    if (external && hasInline) {
      errors.push(`${file}: tiles reference conflicts with inline ground/walls`);
      continue;
    }
    try {
      maps.push(
        compileMapDefinition(definition, {
          objects: deps.objects,
          refs: deps.refs,
          readTiles: (fileName) => readFileSync(join(directory, fileName)),
        }),
      );
    } catch (error) {
      if (error instanceof MapLoadError) {
        for (const entry of error.errors) {
          errors.push(`${file}: ${entry}`);
        }
      } else {
        const message = error instanceof Error ? error.message : String(error);
        errors.push(`${file}: ${message}`);
      }
    }
  }

  if (errors.length > 0) {
    throw new MapLoadError(errors);
  }
  return createMapRegistry(maps);
}
