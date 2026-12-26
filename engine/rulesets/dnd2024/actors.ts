import type {
  CharacterDefinition,
  EquipmentEntry,
  UnitDefinition,
} from '../../../shared/actor.ts';
import type { ItemDefinition } from '../../../shared/item.ts';
import type {
  ActionRef,
  CharacterCore,
  Control,
  CreatureState,
  Dice,
  EntityCore,
  EquippedItem,
  Position,
  Speed,
  WeaponProfile,
} from '../../../shared/state.ts';
import type { ActorContent } from '../../core/actors/contract.ts';
import { parseDiceExpression } from '../../core/dice/index.ts';
import { abilityMod } from './derive/index.ts';

export interface ActorPlacement {
  id: string;
  faction: string;
  control: Control;
  position: Position;
}

export class ActorInstantiationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ActorInstantiationError';
  }
}

function parseDamageDice(expression: string): Dice {
  // 1d1：固定 1 点伤害的武器（训练/模型武器），不依赖随机骰面。
  if (expression === '1d1') {
    return { count: 1, faces: 1 };
  }
  const parsed = parseDiceExpression(expression);
  if (!parsed.ok) {
    throw new ActorInstantiationError(`INVALID_WEAPON_DICE:${expression}`);
  }
  const terms = parsed.terms;
  if (terms.length !== 1) {
    throw new ActorInstantiationError(`INVALID_WEAPON_DICE:${expression}`);
  }
  const term = terms[0];
  if (!term || term.kind !== 'dice' || term.sign !== 1) {
    throw new ActorInstantiationError(`INVALID_WEAPON_DICE:${expression}`);
  }
  return { count: term.count, faces: term.faces };
}

function buildWeaponProfile(
  item: ItemDefinition,
  abilities: EntityCore['abilities'],
  weaponProficiencies: string[],
): WeaponProfile | null {
  const weapon = item.weapon;
  if (!weapon) {
    return null;
  }
  let ability: WeaponProfile['ability'];
  if (weapon.ability === 'finesse') {
    ability =
      abilityMod(abilities.str) >= abilityMod(abilities.dex) ? 'str' : 'dex';
  } else {
    ability = weapon.ability;
  }
  return {
    ability,
    proficient: weaponProficiencies.includes(weapon.category),
    magicBonus: weapon.magicBonus ?? 0,
    damageDice: parseDamageDice(weapon.damage.dice),
    damageType: weapon.damage.type,
    extraDamageBonus: 0,
    rangeFt: weapon.rangeFt,
    kind: weapon.kind,
    method: weapon.kind,
    ...(weapon.parameters ? { parameters: structuredClone(weapon.parameters) } : {}),
  };
}

function resolveEquipment(
  entries: EquipmentEntry[],
  abilities: EntityCore['abilities'],
  weaponProficiencies: string[],
  content: ActorContent,
): { equipment: EquippedItem[]; actions: ActionRef[]; equipmentSlots: Record<string, string | null> } {
  const equipment: EquippedItem[] = [];
  const actions: ActionRef[] = [];
  const equipmentSlots: Record<string, string | null> = {
    armor: null,
    shield: null,
    mainHand: null,
    offHand: null,
    ring1: null,
    ring2: null,
    amulet: null,
    other: null,
  };
  for (const entry of entries) {
    const item = content.items.get(entry.itemId);
    if (!item) {
      throw new ActorInstantiationError(`UNKNOWN_ITEM:${entry.itemId}`);
    }
    if (!item.equip || !item.equip.slots.includes(entry.slot)) {
      throw new ActorInstantiationError(`INVALID_EQUIP_SLOT:${entry.itemId}@${entry.slot}`);
    }
    if (equipmentSlots[entry.slot] !== null && equipmentSlots[entry.slot] !== undefined) {
      throw new ActorInstantiationError(`DUPLICATE_EQUIP_SLOT:${entry.slot}`);
    }
    equipmentSlots[entry.slot] = entry.itemId;
    const weapon = buildWeaponProfile(item, abilities, weaponProficiencies);
    equipment.push({
      slot: entry.slot,
      itemId: item.id,
      name: item.name,
      hands: item.equip?.hands ?? 0,
      armor: item.armor
        ? {
            baseAc: item.armor.baseAc,
            dexCap: item.armor.dexCap,
            category: item.armor.category,
          }
        : null,
      shield: item.shield ? { bonus: item.shield.bonus } : null,
      weapon,
      modifiers: (item.modifiers ?? []).map((modifier) => ({ ...modifier })),
    });
    if (weapon) {
      actions.push({
        id: `action.${item.id}`,
        name: item.name,
        kind: 'weapon',
        attack: weapon,
        uses: null,
      });
      if (item.weapon?.thrown) {
        actions.push({
          id: `action.${item.id}.thrown`,
          name: `${item.name} (Thrown)`,
          kind: 'weapon',
          attack: {
            ...weapon,
            method: 'thrown',
            rangeFt: item.weapon.thrown.normalFt,
          },
          uses: null,
        });
      }
    }
  }
  return { equipment, actions, equipmentSlots };
}

function fullEconomy(speed: Speed): CreatureState['economy'] {
  return {
    action: true,
    bonusAction: true,
    reaction: true,
    movementFt: speed.walk,
    spellSlotUsed: false,
  };
}

function instantiateSpellcasting(
  template: CharacterDefinition['spellcasting'],
): CharacterCore['spellcasting'] {
  if (!template) {
    return null;
  }
  return {
    sources: template.sources.map((source) => ({
      classId: source.classId,
      ability: source.ability,
      known: [...source.known],
      prepared: [...source.prepared],
    })),
    slots: [...template.slots]
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((pool) => ({
        id: pool.id,
        classId: pool.classId,
        recharge: pool.recharge,
        levels: [...pool.levels]
          .sort((a, b) => a.level - b.level)
          .map((entry) => ({ level: entry.level, max: entry.max, used: 0 })),
      })),
  };
}

interface MergedBody {
  size: EntityCore['size'];
  creatureType: string;
  tags: string[];
  abilities: EntityCore['abilities'];
  challenge: EntityCore['challenge'];
  proficiencyOverride: EntityCore['proficiencyOverride'];
  baseMaxHp: number;
  defenses: EntityCore['defenses'];
  speed: Speed;
  senses: EntityCore['senses'];
  languages: string[];
  saveProficiencies: EntityCore['saveProficiencies'];
  skillProficiencies: EntityCore['skillProficiencies'];
  armorProficiencies: string[];
  weaponProficiencies: string[];
  equipment: EquipmentEntry[];
}

function mergeBody(
  unit: UnitDefinition,
  character: CharacterDefinition,
): MergedBody {
  return {
    size: character.size ?? unit.size,
    creatureType: character.creatureType ?? unit.creatureType,
    tags: [...(character.tags ?? unit.tags)],
    abilities: { ...(character.abilities ?? unit.abilities) },
    challenge: character.challenge !== undefined ? character.challenge : unit.challenge,
    proficiencyOverride:
      character.proficiencyOverride !== undefined
        ? character.proficiencyOverride
        : unit.proficiencyOverride,
    baseMaxHp: character.baseMaxHp ?? unit.baseMaxHp,
    defenses: {
      ...(character.defenses ?? unit.defenses),
      resistances: [...(character.defenses ?? unit.defenses).resistances],
      immunities: [...(character.defenses ?? unit.defenses).immunities],
      vulnerabilities: [...(character.defenses ?? unit.defenses).vulnerabilities],
    },
    speed: { ...(character.speed ?? unit.speed) },
    senses: [...(character.senses ?? unit.senses)],
    languages: [...(character.languages ?? unit.languages)],
    saveProficiencies: [...(character.saveProficiencies ?? unit.saveProficiencies)],
    skillProficiencies: (character.skillProficiencies ?? unit.skillProficiencies).map(
      (entry) => ({ ...entry }),
    ),
    armorProficiencies: [...(character.armorProficiencies ?? unit.armorProficiencies)],
    weaponProficiencies: [...(character.weaponProficiencies ?? unit.weaponProficiencies)],
    equipment: [...(character.equipment ?? unit.equipment)],
  };
}

export function instantiateUnit(
  definition: UnitDefinition,
  placement: ActorPlacement,
  content: ActorContent,
): EntityCore {
  const resolved = resolveEquipment(
    definition.equipment,
    definition.abilities,
    definition.weaponProficiencies,
    content,
  );
  return {
    tier: 'entity',
    id: placement.id,
    contentId: definition.id,
    contentVersion: definition.version,
    name: definition.name,
    faction: placement.faction,
    control: placement.control,
    position: { ...placement.position },
    size: definition.size,
    status: 'active',
    hp: definition.baseMaxHp,
    baseMaxHp: definition.baseMaxHp,
    tempHp: 0,
    defenses: {
      ...definition.defenses,
      resistances: [...definition.defenses.resistances],
      immunities: [...definition.defenses.immunities],
      vulnerabilities: [...definition.defenses.vulnerabilities],
    },
    effects: [],
    tags: [...definition.tags],
    creatureType: definition.creatureType,
    abilities: { ...definition.abilities },
    challenge: definition.challenge ? { ...definition.challenge } : null,
    proficiencyOverride: definition.proficiencyOverride,
    speed: { ...definition.speed },
    senses: definition.senses.map((sense) => ({ ...sense })),
    languages: [...definition.languages],
    saveProficiencies: [...definition.saveProficiencies],
    skillProficiencies: definition.skillProficiencies.map((entry) => ({ ...entry })),
    armorProficiencies: [...definition.armorProficiencies],
    weaponProficiencies: [...definition.weaponProficiencies],
    equipment: resolved.equipment,
    actions: resolved.actions,
    spellcasting: null,
    conditions: [],
    economy: fullEconomy(definition.speed),
  };
}

export function instantiateCharacter(
  definition: CharacterDefinition,
  placement: ActorPlacement,
  content: ActorContent,
): CharacterCore {
  const unit = content.units.get(definition.unitId);
  if (!unit) {
    throw new ActorInstantiationError(`UNKNOWN_UNIT:${definition.unitId}`);
  }
  const body = mergeBody(unit, definition);
  const resolved = resolveEquipment(
    body.equipment,
    body.abilities,
    body.weaponProficiencies,
    content,
  );
  return {
    tier: 'character',
    id: placement.id,
    contentId: definition.id,
    contentVersion: definition.version,
    name: definition.name,
    faction: placement.faction,
    control: placement.control,
    position: { ...placement.position },
    size: body.size,
    status: 'active',
    hp: body.baseMaxHp,
    baseMaxHp: body.baseMaxHp,
    tempHp: 0,
    defenses: body.defenses,
    effects: [],
    tags: body.tags,
    creatureType: body.creatureType,
    abilities: body.abilities,
    challenge: body.challenge,
    proficiencyOverride: body.proficiencyOverride,
    speed: body.speed,
    senses: body.senses,
    languages: body.languages,
    saveProficiencies: body.saveProficiencies,
    skillProficiencies: body.skillProficiencies,
    armorProficiencies: body.armorProficiencies,
    weaponProficiencies: body.weaponProficiencies,
    equipment: resolved.equipment,
    actions: resolved.actions,
    spellcasting: instantiateSpellcasting(definition.spellcasting),
    conditions: [],
    economy: fullEconomy(body.speed),
    speciesId: definition.speciesId,
    backgroundId: definition.backgroundId,
    classes: definition.classes.map((entry) => ({ ...entry })),
    feats: [...definition.feats],
    expertise: [...definition.expertise],
    equipmentSlots: resolved.equipmentSlots,
    resources: [],
    xp: 0,
  };
}
