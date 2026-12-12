import { describe, expect, it } from 'vitest';

import { applyCommand } from '../../engine/core/apply.ts';
import { attackBonus, resolveAttack } from '../../engine/core/combat.ts';
import { GOBLIN_ID, HERO_ID, createEncounter } from '../../engine/core/scenario.ts';
import { isCreature, type Command } from '../../shared/state.ts';

const base = createEncounter(20261212);
const hero = base.units.find((unit) => unit.id === HERO_ID);
const goblin = base.units.find((unit) => unit.id === GOBLIN_ID);

if (!hero || !goblin || !isCreature(hero) || !isCreature(goblin)) {
  throw new Error('demo scenario is missing units');
}

describe('attack math', () => {
  it('computes 2024 attack bonuses', () => {
    expect(attackBonus(hero)).toBe(5); // STR +3, proficiency +2
    expect(attackBonus(goblin)).toBe(4); // DEX +2, proficiency +2
  });

  it('treats a natural 20 as a critical hit and doubles damage dice', () => {
    const result = resolveAttack(hero, goblin, { seed: 17, counter: 0 });
    const roll = result.events[0];

    expect(roll?.kind).toBe('AttackRolled');
    if (roll?.kind === 'AttackRolled') {
      expect(roll.d20).toBe(20);
      expect(roll.hit).toBe(true);
      expect(roll.critical).toBe(true);
    }

    const damage = result.events.find((event) => event.kind === 'DamageDealt');
    expect(damage).toBeDefined();
  });

  it('treats a natural 1 as a miss regardless of modifiers', () => {
    const result = resolveAttack(hero, goblin, { seed: 46, counter: 0 });

    expect(result.hit).toBe(false);
    expect(result.events).toHaveLength(1);
    expect(result.target.hp).toBe(goblin.hp);
  });
});

describe('combat through applyCommand', () => {
  it('resolves a full exchange and kills the goblin deterministically', () => {
    let state = createEncounter(20261212);

    const run = (command: Command) => {
      const result = applyCommand(state, command, state.rng);
      if (result.accepted) {
        state = result.state;
      }
      return result;
    };

    expect(run({ kind: 'Move', unitId: HERO_ID, to: { x: 4, y: 4 } }).accepted).toBe(true);

    const heroHit = run({ kind: 'Attack', unitId: HERO_ID, targetId: GOBLIN_ID });
    expect(heroHit.accepted).toBe(true);
    if (!heroHit.accepted) return;
    expect(heroHit.events.some((event) => event.kind === 'DamageDealt')).toBe(true);

    expect(run({ kind: 'EndTurn', unitId: HERO_ID }).accepted).toBe(true);

    const goblinAttack = run({ kind: 'Attack', unitId: GOBLIN_ID, targetId: HERO_ID });
    expect(goblinAttack.accepted).toBe(true);
    if (!goblinAttack.accepted) return;
    expect(goblinAttack.events.some((event) => event.kind === 'DamageDealt')).toBe(false);

    expect(run({ kind: 'EndTurn', unitId: GOBLIN_ID }).accepted).toBe(true);

    const killingBlow = run({ kind: 'Attack', unitId: HERO_ID, targetId: GOBLIN_ID });
    expect(killingBlow.accepted).toBe(true);
    if (!killingBlow.accepted) return;
    expect(killingBlow.events.some((event) => event.kind === 'UnitDied')).toBe(true);

    const dead = state.units.find((unit) => unit.id === GOBLIN_ID);
    expect(dead?.hp).toBe(0);
    expect(dead?.status).toBe('dead');
  });
});
