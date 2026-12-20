import type { DerivedSheet, GameState, UnitState } from '../../shared/state.ts';

interface Props {
  snapshot: GameState;
  sheets: DerivedSheet[];
  activeId: string | null;
  selectedId: string | null;
  onSelect: (unitId: string) => void;
  /** 预留：视野/战争迷雾系统可返回 false 隐藏尚未进入玩家视野的实体；默认全部可见。 */
  isUnitVisible?: (unit: UnitState) => boolean;
}

function factionClass(faction: string): string {
  if (faction === 'party') {
    return 'faction-party';
  }
  if (faction === 'enemy') {
    return 'faction-enemy';
  }
  let hash = 0;
  for (const char of faction) {
    hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  }
  return `faction-tone-${hash % 4}`;
}

export function InitiativePanel({
  snapshot,
  sheets,
  activeId,
  selectedId,
  onSelect,
  isUnitVisible,
}: Props) {
  const byId = new Map(sheets.map((sheet) => [sheet.unitId, sheet]));
  const visibleEntries = snapshot.order.flatMap((unitId) => {
    const unit = snapshot.units.find((candidate) => candidate.id === unitId);
    if (!unit || (isUnitVisible && !isUnitVisible(unit))) {
      return [];
    }
    return [{ unitId, unit }];
  });

  return (
    <section className="pixel-panel initiative-panel" data-testid="initiative-panel">
      <header className="pixel-panel-head">
        <h2 className="pixel-panel-title">
          先攻进度 <span className="pixel-muted">第 {snapshot.round} 轮</span>
        </h2>
      </header>
      <ol className="pixel-initiative" data-testid="initiative">
        {visibleEntries.map(({ unitId, unit }, index) => {
          const maxHp = byId.get(unitId)?.maxHp.final ?? unit.baseMaxHp;
          const ratio = maxHp > 0 ? Math.max(0, Math.min(1, unit.hp / maxHp)) : 0;
          const classes = [
            'pixel-initiative-row',
            factionClass(unit.faction),
            unitId === activeId ? 'is-active' : '',
            unitId === selectedId ? 'is-selected' : '',
            unit.status === 'active' ? '' : 'is-dead',
          ]
            .filter(Boolean)
            .join(' ');

          return (
            <li key={unitId}>
              <button
                type="button"
                className={classes}
                data-faction={unit.faction}
                onClick={() => onSelect(unitId)}
              >
                <span className="initiative-order">{index + 1}</span>
                <span className="initiative-main">
                  <span className="initiative-name">
                    {unitId === activeId ? '▶ ' : ''}
                    {unit.name}
                  </span>
                  <span className="initiative-hp-track">
                    <span
                      className="initiative-hp-fill"
                      style={{ width: `${ratio * 100}%` }}
                    />
                  </span>
                </span>
                <span className="initiative-hp-text">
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
