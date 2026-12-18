import type {
  CompareOp,
  TriggerLeaf,
  TriggerNode,
} from '../../../shared/effect.ts';
import type { JsonValue } from '../../../shared/probe.ts';
import type { BattleState } from '../loop/contract.ts';
import type { EffectEvaluationContext } from './contract.ts';
import { resolveProbeRef, resolveValueExpr } from './value.ts';

export type TriggerResult =
  | { ok: true; value: boolean }
  | { ok: false; reason: string };

function eventKindOf(event: unknown): string | null {
  if (typeof event !== 'object' || event === null) {
    return null;
  }
  const kind = (event as { kind?: unknown }).kind;
  return typeof kind === 'string' ? kind : null;
}

function leafEventMatches(leaf: TriggerLeaf, eventKind: string | null): boolean {
  if (eventKind === null) {
    return false;
  }
  if (typeof leaf.event === 'string') {
    return leaf.event === eventKind;
  }
  return leaf.event.includes(eventKind);
}

function compareValues(left: JsonValue, op: CompareOp, right: JsonValue): TriggerResult {
  if (op === 'eq' || op === 'neq') {
    const equal = JSON.stringify(left) === JSON.stringify(right);
    return { ok: true, value: op === 'eq' ? equal : !equal };
  }
  if (typeof left !== 'number' || typeof right !== 'number') {
    if (typeof left === 'string' && typeof right === 'string') {
      switch (op) {
        case 'lt':
          return { ok: true, value: left < right };
        case 'lte':
          return { ok: true, value: left <= right };
        case 'gt':
          return { ok: true, value: left > right };
        case 'gte':
          return { ok: true, value: left >= right };
      }
    }
    return { ok: false, reason: `COMPARE_TYPE_MISMATCH:${op}` };
  }
  switch (op) {
    case 'lt':
      return { ok: true, value: left < right };
    case 'lte':
      return { ok: true, value: left <= right };
    case 'gt':
      return { ok: true, value: left > right };
    case 'gte':
      return { ok: true, value: left >= right };
  }
}

function evaluateLeaf<S extends BattleState, E>(
  leaf: TriggerLeaf,
  ctx: EffectEvaluationContext<S, E>,
): TriggerResult {
  if (!leafEventMatches(leaf, eventKindOf(ctx.event))) {
    return { ok: true, value: false };
  }

  if (leaf.probe !== undefined) {
    const resolved = resolveProbeRef(leaf.probe, ctx);
    if (!resolved.ok) {
      return { ok: false, reason: resolved.reason };
    }
    if (typeof resolved.value !== 'boolean') {
      return { ok: false, reason: 'TRIGGER_PROBE_REQUIRES_BOOLEAN' };
    }
    return { ok: true, value: resolved.value };
  }

  if (leaf.cmp !== undefined) {
    if (leaf.left === undefined || leaf.right === undefined) {
      return { ok: false, reason: 'TRIGGER_COMPARISON_INCOMPLETE' };
    }
    const left = resolveValueExpr(leaf.left, ctx);
    if (!left.ok) {
      return left;
    }
    const right = resolveValueExpr(leaf.right, ctx);
    if (!right.ok) {
      return right;
    }
    return compareValues(left.value, leaf.cmp, right.value);
  }

  return { ok: true, value: true };
}

/** 在当前事件上下文中求值 TriggerNode 树。 */
export function evaluateTrigger<S extends BattleState, E>(
  node: TriggerNode,
  ctx: EffectEvaluationContext<S, E>,
): TriggerResult {
  if ('event' in node) {
    return evaluateLeaf(node, ctx);
  }

  switch (node.op) {
    case 'not': {
      const child = evaluateTrigger(node.arg, ctx);
      return child.ok ? { ok: true, value: !child.value } : child;
    }
    case 'all': {
      for (const child of node.args) {
        const result = evaluateTrigger(child, ctx);
        if (!result.ok) {
          return result;
        }
        if (!result.value) {
          return { ok: true, value: false };
        }
      }
      return { ok: true, value: true };
    }
    case 'any': {
      for (const child of node.args) {
        const result = evaluateTrigger(child, ctx);
        if (!result.ok) {
          return result;
        }
        if (result.value) {
          return { ok: true, value: true };
        }
      }
      return { ok: true, value: false };
    }
  }
}

/** 收集 trigger 树叶子订阅的事件 kind（loader/快速过滤使用）。 */
export function collectTriggerEvents(node: TriggerNode): string[] {
  const events = new Set<string>();
  const visit = (current: TriggerNode): void => {
    if ('event' in current) {
      if (typeof current.event === 'string') {
        events.add(current.event);
      } else {
        for (const event of current.event) {
          events.add(event);
        }
      }
      return;
    }
    if (current.op === 'not') {
      visit(current.arg);
      return;
    }
    for (const child of current.args) {
      visit(child);
    }
  };
  visit(node);
  return [...events].sort();
}
