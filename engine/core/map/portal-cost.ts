import type { PortalCostExpr } from '../../../shared/map.ts';

export interface PortalCostVariables {
  layerHeight: number;
  l2Distance: number;
}

export type PortalCostResult =
  | { ok: true; value: number }
  | { ok: false; reason: string };

/** 求值传送点移动消耗表达式（纯函数，结果必须为非负整数英尺）。 */
export function evaluatePortalCost(
  expr: PortalCostExpr,
  vars: PortalCostVariables,
): PortalCostResult {
  const evaluate = (node: PortalCostExpr): PortalCostResult => {
    if (typeof node === 'number') {
      if (!Number.isFinite(node)) {
        return { ok: false, reason: 'PORTAL_COST_INVALID_NUMBER' };
      }
      return { ok: true, value: node };
    }
    if ('ref' in node) {
      if (node.ref === '$layerHeight') {
        return { ok: true, value: vars.layerHeight };
      }
      return { ok: true, value: vars.l2Distance };
    }
    const values: number[] = [];
    for (const arg of node.args) {
      const resolved = evaluate(arg);
      if (!resolved.ok) {
        return resolved;
      }
      values.push(resolved.value);
    }
    switch (node.op) {
      case 'floor':
        return { ok: true, value: Math.floor(values[0] ?? 0) };
      case 'ceil':
        return { ok: true, value: Math.ceil(values[0] ?? 0) };
      case 'round':
        return { ok: true, value: Math.round(values[0] ?? 0) };
      case 'min':
        return { ok: true, value: Math.min(...values) };
      case 'max':
        return { ok: true, value: Math.max(...values) };
      default:
        break;
    }
    let acc = values[0] ?? 0;
    for (let i = 1; i < values.length; i += 1) {
      const value = values[i] ?? 0;
      switch (node.op) {
        case 'add':
          acc += value;
          break;
        case 'sub':
          acc -= value;
          break;
        case 'mul':
          acc *= value;
          break;
        case 'div':
          if (value === 0) {
            return { ok: false, reason: 'PORTAL_COST_DIVISION_BY_ZERO' };
          }
          acc = Math.floor(acc / value);
          break;
      }
    }
    return { ok: true, value: acc };
  };
  const result = evaluate(expr);
  if (!result.ok) {
    return result;
  }
  if (!Number.isFinite(result.value) || !Number.isInteger(result.value)) {
    return { ok: false, reason: 'PORTAL_COST_NOT_INTEGER' };
  }
  if (result.value < 0) {
    return { ok: false, reason: 'PORTAL_COST_NEGATIVE' };
  }
  return result;
}

/** 校验表达式仅使用允许的引用，且一元舍入运算只接收一个参数。 */
export function validatePortalCostExpr(expr: PortalCostExpr): string | null {
  if (typeof expr === 'number') {
    return Number.isFinite(expr) && expr >= 0 ? null : 'PORTAL_COST_INVALID_NUMBER';
  }
  if ('ref' in expr) {
    return expr.ref === '$layerHeight' || expr.ref === '$l2Distance'
      ? null
      : `PORTAL_COST_UNKNOWN_REF:${String(expr.ref)}`;
  }
  if (
    (expr.op === 'floor' || expr.op === 'ceil' || expr.op === 'round') &&
    expr.args.length !== 1
  ) {
    return `PORTAL_COST_ARITY:${expr.op}`;
  }
  for (const arg of expr.args) {
    const problem = validatePortalCostExpr(arg);
    if (problem) {
      return problem;
    }
  }
  return null;
}
