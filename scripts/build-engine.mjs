// 构建发布版引擎 sidecar：
// esbuild 打包 engine/main.ts -> main.cjs，再把 Node 运行时与 main.cjs 放到
// src-tauri/binaries/engine/，由 Tauri bundle.resources 外置复制到应用资源目录。
// 内置资源包不嵌入引擎，发布版由 Tauri 通过 --pack-dir 传入外置目录。
import { copyFileSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const distDir = join(root, 'engine', 'dist');
const outDir = join(root, 'src-tauri', 'binaries', 'engine');
const bundledEntry = join(distDir, 'main.cjs');

mkdirSync(distDir, { recursive: true });
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

await build({
  absWorkingDir: root,
  entryPoints: [join(root, 'engine', 'main.ts')],
  outfile: bundledEntry,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  legalComments: 'none',
  logLevel: 'info',
});

copyFileSync(bundledEntry, join(outDir, 'main.cjs'));
copyFileSync(process.execPath, join(outDir, 'engine.exe'));

const mib = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MiB`;
console.log(`engine runtime: ${join(outDir, 'engine.exe')} (${mib(statSync(join(outDir, 'engine.exe')).size)})`);
console.log(`engine script:  ${join(outDir, 'main.cjs')} (${mib(statSync(join(outDir, 'main.cjs')).size)})`);
