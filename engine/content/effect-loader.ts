import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  EffectDefinitionSchema,
  KNOWN_EVENT_KINDS,
  type Action,
  type AmountExpr,
  type EffectDefinition,
  type ProbeRef,
  type TriggerNode,
  type ValueExpr,
} from '../../shared/effect.ts';
import { createEffectRegistry, type EffectRegistry } from '../core/effects/contract.ts';
import { parseDiceExpression } from '../core/dice/index.ts';
import { collectTriggerEvents } from '../core/effects/trigger.ts';
import { checkValueScope } from './value-scope.ts';
import { validateActionList } from './action-validation.ts';
import { BUILTIN_PACK_DIR } from './pack-path.ts';

export interface ProbeLookup {
  get(id: string): unknown;
}

export interface LoadEffectsOptions {
  probes?: ProbeLookup;
  conditionIds?: ReadonlySet<string>;
  areaEffectIds?: ReadonlySet<string>;
}

const KNOWN_EVENTS = new Set<string>(KNOWN_EVENT_KINDS);
const MAX_TRIGGER_DEPTH = 8;
const MAX_TRIGGER_NODES = 64;
const MAX_ACTION_DEPTH = 8;

function checkValueExpr(
  expr: ValueExpr,
  path: string,
  errors: string[],
  probes?: ProbeLookup,
): void {
  if (
    expr === null ||
    typeof expr === 'number' ||
    typeof expr === 'boolean' ||
    typeof expr === 'string'
  ) {
    return;
  }
  if ('ref' in expr) {
    if (!expr.ref.startsWith('$')) {
      errors.push(`${path}: ref must start with $`);
    }
    return;
  }
  if ('probe' in expr) {
    checkProbeRef(expr.probe, `${path}.probe`, errors, probes);
    return;
  }
  if ('op' in expr) {
    if (expr.args.length === 0) {
      errors.push(`${path}: arithmetic requires args`);
    }
    expr.args.forEach((arg, index) => checkValueExpr(arg, `${path}.args[${index}]`, errors, probes));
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
  if (typeof ref !== 'string' && ref.args) {
    for (const [key, value] of Object.entries(ref.args)) {
      checkValueExpr(value, `${path}.args.${key}`, errors, probes);
    }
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
  if (counter.nodes > MAX_TRIGGER_NODES) {
    errors.push(`${path}: trigger node limit exceeded (${MAX_TRIGGER_NODES})`);
    return;
  }
  if (depth > MAX_TRIGGER_DEPTH) {
    errors.push(`${path}: trigger depth limit exceeded (${MAX_TRIGGER_DEPTH})`);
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
    }
    if (node.left !== undefined) {
      checkValueExpr(node.left, `${path}.left`, errors, probes);
    }
    if (node.right !== undefined) {
      checkValueExpr(node.right, `${path}.right`, errors, probes);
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

function checkAmount(
  amount: AmountExpr,
  path: string,
  errors: string[],
  probes?: ProbeLookup,
): void {
  if (typeof amount === 'string') {
    const parsed = parseDiceExpression(amount);
    if (!parsed.ok) {
      errors.push(`${path}: invalid dice expression (${parsed.reason})`);
    }
    return;
  }
  checkValueExpr(amount, path, errors, probes);
}

function checkAction(
  action: Action,
  path: string,
  depth: number,
  counter: { actions: number },
  errors: string[],
  probes?: ProbeLookup,
): void {
  counter.actions += 1;
  if (counter.actions > 500) {
    errors.push(`${path}: action count limit exceeded`);
    return;
  }
  if (depth > MAX_ACTION_DEPTH) {
    errors.push(`${path}: action depth limit exceeded (${MAX_ACTION_DEPTH})`);
    return;
  }
  switch (action.op) {
    case 'damage':
      checkValueExpr(action.target, `${path}.target`, errors, probes);
      action.parts.forEach((part, index) =>
        checkAmount(part.amount, `${path}.parts[${index}].amount`, errors, probes),
      );
      break;
    case 'heal':
      checkValueExpr(action.target, `${path}.target`, errors, probes);
      checkAmount(action.amount, `${path}.amount`, errors, probes);
      break;
    case 'forEach':
      checkValueExpr(action.over, `${path}.over`, errors, probes);
      action.actions.forEach((child, index) =>
        checkAction(child, `${path}.actions[${index}]`, depth + 1, counter, errors, probes),
      );
      break;
  }
}

const EFFECT_TRIGGER_ROOTS = new Set(['self', 'source', 'target', 'event', 'args']);
const EFFECT_ACTION_ROOTS = new Set(['self', 'source', 'target', 'event', 'args', 'area']);

function checkTriggerScope(
  node: TriggerNode,
  path: string,
  errors: string[],
): void {
  if ('event' in node) {
    if (node.left !== undefined) {
      checkValueScope(node.left, `${path}.left`, errors, EFFECT_TRIGGER_ROOTS, new Set());
    }
    if (node.right !== undefined) {
      checkValueScope(node.right, `${path}.right`, errors, EFFECT_TRIGGER_ROOTS, new Set());
    }
    if (node.probe !== undefined) {
      const ref = node.probe;
      if (typeof ref !== 'string' && ref.args) {
        for (const [key, value] of Object.entries(ref.args)) {
          checkValueScope(value, `${path}.probe.args.${key}`, errors, EFFECT_TRIGGER_ROOTS, new Set());
        }
      }
    }
    return;
  }
  if (node.op === 'not') {
    checkTriggerScope(node.arg, `${path}.arg`, errors);
    return;
  }
  node.args.forEach((child, index) =>
    checkTriggerScope(child, `${path}.args[${index}]`, errors),
  );
}

function checkActionScope(
  action: Action,
  path: string,
  vars: ReadonlySet<string>,
  errors: string[],
): void {
  switch (action.op) {
    case 'damage':
      checkValueScope(action.target, `${path}.target`, errors, EFFECT_ACTION_ROOTS, vars);
      action.parts.forEach((part, index) => {
        if (typeof part.amount !== 'string') {
          checkValueScope(
            part.amount,
            `${path}.parts[${index}].amount`,
            errors,
            EFFECT_ACTION_ROOTS,
            vars,
          );
        }
      });
      break;
    case 'heal':
      checkValueScope(action.target, `${path}.target`, errors, EFFECT_ACTION_ROOTS, vars);
      if (typeof action.amount !== 'string') {
        checkValueScope(action.amount, `${path}.amount`, errors, EFFECT_ACTION_ROOTS, vars);
      }
      break;
    case 'forEach': {
      checkValueScope(action.over, `${path}.over`, errors, EFFECT_ACTION_ROOTS, vars);
      if (vars.has(action.as)) {
        errors.push(`${path}.as: loop variable $${action.as} already bound`);
      }
      const nextVars = new Set(vars);
      nextVars.add(action.as);
      action.actions.forEach((child, index) =>
        checkActionScope(child, `${path}.actions[${index}]`, nextVars, errors),
      );
      break;
    }
  }
}

function validateDefinition(
  definition: EffectDefinition,
  source: string,
  options: LoadEffectsOptions,
): string[] {
  const errors: string[] = [];
  if (definition.ruleset !== '2024') {
    errors.push(`${source}: unsupported ruleset ${definition.ruleset}`);
  }

  const events = collectTriggerEvents(definition.trigger);
  if (events.length === 0) {
    errors.push(`${source}: trigger must contain at least one event leaf`);
  }

  checkTrigger(
    definition.trigger,
    `${source}: trigger`,
    0,
    { nodes: 0 },
    errors,
    options.probes,
  );
  checkTriggerScope(definition.trigger, `${source}: trigger`, errors);
  const actionCounter = { actions: 0 };
  definition.actions.forEach((action, index) => {
    checkAction(action, `${source}: actions[${index}]`, 0, actionCounter, errors, options.probes);
    checkActionScope(action, `${source}: actions[${index}]`, new Set(), errors);
  });
  errors.push(
    ...validateActionList(definition.actions, `${source}: actions`, {
      allowedRoots: EFFECT_ACTION_ROOTS,
      probes: options.probes,
      conditionIds: options.conditionIds,
      areaEffectIds: options.areaEffectIds,
    }),
  );
  return errors;
}

export class EffectLoadError extends Error {
  readonly errors: string[];

  constructor(errors: string[]) {
    super(`Effect load failed:\n${errors.join('\n')}`);
    this.name = 'EffectLoadError';
    this.errors = errors;
  }
}

/** 读取目录内所有 effect JSON（按文件名排序），校验并返回定义列表。 */
export function loadEffectDefinitionsFromDirectory(
  directory: string,
  options: LoadEffectsOptions = {},
): EffectDefinition[] {
  const files = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => entry.name)
    .sort();

  const errors: string[] = [];
  const definitions: EffectDefinition[] = [];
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
    const parsed = EffectDefinitionSchema.safeParse(raw);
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
      errors.push(`${file}: duplicate effect id ${definition.id} (also in ${duplicate})`);
      continue;
    }
    seen.set(definition.id, file);
    errors.push(...validateDefinition(definition, file, options));
    definitions.push(definition);
  }

  if (errors.length > 0) {
    throw new EffectLoadError(errors);
  }
  return definitions;
}

export function loadEffectRegistryFromDirectory(
  directory: string,
  options: LoadEffectsOptions = {},
): EffectRegistry {
  return createEffectRegistry(loadEffectDefinitionsFromDirectory(directory, options));
}

export const BUILTIN_EFFECTS_DIR = join(BUILTIN_PACK_DIR, 'effects');

export function loadBuiltinEffectRegistry(options: LoadEffectsOptions = {}): EffectRegistry {
  return loadEffectRegistryFromDirectory(BUILTIN_EFFECTS_DIR, options);
}
