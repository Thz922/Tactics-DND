import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  AnimationDefinitionSchema,
  type AnimationDefinition,
} from '../../shared/animation.ts';

export class AnimationLoadError extends Error {
  readonly errors: string[];

  constructor(errors: string[]) {
    super(`Animation load failed:\n${errors.join('\n')}`);
    this.name = 'AnimationLoadError';
    this.errors = errors;
  }
}

function animationNameFromFile(fileName: string): string {
  return fileName.replace(/\.json$/i, '');
}

/**
 * 读取资源包 assets/animations/*.json（严格 JSON），校验格式、文件命名与 trigger 引用。
 * 只读文件发生在 engine/content；规则集纯函数不读取文件。
 */
export function loadAnimationDefinitionsFromDirectory(
  directory: string,
): AnimationDefinition[] {
  if (!existsSync(directory)) {
    return [];
  }
  const errors: string[] = [];
  const files = readdirSync(directory)
    .filter((name) => name.toLowerCase().endsWith('.json'))
    .sort();
  const definitions: AnimationDefinition[] = [];
  const seenIds = new Map<string, string>();

  for (const fileName of files) {
    const filePath = join(directory, fileName);
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(filePath, 'utf8'));
    } catch (error) {
      errors.push(
        `${fileName}: failed to parse JSON (${error instanceof Error ? error.message : String(error)})`,
      );
      continue;
    }
    const parsed = AnimationDefinitionSchema.safeParse(raw);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        errors.push(
          `${fileName}${issue.path.length > 0 ? `.${issue.path.join('.')}` : ''}: ${issue.message}`,
        );
      }
      continue;
    }
    const definition = parsed.data;
    const expectedSuffix = animationNameFromFile(fileName);
    const idSuffix = definition.id.split(':animation.')[1] ?? '';
    if (idSuffix !== expectedSuffix) {
      errors.push(
        `${fileName}: animation id suffix "${idSuffix}" must match file name "${expectedSuffix}"`,
      );
    }
    const existing = seenIds.get(definition.id);
    if (existing) {
      errors.push(`${fileName}: duplicate animation id ${definition.id} (also in ${existing})`);
      continue;
    }
    seenIds.set(definition.id, fileName);
    definitions.push(definition);
  }

  const knownIds = new Set(definitions.map((definition) => definition.id));
  for (const definition of definitions) {
    for (const [index, trigger] of (definition.triggers ?? []).entries()) {
      if (!knownIds.has(trigger.animation)) {
        errors.push(
          `${definition.id}.triggers[${index}].animation: unknown animation ${trigger.animation}`,
        );
      }
    }
  }

  if (errors.length > 0) {
    throw new AnimationLoadError(errors);
  }
  return definitions.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
