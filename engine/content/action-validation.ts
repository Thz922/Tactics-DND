import type { AmountExpr, Action, ValueExpr } from '../../shared/effect.ts';
import { parseDiceExpression } from '../core/dice/index.ts';
import { checkValueScope } from './value-scope.ts';

export interface ActionResultRefs {
  probes?: { get(id: string): unknown };
  conditionIds?: ReadonlySet<string>;
  areaEffectIds?: ReadonlySet<string>;
}

export interface ValidateActionsOptions extends ActionResultRefs {
  allowedRoots: ReadonlySet<string>;
  boundVariables?: ReadonlySet<string>;
  maxActions?: number;
  maxDepth?: number;
}

function checkDice(amount: string, path: string, errors: string[]): void {
  const parsed = parseDiceExpression(amount);
  if (!parsed.ok) {
    errors.push(`${path}: invalid dice expression (${parsed.reason})`);
  }
}

function checkAmount(
  amount: AmountExpr,
  path: string,
  vars: ReadonlySet<string>,
  errors: string[],
  options: ValidateActionsOptions,
): void {
  if (typeof amount === 'string') {
    checkDice(amount, path, errors);
    return;
  }
  checkValue(amount, path, vars, errors, options);
}

function checkValue(
  expr: ValueExpr,
  path: string,
  vars: ReadonlySet<string>,
  errors: string[],
  options: ValidateActionsOptions,
): void {
  checkValueScope(expr, path, errors, options.allowedRoots, vars);
  checkEmbeddedProbes(expr, path, errors, options);
}

function probeRefsInValue(expr: ValueExpr): Array<{ path: string; probe: string; args?: Record<string, ValueExpr> }> {
  const found: Array<{ path: string; probe: string; args?: Record<string, ValueExpr> }> = [];
  const visit = (value: ValueExpr, path: string): void => {
    if (value === null || typeof value !== 'object') {
      return;
    }
    if ('probe' in value) {
      const ref = value.probe;
      if (typeof ref === 'string') {
        found.push({ path, probe: ref });
      } else {
        found.push({ path, probe: ref.id, args: ref.args });
        for (const [key, arg] of Object.entries(ref.args ?? {})) {
          visit(arg, `${path}.args.${key}`);
        }
      }
      return;
    }
    if ('op' in value) {
      value.args.forEach((arg, index) => visit(arg, `${path}.args[${index}]`));
    }
  };
  visit(expr, '');
  return found;
}

function checkEmbeddedProbes(
  expr: ValueExpr,
  path: string,
  errors: string[],
  options: ValidateActionsOptions,
): void {
  if (!options.probes) {
    return;
  }
  for (const ref of probeRefsInValue(expr)) {
    if (!options.probes.get(ref.probe)) {
      errors.push(`${path}${ref.path}.probe: unknown probe id ${ref.probe}`);
    }
  }
}

function checkAction(
  action: Action,
  path: string,
  depth: number,
  vars: ReadonlySet<string>,
  errors: string[],
  options: ValidateActionsOptions,
  counter: { count: number },
): void {
  counter.count += 1;
  if (counter.count > (options.maxActions ?? 500)) {
    errors.push(`${path}: action count limit exceeded`);
    return;
  }
  if (depth > (options.maxDepth ?? 8)) {
    errors.push(`${path}: action depth limit exceeded`);
    return;
  }
  const refs = options;
  switch (action.op) {
    case 'damage':
      checkValue(action.target, `${path}.target`, vars, errors, refs);
      action.parts.forEach((part, index) =>
        checkAmount(part.amount, `${path}.parts[${index}].amount`, vars, errors, refs),
      );
      break;
    case 'heal':
      checkValue(action.target, `${path}.target`, vars, errors, refs);
      checkAmount(action.amount, `${path}.amount`, vars, errors, refs);
      break;
    case 'forEach': {
      checkValue(action.over, `${path}.over`, vars, errors, refs);
      if (vars.has(action.as)) {
        errors.push(`${path}.as: loop variable $${action.as} already bound`);
      }
      const nextVars = new Set(vars);
      nextVars.add(action.as);
      action.actions.forEach((child, index) =>
        checkAction(child, `${path}.actions[${index}]`, depth + 1, nextVars, errors, refs, counter),
      );
      break;
    }
    case 'applyCondition':
      checkValue(action.target, `${path}.target`, vars, errors, refs);
      if (action.level !== undefined) {
        checkValue(action.level, `${path}.level`, vars, errors, refs);
      }
      if (refs.conditionIds && !refs.conditionIds.has(action.conditionId)) {
        errors.push(`${path}.conditionId: unknown condition ${action.conditionId}`);
      }
      if (action.duration?.kind === 'instant') {
        errors.push(`${path}.duration: persistent condition duration cannot be instant`);
      }
      break;
    case 'changeConditionLevel':
      checkValue(action.target, `${path}.target`, vars, errors, refs);
      checkValue(action.value, `${path}.value`, vars, errors, refs);
      if (refs.conditionIds && !refs.conditionIds.has(action.conditionId)) {
        errors.push(`${path}.conditionId: unknown condition ${action.conditionId}`);
      }
      break;
    case 'removeCondition':
      checkValue(action.target, `${path}.target`, vars, errors, refs);
      if (refs.conditionIds && !refs.conditionIds.has(action.conditionId)) {
        errors.push(`${path}.conditionId: unknown condition ${action.conditionId}`);
      }
      break;
    case 'createAreaEffect':
      checkValue(action.origin, `${path}.origin`, vars, errors, refs);
      checkValue(action.cells, `${path}.cells`, vars, errors, refs);
      if (action.sourceId !== undefined) {
        checkValue(action.sourceId, `${path}.sourceId`, vars, errors, refs);
      }
      if (refs.areaEffectIds && !refs.areaEffectIds.has(action.areaId)) {
        errors.push(`${path}.areaId: unknown area effect ${action.areaId}`);
      }
      if (action.duration?.kind === 'instant') {
        errors.push(`${path}.duration: persistent area effect duration cannot be instant`);
      }
      break;
    case 'moveAreaEffect':
      checkValue(action.target, `${path}.target`, vars, errors, refs);
      checkValue(action.origin, `${path}.origin`, vars, errors, refs);
      checkValue(action.cells, `${path}.cells`, vars, errors, refs);
      break;
    case 'removeAreaEffect':
      checkValue(action.target, `${path}.target`, vars, errors, refs);
      break;
    case 'pushUnit':
      checkValue(action.target, `${path}.target`, vars, errors, refs);
      checkValue(action.origin, `${path}.origin`, vars, errors, refs);
      checkValue(action.distanceFt, `${path}.distanceFt`, vars, errors, refs);
      break;
    case 'damageObject':
      checkValue(action.target, `${path}.target`, vars, errors, refs);
      checkAmount(action.amount, `${path}.amount`, vars, errors, refs);
      break;
  }
}

export function validateActionList(
  actions: readonly Action[],
  path: string,
  options: ValidateActionsOptions,
): string[] {
  const errors: string[] = [];
  const counter = { count: 0 };
  actions.forEach((action, index) => {
    checkAction(
      action,
      `${path}[${index}]`,
      options.boundVariables && options.boundVariables.size > 0 ? 0 : 0,
      options.boundVariables ?? new Set(),
      errors,
      options,
      counter,
    );
  });
  return errors;
}
