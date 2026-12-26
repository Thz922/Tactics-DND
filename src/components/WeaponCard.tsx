import type { DerivedWeapon } from '../../shared/state.ts';
import {
  formatDamage,
  formatRange,
  formatSigned,
  weaponKindLabel,
  weaponPropertyLabel,
} from '../content/combatText.ts';

interface Props {
  weapon: DerivedWeapon;
  mode?: 'detailed' | 'brief';
  testId?: string;
}

/** 武器卡片：右栏“武器”分区与“选择武器”面板共用。 */
export function WeaponCard({ weapon, mode = 'detailed', testId }: Props) {
  const hasEffects = weapon.effects.length > 0;
  return (
    <article className="weapon-card" data-testid={testId}>
      <header className="weapon-card-head">
        <strong>{weapon.name}</strong>
        <span className="weapon-attack-bonus" title="攻击加值">
          攻击 {formatSigned(weapon.attackBonus.final)}
        </span>
      </header>
      <dl className="weapon-stats">
        <div>
          <dt>伤害</dt>
          <dd>{formatDamage(weapon)}</dd>
        </div>
        <div>
          <dt>范围</dt>
          <dd>
            {formatRange(weapon)} · {weaponKindLabel(weapon.kind, weapon.method)}
          </dd>
        </div>
      </dl>
      {weapon.properties.length > 0 || weapon.mastery ? (
        <div className="weapon-traits">
          {weapon.properties.map((property) => (
            <span key={property} className="pixel-tag">
              {weaponPropertyLabel(property)}
            </span>
          ))}
          {weapon.mastery ? (
            <span className="pixel-tag weapon-mastery">精通：{weapon.mastery}</span>
          ) : null}
        </div>
      ) : null}
      {hasEffects ? (
        mode === 'detailed' ? (
          <ul className="equipment-effects weapon-effects">
            {weapon.effects.map((effect) => (
              <li key={effect.id}>
                <span className="equipment-effect-name">{effect.name}</span>
                {effect.description ? (
                  <span className="equipment-effect-detail">{effect.description}</span>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <div className="equipment-effect-tags weapon-effects">
            {weapon.effects.map((effect) => (
              <span key={effect.id} className="pixel-tag">
                {effect.name}
              </span>
            ))}
          </div>
        )
      ) : null}
    </article>
  );
}
