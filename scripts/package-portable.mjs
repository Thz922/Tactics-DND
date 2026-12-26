// 组装 Windows 便携测试包：TacticsDND.exe + 外置引擎 sidecar + 外置资源包 + 许可文件。
// 用法：npm run app:build 后执行 npm run package:portable [-- --zip]
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const version = pkg.version;
const releaseExe = join(root, 'src-tauri', 'target', 'release', 'TacticsDND.exe');
const engineDir = join(root, 'src-tauri', 'binaries', 'engine');
const packDir = join(root, 'packs', 'builtin', 'dnd_5e');
const releaseRoot = join(root, 'release');
const outDir = join(releaseRoot, `TacticsDND-${version}-win64`);

if (!existsSync(releaseExe)) {
  console.error(`未找到发布版外壳：${releaseExe}`);
  console.error('请先运行 npm run app:build 完成 Tauri 发布构建。');
  process.exit(1);
}
if (!existsSync(join(engineDir, 'engine.exe')) || !existsSync(join(engineDir, 'main.cjs'))) {
  console.error(`未找到打包的引擎：${engineDir}`);
  console.error('请先运行 npm run engine:bundle（npm run app:build 会自动执行）。');
  process.exit(1);
}
if (!existsSync(join(packDir, 'pack.json'))) {
  console.error(`未找到内置示例资源包：${packDir}`);
  process.exit(1);
}

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
cpSync(releaseExe, join(outDir, 'TacticsDND.exe'));
cpSync(engineDir, join(outDir, 'engine'), { recursive: true });
cpSync(packDir, join(outDir, 'packs', 'builtin', 'dnd_5e'), { recursive: true });

const licenseDir = join(outDir, 'licenses');
mkdirSync(licenseDir, { recursive: true });
for (const file of ['LICENSE', 'CONTENT-LICENSE.md', 'THIRD_PARTY_NOTICES.md']) {
  cpSync(join(root, file), join(licenseDir, file));
}

writeFileSync(
  join(outDir, 'TESTING.txt'),
  [
    `Tactics DND ${version} — Windows x64 测试版`,
    '',
    '本版本为未正式发布的测试构建，功能、存档与联机协议可能变化。',
    '直接双击 TacticsDND.exe 启动；请勿单独移动 exe，engine/ 与 packs/ 需保持同级目录。',
    '',
    '系统要求：Windows 10/11 x64；WebView2 Runtime（首次启动如缺失请按提示安装）。',
    '测试数据目录：%APPDATA%\\com.tactical5e.dev（卸载后不会自动删除）。',
    '本地联机房主需允许 Windows 防火墙通过引擎的本地网络端口。',
    '',
    '许可与署名：见 licenses/ 目录（代码 MIT；原创内容 CC BY-NC-SA 4.0；',
    'SRD 5.2.1 衍生内容 CC-BY-4.0；占位与原创 SVG 素材 CC0）。',
    '本软件非官方作品，与 Wizards of the Coast LLC 无关。',
    '',
  ].join('\r\n'),
  'utf8',
);

console.log(`portable package: ${outDir}`);
if (process.argv.includes('--zip')) {
  const zipPath = join(releaseRoot, `TacticsDND-${version}-win64.zip`);
  const escapedDir = outDir.replaceAll("'", "''");
  const escapedZip = zipPath.replaceAll("'", "''");
  const result = spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-Command',
      `Compress-Archive -LiteralPath '${escapedDir}' -DestinationPath '${escapedZip}' -Force`,
    ],
    { stdio: 'inherit' },
  );
  if (result.status !== 0) {
    console.error('zip 创建失败；可手动压缩上方目录。');
    process.exit(result.status ?? 1);
  }
  console.log(`portable zip:     ${zipPath}`);
}
