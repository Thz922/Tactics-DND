import type {
  ActionRef,
  CharacterCore,
  CreatureState,
  GameState,
  Ruleset,
  WeaponProfile,
} from '../../shared/state.ts';
import { RULESET } from '../../shared/ruleset.ts';
import { rollInitiative } from './initiative.ts';
import { beginTurn } from './turn.ts';

/**
 * 硬编码演示遭遇（内容存储形式待定，本轮不建数据层）。
 * 改动这里任何数值都必须升 shared/ruleset.ts 的 SCENARIO_VERSION。
 */
export const SCENARIO = {
  id: 'demo.duel',
  width: 12,
  height: 12,
} as const;

export const HERO_ID = 'pc.hero';
export const GOBLIN_ID = 'npc.goblin';

const HERO_FACTION = 'party';
const GOBLIN_FACTION = 'enemy';

const LONGSWORD: WeaponProfile = {
  ability: 'str',
  proficient: true,
  magicBonus: 0,
  damageDice: { count: 1, faces: 8 },
  extraDamageBonus: 0,
  rangeFt: 5,
  kind: 'melee',
};

const SCIMITAR: WeaponProfile = {
  ability: 'dex',
  proficient: true,
  magicBonus: 0,
  damageDice: { count: 1, faces: 6 },
  extraDamageBonus: 0,
  rangeFt: 5,
  kind: 'melee',
};

function weaponAction(id: string, name: string, weapon: WeaponProfile): ActionRef {
  return { id, name, kind: 'weapon', attack: weapon, uses: null };
}

function createHero(): CharacterCore {
  return {
    tier: 'character',
    id: HERO_ID,
    contentId: 'demo.character.hero',
    contentVersion: 1,
    name: 'Hero',
    faction: HERO_FACTION,
    control: { seatId: 'seat-1', controller: 'player' },
    position: { x: 2, y: 2 },
    size: 'medium',
    status: 'active',
    hp: 12,
    baseMaxHp: 12,
    tempHp: 0,
    defenses: {
      naturalAc: null,
      resistances: [],
      immunities: [],
      vulnerabilities: [],
      damageThreshold: null,
    },
    effects: [],
    tags: ['human'],
    creatureType: 'humanoid',
    abilities: { str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 10 },
    challenge: null,
    proficiencyOverride: null,
    speed: { walk: 30, fly: 0, swim: 0, climb: 0, burrow: 0, hover: false },
    senses: [],
    languages: ['common'],
    saveProficiencies: ['str', 'con'],
    skillProficiencies: [
      { skill: 'athletics', proficient: true, expertise: false },
      { skill: 'perception', proficient: true, expertise: false },
    ],
    armorProficiencies: ['light', 'medium', 'heavy', 'shield'],
    weaponProficiencies: ['simple', 'martial'],
    equipment: [
      {
        slot: 'armor',
        itemId: 'demo.item.chain_mail',
        name: 'Chain Mail',
        armor: { baseAc: 16, dexCap: 0, category: 'heavy' },
        shield: null,
        weapon: null,
        modifiers: [],
      },
      {
        slot: 'mainHand',
        itemId: 'demo.item.longsword',
        name: 'Longsword',
        armor: null,
        shield: null,
        weapon: LONGSWORD,
        modifiers: [],
      },
    ],
    actions: [weaponAction('action.longsword', 'Longsword', LONGSWORD)],
    spellcasting: null,
    conditions: [],
    economy: { action: true, bonusAction: true, reaction: true, movementFt: 30 },
    speciesId: 'demo.species.human',
    backgroundId: 'demo.background.soldier',
    classes: [{ classId: 'demo.class.fighter', subclassId: null, level: 1 }],
    feats: [],
    expertise: [],
    equipmentSlots: {
      armor: 'demo.item.chain_mail',
      shield: null,
      mainHand: 'demo.item.longsword',
      offHand: null,
      ring1: null,
      ring2: null,
      amulet: null,
      other: null,
    },
    resources: [],
    xp: 0,
  };
}

function createGoblin(): CreatureState {
  return {
    tier: 'entity',
    id: GOBLIN_ID,
    contentId: 'demo.unit.goblin',
    contentVersion: 1,
    name: 'Goblin',
    faction: GOBLIN_FACTION,
    control: { seatId: 'seat-2', controller: 'ai' },
    position: { x: 5, y: 5 },
    size: 'small',
    status: 'active',
    hp: 7,
    baseMaxHp: 7,
    tempHp: 0,
    defenses: {
      naturalAc: 15,
      resistances: [],
      immunities: [],
      vulnerabilities: [],
      damageThreshold: null,
    },
    effects: [],
    tags: ['goblinoid'],
    creatureType: 'humanoid',
    abilities: { str: 8, dex: 14, con: 10, int: 10, wis: 8, cha: 8 },
    challenge: { rating: 0.25, xp: 50 },
    proficiencyOverride: null,
    speed: { walk: 30, fly: 0, swim: 0, climb: 0, burrow: 0, hover: false },
    senses: [{ kind: 'darkvision', rangeFt: 60 }],
    languages: ['common', 'goblin'],
    saveProficiencies: [],
    skillProficiencies: [{ skill: 'stealth', proficient: true, expertise: false }],
    armorProficiencies: [],
    weaponProficiencies: [],
    equipment: [
      {
        slot: 'mainHand',
        itemId: 'demo.item.scimitar',
        name: 'Scimitar',
        armor: null,
        shield: null,
        weapon: SCIMITAR,
        modifiers: [],
      },
    ],
    actions: [weaponAction('action.scimitar', 'Scimitar', SCIMITAR)],
    spellcasting: null,
    conditions: [],
    economy: { action: true, bonusAction: true, reaction: true, movementFt: 30 },
  };
}

/** 纯函数：同一 seed 永远生成同一初始状态。 */
export function createEncounter(seed: number, ruleset: Ruleset = RULESET): GameState {
  const units: CreatureState[] = [createHero(), createGoblin()];
  const initiative = rollInitiative(units, { seed, counter: 0 });

  const base: GameState = {
    schemaVersion: 3,
    ruleset,
    seed,
    rng: initiative.rng,
    effectSeq: 0,
    round: 1,
    order: initiative.order,
    activeIndex: 0,
    units,
    pending: null,
  };

  return beginTurn(base, 0, 1).state;
}
