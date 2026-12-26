import type { ReactNode } from 'react';

import type { SpellOption } from '../../shared/state.ts';
import {
  castingTimeLabel,
  spellConstraintLabel,
  spellDurationLabel,
  spellSchoolLabel,
  spellTargetLabel,
} from '../content/combatText.ts';

interface Props {
  spell: SpellOption;
  /** 卡片标题；缺省为法术名。 */
  title?: string;
  /** 详情确认面板使用 h4 作为标题（保留原有标题层级/选择器）。 */
  heading?: 'strong' | 'h4';
  right?: ReactNode;
  subtitle?: string | null;
  showDescription?: boolean;
}

/** 法术卡片：与武器卡片一致的头图 + 目标/约束/持续三列信息布局。 */
export function SpellCard({
  spell,
  title,
  heading = 'strong',
  right,
  subtitle,
  showDescription = false,
}: Props) {
  const Heading = heading;
  const subtitleText =
    subtitle === undefined
      ? `${spellSchoolLabel(spell.school)} · 施法时间 ${castingTimeLabel(spell)}`
      : subtitle;
  return (
    <article className="spell-card">
      <header className="spell-card-head">
        <Heading>{title ?? spell.name}</Heading>
        {right ?? null}
      </header>
      {subtitleText ? <p className="spell-card-sub">{subtitleText}</p> : null}
      {showDescription && spell.description ? (
        <p className="spell-card-desc">{spell.description}</p>
      ) : null}
      <dl className="spell-card-stats">
        <div>
          <dt>目标</dt>
          <dd>{spellTargetLabel(spell)}</dd>
        </div>
        <div>
          <dt>约束</dt>
          <dd>{spellConstraintLabel(spell)}</dd>
        </div>
        <div>
          <dt>持续</dt>
          <dd>{spellDurationLabel(spell)}</dd>
        </div>
      </dl>
    </article>
  );
}
