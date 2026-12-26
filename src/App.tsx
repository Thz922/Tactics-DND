import { useEffect, useRef } from 'react';

import { dismissBootSplash } from './app/bootSplash.ts';
import { useAppFlow } from './app/useAppFlow.ts';
import { ScreenTransitionLayer } from './components/ScreenTransitionLayer.tsx';
import { BattleScreen } from './screens/BattleScreen.tsx';
import { MainMenuScreen } from './screens/MainMenuScreen.tsx';
import { ResultScreen } from './screens/ResultScreen.tsx';

export default function App() {
  const flow = useAppFlow();
  const bootDismissStarted = useRef(false);
  const reducedMotionRef = useRef(flow.settings.reducedMotion);
  reducedMotionRef.current = flow.settings.reducedMotion;

  useEffect(() => {
    if (!flow.bootReady || bootDismissStarted.current) {
      return;
    }
    bootDismissStarted.current = true;
    let cancelled = false;
    const finishBoot = async (): Promise<void> => {
      try {
        await document.fonts?.ready;
      } catch {
        // 字体加载不可用时仍继续揭示主界面。
      }
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      });
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      });
      if (cancelled) {
        return;
      }
      await dismissBootSplash({ reducedMotion: reducedMotionRef.current });
    };
    void finishBoot();
    return () => {
      cancelled = true;
    };
  }, [flow.bootReady]);

  const transitionActive = Boolean(flow.battleTransition || flow.resultTransition);
  const screen =
    flow.screen === 'menu' ? (
      <MainMenuScreen flow={flow} />
    ) : flow.screen === 'battle' ? (
      <BattleScreen flow={flow} />
    ) : (
      <ResultScreen flow={flow} />
    );

  return (
    <>
      <div
        className="screen-stage"
        inert={transitionActive || undefined}
        aria-hidden={transitionActive || undefined}
      >
        {screen}
      </div>
      <ScreenTransitionLayer
        battleTransition={flow.battleTransition}
        resultTransition={flow.resultTransition}
        reducedMotion={flow.settings.reducedMotion}
        onAnimationDone={flow.actions.markTransitionAnimationDone}
      />
    </>
  );
}
