import type Phaser from 'phaser';

import blindedUrl from '../../packs/builtin/dnd_5e/assets/conditions/blinded.svg';
import burningUrl from '../../packs/builtin/dnd_5e/assets/conditions/burning.svg';
import exhaustionUrl from '../../packs/builtin/dnd_5e/assets/conditions/exhaustion.svg';
import paralyzedUrl from '../../packs/builtin/dnd_5e/assets/conditions/paralyzed.svg';
import poisonedUrl from '../../packs/builtin/dnd_5e/assets/conditions/poisoned.svg';
import restrainedUrl from '../../packs/builtin/dnd_5e/assets/conditions/restrained.svg';

export interface ConditionArtAsset {
  assetKey: string;
  textureKey: string;
  url: string;
}

export const CONDITION_ART: readonly ConditionArtAsset[] = [
  { assetKey: 'dnd_5e:condition.blinded', textureKey: 'status.blinded', url: blindedUrl },
  { assetKey: 'dnd_5e:condition.burning', textureKey: 'status.burning', url: burningUrl },
  { assetKey: 'dnd_5e:condition.exhaustion', textureKey: 'status.exhaustion', url: exhaustionUrl },
  { assetKey: 'dnd_5e:condition.paralyzed', textureKey: 'status.paralyzed', url: paralyzedUrl },
  { assetKey: 'dnd_5e:condition.poisoned', textureKey: 'status.poisoned', url: poisonedUrl },
  { assetKey: 'dnd_5e:condition.restrained', textureKey: 'status.restrained', url: restrainedUrl },
];

const artByAsset = new Map(CONDITION_ART.map((asset) => [asset.assetKey, asset] as const));

export function conditionArtUrl(assetKey: string | null | undefined): string | null {
  if (!assetKey) {
    return null;
  }
  return artByAsset.get(assetKey)?.url ?? null;
}

export function conditionArtTextureKey(assetKey: string | null | undefined): string | null {
  if (!assetKey) {
    return null;
  }
  return artByAsset.get(assetKey)?.textureKey ?? null;
}

export function loadConditionArt(scene: Phaser.Scene): void {
  for (const asset of CONDITION_ART) {
    if (scene.textures.exists(asset.textureKey)) {
      continue;
    }
    scene.load.svg(asset.textureKey, asset.url, { width: 24, height: 24 });
  }
}
