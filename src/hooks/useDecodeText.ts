import { useEffect, useMemo, useState } from 'react';

const SCRAMBLE_GLYPHS = '▓▒░█#%&@$ABCDEFGHJKLMNPQRSTUVWXYZ0123456789';

export interface DecodeTextOptions {
  enabled?: boolean;
  reducedMotion?: boolean;
  /** 每次揭示间隔，毫秒。 */
  intervalMs?: number;
}

export interface TypewriterOptions {
  enabled?: boolean;
  reducedMotion?: boolean;
  /** 每秒输入字符数，默认 100。 */
  charsPerSecond?: number;
}

/** 打字机逐字输入效果（默认 100 字符/秒）；仅用于界面表现。 */
export function useTypewriterText(
  text: string,
  options: TypewriterOptions = {},
): { text: string; done: boolean } {
  const { enabled = true, reducedMotion = false, charsPerSecond = 100 } = options;
  const chars = useMemo(() => Array.from(text), [text]);
  const [count, setCount] = useState(() =>
    enabled && !reducedMotion ? 0 : chars.length,
  );

  useEffect(() => {
    if (!enabled || reducedMotion || chars.length === 0) {
      setCount(chars.length);
      return;
    }
    setCount(0);
    let frame = 0;
    const startedAt = performance.now();
    const tick = (now: number): void => {
      const elapsed = Math.max(0, now - startedAt);
      const revealed = Math.min(
        chars.length,
        Math.floor((elapsed / 1000) * charsPerSecond),
      );
      setCount(revealed);
      if (revealed < chars.length) {
        frame = window.requestAnimationFrame(tick);
      }
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [chars.length, charsPerSecond, enabled, reducedMotion, text]);

  const shown = useMemo(() => chars.slice(0, count).join(''), [chars, count]);
  return { text: shown, done: count >= chars.length };
}

/**
 * “乱码解密”文本效果：未揭示字符显示随机乱码，再自左向右逐字稳定。
 * 仅用于界面表现，不涉及引擎随机源。
 */
export function useDecodeText(text: string, options: DecodeTextOptions = {}): string {
  const { enabled = true, reducedMotion = false, intervalMs = 42 } = options;
  const chars = useMemo(() => Array.from(text), [text]);
  const [progress, setProgress] = useState(() =>
    enabled && !reducedMotion ? 0 : chars.length,
  );
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!enabled || reducedMotion || chars.length === 0) {
      setProgress(chars.length);
      setTick(0);
      return;
    }
    setProgress(0);
    setTick(0);
    let frame = 0;
    const totalFrames = Math.max(chars.length + 6, 14);
    const timer = window.setInterval(() => {
      frame += 1;
      const revealed = Math.min(
        chars.length,
        Math.floor((frame / totalFrames) * chars.length),
      );
      setProgress(revealed);
      setTick(frame);
      if (frame >= totalFrames) {
        window.clearInterval(timer);
      }
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [chars.length, enabled, intervalMs, reducedMotion, text]);

  return useMemo(() => {
    if (!enabled || reducedMotion || progress >= chars.length) {
      return text;
    }
    return chars
      .map((char, index) => {
        if (index < progress || char === ' ' || char === '\n') {
          return char;
        }
        const glyphIndex = (index * 7 + tick * 13 + index * tick) % SCRAMBLE_GLYPHS.length;
        return SCRAMBLE_GLYPHS[glyphIndex];
      })
      .join('');
  }, [chars, enabled, progress, reducedMotion, text, tick]);
}
