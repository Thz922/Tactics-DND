# SETUP.md — 开发环境搭建

配套文档：[HANDOFF.md](HANDOFF.md)。本文只讲"怎么把机器准备到能跑"，不含设计决策。

目标平台：Windows 11（x86_64-pc-windows-msvc）。所有命令在 PowerShell 或 Git Bash 中执行均可，已注明差异。

---

## 1. 机型状态（勘察于 2026-12-12）

| 项 | 状态 | 处理 |
|---|---|---|
| Node.js | v24.19.0 ✅ | 开发够用；打包 SEA 需 ≥25.5，见 §3.3 |
| npm | 11.17.0 ✅，registry = npmmirror ✅ | 无需改 |
| Git | 2.47.1 ✅ | — |
| Python | 3.13.7 ✅ | 本项目不需要 |
| WebView2 Runtime | 158.0.4370.61 ✅ | 无需安装 |
| VS 生成工具 2022 | 已补装 C++ 工作负载（MSVC 14.44.35207）；SDK 26100 安装中 | §3.1 |
| Windows SDK | 10.0.19041 原有；26100 随工作负载安装 | 若 `tauri info` 仍报缺失，用 VS Installer 单独勾选 SDK |
| Rust / cargo | rustc 1.100.1，host `x86_64-pc-windows-msvc` ✅ | §3.2 |
| 磁盘 | E: 28GB、C: 52GB 可用 | 够；cargo 目标目录放 E: |
| pnpm / bun | 未安装 | 不需要（npm 足够） |

---

## 2. 总体原则

- **先用纯 Web 闭环（Vite + Node 引擎）跑通协议与规则，再接 Tauri 外壳。** Tauri 只是壳，不应阻塞规则开发。
- **所有下载走国内镜像**：npm 已是 npmmirror；Rust 工具链用 rsproxy.cn；否则首次安装会非常慢甚至超时。
- **不引入**：Docker、数据库、Python 工具链、pnpm、Bun（除非 SEA 打包受阻再考虑 Bun）。

---

## 3. 一次性安装

### 3.1 MSVC C++ 工作负载（必须）

Tauri 的 Rust 链接器需要 MSVC。当前 Build Tools 2022 已安装但**没有** `VC/Tools/MSVC`，必须补上。

**方式 A（推荐，图形界面）**
1. 开始菜单打开 **Visual Studio Installer**。
2. 找到 **Visual Studio 生成工具 2022** → 修改。
3. 勾选 **使用 C++ 的桌面开发**（Desktop development with C++）。
4. 保持默认组件（MSVC v143 + Windows 11 SDK）→ 安装。

**方式 B（命令行，需要 UAC 提权）**

```powershell
Start-Process -FilePath "C:\Program Files (x86)\Microsoft Visual Studio\Installer\vs_installer.exe" `
  -ArgumentList @('modify',
                  '--installPath','C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools',
                  '--add','Microsoft.VisualStudio.Workload.VCTools',
                  '--includeRecommended','--passive','--norestart') `
  -Verb RunAs -Wait
```

校验：`C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC\` 下出现版本号目录。

### 3.2 Rust 工具链

```powershell
$env:RUSTUP_DIST_SERVER="https://rsproxy.cn"
$env:RUSTUP_UPDATE_ROOT="https://rsproxy.cn/rustup"
winget install --id Rustlang.Rustup -e --accept-source-agreements --accept-package-agreements
```

安装后新开终端，确保 `%USERPROFILE%\.cargo\bin` 在 PATH：

```powershell
rustup default stable-x86_64-pc-windows-msvc
rustup component add rustfmt clippy
rustc -vV    # host 应为 x86_64-pc-windows-msvc
cargo --version
```

**crates 镜像**：写入 `%USERPROFILE%\.cargo\config.toml`（没有就新建）：

```toml
[source.crates-io]
replace-with = "rsproxy-sparse"

[source.rsproxy-sparse]
registry = "sparse+https://rsproxy.cn/index/"

[net]
git-fetch-with-cli = true
```

> 若 winget 拉取 rustup-init 仍然很慢，直接去 https://rsproxy.cn 或 https://rustup.rs 下载 `rustup-init.exe` 手动运行，运行前先设置上面的两个环境变量。

### 3.3 Node.js（可选升级到 26 LTS）

当前 24.19.0 足以开发和测试。**只有做 SEA 打包时**才需要 Node ≥25.5（`node --build-sea` 内置，省掉 postject）。届时：

```powershell
winget install --id OpenJS.NodeJS.LTS -e
```

注意：SEA 要求**构建机 Node 版本与目标运行时完全一致**，因此发布构建请固定版本并在 CI/脚本中记录。

### 3.4 项目依赖

```bash
npm init -y
npm i react react-dom phaser zod ws @tauri-apps/api @tauri-apps/plugin-shell
npm i -D typescript vite @vitejs/plugin-react esbuild \
         @types/react @types/react-dom @types/node @types/ws @tauri-apps/cli
```

- `phaser`：当前 4.3（v4 要求 WebGL2；WebView2 支持）。
- `zod`：当前 4.x。
- `typescript`：当前 7.x（原生编译器）。

### 3.5 Tauri 初始化

```bash
npx tauri init --app-name tactical5e --window-title "Tactical 5e" \
  --frontend-dist ../dist --dev-url http://localhost:5173 \
  --before-dev-command "npm run dev" --before-build-command "npm run build"
```

生成 `src-tauri/`。首次运行会下载并编译 Rust 依赖。

---

## 4. 关键配置

### 4.1 tsconfig 拆分

| 文件 | 作用域 | 要点 |
|---|---|---|
| `tsconfig.ui.json` | `src/` | `lib: DOM`，`moduleResolution: bundler`，`jsx: react-jsx` |
| `tsconfig.engine.json` | `engine/`、`shared/`、`tui/` | `lib: ES2023`（无 DOM），`module: NodeNext`，`allowImportingTsExtensions` |
| `tsconfig.json` | 聚合 | `files: []` + `references` 或仅作文档入口 |

- 引擎内相对导入统一写 `.ts` 后缀（Node 原生类型擦除按真实文件名解析，Node 24+ 直接 `node engine/main.ts` 可跑）。代码须是**可擦除语法**：不用 enum、namespace、参数属性。
- `npm run typecheck` = 两次 `tsc -p ... --noEmit`。

### 4.2 磁盘与性能

- 当前实测 `src-tauri/target` 约 2.9GB（默认在 C:），`node_modules` 约 275MB。C: 尚有余量；若要长期控制 C: 占用，可设用户环境变量 `CARGO_TARGET_DIR=E:\Projects\Tactics-DND\cargo-target`（改后需重新编译一次）。
- 可选（需管理员）：Windows Defender 排除 `src-tauri\target` 与 `node_modules`，编译会快不少。
- 首次 `tauri dev` 实测约 1 分 20 秒（镜像+已有 SDK）；冷缓存可能更久。

### 4.3 WebView CSP

`src-tauri/tauri.conf.json` 的 CSP 必须允许本地 WS，否则 UI 连不上引擎：

```
connect-src 'self' ws://127.0.0.1:* ws://localhost:*
```

### 4.4 数据目录隔离

`--data-dir` 必须同时决定：
1. 引擎读写内容/存档的根目录；
2. WebView2 的 `data_directory`（否则双开共享 cookie/缓存，测试会互相干扰）。

---

## 5. 开发流程

### 5.1 一键启动（推荐）

```bash
npm run app
```

Tauri 会启动 Vite、编译 Rust、由 Rust 自动拉起 `node engine/main.ts` 并把 `READY` 的 WS 地址交给前端。窗口关闭或进程崩溃时引擎会自动退出。

- 固定对局种子（复现用）：`TACTICAL5E_SEED=20261212 npm run app`（Git Bash）；PowerShell 用 `$env:TACTICAL5E_SEED="20261212"; npm run app`。
- 数据目录：默认 `%APPDATA%\com.tactical5e.dev`，内含 `engine.json` 与隔离的 `webview2/`；可用 `--data-dir` 覆盖。
- 发布版 sidecar 尚未打包；`npm run app:build` 会构建，但 release 模式找不到 `engine.exe` 时会在 UI 报错。

### 5.2 纯 Web 调试（改引擎/规则时更快）

```bash
# 终端 A：引擎（直接跑 TS，改文件自动重启）
npm run dev:engine

# 终端 B：UI
npm run dev
```

引擎启动后首行应为：

```
READY ws://127.0.0.1:<port>
```

浏览器打开 Vite 地址即可。非 Tauri 环境默认连 `ws://127.0.0.1:5174`，可用 `VITE_ENGINE_WS` 或 `?ws=` 覆盖；Tauri 内通过 `engine_status` 命令取地址，不在代码里硬编码端口。

本地双人联机冒烟：

```bash
# 终端 A：host 模式，固定 seed 便于复现
node engine/main.ts --mode host --port 5174 --seed 20261212 --headless

# 终端 B：两个客户端加入、发命令、比对 hash、Resync
npm run smoke:game
```

Tauri 窗口也可以用 `npm run tauri dev` 启动，与 `npm run app` 等价。

---

## 6. 发布打包（阶段 2，暂不执行）

1. `esbuild engine/main.ts --bundle --platform=node --format=cjs --outfile=engine/dist/main.cjs`
2. `node --build-sea`（Node ≥25.5）注入为 `engine-x86_64-pc-windows-msvc.exe`
3. 放入 `src-tauri/binaries/`，`tauri.conf.json` 配 `bundle.externalBin: ["binaries/engine"]`
4. `npm run app:build` → `src-tauri/target/release/bundle/`

注意：
- 当前 `npm run app:build` 能构建外壳，但 release 模式找不到 `engine.exe` 时 UI 会报错；SEA 打包尚未完成。
- SEA 仍是 Active development；在注入前**不要给二进制签名**，注入会破坏签名。
- 若 SEA 受阻，退路：Bun compile，或随包附带 `node.exe` + `main.cjs`。
- 未签名 EXE 会被 SmartScreen 提示，业余分发可接受。

---

## 7. 验证清单

按顺序执行，全部通过才算环境就绪。

| # | 命令 / 操作 | 期望 |
|---|---|---|
| 1 | `rustc -vV` | host = `x86_64-pc-windows-msvc` |
| 2 | `cargo --version` | 正常输出版本 |
| 3 | `npx tauri info` | Rust、WebView2、MSVC 均被识别，无红项 |
| 4 | `npm run typecheck` | 0 错误 |
| 5 | `npm run --silent tui -- --plain --seed 20261212` | 无 TTY 时输出 Welcome/Result JSON；stdin 喂 Move/EndTurn/CastSpell/Respond 可见事件、hash、legal.spellOptions 与 prompt（原测试集已移除） |
| 6 | `npm run dev:engine -- --headless` | 首行 `READY ws://127.0.0.1:<port>` |
| 7 | 浏览器 WS 客户端发 `Ping` | 收到 `Pong` |
| 8 | `npm run app` | 窗口打开、自动连上引擎、棋盘与先攻出现 |
| 9 | 关闭窗口 / 杀 app.exe | 任务管理器无残留 `node.exe`（engine/main.ts） |
| 10 | （阶段 2）`npm run app:build` | 产出 bundle；sidecar 打包后双开互不干扰 |
| 11 | host 模式 + `npm run smoke:game` | 两客户端收到同一 snapshotHash，Resync 一致 |
| 12 | `npm run build` | Vite 生产构建成功 |
| 13 | `node scripts/ui-play-smoke.mjs` | 真实 UI：移动 → 结束回合 → 借机攻击弹窗 → 放弃 → 移动完成 |

**实测结果**（每次搭建后更新）：

| 日期 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 11 | 12 | 13 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 2026-12-12 | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |

实测补充（2026-12-12）：

- Rust：`rustc 1.100.1`，host `x86_64-pc-windows-msvc`；`clippy`、`rustfmt` 已随 stable 安装。
- MSVC：`14.44.35207` 与 SDK `10.0.26100` 均已落地，`npx tauri info` 无红项。
- TypeScript 7.0.2 + Vite 8.4.2 + React 19.3.1 + Phaser 4.3.0 编译通过（原 Vitest 测试集已于 2026-12-18 移除）。
- 引擎 `READY ws://127.0.0.1:5174` 正确输出；`scripts/smoke-ws.mjs` 收到 `PONG 42`。
- 双客户端 socket 冒烟通过：A=seat-1、B=seat-2；移动 hash `bf730c82`、攻击 hash `4bd5e50f`，两边一致；Resync 返回同一 hash。
- `npx tauri info` 全绿：WebView2、MSVC、rustc、cargo、rustup、stable-msvc 工具链。
- `npm run app` 实测：Rust 自动拉起引擎（日志 `[engine] ready at ws://127.0.0.1:<port>`），前端显示"已就绪"，先攻/单位/日志面板与 12×12 棋盘正常。
- UI 全链路（CDP 驱动）：Hero 移动 → 结束回合 → Goblin 移开 → 借机攻击弹窗 → 放弃 → Goblin 移动完成；控制台无异常（`scripts/ui-play-smoke.mjs`）。
- 生命周期：强制结束 `app.exe` 后，`engine/main.ts` 随 stdin 关闭自行退出，无残留进程。

可复跑的最小脚本：

```bash
npm run dev:engine          # 终端 A
npm run dev                 # 终端 B
npm run smoke:ws            # 协议层：Join → Welcome → Ping → Pong
npm run smoke:game          # 双客户端：命令广播 → 同 hash → Resync（需 host 引擎）
npm run smoke:spellcast     # 主战斗施法 / 环位 / 攻击豁免 / 武器 Effect 冒烟
node scripts/tauri-smoke.mjs      # 读取 Tauri 窗口状态并截图（需 CDP 9223）
node scripts/ui-play-smoke.mjs    # 真实 UI 全链路：移动/回合/借机攻击（需 Tauri + 固定 seed）
```

---

## 8. 常见坑

| 现象 | 原因 | 处理 |
|---|---|---|
| `link.exe not found` | 缺 MSVC C++ 工作负载 | §3.1 |
| `cargo` 下载 crates 卡住 | 未配镜像 | §3.2 的 config.toml |
| UI 连不上 WS | CSP 未放行、或端口解析错误 | §4.3；检查 `READY` 行 |
| 双开互相串数据 | WebView2 data_directory 未隔离 | §4.4 |
| Tauri 窗口一直"连接中" | 引擎未启动/端口未拿到 | 看 Tauri 日志 `[engine]`；确认 `node` 在 PATH；`TACTICAL5E_SEED` 只影响种子 |
| 关闭窗口后 node 残留 | `--parent-stdin` 未传或 Rust 未 kill | 检查 `spawn_engine` 参数与 `RunEvent::Exit` |
| `node engine/main.ts` 报 enum/namespace 错误 | Node 类型擦除只支持可擦除语法 | 改用 const 对象 + union 类型 |
| 首次 `tauri dev` 极慢 | 数百 crate 首次编译 | 正常，等待；配镜像与 Defender 排除 |
| 打包后引擎找不到内容文件 | 工作目录/资源路径假设 | 内容路径一律相对 `--data-dir` 解析 |
