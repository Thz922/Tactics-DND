import { useState } from 'react';

import type {
  AbilityKey,
  DerivedEquipment,
  DerivedSheet,
  Modifier,
  UnitState,
} from '../../shared/state.ts';
import { isCreature } from '../../shared/state.ts';
import { PixelButton } from '../components/Pixel.tsx';
import { WeaponCard } from '../components/WeaponCard.tsx';

interface Props {
  unit: UnitState;
  sheet: DerivedSheet | null;
}

const ABILITY_ROWS: Array<{ key: AbilityKey; zh: string; en: string }> = [
  { key: 'str', zh: '力量', en: 'STR' },
  { key: 'dex', zh: '敏捷', en: 'DEX' },
  { key: 'con', zh: '体质', en: 'CON' },
  { key: 'int', zh: '智力', en: 'INT' },
  { key: 'wis', zh: '感知', en: 'WIS' },
  { key: 'cha', zh: '魅力', en: 'CHA' },
];

const SLOT_LABELS: Record<string, string> = {
  armor: '护甲',
  shield: '盾牌',
  mainHand: '主手',
  offHand: '副手',
  ring1: '戒指 1',
  ring2: '戒指 2',
  amulet: '护符',
  other: '其它',
};

const MODIFIER_TARGETS: Record<string, string> = {
  ac: 'AC',
  attack: '攻击',
  damage: '伤害',
  save: '豁免',
  check: '检定',
  speed: '速度',
  maxHp: '最大生命',
  initiative: '先攻',
  spellSaveDc: '法术 DC',
};

const BONUS_TYPES: Record<string, string> = {
  untyped: '无类型',
  armor: '护甲',
  shield: '盾牌',
  natural: '天生',
  deflection: '偏斜',
  circumstance: '环境',
  morale: '士气',
};

function shortId(id: string): string {
  return id.split('.').at(-1) ?? id;
}

function formatSigned(value: number): string {
  return value >= 0 ? `+${value}` : String(value);
}

function modifierSummary(modifier: Modifier): { name: string; detail: string } {
  const target = MODIFIER_TARGETS[modifier.target] ?? modifier.target;
  const scope = modifier.appliesTo ? `（${modifier.appliesTo.toUpperCase()}）` : '';
  let value = formatSigned(modifier.value);
  if (modifier.op === 'set') {
    value = `=${modifier.value}`;
  } else if (modifier.op === 'min') {
    value = `≥${modifier.value}`;
  } else if (modifier.op === 'max') {
    value = `≤${modifier.value}`;
  } else if (modifier.op === 'multiply') {
    value = `×${modifier.value}`;
  }
  return {
    name: `${target}${scope} ${value}`,
    detail: `被动修正 · ${BONUS_TYPES[modifier.bonusType] ?? modifier.bonusType}`,
  };
}

function fallbackEquipment(unit: Extract<UnitState, { tier: 'character' | 'entity' }>): DerivedEquipment[] {
  return unit.equipment.map((item) => ({
    slot: item.slot,
    itemId: item.itemId,
    name: item.name,
    description: null,
    category: null,
    rarity: null,
    hands: item.hands,
    effects: [],
    modifiers: item.modifiers,
  }));
}

/** 汇总各施法池同环位的剩余/上限；0 剩余由渲染层过滤掉。 */
function remainingSpellSlots(
  creature: Extract<UnitState, { tier: 'character' }>,
): Array<{ level: number; remaining: number; max: number }> {
  const byLevel = new Map<number, { remaining: number; max: number }>();
  for (const pool of creature.spellcasting?.slots ?? []) {
    for (const entry of pool.levels) {
      const current = byLevel.get(entry.level) ?? { remaining: 0, max: 0 };
      current.remaining += Math.max(0, entry.max - entry.used);
      current.max += entry.max;
      byLevel.set(entry.level, current);
    }
  }
  return [...byLevel.entries()]
    .map(([level, value]) => ({ level, ...value }))
    .filter((entry) => entry.remaining > 0)
    .sort((a, b) => a.level - b.level)
    .slice(0, 10);
}

export function UnitPanel({ unit, sheet }: Props) {
  const [equipmentMode, setEquipmentMode] = useState<'detailed' | 'brief'>('detailed');
  const maxHp = sheet?.maxHp.final ?? unit.baseMaxHp;
  const walk = sheet?.speed.walk?.final;
  const creature = isCreature(unit) ? unit : null;

  const equipment: DerivedEquipment[] = creature
    ? sheet?.equipment ?? fallbackEquipment(creature)
    : [];
  const weapons = sheet?.weapons ?? [];
  const backpack = sheet?.backpack ?? [];
  const slotCells =
    creature?.tier === 'character' ? remainingSpellSlots(creature) : [];

  return (
    <div className="unit-inspector" data-testid="unit-panel">
      <div className="inspector-heading">
        <div>
          <h3>{unit.name}</h3>
          <p className="pixel-muted small">
            {unit.faction === 'party' ? '队伍' : '敌方'}
          </p>
        </div>
        <span className={`pixel-chip ${unit.status === 'active' ? '' : 'chip-muted'}`}>
          {unit.status}
        </span>
      </div>

      <div className="hp-bar-large">
        <div
          className="hp-bar-large-fill"
          style={{ width: `${Math.max(0, Math.min(100, (unit.hp / maxHp) * 100))}%` }}
        />
        <span>
          HP {unit.hp}/{maxHp}
          {unit.tempHp > 0 ? ` (+${unit.tempHp})` : ''}
        </span>
      </div>

      <dl className="pixel-stats">
        <div>
          <dt>AC</dt>
          <dd>{sheet?.ac.final ?? '—'}</dd>
        </div>
        <div>
          <dt>先攻</dt>
          <dd>{sheet ? formatSigned(sheet.initiative.final) : '—'}</dd>
        </div>
        <div>
          <dt>速度</dt>
          <dd>{walk ?? '—'} 尺</dd>
        </div>
        <div>
          <dt>位置</dt>
          <dd>
            ({unit.position.x},{unit.position.y})
          </dd>
        </div>
        {sheet?.spellSaveDC ? (
          <div>
            <dt>施法 DC</dt>
            <dd>{sheet.spellSaveDC.final}</dd>
          </div>
        ) : null}
      </dl>

      {creature ? (
        <>
          <div className="inspector-block">
            <h4>核心属性</h4>
            <div className="ability-grid" data-testid="ability-grid">
              {ABILITY_ROWS.map((row) => {
                const modifier = sheet?.abilityMods?.[row.key]?.final;
                const save = sheet?.saves?.[row.key]?.final;
                const proficient = creature.saveProficiencies.includes(row.key);
                return (
                  <div
                    key={row.key}
                    className="ability-cell"
                    data-testid={`ability-cell-${row.key}`}
                    title={
                      save !== undefined ? `豁免加值 ${formatSigned(save)}` : undefined
                    }
                  >
                    <span className="ability-cell-name">
                      {row.zh} <small>{row.en}</small>
                    </span>
                    <div className="ability-cell-divider">
                      <span
                        className={`ability-crystal${proficient ? ' is-proficient' : ''}`}
                        data-testid={`ability-crystal-${row.key}`}
                      >
                        <span className="ability-mod">
                          {modifier !== undefined ? formatSigned(modifier) : '—'}
                        </span>
                        <span className="ability-sep">|</span>
                        <span
                          className={`ability-save${proficient ? ' is-proficient' : ' is-muted'}`}
                        >
                          save
                        </span>
                      </span>
                    </div>
                    <strong className="ability-cell-value">{creature.abilities[row.key]}</strong>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="pixel-pips">
            <span className={`pixel-pip${creature.economy.action ? ' on' : ''}`}>动作</span>
            <span className={`pixel-pip${creature.economy.bonusAction ? ' on' : ''}`}>附赠</span>
            <span className={`pixel-pip${creature.economy.reaction ? ' on' : ''}`}>反应</span>
            <span className="pixel-pip">移动 {creature.economy.movementFt}ft</span>
            {creature.economy.spellSlotUsed ? <span className="pixel-pip">已用环位</span> : null}
          </div>

          {equipment.length > 0 ? (
            <div className="inspector-block">
              <div className="inspector-block-head">
                <h4>装备</h4>
                <div className="equipment-mode-toggle">
                  <PixelButton
                    active={equipmentMode === 'detailed'}
                    onClick={() => setEquipmentMode('detailed')}
                    data-testid="equipment-mode-detailed"
                  >
                    详细
                  </PixelButton>
                  <PixelButton
                    active={equipmentMode === 'brief'}
                    onClick={() => setEquipmentMode('brief')}
                    data-testid="equipment-mode-brief"
                  >
                    粗略
                  </PixelButton>
                </div>
              </div>
              <div className="equipment-card-list">
                {equipment.map((item) => {
                  const effectEntries = [
                    ...item.effects.map((effect) => ({
                      key: `effect-${effect.id}`,
                      name: effect.name,
                      detail: effect.description,
                    })),
                    ...item.modifiers.map((modifier) => ({
                      key: `modifier-${modifier.id}`,
                      ...modifierSummary(modifier),
                    })),
                  ];
                  return (
                    <article
                      key={`${item.slot}-${item.itemId}`}
                      className="equipment-card"
                      data-testid={`equipment-card-${item.slot}`}
                    >
                      <header className="equipment-card-head">
                        <strong>{item.name}</strong>
                        <span className="equipment-slot">
                          {SLOT_LABELS[item.slot] ?? item.slot}
                        </span>
                      </header>
                      {effectEntries.length > 0 ? (
                        equipmentMode === 'detailed' ? (
                          <ul className="equipment-effects">
                            {effectEntries.map((entry) => (
                              <li key={entry.key}>
                                <span className="equipment-effect-name">{entry.name}</span>
                                {entry.detail ? (
                                  <span className="equipment-effect-detail">{entry.detail}</span>
                                ) : null}
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <div className="equipment-effect-tags">
                            {effectEntries.map((entry) => (
                              <span key={entry.key} className="pixel-tag">
                                {entry.name}
                              </span>
                            ))}
                          </div>
                        )
                      ) : null}
                    </article>
                  );
                })}
              </div>
            </div>
          ) : null}

          {weapons.length > 0 ? (
            <div className="inspector-block" data-testid="weapons-section">
              <div className="inspector-block-head">
                <h4>武器</h4>
                <div className="equipment-mode-toggle">
                  <PixelButton
                    active={equipmentMode === 'detailed'}
                    onClick={() => setEquipmentMode('detailed')}
                  >
                    详细
                  </PixelButton>
                  <PixelButton
                    active={equipmentMode === 'brief'}
                    onClick={() => setEquipmentMode('brief')}
                  >
                    粗略
                  </PixelButton>
                </div>
              </div>
              <div className="weapon-card-list">
                {weapons.map((weapon) => (
                  <WeaponCard
                    key={weapon.actionId}
                    weapon={weapon}
                    mode={equipmentMode}
                    testId={`weapon-card-${weapon.actionId}`}
                  />
                ))}
              </div>
            </div>
          ) : null}

          {creature.tier === 'character' && creature.spellcasting ? (
            <div className="inspector-block" data-testid="spells-section">
              <h4>法术</h4>
              <p className="pixel-muted small">
                {creature.spellcasting.sources
                  .map((source) => `${shortId(source.classId)} / ${source.ability}`)
                  .join('，')}
              </p>
              {slotCells.length > 0 ? (
                <div className="spell-slot-grid" data-testid="spell-slot-grid">
                  {slotCells.map((slot) => (
                    <div
                      key={slot.level}
                      className="spell-slot-cell"
                      data-testid={`spell-slot-${slot.level}`}
                      title={`${slot.level} 环环位：剩余 ${slot.remaining}/${slot.max}`}
                    >
                      <span>{slot.level}环</span>
                      <strong>{slot.remaining}</strong>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          {backpack.length > 0 ? (
            <div className="inspector-block" data-testid="backpack-section">
              <h4>背包</h4>
              <ul className="backpack-list">
                {backpack.map((entry, index) => (
                  <li
                    key={`${entry.itemId}-${index}`}
                    style={{ paddingLeft: `${8 + entry.depth * 14}px` }}
                    title={entry.description ?? undefined}
                  >
                    <span>{entry.name}</span>
                    <strong>×{entry.quantity}</strong>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {creature.effects.length > 0 ? (
            <div className="inspector-block" data-testid="effects-section">
              <h4>效果</h4>
              <div className="pixel-tags">
                {creature.effects.map((effect) => (
                  <span key={effect.id} className="pixel-tag">
                    {shortId(effect.effectId)}
                  </span>
                ))}
              </div>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
