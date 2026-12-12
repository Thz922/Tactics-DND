import { describe, expect, it } from 'vitest';

import { applyCommand } from '../../engine/core/apply.ts';
import { legalActions } from '../../engine/core/legal.ts';
import { GOBLIN_ID, HERO_ID, createEncounter } from '../../engine/core/scenario.ts';
import type { Command, GameState } from '../../shared/state.ts';

function run(state: GameState, command: Command): GameState {
  const result = applyCommand(state, command, state.rng);
  expect(result.accepted).toBe(true);
  return result.accepted ? result.state : state;
}

describe('legal action projection', () => {
  it('starts with movement cells but no attack target at 15 ft', () => {
    const legal = legalActions(createEncounter(20261212));

    expect(legal.actorId).toBe(HERO_ID);
    expect(legal.canEndTurn).toBe(true);
    expect(legal.moveCells.length).toBeGreaterThan(0);
    expect(legal.moveCells).not.toContainEqual({ x: 5, y: 5 });
    expect(legal.attackTargets).toEqual([]);
  });

  it('offers an attack only after closing to melee range', () => {
    const state = run(createEncounter(20261212), {
      kind: 'Move',
      unitId: HERO_ID,
      to: { x: 4, y: 4 },
    });
    const legal = legalActions(state);

    expect(legal.attackTargets).toEqual([GOBLIN_ID]);
    expect(legal.moveCells.length).toBeGreaterThan(0);
  });

  it('drops attack targets once the action is spent', () => {
    let state = run(createEncounter(20261212), {
      kind: 'Move',
      unitId: HERO_ID,
      to: { x: 4, y: 4 },
    });
    state = run(state, { kind: 'Attack', unitId: HERO_ID, targetId: GOBLIN_ID });

    expect(legalActions(state).attackTargets).toEqual([]);
    expect(legalActions(state).canEndTurn).toBe(true);
  });

  it('respects the remaining movement budget', () => {
    let state = run(createEncounter(20261212), {
      kind: 'Move',
      unitId: HERO_ID,
      to: { x: 4, y: 4 },
    });
    const legal = legalActions(state);

    // 只剩 20 尺：从 (4,4) 到 (10,10) 需要 30 尺
    expect(legal.moveCells).not.toContainEqual({ x: 10, y: 10 });
    expect(legal.moveCells).toContainEqual({ x: 6, y: 6 });
    expect(legal.moveCells).not.toContainEqual({ x: 5, y: 5 });
  });

  it('locks all actions while a prompt is pending', () => {
    let state = run(createEncounter(20261212), {
      kind: 'Move',
      unitId: HERO_ID,
      to: { x: 4, y: 4 },
    });
    state = run(state, { kind: 'EndTurn', unitId: HERO_ID });

    const moved = applyCommand(
      state,
      { kind: 'Move', unitId: GOBLIN_ID, to: { x: 6, y: 6 } },
      state.rng,
    );
    expect(moved.accepted).toBe(true);
    if (!moved.accepted) return;

    const legal = legalActions(moved.state);
    expect(legal.actorId).toBe(GOBLIN_ID);
    expect(legal.moveCells).toEqual([]);
    expect(legal.attackTargets).toEqual([]);
    expect(legal.canEndTurn).toBe(false);
  });
});
