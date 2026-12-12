/**
 * 状态哈希：对规范化 JSON 做 FNV-1a 32 位哈希。
 *
 * 不使用 node:crypto，保证 UI 与引擎在不同环境中算出同一结果。
 * 规范化规则：对象键按字典序排序，数组保持顺序，其余按 JSON 语义。
 */

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }

  if (Array.isArray(value)) {
    return '[' + value.map((item) => canonicalJson(item)).join(',') + ']';
  }

  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  const body = keys
    .map((key) => JSON.stringify(key) + ':' + canonicalJson(record[key]))
    .join(',');

  return '{' + body + '}';
}

const FNV_OFFSET_BASIS = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

export function fnv1a32(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let hash = FNV_OFFSET_BASIS;

  for (const byte of bytes) {
    hash ^= byte;
    hash = Math.imul(hash, FNV_PRIME);
  }

  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function hashState(value: unknown): string {
  return fnv1a32(canonicalJson(value));
}
