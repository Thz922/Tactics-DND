# CLAUDE.md

Tactics DND（原 Tactical 5e）— D&D 5E 战棋战斗模拟器。单人业余项目，TypeScript 全栈：
React 19 + Phaser 4（UI）、Node sidecar（引擎）、Tauri 2（外壳）、WebSocket + JSON（协议）。

## 最新进度（2026-12-20）

新增分范围许可证与 SRD 署名文件：代码采用 MIT（`LICENSE`），原创文档与原创内容采用 CC BY-NC-SA 4.0（`CONTENT-LICENSE.md`），SRD 5.2.1 衍生内容保持 CC-BY-4.0 并在 `THIRD_PARTY_NOTICES.md` 写明官方署名、修改声明与非官方/商标声明；同步更新 README 授权表、`package.json`/`src-tauri/Cargo.toml`、示例包 `pack.json` 与包内来源清单、`docs/INDEX.md` 和 `PROJECT_MAP.md`。

## 文档纪律

- **不再维护架构变更历史文档与环境搭建文档**（均已删除）；禁止重建或引用，也不存在向它们同步的步骤。
- `CLAUDE.md` 只保留**最新一条**进度记录；每次里程碑直接替换，不累计历史、状态清单或待办。
- `PROJECT_MAP.md` 只记录：粗粒度文件夹目录、职责摘要、常用内容索引；不写逐文件树、数据流、版本、历史或实现状态。
- 格式文档（`docs/data_format/*.md`、`docs/backend_logic/{EFFECT_FORMAT,TRIGGER_PROBE,GAME_LOOP}.md`、`docs/frontend/{ANIMATION_FORMAT,REPLAY_FORMAT}.md`）只保留：结构概览 + 条目表（列为 **名称 | 接收数值 | 简要职责**）；禁止实现状态、待办、设计理由与长示例。同一 schema 只在对应格式文档定义一次，其他文档链接。
- 所有待办/延后事项与扩展想法只写在根目录 `RESERVED.md`；完成即删除该条。其他文档不得出现待办清单。
- `docs/INDEX.md` 只做文档目录与阅读入口。
- 版本变化：同步对应常量、格式文档与 `CLAUDE.md` 最新进度；不写变更历史文件。
- 文件/文件夹新增、删除或职责变化时，同步 `PROJECT_MAP.md` 的粗粒度目录与职责摘要。

## 常用命令

```bash
npm run app              # Tauri 三屏桌面 UI + Vite + 引擎
npm run app:build        # 发布构建
npm run dev              # 仅浏览器 UI
npm run dev:engine       # 仅引擎（Node 直接跑 TS）
npm run typecheck        # UI + engine 两套 tsconfig
npm run validate:pack    # 校验示例 resourcepack
npm run smoke:probe      # Probe 运行时
npm run smoke:effect     # Effect loader/trigger/伤害/治疗
npm run smoke:map        # 地图/物件/寻路/二进制
npm run smoke:spell      # 法术 loader/骰子/区域/targeting
npm run smoke:campaign   # 角色内容/campaign 开局
npm run smoke:spellcast  # CastSpell/环位/攻击豁免/武器 Effect
npm run smoke:replay     # 目录/回放/GetReplay
npm run smoke:room       # 房间号发现与加入
npm run smoke:selection  # 可选中格与战斗反馈纯函数
npm run smoke:animation  # 动画 loader/几何/默认射线
npm run smoke:muster     # Muster Field Betrayal 战役
npm run map:tiles -- encode|decode|verify ...  # 地图 .tiles 工具
```

固定种子：`TACTICAL5E_SEED=20261212 npm run app`。
Tauri CDP（调试）：`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9223 npm run app`。

## 硬规则

- `engine/core/` 与 `engine/rulesets/` 必须是纯函数：无 `node:fs`/`node:net`、无 `Date.now`/`Math.random`、无 DOM；`engine/core/loop` 不得 import `engine/rulesets/*`。
- UI 不写规则、不改状态；合法动作只消费引擎给的 `legal`，状态只以快照为准。
- 规则版本为 **2024**（对角 5 尺、自然 1 必失、自然 20 暴击）。
- 内容存储与核心数据逻辑由用户主导；`packs/builtin/dnd_5e/` 只是示例包，字段为 provisional；不新增其他内容包或预设数值。
- 内容格式：严格 JSON、一实体一文件、`<packId>.<kind>.<snake_case>`；逻辑只用 JSON AST + 具名处理器，禁止脚本、表达式字符串、`eval`；同 id 覆盖必须在 manifest 的 `overrides` 中显式声明。
- 版本常量：`PROTOCOL_VERSION = 19`、`GameState.schemaVersion = 8`、`RULES_VERSION = 12`、内容 `schemaVersion = 8`、`astVersion = 4`、`CATALOG_SCHEMA_VERSION = 4`、`SCENARIO_VERSION = 4`。
- 禁重型依赖（Unity/Electron/游戏服务器框架/状态管理库/数据库）。
- 验证以 `npm run typecheck`、`npm run validate:pack`、各 `smoke:*` 与 Tauri 桌面 UI 实际观察为准。

## 改动流程

1. 改规则/协议前先查对应格式文档与 `shared/` schema；改内容格式先查 `DATA_FORMAT.md`。
2. 实现后运行 `npm run typecheck` 与相关 `smoke:*`，必要时用 Tauri 桌面 UI 实际观察。
3. 更新对应的格式文档（仅结构/字段变化时）与 `CLAUDE.md` 最新进度；文件/文件夹变化更新 `PROJECT_MAP.md`。
4. 需要记录待办/延后事项时，只更新 `RESERVED.md`。
