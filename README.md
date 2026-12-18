# Tactics 5e

> ⚠️ **开发中：本项目尚未完成，也未发布任何正式版本。** 当前为早期技术原型，功能、协议与存档格式随时可能变化。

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

## 期望功能 / 路线图

### 已实现

- 热座单机可玩：`npm run app` 一键打开窗口，自动拉起引擎
- 2024 规则内核：先攻（d20+DEX）、行动经济、8 向移动（对角 5 尺）、攻击/自然 1/自然 20 暴击、死亡、回合推进
- 借机攻击：移动离开近战触及时的待决提示（接受 / 放弃、消耗反应、移动者死亡中止移动）
- 主战斗施法子集：`CastSpell`、VSM 结构检测、环位池、法术攻击/豁免（半伤）、区域/升环、`legal.spellOptions`；示例 campaign 含法师、4 个法术、火焰长剑 Effect 与 3 个哥布林；TUI 支持真实地图渲染与施法
- 确定性回放与金标：同 seed + 同命令 → 同哈希
- 联机协议与双端一致性：WebSocket 服务器、座位校验、命令幂等、Resync（本地双开实测待做）

### 规划中 / 未实现

- 内容包与 MOD 导入：严格 JSON + JSON AST + 显式覆盖（示例包与 effect/item/spell/actor/object/map/campaign loader 已实现；trigger/condition 与导入器待实现）
- 法术专注/持续实例、材料库存、护盾术 / 法术反制、掩体 / 视线 / 困难地形
- AI 对手、互联网联机、LLM 内容生成
- 主题包与粒子、发布版 SEA 打包

> 详细状态与决策见 [HANDOFF.md](HANDOFF.md) §12。

---

## 快速开始

前置环境（Rust + MSVC、Node.js、WebView2 及国内镜像）见 [SETUP.md](SETUP.md)。

```bash
npm run app          # 图形界面：Tauri + Vite + 引擎
npm run tui          # 终端 TUI：无需 Tauri/Vite，直接观察战局、事件、legal 与原始协议 JSON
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
npm run validate:pack # 校验示例 resourcepack（manifest/引用/覆盖/资产）
```

TUI 常用方式：

```bash
npm run tui                          # 本地单人对局 + 终端界面（默认种子 20261212）
npm run tui -- --seed 20261212       # 指定种子
npm run tui -- --ws ws://127.0.0.1:5174  # 连接已运行的引擎
npm run --silent tui -- --plain      # 逐行 JSON 输出，stdin 可喂 Command/Respond JSON
```

> 旧的 `tests/` 测试集已按用户要求移除；当前验证方式为 `npm run typecheck` + `npm run validate:pack` + 各 `smoke:*` 脚本 + TUI 实际观察。

固定对局种子（复现用）：`TACTICAL5E_SEED=20261212 npm run app`。

---

## 目录结构（精简）

```
shared/       UI 与引擎共用的契约与纯工具（协议、状态、RNG、哈希）
engine/       规则集无关循环 + 2024 规则集 + 网络（Node sidecar）
src/          前端（React 面板 + Phaser 棋盘 + 传输层）
src-tauri/    Tauri 外壳与 sidecar 生命周期
packs/        resourcepack（示例：packs/builtin/dnd_5e/；加载器待实现）
docs/         内容/物件/触发器/地图格式规范（设计稿 + 资源包指南）
tui/          终端运行/观测界面（协议客户端）
scripts/      冒烟脚本与内容包校验
```

完整目录与职责见 [PROJECT_MAP.md](PROJECT_MAP.md)。

---

## 文档导航

| 文档 | 内容 |
|---|---|
| [HANDOFF.md](HANDOFF.md) | 架构决策、跨端契约、不变量（唯一事实来源） |
| [docs/INDEX.md](docs/INDEX.md) | 文档索引与工程落地顺序（Probe → Effect → Object → Map） |
| [docs/RESOURCE_PACK.md](docs/RESOURCE_PACK.md) | resourcepack 文件分布、元素组织、资产键、示例包与作者流程 |
| [docs/DATA_FORMAT.md](docs/DATA_FORMAT.md) | 包结构、实体种类、生物属性分层、JSON AST、导入/校验/哈希 |
| [docs/TRIGGER_PROBE.md](docs/TRIGGER_PROBE.md) | Trigger 树、条件语法、Probe、事件接口（设计稿） |
| [docs/EFFECT_FORMAT.md](docs/EFFECT_FORMAT.md) | Effect、触发器、持续时间、目标/区域、EffectInstance（设计稿） |
| [docs/SPELL_FORMAT.md](docs/SPELL_FORMAT.md) | 法术 spell、VSM 施法门槛、升环缩放、环位系统、CastSpell 与攻击/豁免（已实现子集） |
| [docs/OBJECT_FORMAT.md](docs/OBJECT_FORMAT.md) | 物品、装备槽、武器/护甲 traits、被动 modifiers（Effect 见 EFFECT_FORMAT） |
| [docs/MAP_FORMAT.md](docs/MAP_FORMAT.md) | base+overlays 地图、边界墙、object kind、RLE `.tiles`、区域触发器、portal（部分实现） |
| [docs/CAMPAIGN_FORMAT.md](docs/CAMPAIGN_FORMAT.md) | campaign 清单：玩家/敌人/地图/requirements/下载项与开局映射（已实现子集） |
| [docs/GAME_LOOP.md](docs/GAME_LOOP.md) | 核心战斗循环、动作经济、反应/Prompt、同步契约（设计稿 + 最小实现） |
| [SETUP.md](SETUP.md) | 从零搭环境、镜像、验证清单、常见坑 |
| [PROJECT_MAP.md](PROJECT_MAP.md) | 目录、数据流、测试与脚本速查 |

---

## 内容与授权

规则依据 **SRD 5.2.1（2024）**，授权为 CC-BY-4.0，需署名 Wizards of the Coast。

本项目为**非官方**的独立业余作品，与 Wizards of the Coast 无关联、亦非其背书；不收录 SRD 之外的产品内容（MOD 内容责任由作者自行承担）。

---

## 许可证

待定（代码拟采用 MIT 或 Apache-2.0；规则文本遵循 SRD 的 CC-BY-4.0，二者分开处理）。
