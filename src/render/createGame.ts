import Phaser from 'phaser';

import type { AnimationDefinition } from '../../shared/animation.ts';
import type { MapView } from '../../shared/map.ts';
import type { GameEvent, Position } from '../../shared/state.ts';
import type { UiSettings } from '../state/settings.ts';
import type { AnimationContext } from '../animations/geometry.ts';
import {
  BoardScene,
  CELL,
  MARGIN,
  type AnimationPlaybackOptions,
  type BoardFrame,
  type StatusEffectPopupOptions,
} from './BoardScene.ts';

export interface BoardController {
  applyFrame(frame: BoardFrame): void;
  playEvents(events: GameEvent[]): Promise<void>;
  setAnimations(animations: AnimationDefinition[]): void;
  /** 通用动画接口：按动画 ID 与上下文坐标播放（移动/tile/场地效果等可复用）。 */
  playAnimation(
    animationId: string,
    context: AnimationContext,
    options?: AnimationPlaybackOptions,
  ): Promise<void>;
  /** 预留：未来效果施加事件可调用，弹出同款效果文本。 */
  showStatusEffect(targetId: string, label: string, options?: StatusEffectPopupOptions): void;
  setEnabled(enabled: boolean): void;
  setSettings(settings: UiSettings): void;
  zoomAt(x: number, y: number, deltaY: number): void;
  resize(width: number, height: number): void;
  setLayerFocus(z: number | null): boolean;
  getLayerFocus(): number | null;
  destroy(): void;
}

export interface BoardCallbacks {
  onCellClick: (position: Position) => void;
  onUnitClick: (unitId: string) => void;
  onBoardReady?: () => void;
}

export function createBoardGame(
  parent: HTMLElement,
  map: MapView | null,
  callbacks: BoardCallbacks,
  settings: UiSettings,
): BoardController {
  const scene = new BoardScene();
  scene.onCellClick = callbacks.onCellClick;
  scene.onUnitClick = callbacks.onUnitClick;
  scene.onBoardReady = callbacks.onBoardReady ?? (() => {});
  scene.initialMap = map;
  scene.initialSettings = settings;

  const fallbackSize = 12;
  const width = Math.max(
    240,
    parent.clientWidth || (map?.width ?? fallbackSize) * CELL + MARGIN * 2,
  );
  const height = Math.max(
    180,
    parent.clientHeight || (map?.height ?? fallbackSize) * CELL + MARGIN * 2,
  );

  const game = new Phaser.Game({
    type: Phaser.WEBGL,
    parent,
    width,
    height,
    backgroundColor: '#2d2118',
    pixelArt: true,
    antialias: false,
    roundPixels: true,
    audio: { noAudio: true },
    scene: [scene],
  });

  return {
    applyFrame: (frame) => scene.applyFrame(frame),
    playEvents: (events) => scene.playEvents(events),
    setAnimations: (animations) => scene.setAnimations(animations),
    playAnimation: (animationId, context, options) =>
      scene.playAnimation(animationId, context, options),
    showStatusEffect: (targetId, label, options) => scene.showStatusEffect(targetId, label, options),
    setEnabled: (enabled) => scene.setEnabled(enabled),
    setSettings: (next) => scene.setSettings(next),
    zoomAt: (x, y, deltaY) => scene.zoomAt(x, y, deltaY),
    resize: (nextWidth, nextHeight) => {
      if (nextWidth <= 0 || nextHeight <= 0) {
        return;
      }
      game.scale.resize(nextWidth, nextHeight);
      scene.resizeViewport(nextWidth, nextHeight);
    },
    setLayerFocus: (z) => scene.setLayerFocus(z),
    getLayerFocus: () => scene.getLayerFocus(),
    destroy: () => {
      game.destroy(true);
    },
  };
}
