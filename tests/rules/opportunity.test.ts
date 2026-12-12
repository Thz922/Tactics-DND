import { describe, expect, it } from 'vitest';

import { applyCommand, respondCommand } from '../../engine/core/apply.ts';
import { currentPrompt } from '../../engine/core/opportunity.ts';
import { GOBLIN_ID, HERO_ID, createEncounter } from '../../engine/core/scenario.ts';
import { isCreature, type Command, type GameState } from '../../shared/state.ts';

function upToGoblinTurn(): GameState {
  let state = createEncounter(20261212);
  const commands: Command[] = [
    { kind: 'Move', unitId: HERO_ID, to: { x: 4, y: 4 } },
    { kind: 'EndTurn', unitId: HERO_ID },
  ];

  for (const command of commands) {
    const result = applyCommand(state, command, state.rng);
    expect(result.accepted).toBe(true);
    if (result.accepted) {
      state = result.state;
    }
  }

  return state;
}

function triggerOpportunity() {
  const state = upToGoblinTurn();
  const result = applyCommand(
    state,
    { kind: 'Move', unitId: GOBLIN_ID, to: { x: 6, y: 6 } },
    state.rng,
  );
  expect(result.accepted).toBe(true);
  if (!result.accepted) {
    throw new Error('move rejected');
  }
  return result;
}

describe('opportunity attacks', () => {
  it('pauses movement and asks the reactor before applying the move', () => {
    const result = triggerOpportunity();

    expect(result.state.pending).not.toBeNull();
    expect(result.events).toEqual([]);
    expect(result.pendingPrompt).toEqual({
      id: `opportunity:${GOBLIN_ID}:${HERO_ID}`,
      kind: 'OpportunityAttack',
      seat: 'seat-1',
      reactorId: HERO_ID,
      targetId: GOBLIN_ID,
      options: ['accept', 'decline'],
    });

    const goblin = result.state.units.find((unit) => unit.id === GOBLIN_ID);
    expect(goblin?.position).toEqual({ x: 5, y: 5 });
  });

  it('blocks normal commands while a prompt is pending', () => {
    const result = triggerOpportunity();
    const blocked = applyCommand(
      result.state,
      { kind: 'EndTurn', unitId: GOBLIN_ID },
      result.state.rng,
    );

    expect(blocked.accepted).toBe(false);
    if (!blocked.accepted) {
      expect(blocked.reason).toBe('PENDING_PROMPT');
    }
  });

  it('declining completes the move without spending the reaction', () => {
    const result = triggerOpportunity();
    const prompt = currentPrompt(result.state);
    expect(prompt).not.toBeNull();
    if (!prompt) return;

    const declined = respondCommand(result.state, prompt.id, 'decline', result.state.rng);
    expect(declined.accepted).toBe(true);
    if (!declined.accepted) return;

    expect(declined.events.map((event) => event.kind)).toEqual(['Moved']);
    expect(declined.pendingPrompt).toBeNull();
    expect(declined.state.pending).toBeNull();
    expect(declined.state.units.find((unit) => unit.id === GOBLIN_ID)?.position).toEqual({ x: 6, y: 6 });
    const hero = declined.state.units.find((unit) => unit.id === HERO_ID);
    expect(hero && isCreature(hero) ? hero.economy.reaction : undefined).toBe(true);
  });

  it('accepting attacks the mover, spends the reaction, then completes the move', () => {
    const result = triggerOpportunity();
    const prompt = currentPrompt(result.state);
    expect(prompt).not.toBeNull();
    if (!prompt) return;

    const accepted = respondCommand(result.state, prompt.id, 'accept', result.state.rng);
    expect(accepted.accepted).toBe(true);
    if (!accepted.accepted) return;

    const kinds = accepted.events.map((event) => event.kind);
    expect(kinds).toContain('AttackRolled');
    expect(kinds).toContain('DamageDealt');
    expect(kinds).toContain('Moved');
    const hero = accepted.state.units.find((unit) => unit.id === HERO_ID);
    expect(hero && isCreature(hero) ? hero.economy.reaction : undefined).toBe(false);
    expect(accepted.state.units.find((unit) => unit.id === GOBLIN_ID)?.position).toEqual({ x: 6, y: 6 });
  });

  it('aborts the move if the opportunity attack kills the mover', () => {
    const result = triggerOpportunity();
    const prompt = currentPrompt(result.state);
    expect(prompt).not.toBeNull();
    if (!prompt) return;

    const fragile = {
      ...result.state,
      units: result.state.units.map((unit) =>
        unit.id === GOBLIN_ID && isCreature(unit) ? { ...unit, hp: 1 } : unit,
      ),
    };

    const accepted = respondCommand(fragile, prompt.id, 'accept', fragile.rng);
    expect(accepted.accepted).toBe(true);
    if (!accepted.accepted) return;

    const kinds = accepted.events.map((event) => event.kind);
    expect(kinds).toContain('UnitDied');
    expect(kinds).not.toContain('Moved');
    expect(accepted.state.pending).toBeNull();
    expect(accepted.state.units.find((unit) => unit.id === GOBLIN_ID)?.status).toBe('dead');
    expect(accepted.state.units.find((unit) => unit.id === GOBLIN_ID)?.position).toEqual({ x: 5, y: 5 });
  });

  it('rejects unknown prompts and options', () => {
    const result = triggerOpportunity();
    const prompt = currentPrompt(result.state);
    expect(prompt).not.toBeNull();
    if (!prompt) return;

    const wrongPrompt = respondCommand(result.state, 'nope', 'decline', result.state.rng);
    expect(wrongPrompt.accepted).toBe(false);
    if (!wrongPrompt.accepted) {
      expect(wrongPrompt.reason).toBe('INVALID_PROMPT');
    }

    const wrongOption = respondCommand(result.state, prompt.id, 'maybe', result.state.rng);
    expect(wrongOption.accepted).toBe(false);
    if (!wrongOption.accepted) {
      expect(wrongOption.reason).toBe('INVALID_OPTION');
    }

    const noPrompt = respondCommand(createEncounter(1), prompt.id, 'decline', createEncounter(1).rng);
    expect(noPrompt.accepted).toBe(false);
    if (!noPrompt.accepted) {
      expect(noPrompt.reason).toBe('PROMPT_NONE');
    }
  });
});
