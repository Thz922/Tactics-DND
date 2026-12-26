import type Phaser from 'phaser';

import {
  DICE_FLOAT_BASE,
  DICE_ROLL_COLORS,
  DICE_ROLL_TIMING,
  diceRollValueText,
  type DiceFloatPlacement,
  type DiceRollBonus,
  type DiceRollPresentation,
  type DicePanelPlacement,
} from './diceRoll.ts';
import { createPixelLabel } from './pixelLabel.ts';

const PANEL_WIDTH = 344;
const PANEL_HEIGHT = 104;
const SCRAMBLE_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const SCRAMBLE_TICKS = 36;
const NUMBER_BLOCK = 8;
const RESULT_BLOCK = 2;
const CAPTION_BLOCK = 2;
const BONUS_TAG_MAX_CHARS = 12;

/** 骰点面板在屏幕像素下的实际尺寸（与内部布局保持同步）。 */
export function getDicePanelSize(viewport: { width: number; height: number }): {
  width: number;
  height: number;
} {
  return {
    width: Math.min(PANEL_WIDTH, Math.max(240, viewport.width - 24)),
    height: PANEL_HEIGHT,
  };
}

export interface DiceRollOverlayOptions {
  scene: Phaser.Scene;
  presentation: DiceRollPresentation;
  placement: DicePanelPlacement;
  floatPlacement: DiceFloatPlacement;
  viewport: { width: number; height: number };
  depth: number;
  duration: (ms: number) => number;
  wait: (ms: number) => Promise<void>;
}

export interface DiceRollOverlayResult {
  destroy(): void;
}

function hexToNumber(hex: string): number {
  const raw = hex.startsWith('#') ? hex.slice(1) : hex;
  return Number.parseInt(raw, 16);
}

function lerpColor(from: number, to: number, t: number): number {
  const clamped = Math.min(1, Math.max(0, t));
  const fr = (from >> 16) & 0xff;
  const fg = (from >> 8) & 0xff;
  const fb = from & 0xff;
  const tr = (to >> 16) & 0xff;
  const tg = (to >> 8) & 0xff;
  const tb = to & 0xff;
  const r = Math.round(fr + (tr - fr) * clamped);
  const g = Math.round(fg + (tg - fg) * clamped);
  const b = Math.round(fb + (tb - fb) * clamped);
  return (r << 16) | (g << 8) | b;
}

function randomScramble(): string {
  const first = SCRAMBLE_CHARS[Math.floor(Math.random() * SCRAMBLE_CHARS.length)] ?? 'X';
  const second = SCRAMBLE_CHARS[Math.floor(Math.random() * SCRAMBLE_CHARS.length)] ?? '0';
  return `${first}${second}`;
}

type TweenTarget =
  | Phaser.GameObjects.Container
  | Phaser.GameObjects.Image
  | Phaser.GameObjects.Text;

interface TweenProps {
  alpha?: number;
  x?: number;
  y?: number;
  scaleX?: number;
  scaleY?: number;
}

function applyImmediate(target: TweenTarget, props: TweenProps): void {
  if (props.alpha !== undefined) {
    target.alpha = props.alpha;
  }
  if (props.x !== undefined) {
    target.x = props.x;
  }
  if (props.y !== undefined) {
    target.y = props.y;
  }
  if (props.scaleX !== undefined) {
    target.scaleX = props.scaleX;
  }
  if (props.scaleY !== undefined) {
    target.scaleY = props.scaleY;
  }
}

function tweenTo(
  scene: Phaser.Scene,
  target: TweenTarget,
  props: TweenProps,
  durationMs: number,
  ease: string,
): Promise<void> {
  if (durationMs <= 0) {
    applyImmediate(target, props);
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    scene.tweens.add({
      targets: target,
      ...(props.alpha !== undefined ? { alpha: props.alpha } : {}),
      ...(props.x !== undefined ? { x: props.x } : {}),
      ...(props.y !== undefined ? { y: props.y } : {}),
      ...(props.scaleX !== undefined ? { scaleX: props.scaleX } : {}),
      ...(props.scaleY !== undefined ? { scaleY: props.scaleY } : {}),
      duration: durationMs,
      ease,
      onComplete: () => resolve(),
    });
  });
}

function screenContainer(
  scene: Phaser.Scene,
  viewport: { width: number; height: number },
  x: number,
  y: number,
  scale: number,
  depth: number,
): Phaser.GameObjects.Container {
  const camera = scene.cameras.main;
  const zoom = camera.zoomX || camera.zoom || 1;
  const originX = viewport.width * camera.originX;
  const originY = viewport.height * camera.originY;
  // 让容器在 scrollFactor=0 下精确落在期望屏幕像素位置并按 inverse zoom 还原像素尺寸。
  const posX = originX + (x - originX) / zoom;
  const posY = originY + (y - originY) / zoom;
  return scene.add
    .container(posX, posY)
    .setScrollFactor(0)
    .setScale(scale / zoom)
    .setDepth(depth);
}

function truncateLabel(label: string): string {
  const chars = Array.from(label);
  if (chars.length <= BONUS_TAG_MAX_CHARS) {
    return label;
  }
  return `${chars.slice(0, BONUS_TAG_MAX_CHARS - 1).join('')}…`;
}

/** 构建一个加值要素标签：来源名称（描边中文字体）+ 符号数值（像素字体）。 */
function createBonusTag(
  scene: Phaser.Scene,
  bonus: DiceRollBonus,
): Phaser.GameObjects.Container {
  const label = scene.add.text(0, 0, truncateLabel(bonus.label), {
    fontFamily: '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif',
    fontSize: '14px',
    color: DICE_ROLL_COLORS.bonusLabel,
    stroke: '#150f0b',
    strokeThickness: 4,
  });
  label.setOrigin(0, 0.5);
  label.setShadow(0, 2, 'rgba(8,5,3,0.7)', 2, true, true);

  const valueColor =
    bonus.value >= 0
      ? DICE_ROLL_COLORS.bonusPositive
      : DICE_ROLL_COLORS.bonusNegative;
  const value = createPixelLabel(
    scene,
    [{ text: bonus.signedText, color: valueColor }],
    { block: 2 },
  );
  const gap = 6;
  const valueWidth = value ? gap + value.width : 0;
  const totalWidth = label.width + valueWidth;
  const container = scene.add.container(
    DICE_FLOAT_BASE.width / 2 - totalWidth / 2,
    DICE_FLOAT_BASE.tagStartY - 8,
  );
  container.setAlpha(0);
  container.setData('contentWidth', totalWidth);
  container.add(label);
  if (value) {
    value.setOrigin(0, 0.5);
    value.setPosition(label.width + gap, 0);
    container.add(value);
  }
  return container;
}

/**
 * 屏幕空间骰点展示：顶部紧凑面板只显示检定点标题与要求值（AC/DC）；
 * 检定值/最终值/结果悬浮在投掷者上方，独立于地图相机滚动与缩放。
 * 返回对象供调用方在异常/结束时强制清理。
 */
export async function playDiceRollOverlay(
  options: DiceRollOverlayOptions,
): Promise<DiceRollOverlayResult> {
  const { scene, presentation, viewport, duration, wait } = options;
  const { width: panelWidth, height: panelHeight } = getDicePanelSize(viewport);
  const panelRoot = screenContainer(
    scene,
    viewport,
    options.placement.x,
    options.placement.y,
    1,
    options.depth,
  );
  const floatRoot = screenContainer(
    scene,
    viewport,
    options.floatPlacement.x,
    options.floatPlacement.y,
    options.floatPlacement.scale,
    options.depth + 1,
  );

  const destroyed = { value: false };
  const cleanup = (): void => {
    if (destroyed.value) {
      return;
    }
    destroyed.value = true;
    panelRoot.destroy(true);
    floatRoot.destroy(true);
  };

  try {
    // ---- 顶部紧凑面板：仅标题 + AC/DC 要求值 ----
    const panelGroup = scene.add.container(0, 0).setAlpha(0);
    panelRoot.add(panelGroup);

    const background = scene.add
      .rectangle(0, 0, panelWidth, panelHeight, 0x000000, 0.72)
      .setOrigin(0, 0)
      .setStrokeStyle(2, 0x8a6f3d, 0.9);
    panelGroup.add(background);
    const innerBorder = scene.add
      .rectangle(4, 4, panelWidth - 8, panelHeight - 8, 0x000000, 0)
      .setOrigin(0, 0)
      .setStrokeStyle(1, 0x3a2c20, 0.9);
    panelGroup.add(innerBorder);

    const title = createPixelLabel(
      scene,
      [{ text: presentation.title, color: '#e8d5a8' }],
      { block: 2 },
    );
    if (title) {
      title.setPosition(panelWidth / 2, 22);
      panelGroup.add(title);
    }

    const requiredLabel = createPixelLabel(
      scene,
      [{ text: presentation.requiredLabel, color: '#a89573' }],
      { block: 3 },
    );
    const requiredValue = createPixelLabel(
      scene,
      [{ text: presentation.requiredText, color: '#ffffff' }],
      { block: 6 },
    );
    if (requiredLabel && requiredValue) {
      requiredLabel.setOrigin(0, 0.5);
      requiredValue.setOrigin(0, 0.5);
      const totalWidth = requiredLabel.width + 10 + requiredValue.width;
      const startX = (panelWidth - totalWidth) / 2;
      requiredLabel.setPosition(startX, 62);
      requiredValue.setPosition(startX + requiredLabel.width + 10, 62);
      panelGroup.add(requiredLabel);
      panelGroup.add(requiredValue);
    }

    // ---- 投掷者上方悬浮区：主数字 / TOTAL 小标 / 结果 ----
    let numberLabel: Phaser.GameObjects.Image | null = null;
    const setNumberLabel = (
      text: string,
      color: string,
      jitter: boolean,
    ): Phaser.GameObjects.Image | null => {
      if (numberLabel) {
        numberLabel.destroy();
        numberLabel = null;
      }
      const image = createPixelLabel(scene, [{ text, color }], {
        block: NUMBER_BLOCK,
      });
      if (!image) {
        return null;
      }
      image.setPosition(
        DICE_FLOAT_BASE.width / 2 + (jitter ? (Math.random() - 0.5) * 6 : 0),
        DICE_FLOAT_BASE.mainY + (jitter ? (Math.random() - 0.5) * 10 : 0),
      );
      if (jitter) {
        image.setScale(0.94 + Math.random() * 0.12);
      }
      floatRoot.add(image);
      numberLabel = image;
      return image;
    };

    const total = createPixelLabel(
      scene,
      [{ text: 'TOTAL', color: '#c9b998' }],
      { block: CAPTION_BLOCK },
    );
    if (total) {
      total.setPosition(DICE_FLOAT_BASE.width / 2, DICE_FLOAT_BASE.captionY);
      total.setAlpha(0);
      floatRoot.add(total);
    }

    const result = createPixelLabel(
      scene,
      [{ text: presentation.resultText, color: presentation.resultColor }],
      { block: RESULT_BLOCK },
    );
    if (result) {
      result.setPosition(DICE_FLOAT_BASE.width / 2, DICE_FLOAT_BASE.resultY);
      result.setAlpha(0);
      floatRoot.add(result);
    }

    // 0.6s：要求值面板淡入；0.8s 后开始乱码。
    await wait(DICE_ROLL_TIMING.boxDelayMs);
    const panelFade = tweenTo(
      scene,
      panelGroup,
      { alpha: 1 },
      duration(180),
      'Linear',
    );
    await wait(DICE_ROLL_TIMING.scrambleDelayMs);

    // 2.5s：2 位白色乱码跳动后弹跳定型为 d20。
    for (let tick = 0; tick < SCRAMBLE_TICKS; tick += 1) {
      setNumberLabel(randomScramble(), DICE_ROLL_COLORS.neutral, true);
      await wait(DICE_ROLL_TIMING.settleDelayMs / SCRAMBLE_TICKS);
    }
    const settled = setNumberLabel(
      presentation.d20Text,
      DICE_ROLL_COLORS.neutral,
      false,
    );
    if (settled) {
      settled.setScale(0.5);
      void tweenTo(
        scene,
        settled,
        { scaleX: 1, scaleY: 1 },
        Math.max(1, duration(200)),
        'Back.easeOut',
      );
    }

    // d20 定型后停留 0.5s；无加值时也等待这段时间。
    await wait(DICE_ROLL_TIMING.bonusStartDelayMs);

    // 逐个从上方淡入并加速融入主数字，使主数字依次增大。
    let runningTotal = presentation.d20;
    for (const bonus of presentation.bonuses) {
      const tag = createBonusTag(scene, bonus);
      floatRoot.add(tag);
      await tweenTo(
        scene,
        tag,
        { alpha: 1, y: DICE_FLOAT_BASE.tagStartY },
        duration(DICE_ROLL_TIMING.bonusFadeMs),
        'Cubic.easeOut',
      );
      const mergedScale = 0.55;
      const contentWidth = Number(tag.getData('contentWidth') ?? 0);
      await tweenTo(
        scene,
        tag,
        {
          alpha: 0,
          x: DICE_FLOAT_BASE.width / 2 - (contentWidth * mergedScale) / 2,
          y: DICE_FLOAT_BASE.mainY,
          scaleX: mergedScale,
          scaleY: mergedScale,
        },
        duration(DICE_ROLL_TIMING.bonusMergeMs),
        'Cubic.easeIn',
      );
      tag.destroy(true);
      runningTotal += bonus.value;
      const updated = setNumberLabel(
        diceRollValueText(runningTotal),
        DICE_ROLL_COLORS.neutral,
        false,
      );
      if (updated) {
        updated.setScale(0.82);
        void tweenTo(
          scene,
          updated,
          { scaleX: 1, scaleY: 1 },
          Math.max(1, duration(180)),
          'Back.easeOut',
        );
      }
    }
    if (runningTotal !== presentation.total) {
      runningTotal = presentation.total;
      setNumberLabel(
        diceRollValueText(runningTotal),
        DICE_ROLL_COLORS.neutral,
        false,
      );
    }

    // 全部加值融入后出现 TOTAL 小标；再间隔 0.8s 显示判定结果。
    if (total) {
      void tweenTo(
        scene,
        total,
        { alpha: 1 },
        Math.max(1, duration(160)),
        'Linear',
      );
    }
    await wait(DICE_ROLL_TIMING.resultDelayMs);

    if (result) {
      void tweenTo(
        scene,
        result,
        { alpha: 1 },
        Math.max(1, duration(200)),
        'Linear',
      );
    }
    if (
      numberLabel &&
      (presentation.result === 'criticalSuccess' ||
        presentation.result === 'criticalFailure')
    ) {
      const from = hexToNumber(DICE_ROLL_COLORS.neutral);
      const to = hexToNumber(presentation.rollColor);
      const state = { t: 0 };
      scene.tweens.add({
        targets: state,
        t: 1,
        duration: Math.max(1, duration(260)),
        ease: 'Linear',
        onUpdate: () => {
          if (!destroyed.value && numberLabel && numberLabel.active) {
            numberLabel.setTint(lerpColor(from, to, state.t));
          }
        },
        onComplete: () => {
          if (!destroyed.value && numberLabel && numberLabel.active) {
            numberLabel.setTint(to);
          }
        },
      });
    }
    await wait(DICE_ROLL_TIMING.resultSettleMs);
    await wait(DICE_ROLL_TIMING.holdDelayMs);
    await Promise.all([
      tweenTo(
        scene,
        panelRoot,
        { alpha: 0 },
        duration(DICE_ROLL_TIMING.fadeOutMs),
        'Linear',
      ),
      tweenTo(
        scene,
        floatRoot,
        { alpha: 0 },
        duration(DICE_ROLL_TIMING.fadeOutMs),
        'Linear',
      ),
    ]);
    await panelFade;
    return { destroy: cleanup };
  } catch (error) {
    cleanup();
    throw error;
  }
}
