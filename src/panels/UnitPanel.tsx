import type { DerivedSheet, UnitState } from '../../shared/state.ts';

interface Props {
  unit: UnitState | null;
  sheet: DerivedSheet | null;
}

export function UnitPanel({ unit, sheet }: Props) {
  if (!unit) {
    return (
      <section className="block">
        <h2>单位</h2>
        <p className="muted">没有可用单位</p>
      </section>
    );
  }

  const economy = 'economy' in unit ? unit.economy : null;
  const weapon = 'actions' in unit ? unit.actions.find((action) => action.kind === 'weapon') : undefined;
  const maxHp = sheet?.maxHp.final ?? unit.baseMaxHp;
  const ac = sheet?.ac.final;
  const walk = sheet?.speed.walk?.final;

  return (
    <section className="block" data-testid="unit-panel">
      <h2>
        {unit.name}{' '}
        <span className="muted">{unit.faction === 'party' ? '英雄' : '敌方'}</span>
      </h2>
      <div className="stats">
        <div>
          <span className="label">HP</span>
          <span>
            {unit.hp}/{maxHp}
          </span>
        </div>
        <div>
          <span className="label">AC</span>
          <span>{ac ?? '—'}</span>
        </div>
        <div>
          <span className="label">速度</span>
          <span>{walk ?? '—'} 尺</span>
        </div>
        <div>
          <span className="label">移动力</span>
          <span>{economy?.movementFt ?? '—'} 尺</span>
        </div>
      </div>
      <div className="tokens">
        <span className={economy?.action ? 'pip on' : 'pip'}>动作</span>
        <span className={economy?.bonusAction ? 'pip on' : 'pip'}>附赠</span>
        <span className={economy?.reaction ? 'pip on' : 'pip'}>反应</span>
      </div>
      {weapon?.attack ? (
        <p className="muted small">
          武器：{weapon.name}（{weapon.attack.rangeFt} 尺，{weapon.attack.damageDice.count}d
          {weapon.attack.damageDice.faces}）
        </p>
      ) : null}
    </section>
  );
}
