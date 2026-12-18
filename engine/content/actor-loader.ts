import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  CharacterDefinitionSchema,
  UnitDefinitionSchema,
  type CharacterDefinition,
  type EquipmentEntry,
  type UnitDefinition,
} from '../../shared/actor.ts';
import type {
  CharacterRegistry,
  ItemRegistry,
  UnitRegistry,
} from '../core/actors/contract.ts';
import type { SpellRegistry } from '../core/spells/contract.ts';

export interface LoadActorsOptions {
  items: ItemRegistry;
  spells: SpellRegistry;
}

export class ActorLoadError extends Error {
  readonly errors: string[];

  constructor(errors: string[]) {
    super(`Actor load failed:\n${errors.join('\n')}`);
    this.name = 'ActorLoadError';
    this.errors = errors;
  }
}

export function createUnitRegistry(definitions: UnitDefinition[]): UnitRegistry {
  const byId = new Map<string, UnitDefinition>();
  for (const definition of definitions) {
    byId.set(definition.id, definition);
  }
  return {
    get(id) {
      return byId.get(id);
    },
    ids() {
      return [...byId.keys()].sort();
    },
  };
}

export function createCharacterRegistry(
  definitions: CharacterDefinition[],
): CharacterRegistry {
  const byId = new Map<string, CharacterDefinition>();
  for (const definition of definitions) {
    byId.set(definition.id, definition);
  }
  return {
    get(id) {
      return byId.get(id);
    },
    ids() {
      return [...byId.keys()].sort();
    },
  };
}

function checkEquipment(
  equipment: EquipmentEntry[] | undefined,
  source: string,
  options: LoadActorsOptions,
  errors: string[],
): void {
  const seenSlots = new Set<string>();
  (equipment ?? []).forEach((entry, index) => {
    const path = `${source}: equipment[${index}]`;
    if (seenSlots.has(entry.slot)) {
      errors.push(`${path}.slot: duplicate equipped slot ${entry.slot}`);
    }
    seenSlots.add(entry.slot);
    const item = options.items.get(entry.itemId);
    if (!item) {
      errors.push(`${path}.itemId: unknown item ${entry.itemId}`);
      return;
    }
    if (!item.equip) {
      errors.push(`${path}.itemId: item ${entry.itemId} is not equippable`);
      return;
    }
    if (!item.equip.slots.includes(entry.slot)) {
      errors.push(
        `${path}.slot: item ${entry.itemId} cannot be equipped in ${entry.slot}`,
      );
    }
  });
}

function checkBackpackItems(
  backpack: CharacterDefinition['backpack'],
  source: string,
  options: LoadActorsOptions,
  errors: string[],
  depth = 0,
): void {
  if (!backpack) {
    return;
  }
  if (depth > 4) {
    errors.push(`${source}: backpack nesting depth exceeds 4`);
    return;
  }
  backpack.entries.forEach((entry, index) => {
    if (!options.items.get(entry.itemId)) {
      errors.push(`${source}.entries[${index}].itemId: unknown item ${entry.itemId}`);
    }
    if (entry.container) {
      checkBackpackItems(
        entry.container as CharacterDefinition['backpack'],
        `${source}.entries[${index}].container`,
        options,
        errors,
        depth + 1,
      );
    }
  });
}

function validateUnit(
  definition: UnitDefinition,
  source: string,
  options: LoadActorsOptions,
): string[] {
  const errors: string[] = [];
  if (definition.ruleset !== undefined && definition.ruleset !== '2024') {
    errors.push(`${source}: unsupported ruleset ${definition.ruleset}`);
  }
  checkEquipment(definition.equipment, source, options, errors);
  return errors;
}

function checkSpellcasting(
  spellcasting: CharacterDefinition['spellcasting'],
  source: string,
  options: LoadActorsOptions,
  errors: string[],
): void {
  if (!spellcasting) {
    return;
  }
  const classIds = new Set<string>();
  spellcasting.sources.forEach((entry, index) => {
    const path = `${source}: spellcasting.sources[${index}]`;
    if (classIds.has(entry.classId)) {
      errors.push(`${path}.classId: duplicate spellcasting source ${entry.classId}`);
    }
    classIds.add(entry.classId);
    for (const spellId of entry.known) {
      if (!options.spells.get(spellId)) {
        errors.push(`${path}.known: unknown spell ${spellId}`);
      }
    }
    for (const spellId of entry.prepared) {
      if (!options.spells.get(spellId)) {
        errors.push(`${path}.prepared: unknown spell ${spellId}`);
      }
    }
  });
  const poolIds = new Set<string>();
  spellcasting.slots.forEach((pool, poolIndex) => {
    const path = `${source}: spellcasting.slots[${poolIndex}]`;
    if (poolIds.has(pool.id)) {
      errors.push(`${path}.id: duplicate slot pool ${pool.id}`);
    }
    poolIds.add(pool.id);
    if (pool.classId !== null && !classIds.has(pool.classId)) {
      errors.push(`${path}.classId: unknown spellcasting source ${pool.classId}`);
    }
    const levels = new Set<number>();
    pool.levels.forEach((entry, levelIndex) => {
      if (levels.has(entry.level)) {
        errors.push(`${path}.levels[${levelIndex}].level: duplicate level ${entry.level}`);
      }
      levels.add(entry.level);
    });
  });
}

function validateCharacter(
  definition: CharacterDefinition,
  source: string,
  options: LoadActorsOptions,
  units: UnitRegistry,
): string[] {
  const errors: string[] = [];
  if (definition.ruleset !== undefined && definition.ruleset !== '2024') {
    errors.push(`${source}: unsupported ruleset ${definition.ruleset}`);
  }
  if (!units.get(definition.unitId)) {
    errors.push(`${source}: unitId: unknown unit ${definition.unitId}`);
  }
  checkEquipment(definition.equipment, source, options, errors);
  checkBackpackItems(definition.backpack, `${source}: backpack`, options, errors);
  checkSpellcasting(definition.spellcasting, source, options, errors);
  return errors;
}

function readJsonDirectory(
  directory: string,
  parse: (file: string, raw: unknown, errors: string[]) => void,
  errors: string[],
): void {
  if (!existsSync(directory)) {
    return;
  }
  const files = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => entry.name)
    .sort();
  for (const file of files) {
    const path = join(directory, file);
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(path, 'utf8'));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push(`${file}: invalid JSON (${message})`);
      continue;
    }
    parse(file, raw, errors);
  }
}

export function loadUnitRegistryFromDirectory(
  directory: string,
  options: LoadActorsOptions,
): UnitRegistry {
  const errors: string[] = [];
  const definitions: UnitDefinition[] = [];
  const seen = new Map<string, string>();
  readJsonDirectory(
    directory,
    (file, raw, currentErrors) => {
      const parsed = UnitDefinitionSchema.safeParse(raw);
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          const location = issue.path.length > 0 ? issue.path.join('.') : '<root>';
          currentErrors.push(`${file}: ${location}: ${issue.message}`);
        }
        return;
      }
      const definition = parsed.data;
      const duplicate = seen.get(definition.id);
      if (duplicate) {
        currentErrors.push(`${file}: duplicate unit id ${definition.id} (also in ${duplicate})`);
        return;
      }
      seen.set(definition.id, file);
      currentErrors.push(...validateUnit(definition, file, options));
      definitions.push(definition);
    },
    errors,
  );
  if (errors.length > 0) {
    throw new ActorLoadError(errors);
  }
  return createUnitRegistry(definitions);
}

export function loadCharacterRegistryFromDirectory(
  directory: string,
  options: LoadActorsOptions,
  units: UnitRegistry,
): CharacterRegistry {
  const errors: string[] = [];
  const definitions: CharacterDefinition[] = [];
  const seen = new Map<string, string>();
  readJsonDirectory(
    directory,
    (file, raw, currentErrors) => {
      const parsed = CharacterDefinitionSchema.safeParse(raw);
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          const location = issue.path.length > 0 ? issue.path.join('.') : '<root>';
          currentErrors.push(`${file}: ${location}: ${issue.message}`);
        }
        return;
      }
      const definition = parsed.data;
      const duplicate = seen.get(definition.id);
      if (duplicate) {
        currentErrors.push(`${file}: duplicate character id ${definition.id} (also in ${duplicate})`);
        return;
      }
      seen.set(definition.id, file);
      currentErrors.push(...validateCharacter(definition, file, options, units));
      definitions.push(definition);
    },
    errors,
  );
  if (errors.length > 0) {
    throw new ActorLoadError(errors);
  }
  return createCharacterRegistry(definitions);
}
