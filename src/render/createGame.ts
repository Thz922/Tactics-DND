import Phaser from 'phaser';

import type { GameEvent, Position } from '../../shared/state.ts';
import { BOARD_PX, BoardScene, type BoardFrame } from './BoardScene.ts';

export interface BoardController {
  applyFrame(frame: BoardFrame): void;
  playEvent(event: GameEvent): Promise<void>;
  setEnabled(enabled: boolean): void;
  destroy(): void;
}

export interface BoardCallbacks {
  onCellClick: (position: Position) => void;
  onUnitClick: (unitId: string) => void;
}

export function createBoardGame(parent: HTMLElement, callbacks: BoardCallbacks): BoardController {
  const scene = new BoardScene();
  scene.onCellClick = callbacks.onCellClick;
  scene.onUnitClick = callbacks.onUnitClick;

  const game = new Phaser.Game({
    type: Phaser.WEBGL,
    parent,
    width: BOARD_PX,
    height: BOARD_PX,
    backgroundColor: '#121216',
    audio: { noAudio: true },
    scene: [scene],
  });

  return {
    applyFrame: (frame) => scene.applyFrame(frame),
    playEvent: (event) => scene.playEvent(event),
    setEnabled: (enabled) => scene.setEnabled(enabled),
    destroy: () => {
      game.destroy(true);
    },
  };
}
