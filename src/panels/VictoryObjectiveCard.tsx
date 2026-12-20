import type { VictoryObjective } from '../../shared/catalog.ts';
import { describeVictoryObjective } from '../content/objectives.ts';
import { PixelPanel } from '../components/Pixel.tsx';

export function VictoryObjectiveCard({
  objective,
}: {
  objective: VictoryObjective | null;
}) {
  return (
    <PixelPanel title="胜利目标" className="objective-panel">
      <p className="objective-text" data-testid="victory-objective">
        <span className="objective-mark" aria-hidden="true">
          ◆
        </span>
        {describeVictoryObjective(objective)}
      </p>
    </PixelPanel>
  );
}
