import { useAppFlow } from './app/useAppFlow.ts';
import { ScreenTransitionLayer } from './components/ScreenTransitionLayer.tsx';
import { BattleScreen } from './screens/BattleScreen.tsx';
import { MainMenuScreen } from './screens/MainMenuScreen.tsx';
import { ResultScreen } from './screens/ResultScreen.tsx';

export default function App() {
  const flow = useAppFlow();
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
