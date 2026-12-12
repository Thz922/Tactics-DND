import { describe, expect, it } from 'vitest';

import { applyCommand } from '../../engine/core/apply.ts';
import { activeUnit } from '../../engine/core/turn.ts';
import { GOBLIN_ID, HERO_ID, createEncounter } from '../../engine/core/scenario.ts';
import { isCreature } from '../../shared/state.ts';

describe('turn engine', () => {
  it('starts with the initiative winner and full action economy', () => {
    const state = createEncounter(20261212);

    expect(state.order).toEqual([HERO_ID, GOBLIN_ID]);
    const active = activeUnit(state);
    expect(active?.id).toBe(HERO_ID);
    expect(active?.economy).toEqual({
      action: true,
      bonusAction: true,
      reaction: true,
      movementFt: 30,
    });
  });

  it('spends movement and resets the next unit on turn change', () => {
    const state = createEncounter(20261212);
    const moved = applyCommand(state, { kind: 'Move', unitId: HERO_ID, to: { x: 4, y: 4 } }, state.rng);
    expect(moved.accepted).toBe(true);
    if (!moved.accepted) return;

    const hero = moved.state.units.find((unit) => unit.id === HERO_ID);
    expect(hero && isCreature(hero) ? hero.economy.movementFt : undefined).toBe(20);

    const ended = applyCommand(moved.state, { kind: 'EndTurn', unitId: HERO_ID }, moved.state.rng);
    expect(ended.accepted).toBe(true);
    if (!ended.accepted) return;

    expect(ended.state.order[ended.state.activeIndex]).toBe(GOBLIN_ID);
    const goblin = ended.state.units.find((unit) => unit.id === GOBLIN_ID);
    expect(goblin && isCreature(goblin) ? goblin.economy.movementFt : undefined).toBe(30);
  });

  it('advances the round after every living unit has acted', () => {
    const state = createEncounter(20261212);
    const first = applyCommand(state, { kind: 'EndTurn', unitId: HERO_ID }, state.rng);
    expect(first.accepted).toBe(true);
    if (!first.accepted) return;

    const second = applyCommand(first.state, { kind: 'EndTurn', unitId: GOBLIN_ID }, first.state.rng);
    expect(second.accepted).toBe(true);
    if (!second.accepted) return;

    expect(second.state.round).toBe(2);
    expect(second.events.map((event) => event.kind)).toEqual([
      'TurnEnded',
      'RoundStarted',
      'TurnStarted',
    ]);
  });

  it('skips dead units and starts a new round when only one unit remains', () => {
    const state = createEncounter(20261212);
    const withDeadGoblin = {
      ...state,
      units: state.units.map((unit) =>
        unit.id === GOBLIN_ID && isCreature(unit)
          ? { ...unit, hp: 0, status: 'dead' as const }
          : unit,
      ),
    };

    const result = applyCommand(
      withDeadGoblin,
      { kind: 'EndTurn', unitId: HERO_ID },
      withDeadGoblin.rng,
    );

    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    expect(result.state.round).toBe(2);
    expect(result.events.map((event) => event.kind)).toContain('RoundStarted');
    expect(result.state.order[result.state.activeIndex]).toBe(HERO_ID);
  });

  it('rejects commands from a unit that is not active', () => {
    const state = createEncounter(20261212);
    const result = applyCommand(state, { kind: 'EndTurn', unitId: GOBLIN_ID }, state.rng);

    expect(result.accepted).toBe(false);
    if (!result.accepted) {
      expect(result.reason).toBe('NOT_ACTIVE');
    }
  });
});
