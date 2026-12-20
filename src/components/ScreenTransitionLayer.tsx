import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from 'react';

import type { BattleTransition, ResultTransition } from '../app/useAppFlow.ts';
import { transitionTimings } from '../app/transitionTiming.ts';
import { ExpeditionPrepCard } from './ExpeditionPrepCard.tsx';

const SLIDE_OUT_MS = 460;
const CARD_MOVE_MS = 560;
const ANNOUNCE_HOLD_MS = 620;
/** 过渡尾端的 2 秒空档；其结束时刻才视为卡片过场动画真正完成。 */
const TAIL_GAP_MS = 2000;
const REDUCED_SLIDE_MS = 70;
const REDUCED_MOVE_MS = 160;
const REDUCED_HOLD_MS = 120;

function ScreenCurtain() {
  return (
    <div className="screen-curtain" aria-hidden="true">
      <div className="screen-curtain-half is-left" />
      <div className="screen-curtain-half is-right" />
    </div>
  );
}

/** 过场期间捕获键盘并阻止焦点落到幕布后的页面。 */
function useTransitionInputLock(ref: RefObject<HTMLDivElement | null>): void {
  useEffect(() => {
    ref.current?.focus();
    const block = (event: KeyboardEvent): void => {
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener('keydown', block, true);
    window.addEventListener('keyup', block, true);
    return () => {
      window.removeEventListener('keydown', block, true);
      window.removeEventListener('keyup', block, true);
    };
  }, [ref]);
}

function BattleStartOverlay({
  transition,
  reducedMotion,
  onAnimationDone,
}: {
  transition: BattleTransition;
  reducedMotion: boolean;
  onAnimationDone: (transitionId: number) => void;
}) {
  const [centered, setCentered] = useState(false);
  const [announcing, setAnnouncing] = useState(false);
  const overlayRef = useRef<HTMLDivElement>(null);
  useTransitionInputLock(overlayRef);
  const timings = transitionTimings(reducedMotion);

  useEffect(() => {
    const slideDelay = reducedMotion ? REDUCED_SLIDE_MS : SLIDE_OUT_MS;
    const moveDuration = reducedMotion ? REDUCED_MOVE_MS : CARD_MOVE_MS;
    const hold = reducedMotion ? REDUCED_HOLD_MS : ANNOUNCE_HOLD_MS;
    setCentered(false);
    setAnnouncing(false);
    const centerTimer = window.setTimeout(() => setCentered(true), slideDelay);
    const announceTimer = window.setTimeout(
      () => setAnnouncing(true),
      slideDelay + moveDuration,
    );
    const doneTimer = window.setTimeout(
      () => onAnimationDone(transition.id),
      slideDelay + moveDuration + hold + TAIL_GAP_MS,
    );
    return () => {
      window.clearTimeout(centerTimer);
      window.clearTimeout(announceTimer);
      window.clearTimeout(doneTimer);
    };
  }, [onAnimationDone, reducedMotion, transition.id]);

  const viewportWidth = typeof window === 'undefined' ? 1360 : window.innerWidth;
  const viewportHeight = typeof window === 'undefined' ? 860 : window.innerHeight;
  const targetWidth = Math.min(560, Math.max(360, viewportWidth - 48));
  const baseStyle: CSSProperties = transition.origin
    ? {
        left: transition.origin.left,
        top: transition.origin.top,
        width: transition.origin.width,
      }
    : {
        left: viewportWidth / 2,
        top: viewportHeight / 2,
        width: targetWidth,
        transform: 'translate(-50%, -50%)',
      };
  const cardStyle: CSSProperties = centered
    ? {
        left: viewportWidth / 2,
        top: viewportHeight / 2,
        width: targetWidth,
        transform: 'translate(-50%, -50%)',
      }
    : baseStyle;
  const rootStyle = {
    '--card-fade-ms': `${timings.cardFade}ms`,
    '--curtain-open-ms': `${timings.curtainOpen}ms`,
  } as CSSProperties;

  return (
    <div
      ref={overlayRef}
      className={`battle-start-overlay screen-transition-overlay${
        centered ? ' is-centered' : ''
      }${announcing ? ' is-announcing' : ''}${
        reducedMotion ? ' is-reduced-motion' : ''
      }`}
      style={rootStyle}
      data-stage={transition.stage}
      data-testid="battle-start-transition"
      tabIndex={-1}
      role="status"
      aria-live="polite"
    >
      <div className="battle-start-scrim" aria-hidden="true" />
      <ScreenCurtain />
      <div className="battle-transition-card" style={cardStyle} inert aria-hidden="true">
        <ExpeditionPrepCard
          mode="announce"
          campaign={transition.campaign}
          seed={transition.seed}
          reducedMotion={reducedMotion}
          waiting={!transition.connectionReady || transition.stage === 'awaiting-map'}
        />
      </div>
    </div>
  );
}

function BattleEndOverlay({
  transition,
  reducedMotion,
}: {
  transition: ResultTransition;
  reducedMotion: boolean;
}) {
  const overlayRef = useRef<HTMLDivElement>(null);
  useTransitionInputLock(overlayRef);
  const timings = transitionTimings(reducedMotion);
  const rootStyle = {
    '--curtain-close-ms': `${timings.curtainClose}ms`,
    '--curtain-fade-ms': `${timings.curtainFadeOut}ms`,
  } as CSSProperties;
  return (
    <div
      ref={overlayRef}
      className={`battle-end-overlay screen-transition-overlay${
        reducedMotion ? ' is-reduced-motion' : ''
      }`}
      style={rootStyle}
      data-stage={transition.stage}
      data-testid="battle-end-transition"
      tabIndex={-1}
      role="presentation"
    >
      <ScreenCurtain />
    </div>
  );
}

/** App 级屏幕过场层：开始战役分幕揭示、战斗结束合幕结算。 */
export function ScreenTransitionLayer({
  battleTransition,
  resultTransition,
  reducedMotion,
  onAnimationDone,
}: {
  battleTransition: BattleTransition | null;
  resultTransition: ResultTransition | null;
  reducedMotion: boolean;
  onAnimationDone: (transitionId: number) => void;
}) {
  if (battleTransition) {
    return (
      <BattleStartOverlay
        transition={battleTransition}
        reducedMotion={reducedMotion}
        onAnimationDone={onAnimationDone}
      />
    );
  }
  if (resultTransition) {
    return <BattleEndOverlay transition={resultTransition} reducedMotion={reducedMotion} />;
  }
  return null;
}
