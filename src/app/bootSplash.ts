/** 启动 Loading 遮罩的最短可见时间（从窗口打开/performance.now 起算）。 */
export const BOOT_SPLASH_MIN_VISIBLE_MS = 400;
/** 正常淡出时长。 */
export const BOOT_SPLASH_FADE_MS = 220;
/** 减少动态效果时的淡出时长。 */
export const BOOT_SPLASH_REDUCED_FADE_MS = 60;

let dismissal: Promise<void> | null = null;

export function bootSplashRemainingMs(
  elapsedMs: number,
  minVisibleMs: number = BOOT_SPLASH_MIN_VISIBLE_MS,
): number {
  return Math.max(0, minVisibleMs - Math.max(0, elapsedMs));
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

/**
 * 主界面资源就绪后淡出并移除内联启动遮罩；幂等、可在无遮罩的测试环境安全调用。
 * 最短可见时长从 performance.now() 起算，bundle 加载较慢时不会额外拖延。
 */
export function dismissBootSplash(
  options: { reducedMotion?: boolean } = {},
): Promise<void> {
  const splash = document.getElementById('boot-splash');
  if (!splash) {
    return Promise.resolve();
  }
  if (dismissal) {
    return dismissal;
  }
  const fadeMs = options.reducedMotion
    ? BOOT_SPLASH_REDUCED_FADE_MS
    : BOOT_SPLASH_FADE_MS;
  dismissal = (async () => {
    const elapsed =
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : BOOT_SPLASH_MIN_VISIBLE_MS;
    const remaining = bootSplashRemainingMs(elapsed);
    if (remaining > 0) {
      await wait(remaining);
    }
    if (!splash.isConnected) {
      return;
    }
    splash.style.transitionDuration = `${fadeMs}ms`;
    splash.classList.add('is-leaving');
    await new Promise<void>((resolve) => {
      let finished = false;
      let timer = 0;
      const finish = (): void => {
        if (finished) {
          return;
        }
        finished = true;
        splash.removeEventListener('transitionend', onTransitionEnd);
        window.clearTimeout(timer);
        resolve();
      };
      const onTransitionEnd = (event: TransitionEvent): void => {
        if (event.target === splash) {
          finish();
        }
      };
      splash.addEventListener('transitionend', onTransitionEnd);
      timer = window.setTimeout(finish, fadeMs + 80);
    });
    splash.remove();
  })().finally(() => {
    dismissal = null;
  });
  return dismissal;
}
