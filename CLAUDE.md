# CLAUDE.md

Tactics DND（原 Tactical 5e）— D&D 5E 战棋战斗模拟器。单人业余项目，TypeScript 全栈：
React 19 + Phaser 4（UI）、Node sidecar（引擎）、Tauri 2（外壳）、WebSocket + JSON（协议）。

## 文档纪律

- **不再维护架构变更历史文档与环境搭建文档**（均已删除）；禁止重建或引用，也不存在向它们同步的步骤。
- `PROJECT_MAP.md` 只记录：粗粒度文件夹目录、职责摘要、常用内容索引；不写逐文件树、数据流、版本、历史或实现状态。
- 格式文档（`docs/data_format/*.md`、`docs/backend_logic/{EFFECT_FORMAT,TRIGGER_PROBE,GAME_LOOP}.md`、`docs/frontend/{ANIMATION_FORMAT,REPLAY_FORMAT}.md`）只保留：结构概览 + 条目表（列为 **名称 | 接收数值 | 简要职责**）；禁止实现状态、待办、设计理由与长示例。同一 schema 只在对应格式文档定义一次，其他文档链接。
- 所有待办/延后事项与扩展想法只写在根目录 `RESERVED.md`；完成即删除该条。其他文档不得出现待办清单。
- `docs/INDEX.md` 只做文档目录与阅读入口。
- 版本变化：同步对应常量、格式文档与；不写变更历史文件。
- 文件/文件夹新增、删除或职责变化时，同步 `PROJECT_MAP.md` 的粗粒度目录与职责摘要。

## 常用命令

```bash
npm run app              # Tauri 三屏桌面 UI + Vite + 引擎
npm run app:build        # 发布构建（前端 + 引擎 sidecar + Tauri/NSIS）
npm run engine:bundle    # 生成外置引擎 sidecar 到 src-tauri/binaries/engine/
npm run package:portable # 组装便携测试目录（可加 -- --zip）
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
npm run smoke:multilayer # 多层地图/传送点/3D 范围冒烟
npm run smoke:attack     # 统一瞄准/轨迹/落点修正/法术 aim 冒烟
npm run smoke:fog        # 战争迷雾：光照/视线/暴露/记忆/先攻/事件投影冒烟
npm run smoke:continuous # 连续瞄准/精确碰撞/单位阻挡/连续寻路/面积形状冒烟
npm run smoke:conditions # 状态效果：级别/叠加/规则/时限/Probe/视野冒烟
npm run smoke:areas    # 区域效果云：示例法术/推移/吹散/物件/视野冒烟
npm run smoke:dice     # 战斗骰点交互动画：展示投影/时间轴/面板避让冒烟
npm run map:tiles -- encode|decode|verify ...  # 地图 .tiles 工具
```

固定种子：`TACTICAL5E_SEED=20261212 npm run app`。
Tauri CDP（调试）：`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9223 npm run app`。

## 硬规则

- `engine/core/` 与 `engine/rulesets/` 必须是纯函数：无 `node:fs`/`node:net`、无 `Date.now`/`Math.random`、无 DOM；`engine/core/loop` 不得 import `engine/rulesets/*`。
- UI 不写规则、不改状态；合法动作只消费引擎给的 `legal`，状态只以快照为准。
- 规则集为 **2024**（对角 5 尺、自然 1 无论加值必定大失败：攻击不命中/豁免失败、自然 20 攻击暴击）；规则版本 `RULES_VERSION = 0`（未发布阶段）。
- 多层地图：格点高度取层 `elevationFt`；普通射程/寻路为 3D Chebyshev 格步，`simultaneous` 为 xyz L2，`ray` 为 3D 直线视线，`path` 跨层叠加高程差；portal 为单向可选边。
- 战争迷雾：队伍活跃单位三维射线并集；目标格光照 `bright`/`dim` 不限距、`dark` 按 `max(senses[].rangeFt)`；单位暴露取“眼点→身体采样点任一可见”，格点遮罩取地面覆盖率；隐藏期间不更新最后目击；非队伍单位仅在实时视野内行动才揭示先攻。
- 状态/区域云：`condition` 每级 modifiers/rules/vision 完整切换，stacking 默认 replace（max/add/ignore 可选）；`area_effect` 运行时存 `map.areas`，与 tile 分离；`turns` 时限在 `TurnEnded`、`rounds` 在 `RoundEnded` 递减并在边界规则后结算；`AreaEntered/Left` 由移动路径跨界与云创建/移动产生；`pushUnit` 不耗移动力、不触发借机；条件/云规则动作受共用 256 动作上限与事件深度/数量上限约束。
- 攻击/法术瞄准：固定管线 目标点→路径碰撞→落点更正→影响范围；`AimPoint` x/y/z 可为小数；所有活动单位按整格实体阻挡（含友方、不含射手、死亡不挡），射线/弧线撞墙/地形/物件/单位在精确交点生成落点，`path` 连续寻路不可达取最近可达点；最终连续落点空间内的存活生物可命中（武器不含攻击者自身，法术可含自身；允许误伤）；被阻挡或空落点仍消耗动作/环位，但无 `AttackRolled`/目标伤害。
- 前端/客户端版本为 **0.0.1**。
- 内容存储与核心数据逻辑由用户主导；`packs/builtin/dnd_5e/` 只是示例包，字段为 provisional；不新增其他内容包或预设数值。
- 内容格式：严格 JSON、一实体一文件、`<packId>.<kind>.<snake_case>`；逻辑只用 JSON AST + 具名处理器，禁止脚本、表达式字符串、`eval`；同 id 覆盖必须在 manifest 的 `overrides` 中显式声明。
- 版本常量：`PROTOCOL_VERSION = 25`、`GameState.schemaVersion = 12`、`REPLAY_FORMAT_VERSION = 5`、`RULES_VERSION = 0`、内容 `schemaVersion = 9`、`astVersion = 5`、`CATALOG_SCHEMA_VERSION = 4`、`SCENARIO_VERSION = 4`；示例包版本 `0.7.0`。
- 禁重型依赖（Unity/Electron/游戏服务器框架/状态管理库/数据库）。
- 验证以 `npm run typecheck`、`npm run validate:pack`、各 `smoke:*` 与 Tauri 桌面 UI 实际观察为准。
- 发布打包时内置资源包保持外置：不嵌入引擎或 Tauri 可执行文件，由 `--pack-dir` 加载并随安装包/便携目录的 `packs/` 文件夹分发。
- Git 分支：`main` 为可发布快照，不包含 `CLAUDE.md`/`RESERVED.md`/`PROJECT_MAP.md`；`dev` 为开发分支并保留三份内部文档；日常开发在 `dev`，发布时整理到 `main` 并保持三份内部文档在 `main` 删除。

## 改动流程

1. 改规则/协议前先查对应格式文档与 `shared/` schema；改内容格式先查 `DATA_FORMAT.md`。
2. 实现后运行 `npm run typecheck` 与相关 `smoke:*`，必要时用 Tauri 桌面 UI 实际观察。
3. 更新对应的格式文档（仅结构/字段变化时）与 `CLAUDE.md` 最新进度；文件/文件夹变化更新 `PROJECT_MAP.md`。
4. 需要记录待办/延后事项时，只更新 `RESERVED.md`。
