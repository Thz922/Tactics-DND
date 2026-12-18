import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { ItemDefinitionSchema, type ItemDefinition } from '../../shared/item.ts';
import type { ItemRegistry } from '../core/actors/contract.ts';
import type { EffectRegistry } from '../core/effects/contract.ts';

export interface LoadItemsOptions {
  effects: EffectRegistry;
}

export class ItemLoadError extends Error {
  readonly errors: string[];

  constructor(errors: string[]) {
    super(`Item load failed:\n${errors.join('\n')}`);
    this.name = 'ItemLoadError';
    this.errors = errors;
  }
}

export function createItemRegistry(definitions: ItemDefinition[]): ItemRegistry {
  const byId = new Map<string, ItemDefinition>();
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

function validateDefinition(
  definition: ItemDefinition,
  source: string,
  options: LoadItemsOptions,
): string[] {
  const errors: string[] = [];
  if (definition.ruleset !== undefined && definition.ruleset !== '2024') {
    errors.push(`${source}: unsupported ruleset ${definition.ruleset}`);
  }
  if (definition.weapon && definition.category !== 'weapon') {
    errors.push(`${source}: weapon trait requires category "weapon"`);
  }
  if (definition.armor && definition.category !== 'armor') {
    errors.push(`${source}: armor trait requires category "armor"`);
  }
  if (definition.shield && definition.category !== 'shield') {
    errors.push(`${source}: shield trait requires category "shield"`);
  }
  if (definition.category === 'weapon' && !definition.weapon) {
    errors.push(`${source}: weapon category requires weapon trait`);
  }
  if (definition.category === 'armor' && !definition.armor) {
    errors.push(`${source}: armor category requires armor trait`);
  }
  if (definition.category === 'shield' && !definition.shield) {
    errors.push(`${source}: shield category requires shield trait`);
  }
  if ((definition.weapon || definition.armor || definition.shield) && !definition.equip) {
    errors.push(`${source}: equippable item requires equip`);
  }
  (definition.effects ?? []).forEach((entry, index) => {
    if ('effectId' in entry && !options.effects.get(entry.effectId)) {
      errors.push(`${source}: effects[${index}].effectId: unknown effect ${entry.effectId}`);
    }
  });
  return errors;
}

export function loadItemDefinitionsFromDirectory(
  directory: string,
  options: LoadItemsOptions,
): ItemDefinition[] {
  if (!existsSync(directory)) {
    return [];
  }
  const files = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => entry.name)
    .sort();

  const errors: string[] = [];
  const definitions: ItemDefinition[] = [];
  const seen = new Map<string, string>();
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
    const parsed = ItemDefinitionSchema.safeParse(raw);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const location = issue.path.length > 0 ? issue.path.join('.') : '<root>';
        errors.push(`${file}: ${location}: ${issue.message}`);
      }
      continue;
    }
    const definition = parsed.data;
    const duplicate = seen.get(definition.id);
    if (duplicate) {
      errors.push(`${file}: duplicate item id ${definition.id} (also in ${duplicate})`);
      continue;
    }
    seen.set(definition.id, file);
    errors.push(...validateDefinition(definition, file, options));
    definitions.push(definition);
  }
  if (errors.length > 0) {
    throw new ItemLoadError(errors);
  }
  return definitions;
}

export function loadItemRegistryFromDirectory(
  directory: string,
  options: LoadItemsOptions,
): ItemRegistry {
  return createItemRegistry(loadItemDefinitionsFromDirectory(directory, options));
}
