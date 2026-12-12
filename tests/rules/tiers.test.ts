import { describe, expect, it } from 'vitest';

import { derivedSheetFor } from '../../engine/core/derive/index.ts';
import { GOBLIN_ID, HERO_ID, createEncounter } from '../../engine/core/scenario.ts';
import {
  CharacterView,
  CreatureView,
  WorldObjectView,
  viewOf,
} from '../../engine/core/views/index.ts';
import {
  GameStateSchema,
  UnitStateSchema,
  isCreature,
  isWorldObject,
  type WorldObjectCore,
} from '../../shared/state.ts';

const state = createEncounter(20261212);
const heroUnit = state.units.find((unit) => unit.id === HERO_ID);
const goblinUnit = state.units.find((unit) => unit.id === GOBLIN_ID);

const door: WorldObjectCore = {
  tier: 'worldObject',
  id: 'obj.door',
  contentId: 'demo.item.door',
  contentVersion: 1,
  name: 'Door',
  faction: 'neutral',
  control: { seatId: null, controller: 'none' },
  position: { x: 0, y: 0 },
  size: 'medium',
  status: 'active',
  hp: 18,
  baseMaxHp: 18,
  tempHp: 0,
  defenses: {
    naturalAc: 15,
    resistances: [],
    immunities: ['poison', 'psychic'],
    vulnerabilities: [],
    damageThreshold: null,
  },
  effects: [],
  tags: ['door'],
  objectType: 'door',
  material: 'wood',
  itemId: null,
  objectState: { open: false, locked: false },
};

describe('tier schemas and runtime polymorphism', () => {
  it('round-trips the authoritative state through JSON and the schema', () => {
    const decoded = GameStateSchema.parse(JSON.parse(JSON.stringify(state)));
    expect(decoded).toEqual(state);
  });

  it('round-trips a reserved WorldObject', () => {
    const decoded = UnitStateSchema.parse(JSON.parse(JSON.stringify(door)));
    expect(decoded).toEqual(door);
  });

  it('discriminates creatures from world objects', () => {
    expect(heroUnit && isCreature(heroUnit)).toBe(true);
    expect(heroUnit && isWorldObject(heroUnit)).toBe(false);
    expect(isWorldObject(door)).toBe(true);
  });

  it('returns the matching view class for each tier', () => {
    if (!heroUnit || !goblinUnit) {
      throw new Error('demo units missing');
    }

    const heroView = viewOf(heroUnit);
    const goblinView = viewOf(goblinUnit);
    const doorView = viewOf(door);

    expect(heroView).toBeInstanceOf(CharacterView);
    expect(goblinView).toBeInstanceOf(CreatureView);
    expect(doorView).toBeInstanceOf(WorldObjectView);
  });

  it('exposes derived values through the view hierarchy', () => {
    if (!heroUnit || !goblinUnit) {
      throw new Error('demo units missing');
    }

    const heroView = viewOf(heroUnit) as CharacterView;
    const goblinView = viewOf(goblinUnit) as CreatureView;
    const doorView = viewOf(door) as WorldObjectView;

    expect(heroView.ac).toBe(16);
    expect(heroView.maxHp).toBe(12);
    expect(heroView.totalLevel).toBe(1);
    expect(heroView.attackBonus()).toBe(5);

    expect(goblinView.ac).toBe(15);
    expect(goblinView.maxHp).toBe(7);
    expect(goblinView.attackBonus()).toBe(4);

    expect(doorView.ac).toBe(15);
    expect(doorView.maxHp).toBe(18);
    expect(doorView.isOpen).toBe(false);
    expect(doorView.isLocked).toBe(false);
  });

  it('keeps world object derived records empty', () => {
    const sheet = derivedSheetFor(door);
    expect(sheet.ac.final).toBe(15);
    expect(sheet.maxHp.final).toBe(18);
    expect(sheet.attacks).toEqual({});
    expect(sheet.saves).toEqual({});
    expect(sheet.skills).toEqual({});
    expect(sheet.spellSaveDC).toBeNull();
  });

  it('rejects invalid tier payloads', () => {
    if (!heroUnit || heroUnit.tier !== 'character') {
      throw new Error('demo hero missing');
    }

    expect(UnitStateSchema.safeParse({ ...heroUnit, classes: [] }).success).toBe(false);
    expect(UnitStateSchema.safeParse({ ...door, hp: -1 }).success).toBe(false);
    expect(UnitStateSchema.safeParse({ ...door, objectState: undefined }).success).toBe(false);
  });
});
