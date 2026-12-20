import type { LogEntry } from '../state/useBattleSession.ts';
import { LogPanel } from './LogPanel.tsx';

export function LogDrawer({
  open,
  entries,
}: {
  open: boolean;
  entries: LogEntry[];
}) {
  return (
    <aside
      className={`log-drawer${open ? ' is-open' : ''}`}
      aria-hidden={!open}
      aria-label="事件编年史"
      data-testid="log-drawer"
      inert={!open || undefined}
    >
      <LogPanel entries={entries} />
    </aside>
  );
}
