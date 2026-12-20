import Phaser from 'phaser';

import type { AnimationDefinition } from '../../shared/animation.ts';
import type { MapView } from '../../shared/map.ts';
import type {
  DerivedSheet,
  GameEvent,
  GameState,
  LegalActions,
  Position,
  Prompt,
  UnitState,
} from '../../shared/state.ts';
import { animationScale, type UiSettings } from '../state/settings.ts';
import type {
  ChoicePreview,
  InteractionMode,
  Selection,
} from '../state/useBattleSession.ts';
import {
  buildSelectionVisuals,
  type SelectionVisualSource,
  type VisualCellTone,
  type VisualUnitTone,
} from '../selection/selectionVisuals.ts';
import {
  AnimationPlayer,
  type AnimationPlayOptions,
} from '../animations/AnimationPlayer.ts';
import { defaultAttackColor } from '../animations/defaultAttack.ts';
import type { AnimationContext } from '../animations/geometry.ts';
import { animationForSource } from '../animations/registry.ts';
import {
  POPUP_MOTION,
  damagePopup,
  effectPopup,
  healPopup,
  horizontalBounceDirection,
  missPopup,
  samplePopupMotion,
  savingThrowPopup,
  sourceNamePopup,
  type PopupMotionConfig,
  type PopupRun,
} from './combatFeedback.ts';
import {
  PALETTE,
  ensurePixelTextures,
  objectTextureKey,
  tileTextureKey,
  unitTextureKey,
} from './pixelArt.ts';
import { createPixelLabel } from './pixelLabel.ts';

export const CELL = 48;
export const MARGIN = 18;
const DRAG_THRESHOLD = 5;

export interface StatusEffectPopupOptions {
  sourceId?: string;
  direction?: -1 | 1;
  color?: string;
}

export type AnimationPlaybackOptions = AnimationPlayOptions;

const SOURCE_NAME_DURATION_MS = 800;
const SPELL_RESULT_EVENT_KINDS = new Set<GameEvent['kind']>([
  'SpellAttackRolled',
  'SavingThrowRolled',
  'DamageDealt',
  'HealingDone',
  'UnitDied',
  'EffectSkipped',
  'ProbeSkipped',
]);
const EFFECT_RESULT_EVENT_KINDS = new Set<GameEvent['kind']>([
  'DamageDealt',
  'HealingDone',
  'UnitDied',
  'EffectSkipped',
  'ProbeSkipped',
]);
const ATTACK_RESULT_EVENT_KINDS = new Set<GameEvent['kind']>([
  'DamageDealt',
  'HealingDone',
  'UnitDied',
  'EffectSkipped',
  'ProbeSkipped',
]);

export interface BoardFrame {
  snapshot: GameState;
  legal: LegalActions;
  prompt: Prompt | null;
  sheets: DerivedSheet[];
  selected: Selection;
  interactionMode: InteractionMode;
  attackOptionId: string | null;
  attackTargetId: string | null;
  spellOptionIndex: number | null;
  spellTargets: string[];
  spellAreaOrigin: Position | null;
  spellAreaAxisDeg: number | null;
  preview: ChoicePreview | null;
}

interface UnitView {
  container: Phaser.GameObjects.Container;
  sprite: Phaser.GameObjects.Image;
  hpBar: Phaser.GameObjects.Rectangle;
  hpBg: Phaser.GameObjects.Rectangle;
  textureKey: string;
}

/** 每层一组子容器；本轮只渲染当前层，后续多层/高程直接扩展。 */
interface LayerBucket {
  root: Phaser.GameObjects.Container;
  terrain: Phaser.GameObjects.Container;
  walls: Phaser.GameObjects.Graphics;
  objects: Phaser.GameObjects.Container;
  highlights: Phaser.GameObjects.Container;
  cursors: Phaser.GameObjects.Container;
  coords: Phaser.GameObjects.Container;
  units: Phaser.GameObjects.Container;
  vfx: Phaser.GameObjects.Container;
}

const HP_COLOR = 0x6fbf5a;
const HP_WARN = 0xd4b562;
const HP_DANGER = 0xc05050;

const CELL_MASK_STYLE: Record<
  VisualCellTone | VisualUnitTone,
  { fill: number; alpha: number; stroke: number; strokeAlpha: number }
> = {
  selectable: { fill: 0xe4cf7a, alpha: 0.28, stroke: 0xf0dc96, strokeAlpha: 0.78 },
  affected: { fill: 0xe4cf7a, alpha: 0.34, stroke: 0xf0dc96, strokeAlpha: 0.88 },
  poi: { fill: 0xb8b6ac, alpha: 0.24, stroke: 0xd0cec4, strokeAlpha: 0.58 },
  hostile: { fill: 0xc85a5a, alpha: 0.36, stroke: 0xe07c7c, strokeAlpha: 0.86 },
  heal: { fill: 0x6fbf5a, alpha: 0.34, stroke: 0x9ad47f, strokeAlpha: 0.86 },
};

/**
 * 棋盘与动画。只消费引擎给出的快照/地图投影/合法动作/事件，不推导任何规则。
 * 渲染结构预留多层：LayerBucket(z) + setActiveLayer。
 */
export class BoardScene extends Phaser.Scene {
  onCellClick: (position: Position) => void = () => {};
  onUnitClick: (unitId: string) => void = () => {};
  /** 地图与首帧快照均已绘制完成后触发一次。 */
  onBoardReady: () => void = () => {};

  initialMap: MapView | null = null;
  initialSettings: UiSettings | null = null;
  /** 战斗弹窗运动参数（含可调滑行速度），UI 内部可覆盖。 */
  popupMotion: PopupMotionConfig = POPUP_MOTION;

  private ready = false;
  private boardReadyNotified = false;
  private readyResolvers: Array<() => void> = [];
  private pendingFrame: BoardFrame | null = null;
  private currentFrame: BoardFrame | null = null;
  private enabled = true;

  private map: MapView | null = null;
  private mapKey = '';
  private viewportWidth = 0;
  private viewportHeight = 0;
  private settings: UiSettings | null = null;
  private activeZ = 1;
  private hoverCell: Position | null = null;
  private readonly layers = new Map<number, LayerBucket>();
  private readonly views = new Map<string, UnitView>();
  private readonly units = new Map<string, UnitState>();
  private readonly sheets = new Map<string, DerivedSheet>();
  private readonly activePopups = new Map<string, number>();
  private readonly animationPlayer = new AnimationPlayer(
    this,
    () => this.activeBucket()?.vfx ?? null,
    {
      duration: (ms) => this.duration(ms),
      reducedMotion: () => this.settings?.reducedMotion ?? false,
    },
  );
  private dragState: {
    pointerId: number;
    startX: number;
    startY: number;
    startScrollX: number;
    startScrollY: number;
    dragging: boolean;
  } | null = null;

  constructor() {
    super('Board');
  }

  create(): void {
    ensurePixelTextures(this);
    this.viewportWidth = this.scale.width;
    this.viewportHeight = this.scale.height;
    this.cameras.main.setBackgroundColor(PALETTE.wood);
    this.input.mouse?.disableContextMenu();
    this.input.on('pointerdown', this.handlePointerDown, this);
    this.input.on('pointermove', this.handlePointerMove, this);
    this.input.on('pointerup', this.handlePointerUp, this);
    this.input.on('gameout', this.handlePointerOut, this);
    if (this.game.canvas) {
      this.game.canvas.style.cursor = 'grab';
    }
    this.ready = true;
    if (this.initialSettings) {
      this.settings = this.initialSettings;
    }
    if (this.initialMap) {
      this.applyMap(this.initialMap);
    }
    for (const resolve of this.readyResolvers) {
      resolve();
    }
    this.readyResolvers = [];
    if (this.pendingFrame) {
      const frame = this.pendingFrame;
      this.pendingFrame = null;
      this.applyFrame(frame);
    }
  }

  private cameraBounds(): { minX: number; maxX: number; minY: number; maxY: number } | null {
    if (!this.map) {
      return null;
    }
    const viewW = this.viewportWidth || this.scale.width;
    const viewH = this.viewportHeight || this.scale.height;
    return {
      // 最左/最右列与最上/最下行格子中心至多对齐视口中心。
      minX: MARGIN + CELL / 2 - viewW / 2,
      maxX: MARGIN + (this.map.width - 0.5) * CELL - viewW / 2,
      minY: MARGIN + CELL / 2 - viewH / 2,
      maxY: MARGIN + (this.map.height - 0.5) * CELL - viewH / 2,
    };
  }

  private clampCamera(): void {
    if (!this.map) {
      return;
    }
    const bounds = this.cameraBounds();
    if (!bounds) {
      return;
    }
    const camera = this.cameras.main;
    camera.scrollX = Phaser.Math.Clamp(camera.scrollX, bounds.minX, bounds.maxX);
    camera.scrollY = Phaser.Math.Clamp(camera.scrollY, bounds.minY, bounds.maxY);
  }

  private centerCamera(): void {
    if (!this.map) {
      return;
    }
    const viewW = this.viewportWidth || this.scale.width;
    const viewH = this.viewportHeight || this.scale.height;
    const camera = this.cameras.main;
    camera.scrollX = MARGIN + (this.map.width * CELL) / 2 - viewW / 2;
    camera.scrollY = MARGIN + (this.map.height * CELL) / 2 - viewH / 2;
    this.clampCamera();
  }

  /** 视口尺寸变化时保持当前视口中心，再按地图边界 clamp。 */
  resizeViewport(width: number, height: number): void {
    const previousWidth = this.viewportWidth;
    const previousHeight = this.viewportHeight;
    this.viewportWidth = width;
    this.viewportHeight = height;
    if (previousWidth > 0 && previousHeight > 0) {
      const camera = this.cameras.main;
      camera.scrollX += (width - previousWidth) / 2;
      camera.scrollY += (height - previousHeight) / 2;
    }
    this.clampCamera();
  }

  private handlePointerDown(pointer: Phaser.Input.Pointer): void {
    if (!this.map || pointer.button !== 0) {
      return;
    }
    const camera = this.cameras.main;
    this.dragState = {
      pointerId: pointer.id,
      startX: pointer.x,
      startY: pointer.y,
      startScrollX: camera.scrollX,
      startScrollY: camera.scrollY,
      dragging: false,
    };
  }

  private cellAtPointer(pointer: Phaser.Input.Pointer): Position | null {
    if (!this.map) {
      return null;
    }
    const camera = this.cameras.main;
    const worldX = pointer.x + camera.scrollX;
    const worldY = pointer.y + camera.scrollY;
    const x = Math.floor((worldX - MARGIN) / CELL);
    const y = Math.floor((worldY - MARGIN) / CELL);
    if (x < 0 || y < 0 || x >= this.map.width || y >= this.map.height) {
      return null;
    }
    return { x, y };
  }

  private setHoverCell(next: Position | null): void {
    const current = this.hoverCell;
    if (
      (current === null && next === null) ||
      (current !== null && next !== null && current.x === next.x && current.y === next.y)
    ) {
      return;
    }
    this.hoverCell = next;
    if (this.currentFrame && this.ready) {
      this.drawHighlights(this.currentFrame);
    }
  }

  private handlePointerOut(): void {
    this.setHoverCell(null);
  }

  private handlePointerMove(pointer: Phaser.Input.Pointer): void {
    const drag = this.dragState;
    if (!drag) {
      this.setHoverCell(this.cellAtPointer(pointer));
      return;
    }
    if (pointer.id !== drag.pointerId || !pointer.isDown) {
      this.dragState = null;
      if (this.game.canvas) {
        this.game.canvas.style.cursor = 'grab';
      }
      return;
    }
    const dx = pointer.x - drag.startX;
    const dy = pointer.y - drag.startY;
    if (!drag.dragging && Math.hypot(dx, dy) > DRAG_THRESHOLD) {
      drag.dragging = true;
      this.setHoverCell(null);
      if (this.game.canvas) {
        this.game.canvas.style.cursor = 'grabbing';
      }
    }
    if (drag.dragging) {
      const camera = this.cameras.main;
      camera.scrollX = drag.startScrollX - dx;
      camera.scrollY = drag.startScrollY - dy;
      this.clampCamera();
    }
  }

  private handlePointerUp(pointer: Phaser.Input.Pointer): void {
    const drag = this.dragState;
    this.dragState = null;
    if (this.game.canvas) {
      this.game.canvas.style.cursor = 'grab';
    }
    const cell = this.cellAtPointer(pointer);
    if (!drag || drag.pointerId !== pointer.id || drag.dragging) {
      this.setHoverCell(cell);
      return;
    }
    this.setHoverCell(cell);
    if (!this.enabled || !this.map || !cell) {
      return;
    }
    const { x, y } = cell;
    const unit = [...this.units.values()].find(
      (entry) => entry.position.x === x && entry.position.y === y,
    );
    const frame = this.currentFrame;
    const option =
      frame?.interactionMode === 'spell' && frame.spellOptionIndex !== null
        ? frame.legal.spellOptions[frame.spellOptionIndex]
        : undefined;
    const areaSpell = option?.targeting.kind === 'area';
    if (unit && !areaSpell) {
      this.onUnitClick(unit.id);
    } else {
      this.onCellClick({ x, y });
    }
  }

  private whenReady(): Promise<void> {
    if (this.ready) {
      return Promise.resolve();
    }
    return new Promise((resolve) => this.readyResolvers.push(resolve));
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  setSettings(settings: UiSettings): void {
    this.settings = settings;
    for (const bucket of this.layers.values()) {
      this.drawCoordinates(bucket);
    }
  }

  getActiveLayer(): number {
    return this.activeZ;
  }

  /** 预留多层：后续可切换/叠加不同 z 层；目前只显示当前地图层。 */
  setActiveLayer(z: number): boolean {
    if (!this.layers.has(z)) {
      return false;
    }
    this.activeZ = z;
    for (const [layerZ, bucket] of this.layers) {
      bucket.root.setVisible(layerZ === z);
    }
    return true;
  }

  private localCenter(position: Position): { x: number; y: number } {
    return {
      x: position.x * CELL + CELL / 2,
      y: position.y * CELL + CELL / 2,
    };
  }

  applyMap(map: MapView): void {
    if (!this.ready) {
      this.initialMap = map;
      return;
    }
    const key = `${map.id}@${map.version}#${map.layerZ}:${map.width}x${map.height}`;
    if (key === this.mapKey) {
      return;
    }
    this.map = map;
    this.mapKey = key;
    this.hoverCell = null;
    this.boardReadyNotified = false;
    this.views.clear();
    this.units.clear();
    this.sheets.clear();
    this.activePopups.clear();
    for (const bucket of this.layers.values()) {
      bucket.root.destroy(true);
    }
    this.layers.clear();

    const bucket = this.createLayer(map.layerZ);
    this.drawMap(bucket, map);
    this.setActiveLayer(map.layerZ);
    this.centerCamera();
  }

  private createLayer(z: number): LayerBucket {
    const root = this.add.container(MARGIN, MARGIN).setDepth(0);
    const terrain = this.add.container(0, 0);
    const walls = this.add.graphics();
    const objects = this.add.container(0, 0);
    const highlights = this.add.container(0, 0);
    const cursors = this.add.container(0, 0);
    const coords = this.add.container(0, 0);
    const units = this.add.container(0, 0);
    const vfx = this.add.container(0, 0);
    root.add([terrain, walls, objects, highlights, cursors, coords, units, vfx]);
    const bucket: LayerBucket = {
      root,
      terrain,
      walls,
      objects,
      highlights,
      cursors,
      coords,
      units,
      vfx,
    };
    this.layers.set(z, bucket);
    return bucket;
  }

  private drawMap(bucket: LayerBucket, map: MapView): void {
    const ground = map.layer.ground;
    for (let y = 0; y < map.height; y += 1) {
      for (let x = 0; x < map.width; x += 1) {
        const center = this.localCenter({ x, y });
        const tileIndex = ground[y * map.width + x];
        const tile = tileIndex !== undefined ? map.groundTiles[tileIndex] : undefined;
        const texture = tileTextureKey(tile);
        const image = this.add
          .image(center.x, center.y, texture)
          .setDisplaySize(CELL - 2, CELL - 2);
        bucket.terrain.add(image);
      }
    }

    // 边界墙平面
    bucket.walls.clear();
    bucket.walls.lineStyle(3, 0x17130f, 1);
    const horizontal = map.layer.horizontalWalls;
    for (let y = 0; y <= map.height; y += 1) {
      for (let x = 0; x < map.width; x += 1) {
        const wallIndex = horizontal[y * map.width + x];
        const wall = wallIndex !== undefined ? map.wallTiles[wallIndex] : undefined;
        if (wall?.blocksMovement) {
          bucket.walls.lineBetween(x * CELL, y * CELL, (x + 1) * CELL, y * CELL);
        }
      }
    }
    const vertical = map.layer.verticalWalls;
    for (let y = 0; y < map.height; y += 1) {
      for (let x = 0; x <= map.width; x += 1) {
        const wallIndex = vertical[y * (map.width + 1) + x];
        const wall = wallIndex !== undefined ? map.wallTiles[wallIndex] : undefined;
        if (wall?.blocksMovement) {
          bucket.walls.lineBetween(x * CELL, y * CELL, x * CELL, (y + 1) * CELL);
        }
      }
    }
    this.drawCoordinates(bucket);
  }

  private drawCoordinates(bucket: LayerBucket): void {
    bucket.coords.removeAll(true);
    if (!this.map || !this.settings?.showCoordinates) {
      return;
    }
    const style = {
      fontFamily: 'ui-monospace, Consolas, monospace',
      fontSize: '10px',
      color: '#c9b37e',
    };
    for (let x = 0; x < this.map.width; x += 1) {
      const center = this.localCenter({ x, y: 0 });
      const label = this.add.text(center.x, -MARGIN / 2, String(x), style).setOrigin(0.5);
      bucket.coords.add(label);
    }
    for (let y = 0; y < this.map.height; y += 1) {
      const center = this.localCenter({ x: 0, y });
      const label = this.add.text(-MARGIN / 2, center.y, String(y), style).setOrigin(0.5);
      bucket.coords.add(label);
    }
  }

  private activeBucket(): LayerBucket | null {
    return this.layers.get(this.activeZ) ?? null;
  }

  applyFrame(frame: BoardFrame): void {
    if (!this.ready) {
      this.pendingFrame = frame;
      return;
    }
    this.currentFrame = frame;
    if (!this.map) {
      return;
    }
    const layerZ = frame.snapshot.map.layerZ;
    if (!this.layers.has(layerZ) && layerZ === this.map.layerZ) {
      this.layers.set(layerZ, this.createLayer(layerZ));
      const bucket = this.layers.get(layerZ);
      if (bucket) {
        this.drawMap(bucket, this.map);
      }
    }
    if (this.layers.has(layerZ)) {
      this.setActiveLayer(layerZ);
    }
    this.units.clear();
    for (const unit of frame.snapshot.units) {
      this.units.set(unit.id, unit);
    }
    this.sheets.clear();
    for (const sheet of frame.sheets) {
      this.sheets.set(sheet.unitId, sheet);
    }
    this.syncUnits(frame.snapshot);
    this.drawObjects(frame.snapshot);
    this.drawHighlights(frame);
    if (!this.boardReadyNotified) {
      this.boardReadyNotified = true;
      this.onBoardReady();
    }
  }

  private clearContainer(container: Phaser.GameObjects.Container): void {
    container.removeAll(true);
  }

  private syncUnits(snapshot: GameState): void {
    const bucket = this.activeBucket();
    if (!bucket) {
      return;
    }
    const present = new Set<string>();
    for (const unit of snapshot.units) {
      present.add(unit.id);
      let view = this.views.get(unit.id);
      if (!view) {
        view = this.createView(unit);
        bucket.units.add(view.container);
      }
      const center = this.localCenter(unit.position);
      const textureKey = unitTextureKey(unit);
      if (view.textureKey !== textureKey) {
        view.sprite.setTexture(textureKey).setDisplaySize(CELL - 8, CELL - 8);
        view.textureKey = textureKey;
      }
      view.container.setPosition(center.x, center.y);
      const active = unit.status === 'active';
      view.container.setAlpha(active ? 1 : 0.42);
      const maxHp = this.sheets.get(unit.id)?.maxHp.final ?? unit.baseMaxHp;
      this.updateHpBar(view, unit.hp, maxHp);
    }
    for (const [id, view] of this.views) {
      if (!present.has(id)) {
        view.container.destroy(true);
        this.views.delete(id);
      }
    }
  }

  private updateHpBar(view: UnitView, hp: number, maxHp: number): void {
    const ratio = maxHp > 0 ? Math.max(0, hp / maxHp) : 0;
    const width = CELL - 14;
    view.hpBar.displayWidth = Math.max(0, width * ratio);
    view.hpBar.setFillStyle(ratio > 0.5 ? HP_COLOR : ratio > 0.25 ? HP_WARN : HP_DANGER);
  }

  private createView(unit: UnitState): UnitView {
    const textureKey = unitTextureKey(unit);
    const sprite = this.add.image(0, 0, textureKey).setDisplaySize(CELL - 8, CELL - 8);
    const hpWidth = CELL - 14;
    const hpBg = this.add.rectangle(0, CELL / 2 - 7, hpWidth + 2, 6, 0x120e0a, 0.9);
    const hpBar = this.add
      .rectangle(-hpWidth / 2, CELL / 2 - 7, hpWidth, 4, HP_COLOR)
      .setOrigin(0, 0.5);
    const container = this.add.container(0, 0).setDepth(3);
    container.add([sprite, hpBg, hpBar]);
    const view: UnitView = { container, sprite, hpBar, hpBg, textureKey };
    this.views.set(unit.id, view);
    return view;
  }

  private drawObjects(snapshot: GameState): void {
    const bucket = this.activeBucket();
    if (!bucket) {
      return;
    }
    this.clearContainer(bucket.objects);
    for (const object of snapshot.map.objects) {
      const z = 'z' in object && typeof object.z === 'number' ? object.z : snapshot.map.layerZ;
      if (z !== this.activeZ) {
        continue;
      }
      const center = this.localCenter({ x: object.x, y: object.y });
      const image = this.add
        .image(center.x, center.y, objectTextureKey(object.objectId))
        .setDisplaySize(CELL - 10, CELL - 10);
      if (object.status !== 'active') {
        image.setAlpha(0.5);
      }
      bucket.objects.add(image);
    }
  }

  private resolveSelectionSource(frame: BoardFrame): SelectionVisualSource | null {
    const preview = frame.preview;
    if (preview) {
      if (preview.kind === 'attack') {
        const option = frame.legal.attackOptions.find(
          (entry) => entry.actionId === preview.actionId,
        );
        return option ? { kind: 'attack', option } : null;
      }
      const option = frame.legal.spellOptions[preview.optionIndex];
      return option ? { kind: 'spell', option } : null;
    }
    if (frame.interactionMode === 'attack' && frame.attackOptionId !== null) {
      const option = frame.legal.attackOptions.find(
        (entry) => entry.actionId === frame.attackOptionId,
      );
      return option ? { kind: 'attack', option } : null;
    }
    if (frame.interactionMode === 'spell' && frame.spellOptionIndex !== null) {
      const option = frame.legal.spellOptions[frame.spellOptionIndex];
      return option ? { kind: 'spell', option } : null;
    }
    return null;
  }

  private drawHighlights(frame: BoardFrame): void {
    const bucket = this.activeBucket();
    if (!bucket) {
      return;
    }
    this.clearContainer(bucket.highlights);
    this.clearContainer(bucket.cursors);

    const addRect = (
      position: Position,
      color: number,
      alpha: number,
      stroke?: number,
      strokeAlpha = 1,
      target = bucket.highlights,
    ): void => {
      const center = this.localCenter(position);
      const rect = this.add
        .rectangle(center.x, center.y, CELL - 4, CELL - 4, color, alpha)
        .setOrigin(0.5);
      if (stroke !== undefined) {
        rect.setStrokeStyle(2, stroke, strokeAlpha);
      }
      target.add(rect);
    };
    const addCellMask = (
      position: Position,
      tone: VisualCellTone | VisualUnitTone,
    ): void => {
      const style = CELL_MASK_STYLE[tone];
      addRect(position, style.fill, style.alpha, style.stroke, style.strokeAlpha);
    };
    const addRing = (
      position: Position,
      color: number,
      radius: number,
      strokeAlpha: number,
    ): void => {
      const center = this.localCenter(position);
      const ring = this.add
        .circle(center.x, center.y, radius, 0x000000, 0)
        .setStrokeStyle(2, color, strokeAlpha);
      bucket.highlights.add(ring);
    };

    const showMove = frame.interactionMode === 'inspect' || frame.interactionMode === 'move';
    if (showMove) {
      for (const cell of frame.legal.moveCells) {
        addRect(cell, 0x3f5b3a, 0.34, 0x7fa05a, 0.8);
      }
    }

    const source = this.resolveSelectionSource(frame);
    if (source && this.map) {
      const hoveredCell =
        frame.preview !== null || frame.interactionMode !== 'spell' ? null : this.hoverCell;
      const selectedOrigin =
        frame.interactionMode === 'spell' && frame.spellOptionIndex !== null
          ? frame.spellAreaOrigin
          : null;
      const visuals = buildSelectionVisuals(source, {
        map: this.map,
        actorId: frame.legal.actorId,
        units: frame.snapshot.units,
        hoveredCell,
        selectedOrigin,
        axisDeg: frame.spellAreaAxisDeg,
      });
      for (const group of visuals.cells) {
        for (const cell of group.cells) {
          addCellMask(cell, group.tone);
        }
      }
      if (visuals.coneOutline) {
        const outline = visuals.coneOutline;
        const center = this.localCenter(outline.origin);
        const radius = outline.lengthCells * CELL;
        const axis = (outline.axisDeg * Math.PI) / 180;
        const half = ((outline.spreadDeg / 2) * Math.PI) / 180;
        const steps = Math.max(8, Math.min(72, Math.ceil(outline.spreadDeg)));
        const graphics = this.add.graphics();
        graphics.lineStyle(2, 0xf0dc96, 0.92);
        let prevX = center.x;
        let prevY = center.y;
        for (let i = 0; i <= steps; i += 1) {
          const angle = axis - half + (2 * half * i) / steps;
          const x = center.x + Math.sin(angle) * radius;
          const y = center.y - Math.cos(angle) * radius;
          graphics.lineBetween(prevX, prevY, x, y);
          prevX = x;
          prevY = y;
        }
        graphics.lineBetween(prevX, prevY, center.x, center.y);
        bucket.highlights.add(graphics);
      }
      for (const group of visuals.units) {
        for (const unitId of group.unitIds) {
          const unit = this.units.get(unitId);
          if (!unit) {
            continue;
          }
          addCellMask(unit.position, group.tone);
          const chosen =
            (frame.interactionMode === 'attack' && frame.attackTargetId === unitId) ||
            (frame.interactionMode === 'spell' && frame.spellTargets.includes(unitId));
          if (chosen) {
            addRect(
              unit.position,
              0x000000,
              0,
              0xf0d98a,
              0.95,
              bucket.cursors,
            );
          }
        }
      }
      if (selectedOrigin) {
        addRect(selectedOrigin, 0x000000, 0, 0xf0d98a, 0.95, bucket.cursors);
      }
    } else {
      // 未进入攻击/施法选项时保留默认武器可攻击单位的淡红标记。
      for (const targetId of frame.legal.attackTargets) {
        const unit = this.units.get(targetId);
        if (unit) {
          addCellMask(unit.position, 'hostile');
        }
      }
    }

    const actorId = frame.legal.actorId;
    if (actorId) {
      const actor = this.units.get(actorId);
      if (actor) {
        addRing(actor.position, 0xf0c75e, CELL / 2 - 3, 0.95);
      }
    }
    if (frame.selected?.kind === 'unit') {
      const unit = this.units.get(frame.selected.unitId);
      if (unit) {
        addRing(unit.position, 0x7fb3ff, CELL / 2 - 2, 0.95);
      }
    }
    if (frame.selected?.kind === 'tile') {
      addRect(
        { x: frame.selected.x, y: frame.selected.y },
        0x000000,
        0,
        0xf0c75e,
        0.95,
        bucket.cursors,
      );
    }
  }

  setAnimations(animations: AnimationDefinition[]): void {
    this.animationPlayer.setDefinitions(animations);
  }

  /** 通用动画接口：按动画 ID 与上下文坐标播放；动画自身可触发子动画。 */
  playAnimation(
    animationId: string,
    context: AnimationContext,
    options?: AnimationPlaybackOptions,
  ): Promise<void> {
    return this.animationPlayer.play(animationId, context, options);
  }

  async playEvents(events: GameEvent[]): Promise<void> {
    await this.whenReady();
    let index = 0;
    while (index < events.length) {
      const event = events[index];
      if (!event) {
        index += 1;
        continue;
      }
      if (event.kind === 'SpellCast') {
        const { results, nextIndex } = this.collectFollowing(
          events,
          index + 1,
          SPELL_RESULT_EVENT_KINDS,
        );
        await this.playSpellSequence(event, results);
        index = nextIndex;
        continue;
      }
      if (event.kind === 'AttackRolled') {
        const { results, nextIndex } = this.collectFollowing(
          events,
          index + 1,
          ATTACK_RESULT_EVENT_KINDS,
        );
        await this.playAttackSequence(event, results);
        index = nextIndex;
        continue;
      }
      if (event.kind === 'EffectTriggered') {
        const { results, nextIndex } = this.collectFollowing(
          events,
          index + 1,
          EFFECT_RESULT_EVENT_KINDS,
        );
        await this.playEffectSequence(event, results);
        index = nextIndex;
        continue;
      }
      await this.playEvent(event);
      index += 1;
    }
  }

  private collectFollowing(
    events: GameEvent[],
    start: number,
    kinds: ReadonlySet<GameEvent['kind']>,
  ): { results: GameEvent[]; nextIndex: number } {
    const results: GameEvent[] = [];
    let index = start;
    while (index < events.length) {
      const event = events[index];
      if (!event || !kinds.has(event.kind)) {
        break;
      }
      results.push(event);
      index += 1;
    }
    return { results, nextIndex: index };
  }

  private async playSourceName(unitId: string, name: string): Promise<void> {
    const target = this.units.get(unitId);
    const bucket = this.activeBucket();
    if (!target || !bucket || name.trim().length === 0) {
      return;
    }
    const label = createPixelLabel(this, sourceNamePopup(name), { block: 2 });
    if (!label) {
      return;
    }
    const totalMs = this.duration(SOURCE_NAME_DURATION_MS);
    if (totalMs <= 0) {
      label.destroy();
      return;
    }
    const anchor = this.localCenter(target.position);
    const baseX = anchor.x;
    const baseY = anchor.y - CELL / 2 - 24;
    bucket.vfx.add(label);
    label.setPosition(baseX, baseY).setAlpha(0);
    const reduced = this.settings?.reducedMotion ?? false;
    return new Promise((resolve) => {
      const state = { t: 0 };
      const apply = (): void => {
        const t = Phaser.Math.Clamp(state.t, 0, 1);
        let alpha = 1;
        if (t < 0.2) {
          alpha = t / 0.2;
        } else if (t > 0.75) {
          alpha = 1 - (t - 0.75) / 0.25;
        }
        const rise = reduced ? 0 : 10 * (1 - (1 - t) ** 2);
        label.setPosition(baseX, baseY - rise).setAlpha(Phaser.Math.Clamp(alpha, 0, 1));
      };
      apply();
      this.tweens.add({
        targets: state,
        t: 1,
        duration: totalMs,
        ease: 'Linear',
        onUpdate: apply,
        onComplete: () => {
          apply();
          label.destroy();
          resolve();
        },
      });
    });
  }

  private buildAnimationContext(input: {
    sourceId?: string | null;
    targetIds?: readonly string[];
    poi?: Position | null;
    cells?: readonly Position[];
  }): AnimationContext {
    const snapshot = this.currentFrame?.snapshot;
    const unitPoint = (unitId: string): AnimationContext['targets'][number] | null => {
      const unit = this.units.get(unitId);
      if (!unit) {
        return null;
      }
      const point = this.localCenter(unit.position);
      return { unitId, x: point.x, y: point.y };
    };
    const source = input.sourceId ? unitPoint(input.sourceId) : null;
    const targets: AnimationContext['targets'] = [];
    for (const unitId of input.targetIds ?? []) {
      const point = unitPoint(unitId);
      if (point) {
        targets.push(point);
      }
    }
    const poi = input.poi ? this.localCenter(input.poi) : null;
    const cells = (input.cells ?? []).map((cell) => this.localCenter(cell));
    const mapLayerZ = snapshot?.map.layerZ ?? this.activeZ;
    const objects: AnimationContext['objects'] = [];
    for (const object of snapshot?.map.objects ?? []) {
      const z = 'z' in object && typeof object.z === 'number' ? object.z : mapLayerZ;
      if (z !== this.activeZ) {
        continue;
      }
      const point = this.localCenter({ x: object.x, y: object.y });
      objects.push({ id: object.id, objectId: object.objectId, x: point.x, y: point.y });
    }
    const primary = targets[0] ?? poi ?? (source ? { x: source.x, y: source.y } : null);
    let orientationDeg: number | null = null;
    if (source && primary && (source.x !== primary.x || source.y !== primary.y)) {
      const deg = (Math.atan2(primary.y - source.y, primary.x - source.x) * 180) / Math.PI;
      orientationDeg = ((deg % 360) + 360) % 360;
    }
    return {
      source,
      targets,
      poi,
      cells,
      objects,
      orientationDeg,
      grid: {
        width: this.map?.width ?? 0,
        height: this.map?.height ?? 0,
        tileFt: this.map?.tileFt ?? 5,
        cellPx: CELL,
      },
    };
  }

  private async playDefaultResults(
    results: GameEvent[],
    onHit?: () => Promise<void>,
  ): Promise<void> {
    if (onHit) {
      await onHit();
    }
    for (const result of results) {
      await this.playEvent(result, { suppressAttackLine: true });
    }
  }

  private async playAttackSequence(
    event: Extract<GameEvent, { kind: 'AttackRolled' }>,
    results: GameEvent[],
  ): Promise<void> {
    const context = this.buildAnimationContext({
      sourceId: event.attackerId,
      targetIds: [event.targetId],
    });
    const onHit = event.hit
      ? undefined
      : async (): Promise<void> => {
          if (!this.units.has(event.targetId)) {
            return;
          }
          this.popupAtUnit(event.targetId, missPopup(), { sourceId: event.attackerId });
          await this.wait(180);
        };
    await this.animationPlayer.playDefaultAttack(context, {
      color: defaultAttackColor(results),
      resultAt: () => this.playDefaultResults(results, onHit),
    });
  }

  private async playSpellSequence(
    event: Extract<GameEvent, { kind: 'SpellCast' }>,
    results: GameEvent[],
  ): Promise<void> {
    await this.playSourceName(event.casterId, event.spellName);
    const context = this.buildAnimationContext({
      sourceId: event.casterId,
      targetIds: event.targets,
      poi: event.areaOrigin,
      cells: event.areaCells,
    });
    const definition = animationForSource(
      this.animationPlayer.getRegistry(),
      'spell',
      event.spellId,
    );
    if (definition) {
      const playResults = async (): Promise<void> => {
        for (const result of results) {
          await this.playEvent(result);
        }
      };
      await this.animationPlayer.play(definition.id, context, { resultAt: playResults });
      return;
    }
    await this.animationPlayer.playDefaultAttack(context, {
      color: defaultAttackColor(results),
      resultAt: () => this.playDefaultResults(results),
    });
  }

  private async playEffectSequence(
    event: Extract<GameEvent, { kind: 'EffectTriggered' }>,
    results: GameEvent[],
  ): Promise<void> {
    const bannerUnitId =
      event.sourceId && this.units.has(event.sourceId) ? event.sourceId : event.ownerId;
    await this.playSourceName(bannerUnitId, event.effectName);
    const context = this.buildAnimationContext({
      sourceId: event.sourceId ?? event.ownerId,
      targetIds: event.targetId ? [event.targetId] : [],
    });
    const definition = animationForSource(
      this.animationPlayer.getRegistry(),
      'effect',
      event.effectId,
    );
    if (definition) {
      const playResults = async (): Promise<void> => {
        for (const result of results) {
          await this.playEvent(result);
        }
      };
      await this.animationPlayer.play(definition.id, context, { resultAt: playResults });
      return;
    }
    await this.animationPlayer.playDefaultAttack(context, {
      color: defaultAttackColor(results),
      resultAt: () => this.playDefaultResults(results),
    });
  }

  private duration(ms: number): number {
    if (!this.settings) {
      return ms;
    }
    return Math.round(ms * animationScale(this.settings));
  }

  private wait(ms: number): Promise<void> {
    const scaled = this.duration(ms);
    if (scaled <= 0) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.time.delayedCall(scaled, resolve);
    });
  }

  private popupAtUnit(
    unitId: string,
    runs: PopupRun[],
    options: {
      direction?: -1 | 1;
      sourceId?: string;
      emphasis?: boolean;
    } = {},
  ): void {
    const target = this.units.get(unitId);
    const bucket = this.activeBucket();
    if (!target || !bucket) {
      return;
    }
    let direction = options.direction;
    if (direction === undefined) {
      const source = options.sourceId ? this.units.get(options.sourceId) : undefined;
      direction = source
        ? horizontalBounceDirection(source.position, target.position)
        : -1;
    }
    const label = createPixelLabel(this, runs, { block: options.emphasis ? 3 : 2 });
    if (!label) {
      return;
    }
    const lane = this.activePopups.get(unitId) ?? 0;
    this.activePopups.set(unitId, lane + 1);
    const anchor = this.localCenter(target.position);
    const baseX = anchor.x;
    const baseY = anchor.y - CELL / 2 - 8 - (lane % 3) * 26;
    bucket.vfx.add(label);
    const initial = samplePopupMotion(0, direction, this.popupMotion);
    label
      .setPosition(baseX + initial.offsetX, baseY - initial.offsetY)
      .setScale(initial.scale)
      .setAlpha(initial.alpha);

    let finished = false;
    const finish = (): void => {
      if (finished) {
        return;
      }
      finished = true;
      const remaining = Math.max(0, (this.activePopups.get(unitId) ?? 1) - 1);
      if (remaining === 0) {
        this.activePopups.delete(unitId);
      } else {
        this.activePopups.set(unitId, remaining);
      }
      label.destroy();
    };

    const totalMs = this.duration(700);
    if (totalMs <= 0) {
      finish();
      return;
    }
    if (this.settings?.reducedMotion) {
      label.setScale(1);
      this.time.delayedCall(Math.max(220, totalMs), finish);
      return;
    }

    const motion = { t: 0 };
    const applyMotion = (): void => {
      const t = Phaser.Math.Clamp(motion.t, 0, 1);
      const sample = samplePopupMotion(t, direction, this.popupMotion);
      label
        .setPosition(baseX + sample.offsetX, baseY - sample.offsetY)
        .setScale(sample.scale)
        .setAlpha(sample.alpha);
    };
    this.tweens.add({
      targets: motion,
      t: 1,
      duration: totalMs,
      ease: 'Linear',
      onUpdate: applyMotion,
      onComplete: () => {
        applyMotion();
        finish();
      },
    });
  }

  /**
   * 预留接口：生物被施加特殊效果时弹出效果文本（如 paralyzed）。
   * 当前引擎尚未产生效果施加事件，后续事件接入时在 playEvent 中调用即可。
   */
  showStatusEffect(
    targetId: string,
    label: string,
    options: StatusEffectPopupOptions = {},
  ): void {
    if (!this.ready || !this.units.has(targetId)) {
      return;
    }
    this.popupAtUnit(targetId, effectPopup(label, options.color), {
      direction: options.direction,
      sourceId: options.sourceId,
    });
  }

  private async playEvent(
    event: GameEvent,
    options: { suppressAttackLine?: boolean } = {},
  ): Promise<void> {
    switch (event.kind) {
      case 'Moved':
        await this.moveAlong(event.unitId, event.path);
        return;
      case 'AttackRolled': {
        const attacker = this.units.get(event.attackerId);
        const target = this.units.get(event.targetId);
        if (attacker && target) {
          const direction = horizontalBounceDirection(attacker.position, target.position);
          if (!options.suppressAttackLine) {
            this.showAttackLine(attacker.position, target.position, event.hit, event.critical);
          }
          if (!event.hit) {
            this.popupAtUnit(event.targetId, missPopup(), { direction });
          }
          await this.wait(180);
        } else {
          await this.wait(120);
        }
        return;
      }
      case 'SpellAttackRolled': {
        const caster = this.units.get(event.casterId);
        const target = this.units.get(event.targetId);
        if (caster && target) {
          const direction = horizontalBounceDirection(caster.position, target.position);
          if (!options.suppressAttackLine) {
            this.showAttackLine(caster.position, target.position, event.hit, event.critical);
          }
          if (!event.hit) {
            this.popupAtUnit(target.id, missPopup(), { direction });
          }
          await this.wait(180);
        } else {
          await this.wait(120);
        }
        return;
      }
      case 'SavingThrowRolled': {
        const target = this.units.get(event.targetId);
        if (target) {
          this.popupAtUnit(target.id, savingThrowPopup(event.success), {
            sourceId: event.casterId,
          });
          await this.wait(170);
        } else {
          await this.wait(80);
        }
        return;
      }
      case 'DamageDealt':
        await this.showDamage(
          event.targetId,
          event.sourceId,
          event.amount,
          event.hpAfter,
          event.damageType,
          event.critical,
        );
        return;
      case 'HealingDone': {
        const target = this.units.get(event.targetId);
        const view = this.views.get(event.targetId);
        if (target && view) {
          const maxHp = this.sheets.get(event.targetId)?.maxHp.final ?? target.baseMaxHp;
          this.updateHpBar(view, event.hpAfter, maxHp);
          this.popupAtUnit(target.id, healPopup(event.amount), {
            sourceId: event.sourceId,
          });
          await this.wait(180);
        }
        return;
      }
      case 'UnitDied': {
        const view = this.views.get(event.unitId);
        if (view) {
          view.container.setAlpha(0.42);
          await this.wait(220);
        }
        return;
      }
      case 'TurnStarted':
        await this.wait(120);
        return;
      case 'TurnEnded':
      case 'RoundStarted':
        await this.wait(70);
        return;
      default:
        return;
    }
  }

  private moveAlong(unitId: string, path: Position[]): Promise<void> {
    const view = this.views.get(unitId);
    if (!view) {
      return this.wait(80);
    }
    const stepDuration = this.duration(90);
    return new Promise((resolve) => {
      let index = 0;
      const step = (): void => {
        const next = path[index];
        index += 1;
        if (!next) {
          resolve();
          return;
        }
        const center = this.localCenter(next);
        if (stepDuration <= 0) {
          view.container.setPosition(center.x, center.y);
          step();
          return;
        }
        this.tweens.add({
          targets: view.container,
          x: center.x,
          y: center.y,
          duration: stepDuration,
          ease: 'Linear',
          onComplete: step,
        });
      };
      step();
    });
  }

  private showAttackLine(
    fromPosition: Position,
    toPosition: Position,
    hit: boolean,
    critical: boolean,
  ): void {
    const bucket = this.activeBucket();
    if (!bucket) {
      return;
    }
    const from = this.localCenter(fromPosition);
    const to = this.localCenter(toPosition);
    const line = this.add.graphics();
    line.lineStyle(3, hit ? (critical ? 0xf0c75e : 0xd8c08a) : 0x7c7a78, 0.95);
    line.lineBetween(from.x, from.y, to.x, to.y);
    bucket.vfx.add(line);
    const duration = Math.max(1, this.duration(620));
    this.time.delayedCall(duration, () => {
      line.destroy();
    });
  }

  private async showDamage(
    targetId: string,
    sourceId: string,
    amount: number,
    hpAfter: number,
    damageType: string,
    critical: boolean,
  ): Promise<void> {
    const target = this.units.get(targetId);
    const view = this.views.get(targetId);
    if (!target || !view) {
      await this.wait(80);
      return;
    }
    const maxHp = this.sheets.get(targetId)?.maxHp.final ?? target.baseMaxHp;
    this.updateHpBar(view, hpAfter, maxHp);
    this.popupAtUnit(
      targetId,
      damagePopup({ amount, damageType, critical }),
      { sourceId, emphasis: critical },
    );
    await this.wait(180);
  }
}
