import type { LogEntry } from '../state/useSession.ts';

interface Props {
  entries: LogEntry[];
}

export function LogPanel({ entries }: Props) {
  return (
    <section className="block log-block">
      <h2>战斗记录</h2>
      <ol className="log" data-testid="log">
        {entries.length === 0 ? <li className="muted">尚无事件</li> : null}
        {entries.map((entry) => (
          <li key={entry.id}>{entry.text}</li>
        ))}
      </ol>
    </section>
  );
}
