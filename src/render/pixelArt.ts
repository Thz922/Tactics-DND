import type Phaser from 'phaser';

import type { UnitState } from '../../shared/state.ts';
import { tokenArtTextureKey } from './tokenArt.ts';

/** 中世纪像素色板（与 CSS tokens 保持一致）。 */
export const PALETTE = {
  ink: '#241a12',
  wood: '#2d2118',
  parchment: '#e8d5a8',
  gold: '#c9a23a',
  burgundy: '#7a2e2e',
  forest: '#3f5b3a',
  stone: '#4a4740',
  stoneDark: '#2b2924',
  stoneLight: '#6a655a',
  steel: '#8a8fa0',
  goblin: '#5d7a3a',
  mage: '#46588f',
  grass: '#445a3a',
} as const;

function makeTexture(
  scene: Phaser.Scene,
  key: string,
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D) => void,
): void {
  if (scene.textures.exists(key)) {
    return;
  }
  const texture = scene.textures.createCanvas(key, width, height);
  if (!texture) {
    return;
  }
  const ctx = texture.getContext();
  ctx.imageSmoothingEnabled = false;
  draw(ctx);
  texture.refresh();
}

function fill(ctx: CanvasRenderingContext2D, color: string, x: number, y: number, w = 1, h = 1): void {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}

function drawStone(ctx: CanvasRenderingContext2D): void {
  fill(ctx, PALETTE.stoneDark, 0, 0, 16, 16);
  fill(ctx, PALETTE.stone, 1, 1, 14, 14);
  fill(ctx, PALETTE.stoneLight, 1, 1, 6, 1);
  fill(ctx, PALETTE.stoneLight, 9, 1, 6, 1);
  fill(ctx, PALETTE.stoneDark, 7, 2, 1, 6);
  fill(ctx, PALETTE.stoneDark, 2, 8, 12, 1);
  fill(ctx, PALETTE.stoneDark, 1, 9, 1, 6);
  fill(ctx, PALETTE.stoneLight, 3, 3, 2, 1);
  fill(ctx, PALETTE.stoneLight, 11, 11, 2, 1);
}

function drawRubble(ctx: CanvasRenderingContext2D): void {
  drawStone(ctx);
  fill(ctx, '#6b5e4b', 3, 4, 4, 3);
  fill(ctx, '#8a7a60', 4, 5, 2, 1);
  fill(ctx, '#5a4f3e', 9, 8, 4, 4);
  fill(ctx, '#9a8868', 10, 9, 2, 1);
  fill(ctx, '#4a4032', 5, 11, 3, 2);
}

function drawGrass(ctx: CanvasRenderingContext2D): void {
  fill(ctx, '#5d7a46', 0, 0, 16, 16);
  fill(ctx, '#506b3c', 0, 11, 16, 1);
  fill(ctx, '#6d8c52', 3, 4, 1, 4);
  fill(ctx, '#6d8c52', 8, 2, 1, 5);
  fill(ctx, '#4d663a', 12, 6, 1, 4);
  fill(ctx, '#4d663a', 5, 9, 1, 3);
}

function drawPath(ctx: CanvasRenderingContext2D): void {
  fill(ctx, '#a58a63', 0, 0, 16, 16);
  fill(ctx, '#b59a72', 1, 2, 4, 2);
  fill(ctx, '#927a55', 8, 5, 4, 2);
  fill(ctx, '#b59a72', 3, 9, 5, 2);
  fill(ctx, '#8a704d', 10, 12, 4, 1);
  fill(ctx, '#c4aa80', 2, 5, 1, 1);
}

function drawTallGrass(ctx: CanvasRenderingContext2D): void {
  fill(ctx, '#4e6c3e', 0, 0, 16, 16);
  fill(ctx, '#6e8f50', 2, 5, 1, 9);
  fill(ctx, '#6e8f50', 5, 3, 1, 11);
  fill(ctx, '#6e8f50', 8, 6, 1, 8);
  fill(ctx, '#6e8f50', 11, 4, 1, 10);
  fill(ctx, '#6e8f50', 14, 7, 1, 7);
  fill(ctx, '#3c5430', 0, 13, 16, 3);
  fill(ctx, '#3c5430', 3, 8, 1, 4);
  fill(ctx, '#3c5430', 10, 7, 1, 4);
}

function drawWall(ctx: CanvasRenderingContext2D): void {
  fill(ctx, '#15130f', 0, 0, 16, 16);
  fill(ctx, '#3a352f', 1, 1, 14, 14);
  fill(ctx, '#26231e', 0, 5, 16, 1);
  fill(ctx, '#26231e', 0, 10, 16, 1);
  fill(ctx, '#26231e', 8, 1, 1, 4);
  fill(ctx, '#26231e', 4, 6, 1, 4);
  fill(ctx, '#26231e', 11, 6, 1, 4);
  fill(ctx, '#4f483e', 2, 2, 4, 1);
  fill(ctx, '#4f483e', 9, 11, 4, 1);
  fill(ctx, '#4f483e', 10, 2, 3, 1);
}

function drawDoor(ctx: CanvasRenderingContext2D): void {
  fill(ctx, PALETTE.ink, 2, 1, 12, 15);
  fill(ctx, '#6b4323', 3, 2, 10, 13);
  fill(ctx, '#8a5a30', 4, 3, 3, 11);
  fill(ctx, '#4d3018', 7, 3, 1, 11);
  fill(ctx, PALETTE.gold, 10, 7, 2, 2);
  fill(ctx, PALETTE.gold, 4, 5, 8, 1);
  fill(ctx, PALETTE.gold, 4, 11, 8, 1);
}

function drawChest(ctx: CanvasRenderingContext2D): void {
  fill(ctx, PALETTE.ink, 2, 4, 12, 10);
  fill(ctx, '#7a4a22', 3, 5, 10, 8);
  fill(ctx, '#9a642f', 3, 5, 10, 3);
  fill(ctx, PALETTE.gold, 3, 8, 10, 1);
  fill(ctx, PALETTE.gold, 7, 7, 2, 3);
  fill(ctx, '#5a3418', 3, 12, 10, 1);
  fill(ctx, '#f0d98a', 8, 8, 1, 1);
}

function drawToken(
  ctx: CanvasRenderingContext2D,
  body: string,
  accent: string,
  detail: 'knight' | 'mage' | 'goblin' | 'enemy',
): void {
  // 16x16 像素圆形底座
  fill(ctx, PALETTE.ink, 3, 1, 10, 1);
  fill(ctx, PALETTE.ink, 2, 2, 12, 2);
  fill(ctx, PALETTE.ink, 1, 4, 14, 8);
  fill(ctx, PALETTE.ink, 2, 12, 12, 2);
  fill(ctx, PALETTE.ink, 3, 14, 10, 1);
  fill(ctx, body, 3, 2, 10, 12);
  fill(ctx, body, 2, 4, 12, 8);
  fill(ctx, accent, 3, 2, 10, 1);
  fill(ctx, accent, 2, 12, 12, 1);

  if (detail === 'knight') {
    fill(ctx, PALETTE.steel, 5, 4, 6, 6);
    fill(ctx, '#d8dbe5', 6, 5, 2, 1);
    fill(ctx, PALETTE.ink, 7, 6, 2, 2);
    fill(ctx, PALETTE.gold, 5, 2, 6, 1);
    fill(ctx, PALETTE.steel, 3, 7, 2, 5);
  } else if (detail === 'mage') {
    fill(ctx, '#2e3a66', 4, 2, 8, 3);
    fill(ctx, PALETTE.mage, 5, 3, 6, 2);
    fill(ctx, PALETTE.parchment, 5, 6, 6, 4);
    fill(ctx, PALETTE.ink, 6, 7, 1, 1);
    fill(ctx, PALETTE.ink, 9, 7, 1, 1);
    fill(ctx, PALETTE.gold, 11, 5, 2, 6);
    fill(ctx, '#d8dbe5', 11, 3, 2, 2);
  } else if (detail === 'goblin') {
    fill(ctx, '#7f9a4a', 4, 4, 8, 6);
    fill(ctx, '#3c5222', 4, 5, 2, 2);
    fill(ctx, '#3c5222', 10, 5, 2, 2);
    fill(ctx, '#f0d07a', 5, 7, 2, 1);
    fill(ctx, '#f0d07a', 9, 7, 2, 1);
    fill(ctx, PALETTE.ink, 6, 9, 4, 1);
    fill(ctx, '#c9a23a', 2, 8, 2, 4);
  } else {
    fill(ctx, '#5a1f1f', 4, 4, 8, 6);
    fill(ctx, '#d8b48a', 5, 6, 6, 3);
    fill(ctx, PALETTE.ink, 6, 7, 1, 1);
    fill(ctx, PALETTE.ink, 9, 7, 1, 1);
    fill(ctx, PALETTE.steel, 10, 3, 2, 7);
  }
}

/** 程序化像素纹理 provider；后续可替换为图集/主题资源。 */
export function ensurePixelTextures(scene: Phaser.Scene): void {
  makeTexture(scene, 'tile.stone', 16, 16, drawStone);
  makeTexture(scene, 'tile.rubble', 16, 16, drawRubble);
  makeTexture(scene, 'tile.wall', 16, 16, drawWall);
  makeTexture(scene, 'tile.grass', 16, 16, drawGrass);
  makeTexture(scene, 'tile.path', 16, 16, drawPath);
  makeTexture(scene, 'tile.tall_grass', 16, 16, drawTallGrass);
  makeTexture(scene, 'obj.door', 16, 16, drawDoor);
  makeTexture(scene, 'obj.chest', 16, 16, drawChest);
  makeTexture(scene, 'unit.knight', 16, 16, (ctx) =>
    drawToken(ctx, '#3f4d73', PALETTE.gold, 'knight'),
  );
  makeTexture(scene, 'unit.mage', 16, 16, (ctx) =>
    drawToken(ctx, '#39477a', PALETTE.steel, 'mage'),
  );
  makeTexture(scene, 'unit.goblin', 16, 16, (ctx) =>
    drawToken(ctx, PALETTE.goblin, '#8a6a2a', 'goblin'),
  );
  makeTexture(scene, 'unit.enemy', 16, 16, (ctx) =>
    drawToken(ctx, PALETTE.burgundy, '#d8b48a', 'enemy'),
  );
}

export function tileTextureKey(tile: {
  id?: string;
  walkable?: boolean;
  tags?: string[];
} | undefined): string {
  if (!tile) {
    return 'tile.stone';
  }
  if (tile.walkable === false) {
    return 'tile.wall';
  }
  const tags = tile.tags ?? [];
  if (tile.id === 'tall_grass' || tags.includes('tall_grass')) {
    return 'tile.tall_grass';
  }
  if (tile.id === 'path' || tags.includes('path')) {
    return 'tile.path';
  }
  if (tile.id === 'grass' || tags.includes('grass')) {
    return 'tile.grass';
  }
  if (tags.includes('difficult')) {
    return 'tile.rubble';
  }
  return 'tile.stone';
}

export function objectTextureKey(objectId: string): string {
  if (objectId.includes('door')) {
    return 'obj.door';
  }
  if (objectId.includes('chest')) {
    return 'obj.chest';
  }
  return 'obj.chest';
}

export function unitTextureKey(
  unit: Pick<UnitState, 'contentId' | 'name' | 'faction'>,
): string {
  const tokenArtKey = tokenArtTextureKey(unit.contentId);
  if (tokenArtKey) {
    return tokenArtKey;
  }
  const name = unit.name.toLowerCase();
  if (name.includes('goblin')) {
    return 'unit.goblin';
  }
  if (name.includes('mage') || name.includes('wizard')) {
    return 'unit.mage';
  }
  if (unit.faction === 'party') {
    return 'unit.knight';
  }
  return 'unit.enemy';
}
