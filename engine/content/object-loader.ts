import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { ObjectDefinitionSchema, type ObjectDefinition } from '../../shared/object.ts';

export interface ObjectRegistry {
  get(id: string): ObjectDefinition | undefined;
  ids(): string[];
}

export function createObjectRegistry(
  definitions: ObjectDefinition[],
): ObjectRegistry {
  const byId = new Map<string, ObjectDefinition>();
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

export class ObjectLoadError extends Error {
  readonly errors: string[];

  constructor(errors: string[]) {
    super(`Object load failed:\n${errors.join('\n')}`);
    this.name = 'ObjectLoadError';
    this.errors = errors;
  }
}

const MAX_BACKPACK_DEPTH = 4;

function checkBackpack(
  backpack: NonNullable<ObjectDefinition['backpack']>,
  path: string,
  depth: number,
  errors: string[],
): void {
  if (depth > MAX_BACKPACK_DEPTH) {
    errors.push(`${path}: backpack nesting depth exceeds ${MAX_BACKPACK_DEPTH}`);
    return;
  }
  backpack.entries.forEach((entry, index) => {
    if (entry.container) {
      checkBackpack(entry.container, `${path}.entries[${index}].container`, depth + 1, errors);
    }
  });
}

function validateDefinition(
  definition: ObjectDefinition,
  source: string,
): string[] {
  const errors: string[] = [];
  if (definition.occupiesCell === definition.blocksEdge) {
    errors.push(
      `${source}: exactly one of occupiesCell / blocksEdge must be true`,
    );
  }
  if (definition.objectType === 'door') {
    if (!definition.blocksEdge || definition.occupiesCell) {
      errors.push(`${source}: door must blocksEdge=true and occupiesCell=false`);
    }
  }
  if (definition.backpack) {
    checkBackpack(definition.backpack, `${source}: backpack`, 0, errors);
  }
  return errors;
}

/** 读取目录内所有 object JSON（按文件名排序），校验并返回定义列表。 */
export function loadObjectDefinitionsFromDirectory(
  directory: string,
): ObjectDefinition[] {
  const files = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => entry.name)
    .sort();

  const errors: string[] = [];
  const definitions: ObjectDefinition[] = [];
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
    const parsed = ObjectDefinitionSchema.safeParse(raw);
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
      errors.push(`${file}: duplicate object id ${definition.id} (also in ${duplicate})`);
      continue;
    }
    seen.set(definition.id, file);
    errors.push(...validateDefinition(definition, file));
    definitions.push(definition);
  }

  if (errors.length > 0) {
    throw new ObjectLoadError(errors);
  }
  return definitions;
}

export function loadObjectRegistryFromDirectory(directory: string): ObjectRegistry {
  return createObjectRegistry(loadObjectDefinitionsFromDirectory(directory));
}
