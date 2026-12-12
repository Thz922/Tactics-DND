import { describe, expect, it } from 'vitest';

import { distanceFt, findPath, isInside, isOccupied } from '../../engine/core/grid.ts';
import { GOBLIN_ID, HERO_ID, createEncounter } from '../../engine/core/scenario.ts';

const state = createEncounter(20261212);

describe('grid geometry', () => {
  it('uses the 2024 flat diagonal rule', () => {
    expect(distanceFt({ x: 0, y: 0 }, { x: 1, y: 1 })).toBe(5);
    expect(distanceFt({ x: 2, y: 2 }, { x: 5, y: 5 })).toBe(15);
  });

  it('rejects positions outside the board', () => {
    expect(isInside({ x: 0, y: 0 })).toBe(true);
    expect(isInside({ x: 12, y: 0 })).toBe(false);
    expect(isInside({ x: 0, y: -1 })).toBe(false);
  });

  it('treats living units as occupied unless excluded', () => {
    const goblin = state.units.find((unit) => unit.id === GOBLIN_ID);
    expect(goblin).toBeDefined();
    if (!goblin) return;

    expect(isOccupied(state, goblin.position)).toBe(true);
    expect(isOccupied(state, goblin.position, GOBLIN_ID)).toBe(false);
  });
});

describe('pathfinding', () => {
  it('finds the cheapest diagonal path and reports the cost', () => {
    const path = findPath(state, { x: 2, y: 2 }, { x: 4, y: 4 }, 15, HERO_ID);

    expect(path).not.toBeNull();
    expect(path?.costFt).toBe(10);
    expect(path?.path).toEqual([
      { x: 3, y: 3 },
      { x: 4, y: 4 },
    ]);
  });

  it('refuses a destination occupied by another living unit', () => {
    expect(findPath(state, { x: 2, y: 2 }, { x: 5, y: 5 }, 30, HERO_ID)).toBeNull();
  });

  it('refuses paths that exceed the movement budget', () => {
    expect(findPath(state, { x: 2, y: 2 }, { x: 4, y: 4 }, 5, HERO_ID)).toBeNull();
  });

  it('is deterministic across repeated calls', () => {
    const first = findPath(state, { x: 0, y: 0 }, { x: 5, y: 3 }, 30, HERO_ID);
    const second = findPath(state, { x: 0, y: 0 }, { x: 5, y: 3 }, 30, HERO_ID);

    expect(first).toEqual(second);
  });
});
