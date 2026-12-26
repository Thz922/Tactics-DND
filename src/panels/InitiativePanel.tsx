import type { FogView } from '../../shared/fog.ts';
import type { DerivedSheet, GameState, UnitState } from '../../shared/state.ts';

interface Props {
  snapshot: GameState;
  sheets: DerivedSheet[];
  activeId: string | null;
  selectedId: string | null;
  onSelect: (unitId: string) => void;
  /** 引擎迷雾投影；用于过滤未揭示敌人与最后目击信息。 */
  fog?: FogView | null;
  /** 规则“全部显示先攻状态”：列出完整 order，但敌人 HP 仍隐藏。 */
  showAllInitiative?: boolean;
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
  fog,
  showAllInitiative = false,
}: Props) {
  const byId = new Map(sheets.map((sheet) => [sheet.unitId, sheet]));
  const known = new Set(fog ? fog.knownInitiative : snapshot.order);
  const visibleEntries = snapshot.order.flatMap((unitId) => {
    const unit = snapshot.units.find((candidate) => candidate.id === unitId);
    if (!unit) {
      return [];
    }
    if (!showAllInitiative && !known.has(unitId)) {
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
          const fogEntry = fog?.units.find((entry) => entry.unitId === unitId) ?? null;
          const isParty = unit.faction === 'party';
          const remembered =
            !isParty &&
            (fogEntry === null || fogEntry.knowledge === 'remembered');
          const knownUnit: UnitState = unit;
          const status = fogEntry?.profile.status ?? knownUnit.status;
          const name =
            fogEntry && fogEntry.knowledge === 'remembered'
              ? fogEntry.profile.name
              : knownUnit.name;
          const maxHp = byId.get(unitId)?.maxHp.final ?? knownUnit.baseMaxHp;
          const ratio =
            isParty && maxHp > 0
              ? Math.max(0, Math.min(1, knownUnit.hp / maxHp))
              : 0;
          const classes = [
            'pixel-initiative-row',
            factionClass(knownUnit.faction),
            unitId === activeId ? 'is-active' : '',
            unitId === selectedId ? 'is-selected' : '',
            status === 'active' ? '' : 'is-dead',
            remembered ? 'is-remembered' : '',
          ]
            .filter(Boolean)
            .join(' ');

          return (
            <li key={unitId}>
              <button
                type="button"
                className={classes}
                data-faction={knownUnit.faction}
                data-knowledge={remembered ? 'remembered' : 'visible'}
                onClick={() => onSelect(unitId)}
              >
                <span className="initiative-order">{index + 1}</span>
                <span className="initiative-main">
                  <span className="initiative-name">
                    {unitId === activeId ? '▶ ' : ''}
                    {name}
                    {isParty ? '' : '（敌方）'}
                  </span>
                  {isParty ? (
                    <span className="initiative-hp-track">
                      <span
                        className="initiative-hp-fill"
                        style={{ width: `${ratio * 100}%` }}
                      />
                    </span>
                  ) : null}
                </span>
                <span className="initiative-hp-text" data-testid={`initiative-hp-${unitId}`}>
                  {isParty ? `${knownUnit.hp}/${maxHp}` : '?'}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
