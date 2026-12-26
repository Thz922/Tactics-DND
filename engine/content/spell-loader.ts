import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { Action, ValueExpr } from '../../shared/effect.ts';
import {
  ScaledAmountSchema,
  SpellDefinitionSchema,
  type ScaledAmount,
  type SpellAction,
  type SpellAmountExpr,
  type SpellDefinition,
} from '../../shared/spell.ts';
import {
  diceCountOfTerms,
  parseDiceExpression,
} from '../core/dice/index.ts';
import type { EffectRegistry } from '../core/effects/contract.ts';
import {
  createSpellRegistry,
  type SpellRegistry,
} from '../core/spells/contract.ts';
import { checkValueScope } from './value-scope.ts';
import { validateActionList } from './action-validation.ts';
import type { ProbeLookup } from './condition-loader.ts';

export interface LoadSpellsOptions {
  effects: EffectRegistry;
  itemIds: ReadonlySet<string>;
  itemTags?: ReadonlyMap<string, ReadonlySet<string>>;
  probes?: ProbeLookup;
  conditionIds?: ReadonlySet<string>;
  areaEffectIds?: ReadonlySet<string>;
}

export class SpellLoadError extends Error {
  readonly errors: string[];

  constructor(errors: string[]) {
    super(`Spell load failed:\n${errors.join('\n')}`);
    this.name = 'SpellLoadError';
    this.errors = errors;
  }
}

const SPELL_ROOTS = new Set([
  'self',
  'source',
  'target',
  'targets',
  'area',
  'args',
  'spell',
]);

const MAX_SPELL_TOTAL_DICE = 400;

function isScaledAmount(amount: SpellAmountExpr): amount is ScaledAmount {
  return typeof amount === 'object' && amount !== null && 'base' in amount;
}

function checkDiceString(text: string, path: string, errors: string[]): number {
  const parsed = parseDiceExpression(text);
  if (!parsed.ok) {
    errors.push(`${path}: invalid dice expression (${parsed.reason})`);
    return 0;
  }
  return diceCountOfTerms(parsed.terms);
}

function checkValue(
  expr: ValueExpr,
  path: string,
  vars: ReadonlySet<string>,
  errors: string[],
): void {
  checkValueScope(expr, path, errors, SPELL_ROOTS, vars);
}

function checkScaledAmount(
  amount: ScaledAmount,
  path: string,
  spellLevel: number,
  vars: ReadonlySet<string>,
  errors: string[],
): void {
  const baseDice = checkDiceString(amount.base, `${path}.base`, errors);
  if (amount.bonus !== undefined) {
    checkValue(amount.bonus, `${path}.bonus`, vars, errors);
  }
  if (!amount.scaling) {
    if (baseDice > MAX_SPELL_TOTAL_DICE) {
      errors.push(`${path}: too many dice`);
    }
    return;
  }
  if (amount.scaling.metric === 'slotLevel') {
    if (spellLevel < 1) {
      errors.push(`${path}.scaling: slotLevel scaling requires level >= 1`);
    }
    const stepDice = checkDiceString(amount.scaling.perStep, `${path}.scaling.perStep`, errors);
    const maxSteps = Math.max(0, 9 - spellLevel);
    if (maxSteps > 16 || baseDice + stepDice * maxSteps > MAX_SPELL_TOTAL_DICE) {
      errors.push(`${path}.scaling: scaled dice exceed limits`);
    }
    return;
  }
  if (spellLevel !== 0) {
    errors.push(`${path}.scaling: characterLevel scaling requires a cantrip (level 0)`);
  }
  let previous = 0;
  for (const [index, threshold] of amount.scaling.thresholds.entries()) {
    if (threshold <= previous) {
      errors.push(`${path}.scaling.thresholds[${index}]: thresholds must be strictly increasing`);
    }
    previous = threshold;
  }
  const stepDice = checkDiceString(amount.scaling.perStep, `${path}.scaling.perStep`, errors);
  if (baseDice + stepDice * amount.scaling.thresholds.length > MAX_SPELL_TOTAL_DICE) {
    errors.push(`${path}.scaling: scaled dice exceed limits`);
  }
}

function checkSpellAmount(
  amount: SpellAmountExpr,
  path: string,
  spellLevel: number,
  vars: ReadonlySet<string>,
  errors: string[],
): void {
  if (typeof amount === 'string') {
    checkDiceString(amount, path, errors);
    return;
  }
  if (isScaledAmount(amount)) {
    checkScaledAmount(amount, path, spellLevel, vars, errors);
    return;
  }
  checkValue(amount, path, vars, errors);
}

function checkSpellAction(
  action: SpellAction,
  path: string,
  spellLevel: number,
  vars: ReadonlySet<string>,
  errors: string[],
  options: LoadSpellsOptions,
): void {
  switch (action.op) {
    case 'damage':
      checkValue(action.target, `${path}.target`, vars, errors);
      action.parts.forEach((part, index) =>
        checkSpellAmount(
          part.amount,
          `${path}.parts[${index}].amount`,
          spellLevel,
          vars,
          errors,
        ),
      );
      break;
    case 'heal':
      checkValue(action.target, `${path}.target`, vars, errors);
      checkSpellAmount(action.amount, `${path}.amount`, spellLevel, vars, errors);
      break;
    case 'forEach': {
      const over = action.over;
      const isAreaList =
        typeof over === 'object' &&
        over !== null &&
        'ref' in over &&
        (over.ref === '$area.units' || over.ref === '$area.objects');
      const isTargets =
        typeof over === 'object' &&
        over !== null &&
        'ref' in over &&
        over.ref === '$targets';
      if (!isAreaList && !isTargets) {
        errors.push(`${path}.over: spell forEach requires $area.units, $area.objects or $targets`);
      }
      checkValue(over, `${path}.over`, vars, errors);
      if (vars.has(action.as)) {
        errors.push(`${path}.as: loop variable $${action.as} already bound`);
      }
      const nextVars = new Set(vars);
      nextVars.add(action.as);
      action.actions.forEach((child, index) =>
        checkSpellAction(
          child,
          `${path}.actions[${index}]`,
          spellLevel,
          nextVars,
          errors,
          options,
        ),
      );
      break;
    }
    default: {
      errors.push(
        ...validateActionList([action as unknown as Action], path, {
          allowedRoots: SPELL_ROOTS,
          boundVariables: vars,
          probes: options.probes,
          conditionIds: options.conditionIds,
          areaEffectIds: options.areaEffectIds,
          maxActions: 1,
        }),
      );
      break;
    }
  }
}

function checkEffectRefActions(
  actions: unknown,
  path: string,
  errors: string[],
): void {
  const visitExpr = (
    expr: ValueExpr,
    exprPath: string,
    vars: ReadonlySet<string>,
  ): void => {
    checkValue(expr, exprPath, vars, errors);
  };
  const visit = (
    action: {
      op: string;
      target?: unknown;
      amount?: unknown;
      parts?: Array<{ amount?: unknown }>;
      over?: unknown;
      as?: string;
      actions?: unknown[];
    },
    actionPath: string,
    vars: ReadonlySet<string>,
  ): void => {
    if (action.target !== undefined) {
      visitExpr(action.target as ValueExpr, `${actionPath}.target`, vars);
    }
    if (typeof action.amount === 'string') {
      // dice strings validated by effect loader
    } else if (action.amount !== undefined) {
      visitExpr(action.amount as ValueExpr, `${actionPath}.amount`, vars);
    }
    if (Array.isArray(action.parts)) {
      action.parts.forEach((part, index) => {
        if (typeof part.amount !== 'string' && part.amount !== undefined) {
          visitExpr(part.amount as ValueExpr, `${actionPath}.parts[${index}].amount`, vars);
        }
      });
    }
    if (action.over !== undefined) {
      visitExpr(action.over as ValueExpr, `${actionPath}.over`, vars);
    }
    if (Array.isArray(action.actions)) {
      const nextVars = new Set(vars);
      if (typeof action.as === 'string') {
        nextVars.add(action.as);
      }
      action.actions.forEach((child, index) =>
        visit(child as Parameters<typeof visit>[0], `${actionPath}.actions[${index}]`, nextVars),
      );
    }
  };
  if (!Array.isArray(actions)) {
    return;
  }
  actions.forEach((action, index) =>
    visit(action as Parameters<typeof visit>[0], `${path}[${index}]`, new Set()),
  );
}

function validateDefinition(
  definition: SpellDefinition,
  source: string,
  options: LoadSpellsOptions,
): string[] {
  const errors: string[] = [];
  if (definition.ruleset !== undefined && definition.ruleset !== '2024') {
    errors.push(`${source}: unsupported ruleset ${definition.ruleset}`);
  }
  const material = definition.components.material;
  if (material?.itemId) {
    if (!options.itemIds.has(material.itemId)) {
      errors.push(`${source}: components.material.itemId: unknown item ${material.itemId}`);
    } else if (material.tags && options.itemTags) {
      const tags = options.itemTags.get(material.itemId);
      if (tags) {
        for (const tag of material.tags) {
          if (!tags.has(tag)) {
            errors.push(
              `${source}: components.material.tags: item ${material.itemId} lacks tag ${tag}`,
            );
          }
        }
      }
    }
  }

  const clauseIds = new Set<string>();
  definition.effects.forEach((clause, clauseIndex) => {
    const clausePath = `${source}: effects[${clauseIndex}]`;
    if (clauseIds.has(clause.id)) {
      errors.push(`${clausePath}.id: duplicate clause id ${clause.id}`);
    }
    clauseIds.add(clause.id);
    if (clause.condition !== undefined) {
      checkValue(clause.condition, `${clausePath}.condition`, new Set(), errors);
    }
    if (clause.actions) {
      clause.actions.forEach((action, actionIndex) =>
        checkSpellAction(
          action,
          `${clausePath}.actions[${actionIndex}]`,
          definition.level,
          new Set(),
          errors,
          options,
        ),
      );
    }
    if (clause.effectId) {
      const referenced = options.effects.get(clause.effectId);
      if (!referenced) {
        errors.push(`${clausePath}.effectId: unknown effect ${clause.effectId}`);
      } else {
        checkEffectRefActions(referenced.actions, `${clausePath}.effect(${clause.effectId})`, errors);
        errors.push(
          ...validateActionList(
            referenced.actions,
            `${clausePath}.effect(${clause.effectId})`,
            {
              allowedRoots: new Set([...SPELL_ROOTS, 'event']),
              probes: options.probes,
              conditionIds: options.conditionIds,
              areaEffectIds: options.areaEffectIds,
            },
          ),
        );
      }
    }
  });

  return errors;
}

export function loadSpellDefinitionsFromDirectory(
  directory: string,
  options: LoadSpellsOptions,
): SpellDefinition[] {
  if (!existsSync(directory)) {
    return [];
  }
  const files = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => entry.name)
    .sort();

  const errors: string[] = [];
  const definitions: SpellDefinition[] = [];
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
    const parsed = SpellDefinitionSchema.safeParse(raw);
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
      errors.push(`${file}: duplicate spell id ${definition.id} (also in ${duplicate})`);
      continue;
    }
    seen.set(definition.id, file);
    errors.push(...validateDefinition(definition, file, options));
    definitions.push(definition);
  }

  if (errors.length > 0) {
    throw new SpellLoadError(errors);
  }
  return definitions;
}

export function loadSpellRegistryFromDirectory(
  directory: string,
  options: LoadSpellsOptions,
): SpellRegistry {
  return createSpellRegistry(loadSpellDefinitionsFromDirectory(directory, options));
}

// 保留 ScaledAmountSchema 导出供 smoke/工具直接解析临时内容。
export { ScaledAmountSchema };
