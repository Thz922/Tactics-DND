import { PixelScrollArea } from '../components/PixelScrollArea.tsx';
import type { LogEntry } from '../state/useBattleSession.ts';

interface Props {
  entries: LogEntry[];
  compact?: boolean;
}

export function LogPanel({ entries, compact = false }: Props) {
  return (
    <section className={`log-panel${compact ? ' is-compact' : ''}`} data-testid="log-panel">
      <h2 className="pixel-panel-title">事件编年史</h2>
      <PixelScrollArea className="log-scroll-area" axis="vertical">
        <ol className="pixel-log" data-testid="log">
          {entries.length === 0 ? <li className="pixel-muted">尚无事件</li> : null}
          {entries.map((entry) => (
            <li key={entry.id} data-kind={entry.kind}>
              <span className="log-mark">›</span>
              {entry.text}
            </li>
          ))}
        </ol>
      </PixelScrollArea>
    </section>
  );
}
