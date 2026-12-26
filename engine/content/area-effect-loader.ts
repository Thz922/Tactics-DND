import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  AreaEffectDefinitionSchema,
  type AreaEffectDefinition,
} from '../../shared/area-effect.ts';
import { KNOWN_EVENT_KINDS, type ProbeRef, type TriggerNode } from '../../shared/effect.ts';
import {
  createAreaEffectRegistry,
  type AreaEffectRegistry,
} from '../core/areas/contract.ts';
import { validateActionList } from './action-validation.ts';
import { checkValueScope } from './value-scope.ts';
import type { ProbeLookup } from './condition-loader.ts';

export interface LoadAreaEffectsOptions {
  probes?: ProbeLookup;
  conditionIds?: ReadonlySet<string>;
  areaEffectIds?: ReadonlySet<string>;
}

const KNOWN_EVENTS = new Set<string>(KNOWN_EVENT_KINDS);

const AREA_ROOTS = new Set(['self', 'source', 'target', 'event', 'args', 'area']);

export class AreaEffectLoadError extends Error {
  readonly errors: string[];

  constructor(errors: string[]) {
    super(`Area effect load failed:\n${errors.join('\n')}`);
    this.name = 'AreaEffectLoadError';
    this.errors = errors;
  }
}

function checkProbeRef(
  ref: ProbeRef,
  path: string,
  errors: string[],
  probes?: ProbeLookup,
): void {
  const id = typeof ref === 'string' ? ref : ref.id;
  if (probes && !probes.get(id)) {
    errors.push(`${path}: unknown probe id ${id}`);
  }
}

function checkTrigger(
  node: TriggerNode,
  path: string,
  depth: number,
  counter: { nodes: number },
  errors: string[],
  probes?: ProbeLookup,
): void {
  counter.nodes += 1;
  if (counter.nodes > 64) {
    errors.push(`${path}: trigger node limit exceeded`);
    return;
  }
  if (depth > 8) {
    errors.push(`${path}: trigger depth limit exceeded`);
    return;
  }
  if ('event' in node) {
    const events = typeof node.event === 'string' ? [node.event] : node.event;
    for (const event of events) {
      if (!KNOWN_EVENTS.has(event)) {
        errors.push(`${path}: unknown event ${event}`);
      }
    }
    if (node.probe !== undefined) {
      checkProbeRef(node.probe, `${path}.probe`, errors, probes);
      if (typeof node.probe !== 'string' && node.probe.args) {
        for (const [key, value] of Object.entries(node.probe.args)) {
          checkValueScope(value, `${path}.probe.args.${key}`, errors, AREA_ROOTS, new Set());
        }
      }
    }
    if (node.left !== undefined) {
      checkValueScope(node.left, `${path}.left`, errors, AREA_ROOTS, new Set());
    }
    if (node.right !== undefined) {
      checkValueScope(node.right, `${path}.right`, errors, AREA_ROOTS, new Set());
    }
    return;
  }
  if (node.op === 'not') {
    checkTrigger(node.arg, `${path}.arg`, depth + 1, counter, errors, probes);
    return;
  }
  node.args.forEach((child, index) =>
    checkTrigger(child, `${path}.args[${index}]`, depth + 1, counter, errors, probes),
  );
}

function validateDefinition(
  definition: AreaEffectDefinition,
  source: string,
  options: LoadAreaEffectsOptions,
  areaIds: ReadonlySet<string>,
): string[] {
  const errors: string[] = [];
  if (definition.ruleset !== '2024') {
    errors.push(`${source}: unsupported ruleset ${definition.ruleset}`);
  }
  const areaRefs = new Set(options.areaEffectIds ?? []);
  for (const id of areaIds) {
    areaRefs.add(id);
  }
  definition.rules.forEach((rule, index) => {
    const rulePath = `${source}: rules[${index}]`;
    checkTrigger(
      rule.trigger,
      `${rulePath}.trigger`,
      0,
      { nodes: 0 },
      errors,
      options.probes,
    );
    errors.push(
      ...validateActionList(rule.actions, `${rulePath}.actions`, {
        allowedRoots: AREA_ROOTS,
        probes: options.probes,
        conditionIds: options.conditionIds,
        areaEffectIds: areaRefs,
        maxActions: 64,
      }),
    );
  });
  return errors;
}

export function loadAreaEffectDefinitionsFromDirectory(
  directory: string,
  options: LoadAreaEffectsOptions = {},
): AreaEffectDefinition[] {
  if (!existsSync(directory)) {
    return [];
  }
  const files = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => entry.name)
    .sort();
  const errors: string[] = [];
  const definitions: AreaEffectDefinition[] = [];
  const seen = new Map<string, string>();
  for (const file of files) {
    const path = join(directory, file);
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(path, 'utf8'));
    } catch (error) {
      errors.push(`${file}: invalid JSON (${error instanceof Error ? error.message : String(error)})`);
      continue;
    }
    const parsed = AreaEffectDefinitionSchema.safeParse(raw);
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
      errors.push(`${file}: duplicate area effect id ${definition.id} (also in ${duplicate})`);
      continue;
    }
    seen.set(definition.id, file);
    definitions.push(definition);
  }
  const ids = new Set(definitions.map((definition) => definition.id));
  for (const definition of definitions) {
    errors.push(
      ...validateDefinition(
        definition,
        seen.get(definition.id) ?? definition.id,
        options,
        ids,
      ),
    );
  }
  if (errors.length > 0) {
    throw new AreaEffectLoadError(errors);
  }
  return definitions;
}

export function loadAreaEffectRegistryFromDirectory(
  directory: string,
  options: LoadAreaEffectsOptions = {},
): AreaEffectRegistry {
  return createAreaEffectRegistry(loadAreaEffectDefinitionsFromDirectory(directory, options));
}
