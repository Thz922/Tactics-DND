import type Phaser from 'phaser';

import towerFloorUrl from '../../packs/builtin/dnd_5e/assets/tiles/tower_floor.svg';
import towerPillarUrl from '../../packs/builtin/dnd_5e/assets/tiles/tower_pillar.svg';
import towerStairsUrl from '../../packs/builtin/dnd_5e/assets/tiles/tower_stairs.svg';
import towerUpperUrl from '../../packs/builtin/dnd_5e/assets/tiles/tower_upper.svg';
import towerWallUrl from '../../packs/builtin/dnd_5e/assets/tiles/tower_wall.svg';

export interface TileArtAsset {
  assetKey: string;
  textureKey: string;
  url: string;
}

/** 内置示例包的 SVG 地砖：内容里的资产键 → Phaser 纹理键。 */
export const TILE_ART: readonly TileArtAsset[] = [
  {
    assetKey: 'dnd_5e:tile.tower_floor',
    textureKey: 'tile.tower_floor',
    url: towerFloorUrl,
  },
  {
    assetKey: 'dnd_5e:tile.tower_upper',
    textureKey: 'tile.tower_upper',
    url: towerUpperUrl,
  },
  {
    assetKey: 'dnd_5e:tile.tower_stairs',
    textureKey: 'tile.tower_stairs',
    url: towerStairsUrl,
  },
  {
    assetKey: 'dnd_5e:tile.tower_wall',
    textureKey: 'tile.tower_wall',
    url: towerWallUrl,
  },
  {
    assetKey: 'dnd_5e:tile.tower_pillar',
    textureKey: 'tile.tower_pillar',
    url: towerPillarUrl,
  },
];

const tileArtByAsset = new Map(
  TILE_ART.map((asset) => [asset.assetKey, asset.textureKey] as const),
);

export function tileArtTextureKey(assetKey: string | undefined): string | null {
  if (!assetKey) {
    return null;
  }
  return tileArtByAsset.get(assetKey) ?? null;
}

export function loadTileArt(scene: Phaser.Scene): void {
  for (const asset of TILE_ART) {
    if (scene.textures.exists(asset.textureKey)) {
      continue;
    }
    scene.load.svg(asset.textureKey, asset.url, { width: 64, height: 64 });
  }
}
