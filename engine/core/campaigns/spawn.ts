import type { CampaignSpawn } from '../../../shared/campaign.ts';
import { layerOf, type CompiledLayer, type CompiledMap } from '../map/contract.ts';

export type SpawnResult =
  | { ok: true; x: number; y: number; z: number }
  | { ok: false; reason: string };

/**
 * 把 campaign 的 spawn 解析为具体格（campaign.map.layerZ 为缺省层）：
 * - spawnRef 必须唯一匹配目标层 spawns[].ref；
 * - 显式 x/y/z 或解析后的格必须在图内、地面 walkable、不被 cell object 占据。
 */
export function resolveCampaignSpawn(
  spawn: CampaignSpawn,
  map: CompiledMap,
  defaultLayer: CompiledLayer,
): SpawnResult {
  const z = 'z' in spawn && spawn.z !== undefined ? spawn.z : defaultLayer.z;
  const layer = z === defaultLayer.z ? defaultLayer : layerOf(map, z);
  if (!layer) {
    return { ok: false, reason: `SPAWN_LAYER_NOT_FOUND:${z}` };
  }
  let x: number;
  let y: number;
  if ('spawnRef' in spawn) {
    const matches = layer.spawns.filter((entry) => entry.ref === spawn.spawnRef);
    if (matches.length === 0) {
      return { ok: false, reason: `SPAWN_REF_NOT_FOUND:${spawn.spawnRef}` };
    }
    if (matches.length > 1) {
      return { ok: false, reason: `SPAWN_REF_AMBIGUOUS:${spawn.spawnRef}` };
    }
    const match = matches[0];
    if (!match) {
      return { ok: false, reason: `SPAWN_REF_NOT_FOUND:${spawn.spawnRef}` };
    }
    x = match.x;
    y = match.y;
  } else {
    x = spawn.x;
    y = spawn.y;
  }
  if (x < 0 || y < 0 || x >= map.width || y >= map.height) {
    return { ok: false, reason: 'SPAWN_OUT_OF_BOUNDS' };
  }
  const tile = map.groundTiles[layer.ground[y * map.width + x] ?? 0];
  if (!tile || !tile.walkable) {
    return { ok: false, reason: 'SPAWN_NOT_WALKABLE' };
  }
  const blocked = layer.placements.some(
    (placement) =>
      placement.occupiesCell && placement.x === x && placement.y === y,
  );
  if (blocked) {
    return { ok: false, reason: 'SPAWN_OCCUPIED' };
  }
  return { ok: true, x, y, z };
}
