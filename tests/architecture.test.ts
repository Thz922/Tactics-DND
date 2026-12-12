import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const CORE_DIR = fileURLToPath(new URL('../engine/core', import.meta.url));

const BANNED: Array<{ name: string; pattern: RegExp }> = [
  { name: 'node:fs', pattern: /from\s+['"]node:fs/ },
  { name: 'node:net', pattern: /from\s+['"]node:net/ },
  { name: 'node:http', pattern: /from\s+['"]node:http/ },
  { name: 'node:crypto', pattern: /from\s+['"]node:crypto/ },
  { name: 'require()', pattern: /\brequire\s*\(/ },
  { name: 'Math.random', pattern: /\bMath\.random\b/ },
  { name: 'Date.now', pattern: /\bDate\.now\b/ },
  { name: 'performance.now', pattern: /\bperformance\.now\b/ },
  { name: 'new Date', pattern: /\bnew\s+Date\b/ },
];

function listTypeScriptFiles(dir: string): string[] {
  const files: string[] = [];

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...listTypeScriptFiles(path));
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      files.push(path);
    }
  }

  return files;
}

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/\/\/[^\n]*/g, '');
}

describe('architecture: engine/core purity', () => {
  it('forbids I/O, network, wall clock, and Math.random', () => {
    const violations: string[] = [];

    for (const file of listTypeScriptFiles(CORE_DIR)) {
      const code = stripComments(readFileSync(file, 'utf8'));
      for (const rule of BANNED) {
        if (rule.pattern.test(code)) {
          violations.push(`${file}: ${rule.name}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
