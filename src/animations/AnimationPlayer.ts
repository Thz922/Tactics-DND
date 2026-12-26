import type Phaser from 'phaser';

import type {
  AnimationBurstLayer,
  AnimationDefinition,
  AnimationFlashLayer,
  AnimationLayer,
  AnimationProjectileLayer,
  AnimationRingLayer,
} from '../../shared/animation.ts';
import {
  DEFAULT_ATTACK_DURATION_MS,
  DEFAULT_ATTACK_RAY_WIDTH_PX,
  DEFAULT_ATTACK_RESULT_AT,
  defaultAreaAttackCellAlpha,
  defaultAreaAttackCellRatios,
  defaultAttackRaySegment,
  isDefaultAreaAttack,
  resolveDefaultAttackTargets,
} from './defaultAttack.ts';
import {
  applyEasing,
  quadraticCurvePoint,
  resolveAnchorPoints,
  type AnimationContext,
  type AnimationPoint,
} from './geometry.ts';
import { createAnimationRegistry, type AnimationRegistry } from './registry.ts';

/** 子动画递归触发的最大深度，防止声明式动画循环触发。 */
export const MAX_ANIMATION_TRIGGER_DEPTH = 4;

export interface AnimationPlayOptions {
  /** 动画播放到定义 resultAt 进度时调用一次（播放攻击/伤害结果）。 */
  resultAt?: () => void | Promise<void>;
  /** 递归触发的内部深度（外部调用不传）。 */
  depth?: number;
}

export interface AnimationPlayerHooks {
  duration: (ms: number) => number;
  reducedMotion: () => boolean;
}

export interface DefaultAttackPlayOptions {
  /** 默认射线颜色（伤害类型对应色 / 治疗绿色 / 未命中中性灰）。 */
  color: string;
  /** 命中时刻（0.8s）触发一次，用于弹出伤害/治疗/豁免结果。 */
  resultAt?: () => void | Promise<void>;
}

function colorValue(hex: string): number {
  return Number.parseInt(hex.slice(1), 16);
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function fract(value: number): number {
  return value - Math.floor(value);
}

function drawTriangle(
  graphics: Phaser.GameObjects.Graphics,
  center: AnimationPoint,
  radius: number,
  rotationRad: number,
  color: number,
  alpha: number,
): void {
  const points: AnimationPoint[] = [0, 1, 2].map((index) => {
    const angle = rotationRad + (index * Math.PI * 2) / 3;
    return {
      x: center.x + Math.cos(angle) * radius,
      y: center.y + Math.sin(angle) * radius,
    };
  });
  const [a, b, c] = points;
  if (!a || !b || !c) {
    return;
  }
  graphics.fillStyle(color, clamp01(alpha));
  graphics.fillTriangle(a.x, a.y, b.x, b.y, c.x, c.y);
}

function drawParticleShape(
  graphics: Phaser.GameObjects.Graphics,
  shape: AnimationBurstLayer['shape'],
  center: AnimationPoint,
  size: number,
  rotationRad: number,
  color: number,
  alpha: number,
): void {
  if (shape === 'triangle') {
    drawTriangle(graphics, center, size * 0.62, rotationRad, color, alpha);
    return;
  }
  graphics.fillStyle(color, clamp01(alpha));
  if (shape === 'square') {
    const half = size * 0.45;
    graphics.fillRect(center.x - half, center.y - half, half * 2, half * 2);
  } else {
    graphics.fillCircle(center.x, center.y, size * 0.45);
  }
}

/**
 * 声明式动画播放器：每个实例用一个 Graphics + 单条线性进度 tween 解析绘制所有图层。
 * 时间参数按定义里的基准 durationMs 计算，外部 duration() 只缩放总播放时间，
 * 因此动画快慢变化时轨迹形状保持一致。
 */
export class AnimationPlayer {
  private registry: AnimationRegistry = createAnimationRegistry([]);

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly getContainer: (
      context?: AnimationContext,
    ) => Phaser.GameObjects.Container | null,
    private readonly hooks: AnimationPlayerHooks,
  ) {}

  setDefinitions(definitions: readonly AnimationDefinition[]): void {
    this.registry = createAnimationRegistry(definitions);
  }

  getRegistry(): AnimationRegistry {
    return this.registry;
  }

  /**
   * 未绑定专属动画的攻击统一回退：直线射线匀加速伸展 0.5s →
   * 命中触发结果 → 尾端以同一 v1 沿原路收缩至受击目标，再用时 0.5s。
   */
  async playDefaultAttack(
    context: AnimationContext,
    options: DefaultAttackPlayOptions,
  ): Promise<void> {
    const totalMs = this.hooks.duration(DEFAULT_ATTACK_DURATION_MS);
    const container = this.getContainer(context);
    const resultAt = options.resultAt;
    if (!container || totalMs <= 0) {
      await resultAt?.();
      return;
    }

    const graphics = this.scene.add.graphics();
    container.add(graphics);
    const from = context.source
      ? { x: context.source.x, y: context.source.y }
      : null;
    const areaMode = isDefaultAreaAttack(context);
    const targets = resolveDefaultAttackTargets(context);
    const cellRatios = areaMode ? defaultAreaAttackCellRatios(context) : [];
    const radialCone = context.area?.shape === 'cone';
    const color = colorValue(options.color);
    const state = { t: 0 };
    let resultFired = false;
    let resultPromise: Promise<void> | undefined;

    const fireResult = (): void => {
      if (resultFired) {
        return;
      }
      resultFired = true;
      if (resultAt) {
        resultPromise = Promise.resolve().then(() => resultAt());
      }
    };

    const draw = (rawT: number): void => {
      const t = clamp01(rawT);
      if (t >= DEFAULT_ATTACK_RESULT_AT) {
        fireResult();
      }
      graphics.clear();
      if (areaMode) {
        const size = Math.max(4, context.grid.cellPx - 4);
        for (let index = 0; index < context.cells.length; index += 1) {
          const cell = context.cells[index];
          if (!cell) {
            continue;
          }
          const alpha = defaultAreaAttackCellAlpha(
            t,
            cellRatios[index] ?? 0,
            radialCone,
          );
          if (alpha <= 0) {
            continue;
          }
          graphics.fillStyle(color, alpha);
          graphics.fillRect(
            cell.x - size / 2,
            cell.y - size / 2,
            size,
            size,
          );
        }
        return;
      }
      if (!from || targets.length === 0) {
        return;
      }
      graphics.lineStyle(DEFAULT_ATTACK_RAY_WIDTH_PX, color, 0.95);
      for (const to of targets) {
        const segment = defaultAttackRaySegment(from, to, t);
        if (
          Math.hypot(
            segment.head.x - segment.tail.x,
            segment.head.y - segment.tail.y,
          ) <= 0.01
        ) {
          continue;
        }
        graphics.lineBetween(
          segment.tail.x,
          segment.tail.y,
          segment.head.x,
          segment.head.y,
        );
      }
    };

    draw(0);
    return new Promise<void>((resolve, reject) => {
      const finish = async (): Promise<void> => {
        draw(1);
        graphics.destroy();
        try {
          if (resultPromise) {
            await resultPromise;
          }
          resolve();
        } catch (error) {
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      };
      this.scene.tweens.add({
        targets: state,
        t: 1,
        duration: totalMs,
        ease: 'Linear',
        onUpdate: () => draw(state.t),
        onComplete: () => {
          void finish();
        },
      });
    });
  }

  async play(
    animationId: string,
    context: AnimationContext,
    options: AnimationPlayOptions = {},
  ): Promise<void> {
    const depth = options.depth ?? 0;
    if (depth > MAX_ANIMATION_TRIGGER_DEPTH) {
      return;
    }
    const definition = this.registry.get(animationId);
    if (!definition) {
      await options.resultAt?.();
      return;
    }
    const container = this.getContainer(context);
    const totalMs = this.hooks.duration(definition.durationMs);
    if (!container || totalMs <= 0) {
      await options.resultAt?.();
      return;
    }

    const graphics = this.scene.add.graphics();
    container.add(graphics);
    const state = { t: 0 };
    const firedTriggers = new Set<number>();
    const triggerPromises: Promise<void>[] = [];
    let resultFired = false;
    let resultPromise: Promise<void> | undefined;

    const fireResult = (): void => {
      if (resultFired) {
        return;
      }
      resultFired = true;
      if (options.resultAt) {
        const callback = options.resultAt;
        resultPromise = Promise.resolve().then(() => callback());
      }
    };

    const fireTriggers = (t: number): void => {
      const triggers = definition.triggers ?? [];
      for (let index = 0; index < triggers.length; index += 1) {
        const trigger = triggers[index];
        if (!trigger || firedTriggers.has(index) || t < trigger.at) {
          continue;
        }
        firedTriggers.add(index);
        let childContext = context;
        if (trigger.anchor) {
          const anchorPoint = resolveAnchorPoints(trigger.anchor, context)[0];
          if (anchorPoint) {
            childContext = { ...context, poi: anchorPoint };
          }
        }
        triggerPromises.push(
          this.play(trigger.animation, childContext, { depth: depth + 1 }),
        );
      }
    };

    const applyFrame = (rawT: number): void => {
      const t = clamp01(rawT);
      fireTriggers(t);
      if (t >= definition.resultAt) {
        fireResult();
      }
      this.drawFrame(graphics, definition, context, t);
    };

    applyFrame(0);
    return new Promise<void>((resolve, reject) => {
      const finish = async (): Promise<void> => {
        applyFrame(1);
        graphics.destroy();
        try {
          const pending: Promise<void>[] = [...triggerPromises];
          if (resultPromise) {
            pending.push(resultPromise);
          }
          await Promise.all(pending);
          resolve();
        } catch (error) {
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      };
      this.scene.tweens.add({
        targets: state,
        t: 1,
        duration: totalMs,
        ease: 'Linear',
        onUpdate: () => applyFrame(state.t),
        onComplete: () => {
          void finish();
        },
      });
    });
  }

  private drawFrame(
    graphics: Phaser.GameObjects.Graphics,
    definition: AnimationDefinition,
    context: AnimationContext,
    t: number,
  ): void {
    graphics.clear();
    for (const layer of definition.layers) {
      this.drawLayer(graphics, definition, context, layer, t);
    }
  }

  private layerProgress(layer: AnimationLayer, t: number): number | null {
    if (t < layer.start || t > layer.end) {
      return null;
    }
    return clamp01((t - layer.start) / Math.max(1e-6, layer.end - layer.start));
  }

  private drawLayer(
    graphics: Phaser.GameObjects.Graphics,
    definition: AnimationDefinition,
    context: AnimationContext,
    layer: AnimationLayer,
    t: number,
  ): void {
    if (layer.type === 'projectile') {
      if (t < layer.start) {
        return;
      }
      const progress = clamp01(
        (t - layer.start) / Math.max(1e-6, layer.end - layer.start),
      );
      this.drawProjectile(
        graphics,
        definition,
        context,
        layer,
        t,
        progress,
        t <= layer.end,
      );
      return;
    }
    const progress = this.layerProgress(layer, t);
    if (progress === null) {
      return;
    }
    switch (layer.type) {
      case 'burst':
        this.drawBurst(graphics, definition, context, layer, t);
        break;
      case 'ring':
        this.drawRing(graphics, context, layer, progress);
        break;
      case 'flash':
        this.drawFlash(graphics, context, layer, progress);
        break;
    }
  }

  private drawProjectile(
    graphics: Phaser.GameObjects.Graphics,
    definition: AnimationDefinition,
    context: AnimationContext,
    layer: AnimationProjectileLayer,
    t: number,
    progress: number,
    visible: boolean,
  ): void {
    const from = resolveAnchorPoints(layer.from, context)[0];
    const targets = resolveAnchorPoints(layer.to, context);
    if (!from || targets.length === 0) {
      return;
    }
    const baseColor = colorValue(layer.color);
    const glowColor = colorValue(layer.glowColor ?? layer.color);
    const white = 0xffffff;
    const eased = applyEasing(layer.easing, progress);

    for (const to of targets) {
      const pathLength =
        Math.hypot(to.x - from.x, to.y - from.y) + Math.abs(layer.curvePx) * 1.6;
      const current = quadraticCurvePoint(from, to, layer.curvePx, eased);
      if (!visible) {
        // 弹体结束后只保留尚未消散的残片。
      } else if (layer.trail && progress > 0) {
        const trailAlpha = layer.trail.alpha ?? 0.55;
        const trailColor = colorValue(layer.trail.color ?? layer.glowColor ?? layer.color);
        const trailFrac = Math.min(
          0.9,
          layer.trail.lengthPx / Math.max(24, pathLength),
        );
        const steps = 10;
        for (let step = steps; step >= 1; step -= 1) {
          const behind = clamp01(progress - trailFrac * (step / steps));
          const behindEased = applyEasing(layer.easing, behind);
          const point = quadraticCurvePoint(from, to, layer.curvePx, behindEased);
          const ratio = 1 - step / (steps + 1);
          graphics.fillStyle(trailColor, clamp01(trailAlpha * ratio));
          graphics.fillCircle(
            point.x,
            point.y,
            Math.max(0.5, (layer.trail.widthPx / 2) * ratio),
          );
        }
      }

      if (visible) {
        graphics.fillStyle(glowColor, 0.22);
        graphics.fillCircle(current.x, current.y, layer.radiusPx * 1.9);
        graphics.fillStyle(glowColor, 0.42);
        graphics.fillCircle(current.x, current.y, layer.radiusPx * 1.35);
        graphics.fillStyle(baseColor, 1);
        graphics.fillCircle(current.x, current.y, layer.radiusPx);
        graphics.fillStyle(white, 0.92);
        graphics.fillCircle(current.x, current.y, layer.radiusPx * 0.45);
      }

      if (layer.shards) {
        const shards = layer.shards;
        const layerBaseStart = layer.start * definition.durationMs;
        const layerBaseDuration = (layer.end - layer.start) * definition.durationMs;
        for (let index = 0; index < shards.count; index += 1) {
          const emitProgress =
            0.05 + 0.82 * ((index + 0.5) / shards.count);
          const birthMs = layerBaseStart + layerBaseDuration * emitProgress;
          const ageMs = (t * definition.durationMs) - birthMs;
          if (ageMs < 0 || ageMs > shards.lifeMs) {
            continue;
          }
          const birthPoint = quadraticCurvePoint(
            from,
            to,
            layer.curvePx,
            applyEasing(layer.easing, emitProgress),
          );
          const angle =
            index * 2.399963229728653 + fract(index * 0.61803398875 + 0.17) * 0.8;
          const lifeRatio = ageMs / shards.lifeMs;
          const spread =
            shards.spreadPx * (0.35 + 0.5 * fract(index * 0.754877666 + 0.31)) +
            shards.spreadPx * 0.45 * lifeRatio;
          const center = {
            x: birthPoint.x + Math.cos(angle) * spread,
            y: birthPoint.y + Math.sin(angle) * spread,
          };
          const color = colorValue(shards.colors[index % shards.colors.length] ?? layer.color);
          const alpha = (1 - lifeRatio) * 0.9;
          const size = shards.sizePx * (1 - 0.35 * lifeRatio);
          drawTriangle(
            graphics,
            center,
            Math.max(0.5, size),
            angle + lifeRatio * 2.4,
            color,
            alpha,
          );
        }
      }
    }
  }

  private drawBurst(
    graphics: Phaser.GameObjects.Graphics,
    definition: AnimationDefinition,
    context: AnimationContext,
    layer: AnimationBurstLayer,
    t: number,
  ): void {
    const anchors = resolveAnchorPoints(layer.at, context);
    if (anchors.length === 0) {
      return;
    }
    const elapsedMs = (t - layer.start) * definition.durationMs;
    if (elapsedMs < 0) {
      return;
    }
    const gravity = layer.gravityPx ?? 0;
    for (const anchor of anchors) {
      for (let index = 0; index < layer.count; index += 1) {
        const seed = fract((index + 1) * 0.61803398875 + 0.23);
        const delayMs = seed * layer.lifeMs * 0.12;
        const ageMs = elapsedMs - delayMs;
        if (ageMs < 0 || ageMs > layer.lifeMs) {
          continue;
        }
        const lifeRatio = ageMs / layer.lifeMs;
        const seconds = ageMs / 1000;
        const baseAngle =
          layer.spreadDeg >= 360
            ? (index / layer.count) * Math.PI * 2 + seed * 0.4
            : ((layer.directionDeg ?? 0) * Math.PI) / 180 +
              ((index / Math.max(1, layer.count - 1)) - 0.5) * (layer.spreadDeg * Math.PI) / 180;
        const speed = layer.speedPx * (0.68 + 0.32 * seed);
        const distance = speed * seconds;
        const center = {
          x: anchor.x + Math.cos(baseAngle) * distance,
          y: anchor.y + Math.sin(baseAngle) * distance + 0.5 * gravity * seconds * seconds,
        };
        const color = colorValue(layer.colors[index % layer.colors.length] ?? '#ffffff');
        const alpha = (1 - lifeRatio) * 0.95;
        const size = layer.sizePx * (1 - 0.45 * lifeRatio);
        drawParticleShape(
          graphics,
          layer.shape,
          center,
          size,
          baseAngle + seconds * 6,
          color,
          alpha,
        );
      }
    }
  }

  private drawRing(
    graphics: Phaser.GameObjects.Graphics,
    context: AnimationContext,
    layer: AnimationRingLayer,
    progress: number,
  ): void {
    const anchors = resolveAnchorPoints(layer.at, context);
    if (anchors.length === 0) {
      return;
    }
    const eased = 1 - (1 - progress) ** 2;
    const radius = layer.radiusFromPx + (layer.radiusToPx - layer.radiusFromPx) * eased;
    const alpha = (layer.alpha ?? 1) * (1 - progress * 0.75);
    const color = colorValue(layer.color);
    for (const anchor of anchors) {
      graphics.lineStyle(layer.widthPx, color, clamp01(alpha));
      graphics.strokeCircle(anchor.x, anchor.y, Math.max(0.5, radius));
    }
  }

  private drawFlash(
    graphics: Phaser.GameObjects.Graphics,
    context: AnimationContext,
    layer: AnimationFlashLayer,
    progress: number,
  ): void {
    const anchors = resolveAnchorPoints(layer.at, context);
    if (anchors.length === 0) {
      return;
    }
    const eased = 1 - (1 - progress) ** 2;
    const radius = layer.radiusPx * (0.55 + 0.45 * eased);
    const alpha = (layer.alpha ?? 0.7) * (1 - progress);
    const color = colorValue(layer.color);
    for (const anchor of anchors) {
      graphics.fillStyle(color, clamp01(alpha));
      graphics.fillCircle(anchor.x, anchor.y, Math.max(0.5, radius));
    }
  }
}
