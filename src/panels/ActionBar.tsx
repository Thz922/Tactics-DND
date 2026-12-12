interface Props {
  canEndTurn: boolean;
  busy: boolean;
  onEndTurn: () => void;
  onResync: () => void;
}

export function ActionBar({ canEndTurn, busy, onEndTurn, onResync }: Props) {
  return (
    <section className="block actions">
      <button
        type="button"
        className="primary"
        data-testid="end-turn"
        disabled={!canEndTurn || busy}
        onClick={onEndTurn}
      >
        结束回合
      </button>
      <button type="button" className="ghost" disabled={busy} onClick={onResync}>
        重新同步
      </button>
    </section>
  );
}
