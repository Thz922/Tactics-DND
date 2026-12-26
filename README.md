# Tactics DND

> 项目显示名：**Tactics DND**（原 Tactical 5e）；npm/Cargo 工程名为 `TacticsDND`。Tauri identifier（`com.tactical5e.dev`）、协议发现 magic 等技术标识保留 `tactical5e`，以兼容既有数据目录与联机发现。
>
> ⚠️ **开发中：当前 0.0.1 为预发布原型版本，尚未发布任何正式版本。** 功能、协议与存档格式随时可能变化。

一个以**战棋**形式呈现的 **D&D 5E 战斗模拟器**：回合制、格子制、无物理引擎、无实时性要求。

项目的真正难点是**规则的可复现性**，不是画面。所有架构都服务于同一目标：同一命令 + 同一随机源 → 永远同一结果，可回放、可测试、可联机校验。

---

## 技术栈

| 层 | 技术 |
|---|---|
| UI | React 19 + Phaser 4（WebGL2） |
| 引擎 | Node.js sidecar（独立进程，确定性规则内核） |
| 外壳 | Tauri 2（Windows 桌面窗口） |
| 通信 | WebSocket + JSON 信封（单机与联机共用同一协议） |
| 语言 | TypeScript（全栈，类型跨端共享） |

规则层为**纯函数** + 播种 RNG + 状态哈希：无 I/O、无挂钟时间、无 `Math.random`，因此同一对局可逐字节回放。

---

## 功能概览

### 已实现

- 热座单机可玩：`npm run app` 一键打开窗口，自动拉起引擎
- 2024 规则内核：先攻（d20+DEX）、行动经济、8 向移动（对角 5 尺）、自然 1 必定大失败（无视加值）、自然 20 攻击暴击、死亡、回合推进
- 借机攻击：移动离开近战触及时的待决提示（接受 / 放弃、消耗反应、移动者死亡中止移动）
- Tauri 三屏桌面 UI：主菜单（战役选择/出征准备卡片/通关奖章/本地开局/按房间号加入局域网房间/规则集索引与规则调整卡片/设置）、开战/结算过场（准备卡片滑出/居中/宣告，动画与地图就绪后卡片淡出、两半幕布从中线分开进入战斗；战斗动画结束后短暂停顿、幕布合上并在结算页淡入内容）、战斗界面（MapView 动态像素地图视口、长按拖动与边缘格居中、多层结构、胜利目标、阵营配色先攻、tile/unit 检查器、六维属性方格与剩余环位方格、装备/武器/法术/背包/效果分区、点击攻击/施法先选择武器或法术再选目标、底部事件编年史抽屉、`?` 操作帮助）、结算界面（统计与回放 JSON 导出）；像素中世纪视觉与悬浮矩形滚动条（全局禁用原生滚动条），设计见 `docs/frontend/`
- 通关记录与规则选项：由 Tauri 后端写入 `player-state.json`；联机房间号通过本机/局域网 UDP 广播发现
- 主战斗施法子集：`CastSpell`、VSM 结构检测、环位池、法术攻击/豁免（半伤）、区域/升环（分组 `SpellOption.slotOptions` + 施法卡片环位/升环按钮）、`legal.spellOptions`；内置 19 个法术与 44 个单位基础数据；示例 campaign 含 Goblin Warren、Muster Field Betrayal 与 Tower Ambush（含多层塔楼地图；Muster Field 为 4 名 Lv2 玩家、6 Regular Cavalry/4 Regular Infantry、24×24 10ft 格低石墙地图与骑兵冲锋 Effect）
- 地图/规则：支持地图 `tileFt`（10ft/block）距离与向上取整射程、困难地形、嵌在格点之间的边界墙；`Moved` 事件带 `from`/`distanceFt`
- 确定性回放与金标：同 seed + 同命令 → 同哈希
- 联机协议与双端一致性：WebSocket 服务器、玩家编号校验、命令幂等、Resync、本机/局域网房间号发现与加入

### 待办事项

完整清单统一见 `dev` 分支的 [RESERVED.md](https://github.com/Thz922/Tactics-DND/blob/dev/RESERVED.md)，本文不重复维护；`main` 分支仅保留可发布版本与公开文档。

---

## 快速开始

前置环境：Rust + MSVC、Node.js、WebView2。

Windows 下可直接双击根目录的 **`启动游戏.bat`**：自动检查 Node/npm、缺少 `node_modules` 时安装依赖，并启动 Tauri 界面。

```bash
npm run app          # 图形界面：Tauri + Vite + 引擎
```

开发命令：

```bash
npm run dev:engine   # 仅引擎（Node 直接跑 TS）
npm run dev          # 仅浏览器 UI
npm run typecheck    # UI + engine 两套 tsconfig
npm run smoke:probe  # Probe 运行时冒烟（注册/派发/求值/重置/跳过）
npm run smoke:effect # Effect loader + trigger + 分段伤害/heal/skip 冒烟
npm run smoke:map    # 地图 base+overlays / RLE .tiles / 物件 / 寻路阻挡冒烟
npm run smoke:spell  # 法术 loader / 通用骰子与区域 / 只读 targeting 冒烟
npm run smoke:campaign # 角色内容读取 / campaign 开局 / requirements 冒烟
npm run smoke:spellcast # 主战斗施法 / 环位 / 攻击豁免 / 武器 Effect 冒烟
npm run smoke:replay # 战役目录 + GameHub 事件回放/GetReplay 冒烟
npm run smoke:room   # 房间号 UDP 发现 + Welcome.campaign 本机加入冒烟
npm run smoke:selection # 可选中格视觉投影与战斗反馈纯函数冒烟（范围/治疗/POI/锥形/弹窗运动）
npm run smoke:animation # 战斗动画 loader/绑定/事件元数据/几何缓动冒烟
npm run smoke:muster # Muster Field Betrayal 战役冒烟（10ft 格/墙/新法术/骑兵冲锋）
npm run validate:pack # 校验示例 resourcepack（manifest/引用/覆盖/资产）
```

> 旧的 `tests/` 测试集与终端 TUI 已按用户要求移除；当前仅保留 Tauri 桌面 UI，验证方式为 `npm run typecheck` + `npm run validate:pack` + 各 `smoke:*` 脚本 + Tauri 桌面 UI 实际观察。

固定对局种子（复现用）：`TACTICAL5E_SEED=20261212 npm run app`。

---

## 分支约定

- `main`：可发布版本快照，不包含内部开发过程文档（`CLAUDE.md`、`RESERVED.md`、`PROJECT_MAP.md`）。
- `dev`：开发分支，保留上述内部过程文档与进行中的改动；日常开发在 `dev` 提交。
- 发布：验证完成后将 `dev` 的改动整理/合并到 `main`，保持三份内部文档在 `main` 删除，并按版本打标签。

---

## 测试版打包

```bash
npm run engine:bundle              # 生成外置引擎 sidecar：src-tauri/binaries/engine/
npm run app:build                  # 构建前端 + 引擎并生成 Tauri/NSIS 安装包
npm run package:portable -- --zip  # 组装便携目录与 zip：release/TacticsDND-<version>-win64
```

- 发布版内嵌前端，但**不把内置资源包嵌入可执行文件**：`engine/`（外置 Node 运行时 + `main.cjs` sidecar）、`packs/builtin/dnd_5e/` 与 `licenses/` 作为独立文件夹随安装包或便携目录分发。
- 引擎通过 `--pack-dir <目录>` 或环境变量 `TACTICS_DND_PACK_DIR` 读取外置资源包；开发模式自动使用仓库内的 `packs/builtin/dnd_5e/`。
- 安装包目标为 Windows x64 NSIS；首次启动如缺少 WebView2 Runtime 会按引导安装。发布构建会生成 `src-tauri/target/release/TacticsDND.exe` 与安装包，便携目录由 `package:portable` 基于这些产物组装。

---

## 目录结构（精简）

```
shared/       UI 与引擎共用的契约与纯工具（协议、状态、RNG、哈希）
engine/       规则集无关循环 + 2024 规则集 + 网络（Node sidecar）
src/          前端（React 面板 + Phaser 棋盘 + 传输层）
src-tauri/    Tauri 外壳与 sidecar 生命周期
packs/        resourcepack（示例：packs/builtin/dnd_5e/）
docs/         格式规范、设计文档与资源包指南
scripts/      冒烟脚本与内容包校验
```

完整目录与职责见 dev 分支的 [PROJECT_MAP.md](https://github.com/Thz922/Tactics-DND/blob/dev/PROJECT_MAP.md)。

---

## 文档导航

| 文档 | 内容 |
|---|---|
| [docs/INDEX.md](docs/INDEX.md) | docs 全部文档目录 |
| [docs/resource_pack/RESOURCE_PACK_GUIDE.md](docs/resource_pack/RESOURCE_PACK_GUIDE.md) | 资源包快速上手 |
| [docs/resource_pack/RESOURCE_PACK.md](docs/resource_pack/RESOURCE_PACK.md) | 资源包布局、资产与示例包 |
| [docs/frontend/README.md](docs/frontend/README.md) | 前端设计、动画格式与回放格式入口 |
| [PROJECT_MAP.md](https://github.com/Thz922/Tactics-DND/blob/dev/PROJECT_MAP.md)（dev） | 粗粒度目录、职责摘要与常用内容索引 |
| [RESERVED.md](https://github.com/Thz922/Tactics-DND/blob/dev/RESERVED.md)（dev） | 待办事项唯一清单 |
| [CLAUDE.md](https://github.com/Thz922/Tactics-DND/blob/dev/CLAUDE.md)（dev） | 最新进度、文档纪律、常用命令与硬规则 |

---

## 内容与授权

- 规则文本与数据依据 **System Reference Document 5.2.1（SRD 5.2.1）**，© Wizards of the Coast LLC，依照 [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/legalcode) 授权使用。本项目中的 SRD 衍生内容已翻译为中文并转换为 JSON 数据结构与规则实现；完整署名、修改声明与商标免责声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
- 本项目为**非官方**的独立业余作品，与 Wizards of the Coast 无关联、亦非其背书；不收录 SRD 5.2.1 之外的产品内容（MOD 内容责任由作者自行承担）。

---

## 许可证

| 范围 | 许可证 | 说明 |
|---|---|---|
| 源代码（`shared/`、`engine/`、`src/`、`src-tauri/`、`scripts/` 等） | [MIT](LICENSE) | 允许使用、修改、分发与商业使用，需保留版权与许可声明 |
| 原创文档与原创内容（`docs/`、`README.md`、原创战役/地图/角色/剧情与自定义法术物品等） | [CC BY-NC-SA 4.0](CONTENT-LICENSE.md) | 署名、禁止商业使用、衍生内容须以相同方式共享 |
| SRD 5.2.1 衍生内容（内置示例包中来自 SRD 的法术、怪物、物品及其译文/JSON 改编） | [CC-BY-4.0](THIRD_PARTY_NOTICES.md) | 允许商业使用，需署名并注明修改；不能附加非商业限制 |
| `packs/builtin/dnd_5e/assets/` 占位与原创 SVG 素材 | [CC0](packs/builtin/dnd_5e/assets/README.md) | 公共领域奉献 |

`packs/builtin/dnd_5e/` 中 SRD 衍生条目与原创条目的具体划分见[包说明](packs/builtin/dnd_5e/README.md)。“禁止商用”仅适用于原创文档与原创内容；代码（MIT）与 SRD 衍生内容允许商业使用。第三方依赖遵循各自的许可证。
