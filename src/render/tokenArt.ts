import type Phaser from 'phaser';

import jamesNTokenUrl from '../../packs/builtin/dnd_5e/assets/tokens/james_n.svg';
import kokoroTokenUrl from '../../packs/builtin/dnd_5e/assets/tokens/kokoro.svg';
import milkDTokenUrl from '../../packs/builtin/dnd_5e/assets/tokens/milk_d.svg';
import tairitsuTokenUrl from '../../packs/builtin/dnd_5e/assets/tokens/tairitsu.svg';

export interface TokenArtAsset {
  contentId: string;
  textureKey: string;
  url: string;
}

/** 内置 Betrayal 四角色的定制 SVG token；按内容 id 映射到 Phaser 纹理键。 */
export const TOKEN_ART: readonly TokenArtAsset[] = [
  {
    contentId: 'dnd_5e.character.tairitsu',
    textureKey: 'token.tairitsu',
    url: tairitsuTokenUrl,
  },
  {
    contentId: 'dnd_5e.character.kokoro',
    textureKey: 'token.kokoro',
    url: kokoroTokenUrl,
  },
  {
    contentId: 'dnd_5e.character.james_n',
    textureKey: 'token.james_n',
    url: jamesNTokenUrl,
  },
  {
    contentId: 'dnd_5e.character.milk_d',
    textureKey: 'token.milk_d',
    url: milkDTokenUrl,
  },
];

const tokenArtByContent = new Map(
  TOKEN_ART.map((asset) => [asset.contentId, asset.textureKey] as const),
);

export function tokenArtTextureKey(contentId: string): string | null {
  return tokenArtByContent.get(contentId) ?? null;
}

export function loadTokenArt(scene: Phaser.Scene): void {
  for (const asset of TOKEN_ART) {
    if (scene.textures.exists(asset.textureKey)) {
      continue;
    }
    scene.load.svg(asset.textureKey, asset.url, { width: 64, height: 64 });
  }
}
