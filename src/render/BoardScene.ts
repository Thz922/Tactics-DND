import Phaser from 'phaser';

import type { AimEdge, AimResult } from '../../shared/aim.ts';
import type { AnimationDefinition } from '../../shared/animation.ts';
import type { AreaSnapshot } from '../../shared/area.ts';
import type { AreaEffectView } from '../../shared/area-effect.ts';
import type { ConditionView } from '../../shared/condition.ts';
import type { FogView } from '../../shared/fog.ts';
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
  type AimPreviewVisual,
  type SelectionVisualSource,
  type VisualCellTone,
  type VisualUnitTone,
} from '../selection/selectionVisuals.ts';
import { formatAimPoint } from '../content/combatText.ts';
import {
  chooseDiceFloatPlacement,
  chooseDicePanelPlacement,
  diceRollPresentation,
  rollEventsOf,
  type DicePanelRect,
  type DiceRollEvent,
} from './diceRoll.ts';
import { getDicePanelSize, playDiceRollOverlay } from './DiceRollOverlay.ts';
import {
  AnimationPlayer,
  type AnimationPlayOptions,
} from '../animations/AnimationPlayer.ts';
import { defaultAttackColor } from '../animations/defaultAttack.ts';
import {
  smoothPolyline,
  type AnimationAimContext,
  type AnimationContext,
  type AnimationPoint,
} from '../animations/geometry.ts';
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
import { loadTileArt, tileArtTextureKey } from './tileArt.ts';
import { loadTokenArt } from './tokenArt.ts';
import { areaArtTextureKey, loadAreaArt } from './areaArt.ts';
import { conditionArtTextureKey, loadConditionArt } from './conditionArt.ts';

export const CELL = 48;
export const MARGIN = 18;
export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 3;
/** 高层边界阴影参数：widthRatio 为占格宽比例（1/4 格），bands 为渐隐分段数，maxAlpha 为贴边最深处透明度。 */
export const HIGHER_LAYER_SHADOW = {
  widthRatio: 1 / 4,
  bands: 8,
  maxAlpha: 0.55,
} as const;
const DRAG_THRESHOLD = 5;
const ZOOM_WHEEL_SENSITIVITY = 0.0015;
/** 伤害数字/交互弹窗统一置于所有楼层、迷雾遮罩与高亮之上。 */
const POPUP_LAYER_DEPTH = 100000;
/** 骰点交互动画覆盖层：高于全部地图与弹窗。 */
const DICE_OVERLAY_DEPTH = POPUP_LAYER_DEPTH + 100;

export interface StatusEffectPopupOptions {
  sourceId?: string;
  direction?: -1 | 1;
  color?: string;
}

export type AnimationPlaybackOptions = AnimationPlayOptions;

const SOURCE_NAME_DURATION_MS = 800;
const RESULT_EVENT_KINDS_EXTRA = [
  'ConditionApplied',
  'ConditionLevelChanged',
  'ConditionRemoved',
  'AreaEffectCreated',
  'AreaEffectMoved',
  'AreaEffectRemoved',
  'AreaEntered',
  'AreaLeft',
  'AreaOverlapped',
  'ObjectDamaged',
  'ObjectDestroyed',
] as const;
const SPELL_RESULT_EVENT_KINDS = new Set<GameEvent['kind']>([
  'SpellAttackRolled',
  'SavingThrowRolled',
  'DamageDealt',
  'HealingDone',
  'UnitDied',
  'EffectSkipped',
  'ProbeSkipped',
  ...RESULT_EVENT_KINDS_EXTRA,
]);
const EFFECT_RESULT_EVENT_KINDS = new Set<GameEvent['kind']>([
  'DamageDealt',
  'HealingDone',
  'UnitDied',
  'EffectSkipped',
  'ProbeSkipped',
  ...RESULT_EVENT_KINDS_EXTRA,
]);
const ATTACK_RESULT_EVENT_KINDS = new Set<GameEvent['kind']>([
  'DamageDealt',
  'HealingDone',
  'UnitDied',
  'EffectSkipped',
  'ProbeSkipped',
  ...RESULT_EVENT_KINDS_EXTRA,
]);
const ATTACK_FOLLOW_KINDS = new Set<GameEvent['kind']>([
  'AttackRolled',
  ...ATTACK_RESULT_EVENT_KINDS,
]);

export interface BoardFrame {
  snapshot: GameState;
  legal: LegalActions;
  prompt: Prompt | null;
  sheets: DerivedSheet[];
  conditionViews: ConditionView[];
  areaEffectViews: AreaEffectView[];
  selected: Selection;
  interactionMode: InteractionMode;
  movePreview: Position | null;
  attackOptionId: string | null;
  attackTarget: Position | null;
  spellOptionIndex: number | null;
  spellAims: Position[];
  spellAreaOrigin: Position | null;
  spellAreaAxisDeg: number | null;
  preview: ChoicePreview | null;
  /** 引擎迷雾视图；fullVision 为 true 时忽略迷雾，显示全图与实时单位。 */
  fog: FogView | null;
  fullVision: boolean;
}

interface UnitView {
  container: Phaser.GameObjects.Container;
  sprite: Phaser.GameObjects.Image;
  hpBar: Phaser.GameObjects.Rectangle;
  hpBg: Phaser.GameObjects.Rectangle;
  statusIcons: Phaser.GameObjects.Container;
  textureKey: string;
  layerZ: number;
  /** 当前显示位置（记忆幽灵使用最后目击位置）。 */
  position: Position;
  ghost: boolean;
}

/** 每层一组子容器；全部层按 z 升序叠加渲染，focusLayerZ 控制聚焦遮罩。 */
interface LayerBucket {
  root: Phaser.GameObjects.Container;
  shadow: Phaser.GameObjects.Graphics;
  terrain: Phaser.GameObjects.Container;
  gridBoundary: Phaser.GameObjects.Graphics;
  walls: Phaser.GameObjects.Graphics;
  areas: Phaser.GameObjects.Container;
  objects: Phaser.GameObjects.Container;
  units: Phaser.GameObjects.Container;
  vfx: Phaser.GameObjects.Container;
  /** 战争迷雾遮罩：在单位/特效之上、高亮与坐标之下。 */
  fogLayer: Phaser.GameObjects.Graphics;
  coords: Phaser.GameObjects.Container;
  highlights: Phaser.GameObjects.Container;
  cursors: Phaser.GameObjects.Container;
}


function parseHexColor(value: string | null | undefined, fallback: number): number {
  if (!value) {
    return fallback;
  }
  const raw = value.startsWith('#') ? value.slice(1) : value;
  if (!/^[0-9a-fA-F]{6}$/.test(raw)) {
    return fallback;
  }
  return Number.parseInt(raw, 16);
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
  uncertain: { fill: 0xa8a184, alpha: 0.14, stroke: 0xbcb492, strokeAlpha: 0.9 },
};

/** 已选目标点：橙色方块遮罩覆盖该格（含格上单位），不再仅描边。 */
const SELECTED_AIM_MASK = {
  fill: 0xe07a2f,
  alpha: 0.52,
  stroke: 0xffb65c,
  strokeAlpha: 0.95,
} as const;

/**
 * 棋盘与动画。只消费引擎给出的快照/地图投影/合法动作/事件，不推导任何规则。
 * 渲染结构：LayerBucket(z) 全部层叠加渲染 + setLayerFocus 聚焦遮罩。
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
  /** 事件动画播放期间隐藏攻击范围/光标等选择高亮，避免执行攻击时仍显示黄色范围框。 */
  private eventAnimationActive = false;

  private map: MapView | null = null;
  private mapKey = '';
  private viewportWidth = 0;
  private viewportHeight = 0;
  private settings: UiSettings | null = null;
  /** 楼层聚焦：null 为常态叠层；设置为 z 后隐藏更高层并遮罩更低层。 */
  private focusLayerZ: number | null = null;
  private focusMask: Phaser.GameObjects.Rectangle | null = null;
  private hoverCell: Position | null = null;
  private readonly layers = new Map<number, LayerBucket>();
  private readonly views = new Map<string, UnitView>();
  private readonly units = new Map<string, UnitState>();
  private readonly sheets = new Map<string, DerivedSheet>();
  private readonly activePopups = new Map<string, number>();
  /** 独立的最上层弹窗容器（伤害数字、MISS/SV、状态、来源名、物件交互）。 */
  private popupLayer: Phaser.GameObjects.Container | null = null;
  /** 攻击路径/落点/影响范围调试覆盖层（设置开关开启时绘制于弹窗层之下）。 */
  private aimDebugLayer: Phaser.GameObjects.Container | null = null;
  private readonly animationPlayer = new AnimationPlayer(
    this,
    (context) => this.animationBucket(context?.layerZ)?.vfx ?? null,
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

  preload(): void {
    loadTokenArt(this);
    loadTileArt(this);
    loadAreaArt(this);
    loadConditionArt(this);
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

  /**
   * 以屏幕坐标为锚点缩放地图相机；滚轮向上放大、向下缩小，倍率限制在 MIN_ZOOM–MAX_ZOOM。
   */
  zoomAt(screenX: number, screenY: number, deltaY: number): void {
    if (!this.ready || !this.map || !Number.isFinite(deltaY) || deltaY === 0) {
      return;
    }
    const camera = this.cameras.main;
    const viewW = this.viewportWidth || camera.width;
    const viewH = this.viewportHeight || camera.height;
    const oldZoom = camera.zoom;
    const nextZoom = Phaser.Math.Clamp(
      oldZoom * Math.exp(-deltaY * ZOOM_WHEEL_SENSITIVITY),
      MIN_ZOOM,
      MAX_ZOOM,
    );
    if (Math.abs(nextZoom - oldZoom) < 0.0001) {
      return;
    }
    const originX = viewW * camera.originX;
    const originY = viewH * camera.originY;
    const px = Phaser.Math.Clamp(screenX, 0, viewW);
    const py = Phaser.Math.Clamp(screenY, 0, viewH);
    const anchorX = camera.scrollX + originX + (px - originX) / oldZoom;
    const anchorY = camera.scrollY + originY + (py - originY) / oldZoom;
    camera.setZoom(nextZoom);
    camera.scrollX = anchorX - originX - (px - originX) / nextZoom;
    camera.scrollY = anchorY - originY - (py - originY) / nextZoom;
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
      camera.scrollX += (previousWidth - width) / 2;
      camera.scrollY += (previousHeight - height) / 2;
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
    const viewW = this.viewportWidth || camera.width;
    const viewH = this.viewportHeight || camera.height;
    const originX = viewW * camera.originX;
    const originY = viewH * camera.originY;
    const worldX = camera.scrollX + originX + (pointer.x - originX) / camera.zoomX;
    const worldY = camera.scrollY + originY + (pointer.y - originY) / camera.zoomY;
    const x = Math.floor((worldX - MARGIN) / CELL);
    const y = Math.floor((worldY - MARGIN) / CELL);
    if (x < 0 || y < 0 || x >= this.map.width || y >= this.map.height) {
      return null;
    }
    return { x, y, z: this.pickLayerZAt(x, y) };
  }

  /** 某层格上是否有可见单位视图（用于空洞上站立单位的点击命中）。 */
  private hasUnitViewAt(z: number, x: number, y: number): boolean {
    for (const view of this.views.values()) {
      if (
        view.layerZ === z &&
        view.position.x === x &&
        view.position.y === y
      ) {
        return true;
      }
    }
    return false;
  }

  /** 常态命中最高可见不透明层（高层空洞落到下层；空洞格上有单位时命中单位所在层）；聚焦模式固定命中聚焦层。 */
  private pickLayerZAt(x: number, y: number): number {
    const map = this.map;
    if (!map) {
      return 1;
    }
    if (this.focusLayerZ !== null) {
      return this.focusLayerZ;
    }
    const descending = [...map.layers].sort((a, b) => b.z - a.z);
    for (const layer of descending) {
      const tileIndex = layer.ground[y * map.width + x];
      const tile = tileIndex !== undefined ? map.groundTiles[tileIndex] : undefined;
      if ((tile && tile.opaque !== false) || this.hasUnitViewAt(layer.z, x, y)) {
        return layer.z;
      }
    }
    return descending[0]?.z ?? 1;
  }

  private setHoverCell(next: Position | null): void {
    const current = this.hoverCell;
    if (
      (current === null && next === null) ||
      (current !== null &&
        next !== null &&
        current.x === next.x &&
        current.y === next.y &&
        (current.z ?? 1) === (next.z ?? 1))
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
      camera.scrollX = drag.startScrollX - dx / camera.zoomX;
      camera.scrollY = drag.startScrollY - dy / camera.zoomY;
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
    const { x, y, z } = cell;
    const frame = this.currentFrame;
    // 可移动蓝格优先于单位 token（含阵亡单位）：点击蓝格始终进入移动预览，
    // 不被站在该格的阵亡单位拦截；非蓝格仍可点击阵亡单位查看属性。
    const actorIdForMove = frame?.legal.actorId ?? null;
    const actorVisibleForMove = Boolean(
      frame &&
        actorIdForMove &&
        (frame.fullVision ||
          !frame.fog ||
          this.views.get(actorIdForMove)?.ghost === false ||
          frame.fog.units.some(
            (entry) => entry.unitId === actorIdForMove && entry.knowledge === 'visible',
          )),
    );
    const moveCell =
      frame?.interactionMode === 'inspect' &&
      actorVisibleForMove &&
      frame.legal.moveCells.some(
        (entry) => entry.x === x && entry.y === y && (entry.z ?? 1) === z,
      );
    if (moveCell) {
      this.onCellClick(cell);
      return;
    }
    let unitId: string | null = null;
    for (const [id, view] of this.views) {
      if (
        view.position.x === x &&
        view.position.y === y &&
        (view.position.z ?? 1) === z
      ) {
        unitId = id;
        break;
      }
    }
    const option =
      frame?.interactionMode === 'spell' && frame.spellOptionIndex !== null
        ? frame.legal.spellOptions[frame.spellOptionIndex]
        : undefined;
    const areaSpell = option?.targeting.kind === 'area';
    if (unitId && !areaSpell) {
      this.onUnitClick(unitId);
    } else {
      this.onCellClick(cell);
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
    if (!this.map) {
      return;
    }
    for (const [z, bucket] of this.layers) {
      const layer = this.map.layers.find((entry) => entry.z === z);
      if (layer) {
        this.drawGridBoundary(bucket, this.map, layer);
      }
      this.drawCoordinates(bucket);
    }
    if (this.currentFrame && this.ready) {
      this.drawHighlights(this.currentFrame);
    }
  }

  getLayerFocus(): number | null {
    return this.focusLayerZ;
  }

  /** 聚焦某层：隐藏更高层，给更低层加黑色遮罩；null 取消聚焦回到常态叠层。 */
  setLayerFocus(z: number | null): boolean {
    if (z !== null && !this.layers.has(z)) {
      return false;
    }
    this.focusLayerZ = z;
    this.hoverCell = null;
    this.updateLayerVisibility();
    if (this.currentFrame && this.ready) {
      this.drawHighlights(this.currentFrame);
    }
    return true;
  }

  private sortedLayerEntries(): Array<[number, LayerBucket]> {
    return [...this.layers.entries()].sort((a, b) => a[0] - b[0]);
  }

  private updateLayerVisibility(): void {
    const entries = this.sortedLayerEntries();
    if (entries.length === 0) {
      return;
    }
    const focus = this.focusLayerZ;
    const topZ = entries[entries.length - 1]?.[0] ?? 1;
    const coordsZ = focus ?? topZ;
    entries.forEach(([z, bucket], index) => {
      const visible = focus === null || z <= focus;
      bucket.root.setVisible(visible);
      bucket.root.setDepth(index * 3 + 1);
      bucket.coords.setVisible(visible && z === coordsZ);
    });
    if (!this.focusMask) {
      return;
    }
    if (focus === null) {
      this.focusMask.setVisible(false);
      return;
    }
    const focusIndex = entries.findIndex(([z]) => z === focus);
    if (focusIndex < 0) {
      this.focusMask.setVisible(false);
      return;
    }
    this.focusMask.setDepth(focusIndex * 3);
    this.focusMask.setVisible(true);
  }

  private bucketForZ(z: number | undefined): LayerBucket | null {
    if (z !== undefined) {
      const exact = this.layers.get(z);
      if (exact) {
        return exact;
      }
    }
    const entries = this.sortedLayerEntries();
    if (z !== undefined) {
      let picked: LayerBucket | null = entries[0]?.[1] ?? null;
      for (const [layerZ, bucket] of entries) {
        if (layerZ <= z + 1e-9) {
          picked = bucket;
        }
      }
      if (picked) {
        return picked;
      }
    }
    return entries[entries.length - 1]?.[1] ?? null;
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
    const key = `${map.id}@${map.version}:${map.width}x${map.height}:${map.layers
      .map((layer) => layer.z)
      .join(',')}`;
    if (key === this.mapKey) {
      return;
    }
    this.map = map;
    this.mapKey = key;
    this.hoverCell = null;
    this.focusLayerZ = null;
    this.boardReadyNotified = false;
    this.views.clear();
    this.units.clear();
    this.sheets.clear();
    this.activePopups.clear();
    this.ensurePopupLayer().removeAll(true);
    this.aimDebugLayer?.removeAll(true);
    for (const bucket of this.layers.values()) {
      bucket.root.destroy(true);
    }
    this.layers.clear();

    if (!this.focusMask) {
      this.focusMask = this.add
        .rectangle(MARGIN, MARGIN, 1, 1, 0x000000, 0.72)
        .setOrigin(0);
    }
    this.focusMask.setPosition(MARGIN, MARGIN);
    this.focusMask.setSize(map.width * CELL, map.height * CELL);
    this.focusMask.setVisible(false);

    const layers = [...map.layers].sort((a, b) => a.z - b.z);
    layers.forEach((layer, index) => {
      const bucket = this.createLayer(layer.z);
      this.drawMap(bucket, map, layer, index);
    });
    this.updateLayerVisibility();
    this.cameras.main.setZoom(1);
    this.centerCamera();
  }

  private createLayer(z: number): LayerBucket {
    const root = this.add.container(MARGIN, MARGIN).setDepth(0);
    const shadow = this.add.graphics();
    const terrain = this.add.container(0, 0);
    const gridBoundary = this.add.graphics();
    const walls = this.add.graphics();
    const areas = this.add.container(0, 0);
    const objects = this.add.container(0, 0);
    const units = this.add.container(0, 0);
    const vfx = this.add.container(0, 0);
    const fogLayer = this.add.graphics();
    const coords = this.add.container(0, 0);
    const highlights = this.add.container(0, 0);
    const cursors = this.add.container(0, 0);
    root.add([
      shadow,
      terrain,
      gridBoundary,
      walls,
      areas,
      objects,
      units,
      vfx,
      fogLayer,
      coords,
      highlights,
      cursors,
    ]);
    const bucket: LayerBucket = {
      root,
      shadow,
      terrain,
      gridBoundary,
      walls,
      areas,
      objects,
      highlights,
      cursors,
      coords,
      units,
      vfx,
      fogLayer,
    };
    this.layers.set(z, bucket);
    return bucket;
  }

  private layerTile(map: MapView, layer: MapView['layers'][number], x: number, y: number) {
    if (x < 0 || y < 0 || x >= map.width || y >= map.height) {
      return undefined;
    }
    const index = layer.ground[y * map.width + x];
    return index !== undefined ? map.groundTiles[index] : undefined;
  }

  private cellIsOpaque(map: MapView, layer: MapView['layers'][number], x: number, y: number): boolean {
    const tile = this.layerTile(map, layer, x, y);
    return tile !== undefined && tile.opaque !== false;
  }

  /** 优先使用已加载的内置 SVG 地砖，其余回退到程序化像素纹理。 */
  private tileTexture(tile: MapView['groundTiles'][number] | undefined): string {
    const artKey = tileArtTextureKey(tile?.texture);
    if (artKey && this.textures.exists(artKey)) {
      return artKey;
    }
    return tileTextureKey(tile);
  }

  private drawLayerShadow(
    bucket: LayerBucket,
    map: MapView,
    layer: MapView['layers'][number],
    layerIndex: number,
  ): void {
    bucket.shadow.clear();
    if (layerIndex === 0) {
      return;
    }
    // 高层边界投影：宽度取 HIGHER_LAYER_SHADOW.widthRatio 格，从边界处的深黑逐带渐隐到透明（落在下方楼层上）。
    const shadowWidth = CELL * HIGHER_LAYER_SHADOW.widthRatio;
    const bandCount = HIGHER_LAYER_SHADOW.bands;
    const bandWidth = shadowWidth / bandCount;
    const bands = Array.from(
      { length: bandCount },
      (_, depth) => HIGHER_LAYER_SHADOW.maxAlpha * (1 - depth / bandCount) ** 1.8,
    );
    const drawBand = (x: number, y: number, w: number, h: number, alpha: number): void => {
      bucket.shadow.fillStyle(0x000000, alpha);
      bucket.shadow.fillRect(x, y, w, h);
    };
    for (let y = 0; y < map.height; y += 1) {
      for (let x = 0; x < map.width; x += 1) {
        if (!this.cellIsOpaque(map, layer, x, y)) {
          continue;
        }
        const left = x * CELL;
        const top = y * CELL;
        const right = (x + 1) * CELL;
        const bottom = (y + 1) * CELL;
        if (!this.cellIsOpaque(map, layer, x, y - 1)) {
          bands.forEach((alpha, depth) => {
            drawBand(left, top - (depth + 1) * bandWidth, CELL, bandWidth, alpha);
          });
        }
        if (!this.cellIsOpaque(map, layer, x, y + 1)) {
          bands.forEach((alpha, depth) => {
            drawBand(left, bottom + depth * bandWidth, CELL, bandWidth, alpha);
          });
        }
        if (!this.cellIsOpaque(map, layer, x - 1, y)) {
          bands.forEach((alpha, depth) => {
            drawBand(left - (depth + 1) * bandWidth, top, bandWidth, CELL, alpha);
          });
        }
        if (!this.cellIsOpaque(map, layer, x + 1, y)) {
          bands.forEach((alpha, depth) => {
            drawBand(right + depth * bandWidth, top, bandWidth, CELL, alpha);
          });
        }
      }
    }
  }

  private drawGridBoundary(
    bucket: LayerBucket,
    map: MapView,
    layer: MapView['layers'][number],
  ): void {
    bucket.gridBoundary.clear();
    if (!this.settings?.showGridBoundary) {
      return;
    }
    for (let y = 0; y < map.height; y += 1) {
      for (let x = 0; x < map.width; x += 1) {
        if (!this.cellIsOpaque(map, layer, x, y)) {
          continue;
        }
        const left = x * CELL + 0.5;
        const top = y * CELL + 0.5;
        const right = (x + 1) * CELL - 0.5;
        const bottom = (y + 1) * CELL - 0.5;
        bucket.gridBoundary.lineStyle(1, 0xffffff, 0.12);
        bucket.gridBoundary.lineBetween(left, top, right, top);
        bucket.gridBoundary.lineBetween(left, top, left, bottom);
        bucket.gridBoundary.lineStyle(1, 0x000000, 0.18);
        bucket.gridBoundary.lineBetween(left, bottom, right, bottom);
        bucket.gridBoundary.lineBetween(right, top, right, bottom);
      }
    }
  }

  private drawMap(
    bucket: LayerBucket,
    map: MapView,
    layer: MapView['layers'][number],
    layerIndex: number,
  ): void {
    this.drawLayerShadow(bucket, map, layer, layerIndex);
    const ground = layer.ground;
    for (let y = 0; y < map.height; y += 1) {
      for (let x = 0; x < map.width; x += 1) {
        const tileIndex = ground[y * map.width + x];
        const tile = tileIndex !== undefined ? map.groundTiles[tileIndex] : undefined;
        if (tile?.opaque === false) {
          continue;
        }
        const center = this.localCenter({ x, y, z: layer.z });
        const texture = this.tileTexture(tile);
        const image = this.add
          .image(center.x, center.y, texture)
          .setDisplaySize(CELL, CELL);
        bucket.terrain.add(image);
      }
    }
    this.drawGridBoundary(bucket, map, layer);

    // 边界墙平面
    bucket.walls.clear();
    bucket.walls.lineStyle(3, 0x17130f, 1);
    const horizontal = layer.horizontalWalls;
    for (let y = 0; y <= map.height; y += 1) {
      for (let x = 0; x < map.width; x += 1) {
        const wallIndex = horizontal[y * map.width + x];
        const wall = wallIndex !== undefined ? map.wallTiles[wallIndex] : undefined;
        if (wall?.blocksMovement) {
          bucket.walls.lineBetween(x * CELL, y * CELL, (x + 1) * CELL, y * CELL);
        }
      }
    }
    const vertical = layer.verticalWalls;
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
      const center = this.localCenter({ x, y: 0, z: 1 });
      const label = this.add.text(center.x, -MARGIN / 2, String(x), style).setOrigin(0.5);
      bucket.coords.add(label);
    }
    for (let y = 0; y < this.map.height; y += 1) {
      const center = this.localCenter({ x: 0, y, z: 1 });
      const label = this.add.text(-MARGIN / 2, center.y, String(y), style).setOrigin(0.5);
      bucket.coords.add(label);
    }
  }

  private activeBucket(): LayerBucket | null {
    if (this.focusLayerZ !== null) {
      const focused = this.layers.get(this.focusLayerZ);
      if (focused) {
        return focused;
      }
    }
    const entries = this.sortedLayerEntries();
    return entries[entries.length - 1]?.[1] ?? null;
  }

  /** 动效按所在 Z 轴层选择 vfx 容器；聚焦时统一落到聚焦层，缺省回退顶层。 */
  private animationBucket(layerZ: number | undefined): LayerBucket | null {
    if (this.focusLayerZ !== null) {
      const focused = this.layers.get(this.focusLayerZ);
      if (focused) {
        return focused;
      }
    }
    if (typeof layerZ === 'number' && Number.isFinite(layerZ)) {
      return this.bucketForZ(layerZ);
    }
    return this.activeBucket();
  }

  private ensurePopupLayer(): Phaser.GameObjects.Container {
    if (!this.popupLayer) {
      this.popupLayer = this.add.container(MARGIN, MARGIN).setDepth(POPUP_LAYER_DEPTH);
    }
    return this.popupLayer;
  }

  private ensureAimDebugLayer(): Phaser.GameObjects.Container {
    if (!this.aimDebugLayer) {
      this.aimDebugLayer = this.add
        .container(MARGIN, MARGIN)
        .setDepth(POPUP_LAYER_DEPTH - 1);
    }
    return this.aimDebugLayer;
  }

  private clearAimDebugLayer(): void {
    this.aimDebugLayer?.removeAll(true);
  }

  /** 设置开启时绘制当前预览的白色攻击路径、红色实际落点与坐标。 */
  private drawAimDebug(
    aim: AimPreviewVisual,
    source: AnimationPoint | null,
  ): void {
    const layer = this.ensureAimDebugLayer();
    const points: AnimationPoint[] = [];
    const push = (point: AnimationPoint): void => {
      const last = points[points.length - 1];
      if (!last || Math.hypot(last.x - point.x, last.y - point.y) > 0.01) {
        points.push(point);
      }
    };
    if (source) {
      push(source);
    }
    for (const point of aim.trajectory) {
      push(this.localCenter(point));
    }
    const impactPoint = this.localCenter(aim.impact);
    push(impactPoint);
    if (points.length >= 2) {
      const line = this.add.graphics();
      line.lineStyle(2, 0xffffff, 0.95);
      for (let index = 1; index < points.length; index += 1) {
        const prev = points[index - 1]!;
        const next = points[index]!;
        line.lineBetween(prev.x, prev.y, next.x, next.y);
      }
      layer.add(line);
    }
    const dot = this.add
      .circle(impactPoint.x, impactPoint.y, 5, 0xf04438, 1)
      .setStrokeStyle(1.5, 0xffffff, 0.95);
    layer.add(dot);
    const label = this.add.text(
      impactPoint.x + 9,
      impactPoint.y - 18,
      formatAimPoint(aim.impact),
      {
        fontFamily: 'ui-monospace, Consolas, monospace',
        fontSize: '10px',
        color: '#ffffff',
        backgroundColor: '#1a110c',
        padding: { x: 3, y: 1 },
      },
    );
    layer.add(label);
  }

  /** 伤害/治疗/状态/交互弹窗仅对当前实时视野内的非幽灵单位显示。 */
  private unitVisibleForEffects(unitId: string): boolean {
    const view = this.views.get(unitId);
    if (!view || view.ghost) {
      return false;
    }
    const frame = this.currentFrame;
    if (!frame || frame.fullVision || !frame.fog) {
      return true;
    }
    return frame.fog.units.some(
      (entry) => entry.unitId === unitId && entry.knowledge === 'visible',
    );
  }

  private cellVisibleForEffects(cell: Position): boolean {
    const frame = this.currentFrame;
    if (!frame || frame.fullVision || !frame.fog) {
      return true;
    }
    const z = cell.z ?? 1;
    const entry = frame.fog.cells.find(
      (candidate) => candidate.x === cell.x && candidate.y === cell.y && candidate.z === z,
    );
    return entry?.state === 'visible' && entry.coverage > 0;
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
    this.units.clear();
    for (const unit of frame.snapshot.units) {
      this.units.set(unit.id, unit);
    }
    this.sheets.clear();
    for (const sheet of frame.sheets) {
      this.sheets.set(sheet.unitId, sheet);
    }
    this.syncUnits(frame);
    this.drawObjects(frame);
    this.drawAreas(frame);
    this.drawFog(frame);
    this.drawHighlights(frame);
    if (!this.boardReadyNotified) {
      this.boardReadyNotified = true;
      this.onBoardReady();
    }
  }

  private clearContainer(container: Phaser.GameObjects.Container): void {
    container.removeAll(true);
  }

  private syncUnits(frame: BoardFrame): void {
    const snapshot = frame.snapshot;
    const fogActive = !frame.fullVision && frame.fog !== null;
    const present = new Set<string>();
    const descriptors: Array<{
      id: string;
      contentId: string;
      name: string;
      faction: string;
      position: Position;
      status: UnitState['status'];
      hp: number;
      maxHp: number;
      ghost: boolean;
    }> = [];
    if (!fogActive) {
      for (const unit of snapshot.units) {
        descriptors.push({
          id: unit.id,
          contentId: unit.contentId,
          name: unit.name,
          faction: unit.faction,
          position: unit.position,
          status: unit.status,
          hp: unit.hp,
          maxHp: this.sheets.get(unit.id)?.maxHp.final ?? unit.baseMaxHp,
          ghost: false,
        });
      }
    } else {
      for (const entry of frame.fog?.units ?? []) {
        const live = snapshot.units.find((unit) => unit.id === entry.unitId);
        if (entry.knowledge === 'visible' && live) {
          descriptors.push({
            id: live.id,
            contentId: live.contentId,
            name: live.name,
            faction: live.faction,
            position: live.position,
            status: live.status,
            hp: live.hp,
            maxHp: this.sheets.get(live.id)?.maxHp.final ?? live.baseMaxHp,
            ghost: false,
          });
        } else {
          descriptors.push({
            id: entry.profile.unitId,
            contentId: entry.profile.contentId,
            name: entry.profile.name,
            faction: entry.profile.faction,
            position: entry.profile.position,
            status: entry.profile.status,
            hp: 0,
            maxHp: 1,
            ghost: true,
          });
        }
      }
    }

    for (const unit of descriptors) {
      present.add(unit.id);
      const layerZ = unit.position.z ?? 1;
      const bucket = this.bucketForZ(layerZ);
      if (!bucket) {
        continue;
      }
      let view = this.views.get(unit.id);
      if (!view) {
        view = this.createView(unit, layerZ);
        bucket.units.add(view.container);
      } else if (view.layerZ !== layerZ) {
        const oldBucket = this.layers.get(view.layerZ);
        oldBucket?.units.remove(view.container);
        bucket.units.add(view.container);
        view.layerZ = layerZ;
      }
      const center = this.localCenter(unit.position);
      const textureKey = unitTextureKey(unit);
      if (view.textureKey !== textureKey) {
        view.sprite.setTexture(textureKey).setDisplaySize(CELL - 8, CELL - 8);
        view.textureKey = textureKey;
      }
      view.position = unit.position;
      view.ghost = unit.ghost;
      view.container.setPosition(center.x, center.y);
      if (unit.ghost) {
        view.sprite.setTint(0x8f98a3);
        view.container.setAlpha(0.46);
      } else {
        view.sprite.clearTint();
        view.container.setAlpha(unit.status === 'active' ? 1 : 0.42);
      }
      // 敌人 HP（含当前可见者）与记忆幽灵不显示 HP 条，避免泄露隐藏数值。
      const showHp = !unit.ghost && unit.faction === 'party';
      view.hpBg.setVisible(showHp);
      view.hpBar.setVisible(showHp);
      if (showHp) {
        this.updateHpBar(view, unit.hp, unit.maxHp);
      }
      view.statusIcons.removeAll(true);
      if (!unit.ghost) {
        const conditions = this.sheets.get(unit.id)?.conditions ?? [];
        conditions.slice(0, 4).forEach((condition, index) => {
          const textureKey = conditionArtTextureKey(condition.icon);
          if (textureKey && this.textures.exists(textureKey)) {
            const icon = this.add
              .image(index * 14, 0, textureKey)
              .setDisplaySize(12, 12);
            view.statusIcons.add(icon);
          } else {
            const pip = this.add.rectangle(
              index * 14,
              0,
              10,
              10,
              parseHexColor(condition.color, 0x999999),
              1,
            );
            view.statusIcons.add(pip);
          }
        });
      }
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

  private createView(
    unit: { id: string; contentId: string; name: string; faction: string; position: Position },
    layerZ: number,
  ): UnitView {
    const textureKey = unitTextureKey(unit);
    const sprite = this.add.image(0, 0, textureKey).setDisplaySize(CELL - 8, CELL - 8);
    const hpWidth = CELL - 14;
    const hpBg = this.add.rectangle(0, CELL / 2 - 7, hpWidth + 2, 6, 0x120e0a, 0.9);
    const hpBar = this.add
      .rectangle(-hpWidth / 2, CELL / 2 - 7, hpWidth, 4, HP_COLOR)
      .setOrigin(0, 0.5);
    const statusIcons = this.add.container(-CELL / 2 + 4, -CELL / 2 - 2);
    const container = this.add.container(0, 0).setDepth(3);
    container.add([sprite, hpBg, hpBar, statusIcons]);
    const view: UnitView = {
      container,
      sprite,
      hpBar,
      hpBg,
      statusIcons,
      textureKey,
      layerZ,
      position: unit.position,
      ghost: false,
    };
    this.views.set(unit.id, view);
    return view;
  }

  private drawObjects(frame: BoardFrame): void {
    for (const bucket of this.layers.values()) {
      this.clearContainer(bucket.objects);
    }
    const fogActive = !frame.fullVision && frame.fog !== null;
    const objects = fogActive
      ? frame.fog?.objects ?? []
      : frame.snapshot.map.objects;
    for (const object of objects) {
      const z = 'z' in object && typeof object.z === 'number' ? object.z : 1;
      const bucket = this.bucketForZ(z);
      if (!bucket) {
        continue;
      }
      const center = this.localCenter({ x: object.x, y: object.y, z });
      const image = this.add
        .image(center.x, center.y, objectTextureKey(object.objectId))
        .setDisplaySize(CELL - 10, CELL - 10);
      if (object.status !== 'active') {
        image.setAlpha(0.5);
      }
      bucket.objects.add(image);
    }
  }

  private drawAreas(frame: BoardFrame): void {
    for (const bucket of this.layers.values()) {
      this.clearContainer(bucket.areas);
    }
    const viewById = new Map(frame.areaEffectViews.map((view) => [view.id, view] as const));
    const fogActive = !frame.fullVision && frame.fog !== null;
    const areas: Array<{ areaId: string; cells: Position[] }> = fogActive
      ? (frame.fog?.areas ?? []).map((area) => ({ areaId: area.areaId, cells: area.cells }))
      : (frame.snapshot.map.areas ?? []).map((area) => ({
          areaId: area.areaId,
          cells: area.cells,
        }));
    for (const area of areas) {
      const view = viewById.get(area.areaId);
      const presentation = view?.presentation ?? null;
      const color = parseHexColor(presentation?.color, 0x8a8a8a);
      const accent = parseHexColor(presentation?.accent, 0xffffff);
      const alpha = presentation?.alpha ?? 0.36;
      const textureKey = areaArtTextureKey(presentation?.texture ?? presentation?.icon);
      const hasTexture = Boolean(textureKey && this.textures.exists(textureKey as string));
      for (const cell of area.cells) {
        const bucket = this.bucketForZ(cell.z);
        if (!bucket) {
          continue;
        }
        const center = this.localCenter({ x: cell.x, y: cell.y, z: cell.z ?? 1 });
        if (hasTexture && textureKey) {
          const image = this.add
            .image(center.x, center.y, textureKey)
            .setDisplaySize(CELL, CELL)
            .setAlpha(alpha);
          bucket.areas.add(image);
        } else {
          const rect = this.add
            .rectangle(center.x, center.y, CELL - 2, CELL - 2, color, alpha)
            .setStrokeStyle(2, accent, 0.55);
          bucket.areas.add(rect);
        }
      }
    }
  }

  private drawFog(frame: BoardFrame): void {
    for (const bucket of this.layers.values()) {
      bucket.fogLayer.clear();
    }
    if (frame.fullVision || !frame.fog || !this.map) {
      return;
    }
    const byKey = new Map<string, (typeof frame.fog.cells)[number]>();
    for (const cell of frame.fog.cells) {
      byKey.set(`${cell.z},${cell.y},${cell.x}`, cell);
    }
    for (const [z, bucket] of this.layers) {
      const graphics = bucket.fogLayer;
      for (let y = 0; y < this.map.height; y += 1) {
        for (let x = 0; x < this.map.width; x += 1) {
          const cell = byKey.get(`${z},${y},${x}`);
          let alpha = 1;
          if (cell) {
            if (cell.state === 'visible') {
              alpha = cell.coverage >= 1 - 1e-9 ? 0 : (1 - cell.coverage) * 0.55;
            } else if (cell.state === 'remembered') {
              alpha = 0.6;
            }
          }
          if (alpha <= 0) {
            continue;
          }
          graphics.fillStyle(0x000000, alpha);
          graphics.fillRect(x * CELL - 0.5, y * CELL - 0.5, CELL + 1, CELL + 1);
        }
      }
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
    for (const bucket of this.layers.values()) {
      this.clearContainer(bucket.highlights);
      this.clearContainer(bucket.cursors);
    }
    this.clearAimDebugLayer();
    if (this.eventAnimationActive) {
      return;
    }

    const addRect = (
      position: Position,
      color: number,
      alpha: number,
      stroke?: number,
      strokeAlpha = 1,
      target: 'highlights' | 'cursors' = 'highlights',
    ): void => {
      const bucket = this.bucketForZ(position.z);
      if (!bucket) {
        return;
      }
      const center = this.localCenter(position);
      const rect = this.add
        .rectangle(center.x, center.y, CELL - 4, CELL - 4, color, alpha)
        .setOrigin(0.5);
      if (stroke !== undefined) {
        rect.setStrokeStyle(2, stroke, strokeAlpha);
      }
      bucket[target].add(rect);
    };
    const addCellMask = (
      position: Position,
      tone: VisualCellTone | VisualUnitTone,
    ): void => {
      const style = CELL_MASK_STYLE[tone];
      addRect(position, style.fill, style.alpha, style.stroke, style.strokeAlpha);
    };
    const addUncertainCell = (position: Position): void => {
      const style = CELL_MASK_STYLE.uncertain;
      addRect(position, style.fill, style.alpha);
      const bucket = this.bucketForZ(position.z);
      if (!bucket) {
        return;
      }
      const center = this.localCenter(position);
      const half = CELL / 2 - 2;
      const left = center.x - half;
      const right = center.x + half;
      const top = center.y - half;
      const bottom = center.y + half;
      const graphics = this.add.graphics();
      graphics.lineStyle(2, style.stroke, style.strokeAlpha);
      const dash = 6;
      const gap = 4;
      const drawDashed = (x1: number, y1: number, x2: number, y2: number): void => {
        const length = Math.hypot(x2 - x1, y2 - y1);
        if (length <= 0) {
          return;
        }
        const ux = (x2 - x1) / length;
        const uy = (y2 - y1) / length;
        for (let start = 0; start < length; start += dash + gap) {
          const end = Math.min(length, start + dash);
          graphics.lineBetween(
            x1 + ux * start,
            y1 + uy * start,
            x1 + ux * end,
            y1 + uy * end,
          );
        }
      };
      drawDashed(left, top, right, top);
      drawDashed(right, top, right, bottom);
      drawDashed(right, bottom, left, bottom);
      drawDashed(left, bottom, left, top);
      bucket.highlights.add(graphics);
    };
    const addRing = (
      position: Position,
      color: number,
      radius: number,
      strokeAlpha: number,
    ): void => {
      const bucket = this.bucketForZ(position.z);
      if (!bucket) {
        return;
      }
      const center = this.localCenter(position);
      const ring = this.add
        .circle(center.x, center.y, radius, 0x000000, 0)
        .setStrokeStyle(2, color, strokeAlpha);
      bucket.highlights.add(ring);
    };

    const fogActive = !frame.fullVision && frame.fog !== null;
    const actorDrawn =
      !fogActive ||
      (frame.legal.actorId !== null &&
        (this.views.get(frame.legal.actorId)?.ghost === false ||
          frame.fog?.units.some(
            (entry) =>
              entry.unitId === frame.legal.actorId && entry.knowledge === 'visible',
          ) === true));
    const showMove = actorDrawn && frame.interactionMode === 'inspect';
    if (showMove) {
      for (const cell of frame.legal.moveCells) {
        addRect(cell, 0x3f5b8a, 0.34, 0x7fb3ff, 0.82);
      }
      if (frame.movePreview) {
        addRect(frame.movePreview, 0x4f86c6, 0.52, 0xf0dc96, 0.98);
        addRing(frame.movePreview, 0xf0dc96, CELL / 2 - 5, 0.95);
      }
    }

    const source = this.resolveSelectionSource(frame);
    if (source && this.map) {
      const hoveredCell = frame.preview !== null ? null : this.hoverCell;
      const selectedOrigin =
        frame.interactionMode === 'spell' && frame.spellOptionIndex !== null
          ? frame.spellAreaOrigin
          : null;
      const selectedAim =
        frame.interactionMode === 'attack'
          ? frame.attackTarget
          : frame.interactionMode === 'spell' && frame.spellAims.length > 0
            ? frame.spellAims[frame.spellAims.length - 1] ?? null
            : null;
      const visuals = buildSelectionVisuals(source, {
        map: this.map,
        actorId: frame.legal.actorId,
        units: frame.snapshot.units,
        hoveredCell,
        selectedOrigin,
        selectedAim,
        axisDeg: frame.spellAreaAxisDeg,
        fog: frame.fog,
        fullVision: frame.fullVision,
      });
      for (const group of visuals.cells) {
        for (const cell of group.cells) {
          if (group.tone === 'uncertain') {
            addUncertainCell(cell);
          } else {
            addCellMask(cell, group.tone);
          }
        }
      }
      if (visuals.coneOutline) {
        const outline = visuals.coneOutline;
        const bucket = this.bucketForZ(outline.origin.z);
        if (bucket) {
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
      }
      // 请求落点金框始终显示；开启“攻击路径、落点、影响范围显示”后额外绘制
      // 白色攻击路径与红色实际落点（含坐标），迷雾遮蔽的未知落点不展示。
      const showAimDebug = this.settings?.showAttackPath === true;
      const actorId = frame.legal.actorId;
      const actorView = actorId !== null ? this.views.get(actorId) : undefined;
      const debugSource =
        actorView && !actorView.ghost ? this.localCenter(actorView.position) : null;
      const selectedAimKeys = new Set<string>();
      const addSelectedAim = (position: Position): void => {
        const key = `${position.x},${position.y},${position.z ?? 1}`;
        if (selectedAimKeys.has(key)) {
          return;
        }
        selectedAimKeys.add(key);
        addRect(
          position,
          SELECTED_AIM_MASK.fill,
          SELECTED_AIM_MASK.alpha,
          SELECTED_AIM_MASK.stroke,
          SELECTED_AIM_MASK.strokeAlpha,
          'cursors',
        );
      };
      const selectedAims: Position[] = [];
      if (frame.interactionMode === 'attack' && frame.attackTarget !== null) {
        selectedAims.push(frame.attackTarget);
      }
      if (frame.interactionMode === 'spell') {
        selectedAims.push(...frame.spellAims);
      }
      if (selectedOrigin) {
        selectedAims.push(selectedOrigin);
      }
      for (const aim of visuals.aims ?? []) {
        if (aim.selected) {
          addSelectedAim(aim.requested);
        } else {
          addRect(aim.requested, 0x000000, 0, 0xf0d98a, 0.95, 'cursors');
        }
        if (showAimDebug && aim.concealed !== true) {
          this.drawAimDebug(aim, debugSource);
        }
      }
      for (const group of visuals.units) {
        for (const unitId of group.unitIds) {
          const view = this.views.get(unitId);
          if (!view || view.ghost) {
            continue;
          }
          const position = view.position;
          addCellMask(position, group.tone);
        }
      }
      for (const position of selectedAims) {
        addSelectedAim(position);
      }
    } else {
      // 未进入攻击/施法选项时保留默认武器可攻击单位的淡红标记。
      for (const targetId of frame.legal.attackTargets) {
        const view = this.views.get(targetId);
        if (view && !view.ghost) {
          addCellMask(view.position, 'hostile');
        }
      }
    }

    const actorId = frame.legal.actorId;
    if (actorId) {
      const actor = this.views.get(actorId);
      if (actor && !actor.ghost) {
        addRing(actor.position, 0xf0c75e, CELL / 2 - 3, 0.95);
      }
    }
    if (frame.selected?.kind === 'unit') {
      const view = this.views.get(frame.selected.unitId);
      if (view) {
        addRing(view.position, 0x7fb3ff, CELL / 2 - 2, 0.95);
      }
    }
    if (frame.selected?.kind === 'tile') {
      const selectedTile = {
        x: frame.selected.x,
        y: frame.selected.y,
        z: frame.selected.z,
      };
      const matchesPreview =
        frame.movePreview !== null &&
        frame.movePreview.x === selectedTile.x &&
        frame.movePreview.y === selectedTile.y &&
        (frame.movePreview.z ?? 1) === selectedTile.z;
      if (!matchesPreview) {
        addRect(selectedTile, 0x000000, 0, 0xf0c75e, 0.95, 'cursors');
      }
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
    if (events.length === 0) {
      return;
    }
    this.eventAnimationActive = true;
    for (const bucket of this.layers.values()) {
      this.clearContainer(bucket.highlights);
      this.clearContainer(bucket.cursors);
    }
    this.clearAimDebugLayer();
    try {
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
        if (event.kind === 'AttackAimed') {
          const { results, nextIndex } = this.collectFollowing(
            events,
            index + 1,
            ATTACK_FOLLOW_KINDS,
          );
          const roll =
            (results.find((entry) => entry.kind === 'AttackRolled') as
              | Extract<GameEvent, { kind: 'AttackRolled' }>
              | undefined) ?? null;
          const outcomeEvents = results.filter((entry) => entry.kind !== 'AttackRolled');
          await this.playAttackSequence(event, roll, outcomeEvents);
          index = nextIndex;
          continue;
        }
        if (event.kind === 'AttackRolled') {
          const { results, nextIndex } = this.collectFollowing(
            events,
            index + 1,
            ATTACK_RESULT_EVENT_KINDS,
          );
          await this.playLegacyAttackSequence(event, results);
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
    } finally {
      this.eventAnimationActive = false;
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
    if (
      !target ||
      name.trim().length === 0 ||
      !this.unitVisibleForEffects(unitId)
    ) {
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
    this.ensurePopupLayer().add(label);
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

  private aimImpactPoint(edge: AimEdge | null, impact: Position): AnimationPoint {
    if (!edge) {
      return this.localCenter(impact);
    }
    if (edge.axis === 'vertical') {
      return { x: edge.x * CELL, y: edge.y * CELL + CELL / 2 };
    }
    return { x: edge.x * CELL + CELL / 2, y: edge.y * CELL };
  }

  private buildAnimationContext(input: {
    sourceId?: string | null;
    targetIds?: readonly string[];
    poi?: Position | null;
    cells?: readonly Position[];
    aims?: readonly AimResult[];
    area?: AreaSnapshot | null;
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
    const sortedLayers = [...(this.map?.layers ?? [])].sort((a, b) => a.z - b.z);
    const mapLayerZ = this.focusLayerZ ?? sortedLayers[sortedLayers.length - 1]?.z ?? 1;
    const firstTargetZ = (input.targetIds ?? [])
      .map((unitId) => this.units.get(unitId)?.position.z)
      .find((z): z is number => typeof z === 'number');
    const layerZ =
      firstTargetZ ??
      input.poi?.z ??
      input.cells?.[0]?.z ??
      input.aims?.[0]?.impact.z ??
      (input.sourceId ? this.units.get(input.sourceId)?.position.z : undefined) ??
      mapLayerZ;
    const objects: AnimationContext['objects'] = [];
    for (const object of snapshot?.map.objects ?? []) {
      const z = 'z' in object && typeof object.z === 'number' ? object.z : 1;
      if (z !== mapLayerZ) {
        continue;
      }
      const point = this.localCenter({ x: object.x, y: object.y, z });
      objects.push({ id: object.id, objectId: object.objectId, x: point.x, y: point.y });
    }
    const primary = targets[0] ?? poi ?? (source ? { x: source.x, y: source.y } : null);
    let orientationDeg: number | null = null;
    if (source && primary && (source.x !== primary.x || source.y !== primary.y)) {
      const deg = (Math.atan2(primary.y - source.y, primary.x - source.x) * 180) / Math.PI;
      orientationDeg = ((deg % 360) + 360) % 360;
    }
    let aim: AnimationAimContext | null = null;
    const firstAim = input.aims?.[0];
    if (firstAim) {
      const requested = this.localCenter(firstAim.requested);
      const impact = this.aimImpactPoint(firstAim.impactEdge, firstAim.impact);
      const waypoints: AnimationPoint[] = [];
      if (source) {
        waypoints.push({ x: source.x, y: source.y });
      }
      const curved = firstAim.method === 'path' || firstAim.method === 'thrown';
      if (curved) {
        for (const cell of firstAim.trajectory) {
          const point = this.localCenter(cell);
          const last = waypoints[waypoints.length - 1];
          if (!last || last.x !== point.x || last.y !== point.y) {
            waypoints.push(point);
          }
        }
      }
      const last = waypoints[waypoints.length - 1];
      if (!last || last.x !== impact.x || last.y !== impact.y) {
        waypoints.push(impact);
      }
      // 射线/近战/远程直接使用来源→落点直线；寻路与投掷使用平滑曲线经过路点。
      const trajectory = curved
        ? smoothPolyline(waypoints, 8)
        : waypoints.length >= 2
          ? [waypoints[0]!, waypoints[waypoints.length - 1]!]
          : waypoints;
      aim = {
        method: firstAim.method,
        requested,
        impact,
        impactEdge: firstAim.impactEdge,
        blockedBy: firstAim.blockedBy,
        trajectory,
      };
    }
    return {
      source,
      aim,
      targets,
      poi,
      cells,
      objects,
      orientationDeg,
      layerZ,
      area: input.area ?? null,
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
    aimEvent: Extract<GameEvent, { kind: 'AttackAimed' }>,
    rollEvent: Extract<GameEvent, { kind: 'AttackRolled' }> | null,
    results: GameEvent[],
  ): Promise<void> {
    // 结果被迷雾遮蔽（目标/落点不在实时视野）时不播放攻击射线与弹窗。
    if (
      aimEvent.resultHidden ||
      (aimEvent.targetId !== null && !this.unitVisibleForEffects(aimEvent.targetId))
    ) {
      await this.playDefaultResults(results);
      return;
    }
    if (this.diceRollEnabled() && rollEvent) {
      await this.playDiceRollAnimation(rollEvent);
    }
    const context = this.buildAnimationContext({
      sourceId: aimEvent.attackerId,
      targetIds: aimEvent.targetId ? [aimEvent.targetId] : [],
      aims: [aimEvent.aim],
    });
    const resultAt = async (): Promise<void> => {
      if (rollEvent) {
        if (!rollEvent.hit && this.units.has(rollEvent.targetId)) {
          this.popupAtUnit(rollEvent.targetId, missPopup(), {
            sourceId: rollEvent.attackerId,
          });
          await this.wait(180);
        }
        await this.playDefaultResults(results);
        return;
      }
      const impact = context.aim?.impact;
      if (impact && !aimEvent.resultHidden) {
        const blocked = aimEvent.aim.blockedBy !== null;
        this.popupAtPoint(
          impact,
          blocked ? effectPopup('BLOCKED', '#e07c7c') : missPopup(),
          aimEvent.aim.impact.z ?? 1,
        );
        await this.wait(180);
      }
      await this.playDefaultResults(results);
    };
    await this.animationPlayer.playDefaultAttack(context, {
      color: defaultAttackColor(results),
      resultAt,
    });
  }

  private async playLegacyAttackSequence(
    event: Extract<GameEvent, { kind: 'AttackRolled' }>,
    results: GameEvent[],
  ): Promise<void> {
    if (!this.unitVisibleForEffects(event.targetId)) {
      await this.playDefaultResults(results);
      return;
    }
    if (this.diceRollEnabled()) {
      await this.playDiceRollAnimation(event);
    }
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
    if (this.diceRollEnabled()) {
      // 多目标豁免按事件顺序逐个完整播放，全部结束后才进入法术动画。
      for (const roll of rollEventsOf(results)) {
        await this.playDiceRollAnimation(roll);
      }
    }
    await this.playSourceName(event.casterId, event.spellName);
    const context = this.buildAnimationContext({
      sourceId: event.casterId,
      targetIds: event.targets,
      poi: event.areaOrigin,
      cells: event.areaCells,
      aims: event.aims,
      area: event.area,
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

  private diceRollEnabled(): boolean {
    return this.settings?.diceRollInteraction === true;
  }

  private unitWorldPoint(position: Position): AnimationPoint {
    const local = this.localCenter(position);
    return { x: MARGIN + local.x, y: MARGIN + local.y };
  }

  private focusScrollForScreenPoint(
    world: AnimationPoint,
    screen: AnimationPoint,
    viewW: number,
    viewH: number,
  ): { scrollX: number; scrollY: number } {
    const camera = this.cameras.main;
    const zoomX = camera.zoomX || 1;
    const zoomY = camera.zoomY || zoomX;
    const originX = viewW * camera.originX;
    const originY = viewH * camera.originY;
    return {
      scrollX: world.x - originX - (screen.x - originX) / zoomX,
      scrollY: world.y - originY - (screen.y - originY) / zoomY,
    };
  }

  private unitScreenRect(
    unitId: string,
    scrollX: number,
    scrollY: number,
    viewW: number,
    viewH: number,
  ): DicePanelRect | null {
    const view = this.views.get(unitId);
    if (!view) {
      return null;
    }
    const camera = this.cameras.main;
    const zoomX = camera.zoomX || 1;
    const zoomY = camera.zoomY || zoomX;
    const originX = viewW * camera.originX;
    const originY = viewH * camera.originY;
    const world = this.unitWorldPoint(view.position);
    const screenX = originX + (world.x - scrollX - originX) * zoomX;
    const screenY = originY + (world.y - scrollY - originY) * zoomY;
    const width = CELL * zoomX;
    const height = CELL * zoomY;
    return {
      x: screenX - width / 2,
      y: screenY - height / 2,
      width,
      height,
    };
  }

  private tweenCameraScroll(scrollX: number, scrollY: number, durationMs: number): Promise<void> {
    const camera = this.cameras.main;
    if (durationMs <= 0) {
      camera.scrollX = scrollX;
      camera.scrollY = scrollY;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.tweens.add({
        targets: camera,
        scrollX,
        scrollY,
        duration: durationMs,
        ease: 'Cubic.easeOut',
        onComplete: () => resolve(),
      });
    });
  }

  /**
   * 战斗骰点交互动画：聚焦检定者到画面下方 3/4 → 顶部紧凑面板要求值 → 乱码 →
   * 悬浮 d20 逐项融入加值成为最终值 → 结果文字 → 停留 2s → 恢复镜头；
   * 结束后才进入原战斗动画。
   */
  private async playDiceRollAnimation(event: DiceRollEvent): Promise<void> {
    if (!this.diceRollEnabled() || this.duration(1) <= 0) {
      return;
    }
    const presentation = diceRollPresentation(event, (unitId) => this.units.get(unitId));
    const camera = this.cameras.main;
    const viewW = this.viewportWidth || camera.width;
    const viewH = this.viewportHeight || camera.height;
    const savedScrollX = camera.scrollX;
    const savedScrollY = camera.scrollY;
    const rollerView = this.views.get(presentation.rollerId);
    let focusScrollX = savedScrollX;
    let focusScrollY = savedScrollY;
    let focusPromise: Promise<void> = Promise.resolve();
    if (rollerView) {
      const world = this.unitWorldPoint(rollerView.position);
      const focus = this.focusScrollForScreenPoint(
        world,
        { x: viewW / 2, y: viewH * 0.75 },
        viewW,
        viewH,
      );
      focusScrollX = focus.scrollX;
      focusScrollY = focus.scrollY;
      focusPromise = this.tweenCameraScroll(focusScrollX, focusScrollY, this.duration(300));
    }
    const blocked: DicePanelRect[] = [];
    const relatedIds = new Set<string>([presentation.rollerId]);
    if (presentation.otherId) {
      relatedIds.add(presentation.otherId);
    }
    for (const unitId of relatedIds) {
      const rect = this.unitScreenRect(unitId, focusScrollX, focusScrollY, viewW, viewH);
      if (rect) {
        blocked.push(rect);
      }
    }
    const viewport = { width: viewW, height: viewH };
    const placement = chooseDicePanelPlacement(viewport, getDicePanelSize(viewport), blocked);
    const rollerRect = this.unitScreenRect(
      presentation.rollerId,
      focusScrollX,
      focusScrollY,
      viewW,
      viewH,
    );
    const floatPlacement = chooseDiceFloatPlacement(rollerRect, viewport);
    try {
      const overlay = await playDiceRollOverlay({
        scene: this,
        presentation,
        placement,
        floatPlacement,
        viewport,
        depth: DICE_OVERLAY_DEPTH,
        duration: (ms) => this.duration(ms),
        wait: (ms) => this.wait(ms),
      });
      overlay.destroy();
    } finally {
      await focusPromise;
      await this.tweenCameraScroll(savedScrollX, savedScrollY, this.duration(250));
      this.clampCamera();
    }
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
    if (!target || !this.unitVisibleForEffects(unitId)) {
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
    this.ensurePopupLayer().add(label);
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

  private popupAtPoint(
    point: AnimationPoint,
    runs: PopupRun[],
    z: number,
  ): void {
    void z;
    const label = createPixelLabel(this, runs, { block: 2 });
    if (!label) {
      return;
    }
    this.ensurePopupLayer().add(label);
    const baseX = point.x;
    const baseY = point.y - CELL / 2 - 8;
    label.setPosition(baseX, baseY);
    const totalMs = this.duration(650);
    if (totalMs <= 0) {
      label.destroy();
      return;
    }
    if (this.settings?.reducedMotion) {
      this.time.delayedCall(Math.max(220, totalMs), () => label.destroy());
      return;
    }
    const state = { t: 0 };
    const apply = (): void => {
      const t = Phaser.Math.Clamp(state.t, 0, 1);
      label.setPosition(baseX, baseY - 10 * (1 - (1 - t) ** 2));
      label.setAlpha(t > 0.7 ? Math.max(0, 1 - (t - 0.7) / 0.3) : 1);
    };
    apply();
    this.tweens.add({
      targets: state,
      t: 1,
      duration: totalMs,
      ease: 'Linear',
      onUpdate: apply,
      onComplete: () => label.destroy(),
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
    if (!this.ready || !this.units.has(targetId) || !this.unitVisibleForEffects(targetId)) {
      return;
    }
    this.popupAtUnit(targetId, effectPopup(label, options.color), {
      direction: options.direction,
      sourceId: options.sourceId,
    });
  }

  private conditionColor(conditionId: string): string {
    const view = this.currentFrame?.conditionViews.find((entry) => entry.id === conditionId);
    return view?.color ?? '#e4cf7a';
  }

  private async flashAreaCells(
    cells: Position[],
    colorValue: number,
    alpha: number,
    durationMs: number,
  ): Promise<void> {
    if (cells.length === 0) {
      await this.wait(40);
      return;
    }
    const reduced = this.settings?.reducedMotion ?? false;
    if (reduced) {
      await this.wait(Math.min(60, durationMs));
      return;
    }
    const totalMs = Math.max(1, this.duration(durationMs));
    for (const cell of cells) {
      const bucket = this.bucketForZ(cell.z);
      if (!bucket) {
        continue;
      }
      const center = this.localCenter({ x: cell.x, y: cell.y, z: cell.z ?? 1 });
      const rect = this.add
        .rectangle(center.x, center.y, CELL - 4, CELL - 4, colorValue, alpha);
      bucket.vfx.add(rect);
      this.tweens.add({
        targets: rect,
        alpha: 0,
        duration: totalMs,
        ease: 'Linear',
        onComplete: () => rect.destroy(),
      });
    }
    await this.wait(Math.min(180, totalMs));
  }

  private objectCell(objectId: string): Position | null {
    const object = this.currentFrame?.snapshot.map.objects.find((entry) => entry.id === objectId);
    return object ? { x: object.x, y: object.y, z: object.z } : null;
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
        if (
          attacker &&
          target &&
          this.unitVisibleForEffects(event.attackerId) &&
          this.unitVisibleForEffects(event.targetId)
        ) {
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
        if (
          caster &&
          target &&
          this.unitVisibleForEffects(event.casterId) &&
          this.unitVisibleForEffects(event.targetId)
        ) {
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
        if (target && view && this.unitVisibleForEffects(event.targetId)) {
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
        if (view && this.unitVisibleForEffects(event.unitId)) {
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
      case 'ConditionApplied': {
        const levelLabel =
          event.level > 1 ? ` Lv.${event.level}` : '';
        this.showStatusEffect(event.unitId, `${event.conditionName}${levelLabel}`, {
          color: this.conditionColor(event.conditionId),
        });
        await this.wait(180);
        return;
      }
      case 'ConditionLevelChanged': {
        this.showStatusEffect(event.unitId, `${event.conditionName} Lv.${event.toLevel}`, {
          color: this.conditionColor(event.conditionId),
        });
        await this.wait(160);
        return;
      }
      case 'ConditionRemoved': {
        this.showStatusEffect(event.unitId, `解除 ${event.conditionName}`, {
          color: '#b8b6ac',
        });
        await this.wait(140);
        return;
      }
      case 'AreaEffectCreated': {
        const view = this.currentFrame?.areaEffectViews.find((entry) => entry.id === event.areaId);
        const color = parseHexColor(view?.presentation?.color, 0x9b8fd0);
        await this.flashAreaCells(event.cells, color, 0.42, 320);
        return;
      }
      case 'AreaEffectMoved': {
        const view = this.currentFrame?.areaEffectViews.find((entry) => entry.id === event.areaId);
        const color = parseHexColor(view?.presentation?.color, 0x9b8fd0);
        await this.flashAreaCells(event.cells, color, 0.28, 200);
        return;
      }
      case 'AreaEffectRemoved': {
        const view = this.currentFrame?.areaEffectViews.find((entry) => entry.id === event.areaId);
        const color = parseHexColor(view?.presentation?.accent, 0xb8b6ac);
        await this.flashAreaCells(event.cells, color, 0.32, 300);
        return;
      }
      case 'AreaEntered':
      case 'AreaLeft': {
        await this.flashAreaCells([event.cell], 0xe4cf7a, 0.28, 130);
        return;
      }
      case 'AreaOverlapped':
        await this.wait(60);
        return;
      case 'ObjectDamaged': {
        const cell = this.objectCell(event.objectId);
        if (cell && this.cellVisibleForEffects(cell)) {
          this.popupAtPoint(
            this.localCenter(cell),
            damagePopup({ amount: event.amount, damageType: event.damageType, critical: false }),
            cell.z ?? 1,
          );
          await this.wait(160);
        }
        return;
      }
      case 'ObjectDestroyed': {
        const cell = this.objectCell(event.objectId);
        if (cell && this.cellVisibleForEffects(cell)) {
          this.popupAtPoint(this.localCenter(cell), effectPopup('DESTROYED', '#e07c7c'), cell.z ?? 1);
          await this.wait(140);
        }
        return;
      }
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
    const bucket = this.animationBucket(toPosition.z);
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
    if (!target || !view || !this.unitVisibleForEffects(targetId)) {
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
