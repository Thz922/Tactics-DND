import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type HTMLAttributes,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';

export type PixelScrollAxis = 'vertical' | 'horizontal' | 'both';
export type PixelScrollTag = 'div' | 'aside' | 'section';

export interface PixelScrollAreaProps
  extends Omit<HTMLAttributes<HTMLElement>, 'children'> {
  as?: PixelScrollTag;
  axis?: PixelScrollAxis;
  viewportClassName?: string;
  contentClassName?: string;
  children: ReactNode;
  'data-testid'?: string;
}

interface ThumbMetrics {
  visible: boolean;
  size: number;
  offset: number;
}

interface ScrollMetrics {
  vertical: ThumbMetrics;
  horizontal: ThumbMetrics;
}

interface DragState {
  axis: 'vertical' | 'horizontal';
  startClient: number;
  startScroll: number;
  scrollRange: number;
  thumbRange: number;
}

const EMPTY_THUMB: ThumbMetrics = { visible: false, size: 0, offset: 0 };
const EMPTY_METRICS: ScrollMetrics = {
  vertical: EMPTY_THUMB,
  horizontal: EMPTY_THUMB,
};
const MIN_THUMB_PX = 24;

function thumbMetrics(
  clientSize: number,
  scrollOffset: number,
  scrollSize: number,
  minThumbPx: number,
): ThumbMetrics {
  const scrollRange = scrollSize - clientSize;
  if (clientSize <= 0 || scrollRange <= 1) {
    return EMPTY_THUMB;
  }
  const size = Math.min(
    clientSize,
    Math.max(minThumbPx, (clientSize / scrollSize) * clientSize),
  );
  const offset =
    ((Math.min(Math.max(scrollOffset, 0), scrollRange) || 0) /
      scrollRange) *
    (clientSize - size);
  return { visible: true, size, offset };
}

function sameMetrics(a: ScrollMetrics, b: ScrollMetrics): boolean {
  return (
    a.vertical.visible === b.vertical.visible &&
    a.vertical.size === b.vertical.size &&
    a.vertical.offset === b.vertical.offset &&
    a.horizontal.visible === b.horizontal.visible &&
    a.horizontal.size === b.horizontal.size &&
    a.horizontal.offset === b.horizontal.offset
  );
}

/**
 * 禁用原生滚动条的滚动区域：唯一的滚动视口 + 悬浮于框架之上的矩形滚动条。
 * overlay track/thumb 绝对定位、不参与布局，因此内容宽度不随滚动条出现而变化。
 */
export function PixelScrollArea({
  as = 'div',
  axis = 'vertical',
  className = '',
  viewportClassName = '',
  contentClassName = '',
  children,
  ...rest
}: PixelScrollAreaProps) {
  const Tag = as;
  const viewportRef = useRef<HTMLDivElement>(null);
  const [metrics, setMetrics] = useState<ScrollMetrics>(EMPTY_METRICS);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  const update = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport) {
      return;
    }
    const next: ScrollMetrics = {
      vertical:
        axis === 'horizontal'
          ? EMPTY_THUMB
          : thumbMetrics(
              viewport.clientHeight,
              viewport.scrollTop,
              viewport.scrollHeight,
              MIN_THUMB_PX,
            ),
      horizontal:
        axis === 'vertical'
          ? EMPTY_THUMB
          : thumbMetrics(
              viewport.clientWidth,
              viewport.scrollLeft,
              viewport.scrollWidth,
              MIN_THUMB_PX,
            ),
    };
    setMetrics((previous) => (sameMetrics(previous, next) ? previous : next));
  }, [axis]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) {
      return;
    }
    let raf = 0;
    const schedule = (): void => {
      if (raf) {
        return;
      }
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        update();
      });
    };
    viewport.addEventListener('scroll', schedule, { passive: true });
    const observer = new ResizeObserver(schedule);
    observer.observe(viewport);
    const content = viewport.firstElementChild;
    if (content) {
      observer.observe(content);
    }
    window.addEventListener('resize', schedule);
    update();
    return () => {
      if (raf) {
        window.cancelAnimationFrame(raf);
      }
      viewport.removeEventListener('scroll', schedule);
      observer.disconnect();
      window.removeEventListener('resize', schedule);
    };
  }, [update]);

  useEffect(
    () => () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    },
    [],
  );

  const beginThumbDrag = (
    dragAxis: 'vertical' | 'horizontal',
    event: ReactPointerEvent<HTMLDivElement>,
  ): void => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const viewport = viewportRef.current;
    const current = dragAxis === 'vertical' ? metrics.vertical : metrics.horizontal;
    if (!viewport || !current.visible) {
      return;
    }
    dragCleanupRef.current?.();
    const scrollRange =
      dragAxis === 'vertical'
        ? viewport.scrollHeight - viewport.clientHeight
        : viewport.scrollWidth - viewport.clientWidth;
    const thumbRange =
      dragAxis === 'vertical'
        ? viewport.clientHeight - current.size
        : viewport.clientWidth - current.size;
    const drag: DragState = {
      axis: dragAxis,
      startClient: dragAxis === 'vertical' ? event.clientY : event.clientX,
      startScroll: dragAxis === 'vertical' ? viewport.scrollTop : viewport.scrollLeft,
      scrollRange,
      thumbRange,
    };

    const onMove = (moveEvent: PointerEvent): void => {
      moveEvent.preventDefault();
      const viewportEl = viewportRef.current;
      if (!viewportEl) {
        return;
      }
      const client =
        drag.axis === 'vertical' ? moveEvent.clientY : moveEvent.clientX;
      const delta = client - drag.startClient;
      const scrollDelta =
        drag.thumbRange > 0 ? (delta / drag.thumbRange) * drag.scrollRange : 0;
      if (drag.axis === 'vertical') {
        viewportEl.scrollTop = drag.startScroll + scrollDelta;
      } else {
        viewportEl.scrollLeft = drag.startScroll + scrollDelta;
      }
    };

    const cleanup = (): void => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', cleanup);
      window.removeEventListener('pointercancel', cleanup);
      dragCleanupRef.current = null;
    };
    dragCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', cleanup);
    window.addEventListener('pointercancel', cleanup);
  };

  const handleTrackPointerDown = (
    trackAxis: 'vertical' | 'horizontal',
    event: ReactPointerEvent<HTMLDivElement>,
  ): void => {
    if (event.button !== 0 || event.target !== event.currentTarget) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const viewport = viewportRef.current;
    const current =
      trackAxis === 'vertical' ? metrics.vertical : metrics.horizontal;
    if (!viewport || !current.visible) {
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const trackSize =
      trackAxis === 'vertical' ? event.currentTarget.clientHeight : event.currentTarget.clientWidth;
    const pointerOffset =
      trackAxis === 'vertical'
        ? event.clientY - rect.top
        : event.clientX - rect.left;
    const maxThumbOffset = trackSize - current.size;
    if (maxThumbOffset <= 0) {
      return;
    }
    const thumbStart = Math.min(
      maxThumbOffset,
      Math.max(0, pointerOffset - current.size / 2),
    );
    const ratio = thumbStart / maxThumbOffset;
    if (trackAxis === 'vertical') {
      viewport.scrollTop =
        ratio * (viewport.scrollHeight - viewport.clientHeight);
    } else {
      viewport.scrollLeft =
        ratio * (viewport.scrollWidth - viewport.clientWidth);
    }
  };

  return (
    <Tag className={`pixel-scroll-area ${className}`.trim()} {...rest}>
      <div className="pixel-scroll-frame">
        <div
          ref={viewportRef}
          className={`pixel-scroll-viewport ${viewportClassName}`.trim()}
          data-axis={axis}
        >
          <div className={`pixel-scroll-content ${contentClassName}`.trim()}>
            {children}
          </div>
        </div>
        {metrics.vertical.visible ? (
          <div
            className="pixel-scroll-track pixel-scroll-track-vertical"
            aria-hidden="true"
            onPointerDown={(event) => handleTrackPointerDown('vertical', event)}
          >
            <div
              className="pixel-scroll-thumb pixel-scroll-thumb-vertical"
              style={{
                height: `${metrics.vertical.size}px`,
                transform: `translateY(${metrics.vertical.offset}px)`,
              }}
              onPointerDown={(event) => beginThumbDrag('vertical', event)}
            />
          </div>
        ) : null}
        {metrics.horizontal.visible ? (
          <div
            className="pixel-scroll-track pixel-scroll-track-horizontal"
            aria-hidden="true"
            onPointerDown={(event) => handleTrackPointerDown('horizontal', event)}
          >
            <div
              className="pixel-scroll-thumb pixel-scroll-thumb-horizontal"
              style={{
                width: `${metrics.horizontal.size}px`,
                transform: `translateX(${metrics.horizontal.offset}px)`,
              }}
              onPointerDown={(event) => beginThumbDrag('horizontal', event)}
            />
          </div>
        ) : null}
      </div>
    </Tag>
  );
}
