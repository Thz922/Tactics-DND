import type { ProbeRef, ValueExpr } from '../../shared/effect.ts';

/**
 * 内容加载期的 ValueExpr 引用作用域检查。
 * 只做静态根 token 校验；值是否存在/是否为整数仍在运行期求值。
 */
export function checkValueScope(
  expr: ValueExpr,
  path: string,
  errors: string[],
  allowedRoots: ReadonlySet<string>,
  boundVariables: ReadonlySet<string>,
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
      return;
    }
    const root = expr.ref.slice(1).split('.')[0] ?? '';
    if (root.length === 0) {
      errors.push(`${path}: invalid ref ${expr.ref}`);
      return;
    }
    if (!allowedRoots.has(root) && !boundVariables.has(root)) {
      errors.push(`${path}: ref $${root} is not available in this scope`);
    }
    return;
  }
  if ('probe' in expr) {
    checkProbeScope(expr.probe, `${path}.probe`, errors, allowedRoots, boundVariables);
    return;
  }
  if ('op' in expr) {
    expr.args.forEach((arg, index) =>
      checkValueScope(arg, `${path}.args[${index}]`, errors, allowedRoots, boundVariables),
    );
  }
}

function checkProbeScope(
  ref: ProbeRef,
  path: string,
  errors: string[],
  allowedRoots: ReadonlySet<string>,
  boundVariables: ReadonlySet<string>,
): void {
  if (typeof ref === 'string') {
    return;
  }
  if (ref.args) {
    for (const [key, value] of Object.entries(ref.args)) {
      checkValueScope(value, `${path}.args.${key}`, errors, allowedRoots, boundVariables);
    }
  }
}
