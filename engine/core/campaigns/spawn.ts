import type { CampaignSpawn } from '../../../shared/campaign.ts';
import type { CompiledLayer, CompiledMap } from '../map/contract.ts';

export type SpawnResult =
  | { ok: true; x: number; y: number }
  | { ok: false; reason: string };

/**
 * 把 campaign 的 spawn 解析为具体格：
 * - spawnRef 必须唯一匹配地图层 spawns[].ref；
 * - 显式 x/y 或解析后的格必须在图内、地面 walkable、不被 cell object 占据。
 */
export function resolveCampaignSpawn(
  spawn: CampaignSpawn,
  map: CompiledMap,
  layer: CompiledLayer,
): SpawnResult {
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
  return { ok: true, x, y };
}
