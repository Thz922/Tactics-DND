// 组装 Windows 预发布产物到 release_package/<version>/（不生成 zip）：
//   npm run app:build 后执行 npm run package:release
// 便携版：TacticsDND-<version>-win64/（外壳 exe + 外置引擎 + 外置资源包 + 许可 + 使用说明）
// 安装包：TacticsDND-<version>-win64-setup.exe（NSIS，资源已内置）
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const version = pkg.version;

const releaseExe = join(root, 'src-tauri', 'target', 'release', 'TacticsDND.exe');
const engineDir = join(root, 'src-tauri', 'binaries', 'engine');
const packDir = join(root, 'packs', 'builtin', 'dnd_5e');
const nsisDir = join(root, 'src-tauri', 'target', 'release', 'bundle', 'nsis');
const outputRoot = join(root, 'release_package', `v${version}`);
const portableName = `TacticsDND-${version}-win64`;
const portableDir = join(outputRoot, portableName);
const installerOut = join(outputRoot, `TacticsDND-${version}-win64-setup.exe`);

function fail(message) {
  console.error(message);
  process.exit(1);
}

function findInstaller() {
  if (!existsSync(nsisDir)) {
    return null;
  }
  const preferred = join(nsisDir, `TacticsDND_${version}_x64-setup.exe`);
  if (existsSync(preferred)) {
    return preferred;
  }
  const candidates = readdirSync(nsisDir)
    .filter((name) => name.toLowerCase().endsWith('.exe'))
    .filter((name) => name.toLowerCase().includes('setup'))
    .sort();
  return candidates.length > 0 ? join(nsisDir, candidates[0]) : null;
}

if (!existsSync(releaseExe)) {
  fail(`未找到发布版外壳：${releaseExe}\n请先运行 npm run app:build 完成 Tauri 发布构建。`);
}
if (
  !existsSync(join(engineDir, 'engine.exe')) ||
  !existsSync(join(engineDir, 'main.cjs'))
) {
  fail(`未找到打包的引擎：${engineDir}\n请先运行 npm run engine:bundle（npm run app:build 会自动执行）。`);
}
if (!existsSync(join(packDir, 'pack.json'))) {
  fail(`未找到内置示例资源包：${packDir}`);
}
const installerSrc = findInstaller();
if (!installerSrc) {
  fail(`未找到 NSIS 安装包：${nsisDir}\n请先运行 npm run app:build 完成 Tauri 打包。`);
}
for (const file of ['LICENSE', 'CONTENT-LICENSE.md', 'THIRD_PARTY_NOTICES.md']) {
  if (!existsSync(join(root, file))) {
    fail(`未找到许可文件：${join(root, file)}`);
  }
}

rmSync(outputRoot, { recursive: true, force: true });
mkdirSync(portableDir, { recursive: true });

cpSync(releaseExe, join(portableDir, 'TacticsDND.exe'));
cpSync(engineDir, join(portableDir, 'engine'), { recursive: true });
cpSync(packDir, join(portableDir, 'packs', 'builtin', 'dnd_5e'), { recursive: true });

const licenseDir = join(portableDir, 'licenses');
mkdirSync(licenseDir, { recursive: true });
for (const file of ['LICENSE', 'CONTENT-LICENSE.md', 'THIRD_PARTY_NOTICES.md']) {
  cpSync(join(root, file), join(licenseDir, file));
}

writeFileSync(
  join(portableDir, 'README.txt'),
  [
    `Tactics DND ${version} — Windows x64 预发布版（便携版）`,
    '',
    '本版本为预发布构建，功能、存档与联机协议可能变化。',
    '',
    '【启动】',
    '直接双击 TacticsDND.exe 启动应用。',
    '请勿单独移动 TacticsDND.exe：engine/、packs/ 与 licenses/ 必须与 exe 保持同级目录。',
    '整个文件夹可移动到任意位置，也可整体压缩为 zip 分发。',
    '',
    '【目录】',
    'TacticsDND.exe      桌面应用外壳（前端已内嵌）',
    'engine/             外置引擎 sidecar（engine.exe + main.cjs），必需',
    'packs/              外置资源包（packs/builtin/dnd_5e），必需',
    'licenses/           许可证、内容许可与第三方声明',
    '',
    '【系统要求】',
    'Windows 10/11 x64；WebView2 Runtime（首次启动如缺失请按提示安装）。',
    '',
    '【数据与联机】',
    '玩家数据目录：%APPDATA%\\com.tactical5e.dev（升级/卸载不会自动删除）。',
    '本地联机房主需允许 Windows 防火墙通过引擎的本地网络端口。',
    '',
    '【许可与署名】',
    '许可与署名详见 licenses/ 目录：代码 MIT；原创文档与内容 CC BY-NC-SA 4.0；',
    'SRD 5.2.1 衍生内容 CC-BY-4.0；占位与原创 SVG 素材 CC0。',
    '本软件为非官方独立作品，与 Wizards of the Coast LLC 无关。',
    '',
  ].join('\r\n'),
  'utf8',
);

cpSync(installerSrc, installerOut);

const mib = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MiB`;
const exeSize = statSync(join(portableDir, 'TacticsDND.exe')).size;
const installerSize = statSync(installerOut).size;
console.log(`portable dir:     ${portableDir}`);
console.log(`portable exe:     ${join(portableDir, 'TacticsDND.exe')} (${mib(exeSize)})`);
console.log(`installer:        ${installerOut} (${mib(installerSize)}, from ${installerSrc.replace(root + '/', '')})`);
console.log('未生成 zip：请按需手动压缩便携版目录。');
