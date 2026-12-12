import type { DerivedSheet, GameState } from '../../shared/state.ts';

interface Props {
  snapshot: GameState;
  sheets: DerivedSheet[];
  activeId: string | null;
  selectedId: string | null;
  onSelect: (unitId: string) => void;
}

export function InitiativePanel({ snapshot, sheets, activeId, selectedId, onSelect }: Props) {
  const byId = new Map(sheets.map((sheet) => [sheet.unitId, sheet]));

  return (
    <section className="block">
      <h2>
        先攻 <span className="muted">第 {snapshot.round} 轮</span>
      </h2>
      <ol className="initiative" data-testid="initiative">
        {snapshot.order.map((unitId, index) => {
          const unit = snapshot.units.find((candidate) => candidate.id === unitId);
          if (!unit) {
            return null;
          }
          const maxHp = byId.get(unitId)?.maxHp.final ?? unit.baseMaxHp;
          const classes = [
            'initiative-row',
            unitId === activeId ? 'is-active' : '',
            unitId === selectedId ? 'is-selected' : '',
            unit.status === 'active' ? '' : 'is-dead',
          ]
            .filter(Boolean)
            .join(' ');

          return (
            <li key={unitId}>
              <button type="button" className={classes} onClick={() => onSelect(unitId)}>
                <span className="idx">{index + 1}</span>
                <span className="name">{unit.name}</span>
                <span className="hp">
                  {unit.hp}/{maxHp}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
