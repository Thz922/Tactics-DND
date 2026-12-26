import type Phaser from 'phaser';

import burningGroundUrl from '../../packs/builtin/dnd_5e/assets/areas/burning_ground.svg';
import darknessUrl from '../../packs/builtin/dnd_5e/assets/areas/darkness.svg';
import gustOfWindUrl from '../../packs/builtin/dnd_5e/assets/areas/gust_of_wind.svg';

export interface AreaArtAsset {
  assetKey: string;
  textureKey: string;
  url: string;
}

export const AREA_ART: readonly AreaArtAsset[] = [
  { assetKey: 'dnd_5e:area.darkness', textureKey: 'area.darkness', url: darknessUrl },
  { assetKey: 'dnd_5e:area.gust_of_wind', textureKey: 'area.gust_of_wind', url: gustOfWindUrl },
  { assetKey: 'dnd_5e:area.burning_ground', textureKey: 'area.burning_ground', url: burningGroundUrl },
];

const areaArtByAsset = new Map(AREA_ART.map((asset) => [asset.assetKey, asset.textureKey] as const));

export function areaArtTextureKey(assetKey: string | undefined): string | null {
  if (!assetKey) {
    return null;
  }
  return areaArtByAsset.get(assetKey) ?? null;
}

export function loadAreaArt(scene: Phaser.Scene): void {
  for (const asset of AREA_ART) {
    if (scene.textures.exists(asset.textureKey)) {
      continue;
    }
    scene.load.svg(asset.textureKey, asset.url, { width: 64, height: 64 });
  }
}
