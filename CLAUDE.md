# CLAUDE.md

Tactics DND（原 Tactical 5e）— D&D 5E 战棋战斗模拟器。单人业余项目，当前为 **Godot 4.8 .NET（C#）** 工程：
C# 规则引擎（单机进程内 `GameHub` / 主机 WebSocket + UDP 房间发现）、Godot 三屏 UI 与棋盘、WebSocket + JSON 协议。
迁移已完成：**Phase 1–4 已落地**（Godot 外壳/联机、三屏 UI/棋盘、美术/动效/过场、C# 引擎分层转译与黄金样张一致性）；**Phase 5 已落地**（旧 Tauri/React/Phaser/TS 引擎与 Node 工具链已移除、旧构建产物清理；C# 控制台工具 `TacticsDND.Tools` 提供 `validate-pack` 与 `map-tiles`；C# 加载器支持外置 `.tiles` 地图；仅以 Godot 源码工程方式运行，不导出 EXE/PCK、不做发布目录打包；版本常量保持不变）。旧实现保存在 git 历史与 `v0.0.1` 标签。布局映射见 `godot/LAYOUT.md`。

## 文档纪律

- **不再维护架构变更历史文档与环境搭建文档**（均已删除）；禁止重建或引用，也不存在向它们同步的步骤。
- `PROJECT_MAP.md` 只记录：粗粒度文件夹目录、职责摘要、常用内容索引；不写逐文件树、数据流、版本、历史或实现状态。
- 格式文档（`docs/data_format/*.md`、`docs/backend_logic/{EFFECT_FORMAT,TRIGGER_PROBE,GAME_LOOP}.md`、`docs/frontend/{ANIMATION_FORMAT,REPLAY_FORMAT}.md`）只保留：结构概览 + 条目表（列为 **名称 | 接收数值 | 简要职责**）；禁止实现状态、待办、设计理由与长示例。同一 schema 只在对应格式文档定义一次，其他文档链接。
- 所有待办/延后事项与扩展想法只写在根目录 `RESERVED.md`；完成即删除该条。其他文档不得出现待办清单。
- `docs/INDEX.md` 只做文档目录与阅读入口。
- 版本变化：同步对应常量、格式文档与 `CLAUDE.md`；不写变更历史文件。
- 文件/文件夹新增、删除或职责变化时，同步 `PROJECT_MAP.md` 的粗粒度目录与职责摘要。

## 常用命令

```bash
# 工具位于仓库外 C:\Users\32474\Tools\（Godot 4.8 .NET + .NET 10 SDK）
export DOTNET_ROOT="C:/Users/32474/Tools/dotnet-sdk-10.0.405" && export PATH="$DOTNET_ROOT:$PATH"
GODOT="C:/Users/32474/Tools/godot-4.8-mono/Godot_v4.8-stable_mono_win64/Godot_v4.8-stable_mono_win64.exe"

"$DOTNET_ROOT/dotnet.exe" build godot/TacticsDnd.csproj             # Godot C# 工程
"$DOTNET_ROOT/dotnet.exe" build godot/engine/TacticsDND.Engine.sln  # C# 引擎库 + 工具 + 一致性测试器
"$DOTNET_ROOT/dotnet.exe" run --project godot/engine/TacticsDND.Conformance -c Release -- --fixtures godot/tests/fixtures   # 黄金样张 + 工具/地块一致性

# 资源包校验与地图 .tiles 工具（C# 控制台）
"$DOTNET_ROOT/dotnet.exe" run --project godot/engine/TacticsDND.Tools -c Release -- validate-pack packs/builtin/dnd_5e
"$DOTNET_ROOT/dotnet.exe" run --project godot/engine/TacticsDND.Tools -c Release -- validate-pack packs/local/<id>
"$DOTNET_ROOT/dotnet.exe" run --project godot/engine/TacticsDND.Tools -c Release -- map-tiles encode <map.json> -o <out.tiles> [--gzip]
"$DOTNET_ROOT/dotnet.exe" run --project godot/engine/TacticsDND.Tools -c Release -- map-tiles decode <map.tiles> -o <out.json> [--map <map.json>]
"$DOTNET_ROOT/dotnet.exe" run --project godot/engine/TacticsDND.Tools -c Release -- map-tiles verify <map.json>

"$GODOT" --path godot                             # 运行（-- 后可传 --data-dir/--pack-dir/--campaign/--seed）
"$GODOT" --headless --path godot -- --phase1-smoke --data-dir "$TEMP/tactics-dnd-phase1"   # 无头外壳/联机自测
"$GODOT" --headless --path godot -- --phase2-smoke --data-dir "$TEMP/tactics-dnd-phase2"   # 无头战斗闭环自测（移动/攻击/法术/回放/联机）
"$GODOT" --headless --path godot -- --phase3-smoke --data-dir "$TEMP/tactics-dnd-phase3"   # 无头表现/动效自测（约 18s）
"$GODOT" --headless --path godot -- --phase4-smoke --data-dir "$TEMP/tactics-dnd-phase4"   # 进程内单机 + 主机 WS/UDP 自测（约 2s）
"$GODOT" --path godot --editor --quit             # 验证编辑器加载（--headless --editor 在当前构建会崩溃）

# 根目录快捷启动
# 启动游戏.bat：构建并启动 Godot 工程（可用 DOTNET_ROOT / GODOT_EXE 覆盖工具路径）
# 启动Godot测试.bat：参数 smoke1/smoke2/smoke3/smoke4/both/all 运行无头自测；无参数启动窗口
```

固定种子示例：`"$GODOT" --path godot -- --campaign dnd_5e.campaign.goblin_warren --seed 20261212`。


### 实机 UI 快速验证（Windows，辅助脚本 `godot/tests/ui/GameUi.ps1`）

脚本已处理 150% DPI 与窗口坐标换算；`click/move/wheel` 一律使用**窗口内像素坐标**（与 `shot` 截图坐标一致，含标题栏），不要再手写 Win32/截图 PowerShell。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File godot/tests/ui/GameUi.ps1 launch --data-dir "$TEMP/tactics-ui-probe-data"   # 默认带 goblin_warren + seed 20261212，直接进战斗（跳过主菜单；加 --menu 启动主菜单；日志写入 data-dir/game.log）
powershell -NoProfile -ExecutionPolicy Bypass -File godot/tests/ui/GameUi.ps1 shot "$TEMP/tactics-ui-probe.png"                # 截图（约 1s）
powershell -NoProfile -ExecutionPolicy Bypass -File godot/tests/ui/GameUi.ps1 click 1400 865                                    # 点击窗口内坐标（可加第 3 参数次数）
powershell -NoProfile -ExecutionPolicy Bypass -File godot/tests/ui/GameUi.ps1 move 1320 260                                     # 悬停（触发 tooltip/卡片高亮）
powershell -NoProfile -ExecutionPolicy Bypass -File godot/tests/ui/GameUi.ps1 wheel 1320 400 down 3                             # 滚轮（up/down + 次数）
powershell -NoProfile -ExecutionPolicy Bypass -File godot/tests/ui/GameUi.ps1 key "{ESC}"                                     # SendKeys（优先点击按钮）
powershell -NoProfile -ExecutionPolicy Bypass -File godot/tests/ui/GameUi.ps1 rect                                            # 查看窗口矩形
powershell -NoProfile -ExecutionPolicy Bypass -File godot/tests/ui/GameUi.ps1 stop                                            # 只停止自己启动的 PID；之后清理临时数据/截图
```

- 流程：`launch` →（等待窗口出现已内置）→ 按需 `click/move/wheel` → `shot` 检查 → `stop`；尽量集中操作后一次截图，减少往返时间。
- `--data-dir` 用临时目录隔离玩家数据；`launch` 会替换上一次由脚本启动的进程；`stop` 只停状态文件记录的 PID。
- 自测耗时：`--phase1/2/4-smoke` 约 1–3s；`--phase3-smoke` 约 20s（仅动效/动画相关改动运行）；纯逻辑或 UI 布局改动用构建 + 相关 smoke + `GameUi.ps1` 定向实机截图。

## 硬规则

- `godot/engine/TacticsDND.Core/` 与 `rulesets/` 必须是纯函数：不引用 Godot、不做 I/O、不读挂钟时间、不使用注入 RNG 之外的随机源；`TacticsDND.Core` 不得引用 `TacticsDND.Rulesets.*`，规则集由组合根显式注入。
- UI 不写规则、不改状态；合法动作只消费引擎给的 `legal`，状态只以快照为准。
- 主线程不阻塞：Godot 主线程不得等待/竞争引擎、网络或 AI 后台计算的锁，不得在主线程执行 AI 规划、整回合 `PumpAi`、连接期 AI 或重计算；开始战斗的资源包复用与引擎构建在工作线程完成，主线程只安装引擎，Welcome 载荷解析与结果解析也在后台线程完成后由主线程 `Poll` 提交；UI 读取的开关/状态走主线程缓存或不可变/volatile 值，禁止 UI 路径调用持锁 getter/setter；后台结果只经线程安全队列由主线程 `Poll` 排水。敌方 AI/自动战斗等批量结果必须走 FIFO 结果队列，逐条解析、逐条播放并在动画提交后再取下一条；进入敌方单位行动等待 1s、同单位相邻动画间隔 0.5s 等节奏只在前端动画队列等待（按动画速度/减少动态效果缩放），禁止在引擎锁内 sleep/等待、无界并发解析或覆盖丢弃结果；新增多结果/整回合计算入口须同步遵守并做实机帧时间与播放顺序验证。
- 规则集为 **2024**（对角 5 尺、自然 1 无论加值必定大失败：攻击不命中/豁免失败、自然 20 攻击暴击）；规则版本 `RULES_VERSION = 0`（未发布阶段）。
- 多层地图：格点高度取层 `elevationFt`；普通射程/寻路为 3D Chebyshev 格步，`simultaneous` 为 xyz L2，`ray` 为 3D 直线视线，`path` 跨层叠加高程差；portal 为单向可选边。
- 战争迷雾：队伍活跃单位三维射线并集；目标格光照 `bright`/`dim` 不限距、`dark` 按 `max(senses[].rangeFt)`；单位暴露取“眼点→身体采样点任一可见”，格点遮罩取地面覆盖率；隐藏期间不更新最后目击；非队伍单位仅在实时视野内行动才揭示先攻。
- 状态/区域云：`condition` 每级 modifiers/rules/vision 完整切换，stacking 默认 replace（max/add/ignore 可选）；`area_effect` 运行时存 `map.areas`，与 tile 分离；`turns` 时限在 `TurnEnded`、`rounds` 在 `RoundEnded` 递减并在边界规则后结算；`AreaEntered/Left` 由移动路径跨界与云创建/移动产生；`pushUnit` 不耗移动力、不触发借机；条件/云规则动作受共用 256 动作上限与事件深度/数量上限约束。
- 攻击/法术瞄准：固定管线 目标点→路径碰撞→落点更正→影响范围；`AimPoint` x/y/z 可为小数；所有活动单位按整格实体阻挡（含友方、不含射手、死亡不挡），射线/弧线撞墙/地形/物件/单位在精确交点生成落点，`path` 连续寻路不可达取最近可达点；最终连续落点空间内的存活生物可命中（武器不含攻击者自身，法术可含自身；允许误伤）；被阻挡或空落点仍消耗动作/环位，但无 `AttackRolled`/目标伤害。
- 行动 AI：求解层 `godot/engine/TacticsDND.Ai/` 只引用 Core；观察、移动图、攻击期望与最终校验由规则集提供，主机只把选择转成普通命令。单人默认敌人由各自 AI 行动，设置“由玩家操作敌人”可改回玩家操作，`--auto-battle` 或战斗顶栏开关启用全单位自动；设置“查看单位AI决策”（默认关，仅影响下一场单人战斗，优先于“由玩家操作敌人”）暂停自动 AI，AI 候选单位改为手动操作并在其回合点击“结束回合”执行完整 AI 回合，同时棋盘按分层设色叠加显示当前 AI 单位参与评分比较且可落点的候选格位置场权重 `q_field`（效用点两位小数，最终决策点特殊高亮，有攻击候选的格子在下半格以同字号显示最佳攻击动作的“伤/杀/友”带权因子数值，并隐藏常规移动范围蓝色遮罩（保留移动预览）；后台执行与真实决策同路径的追踪，不写状态/不消耗随机数）；手动 AI 操作不套用普通命令超时，由 AI 结果队列维持忙碌并设停滞看门狗；AI 经规则集目标化攻击查询与仅可见单位查询规划，避免在多层/远程地图上为每个格重复解析全图合法动作；当前覆盖移动、武器攻击、结束回合与借机提示；计分统一为毫效用，策略条件与操作开关选择计分模板；锚点场、关系带场、评分场、动作特征、计算过程与默认权重见 `docs/backend_logic/AI.md`。
- 前端/客户端版本为 **0.0.1**。
- 内容存储与核心数据逻辑由用户主导；`packs/builtin/dnd_5e/` 只是示例包，字段为 provisional；不新增其他内容包或预设数值。
- 背包与物品：单位与地图物件在权威状态中保存运行期 `backpack`（数量、`usesRemaining`、`durability`/`maxDurability`、嵌套容器），角色/物件定义背包在开局初始化并在单位/地块检查器展示；本轮不含拾取/转移。物品 `use` 块定义 `economy`、`targeting`（self/unit/units/area）、`propagation`、`saveDc`/`attackBonus` 与复用 SpellEffect clause/`effectId` 的 `effects`；`durability`（`max`, `breakOnZero`）与原 `uses`/`destroyOnUse` 一起在 `UseItem` 成功校验后与效果原子结算。`UseItem` 先校验条目/次数/耐久/经济/目标形态/理想范围（失败拒绝且不改状态不取 RNG），通过后扣减并执行 `use.effects`，产出 `ItemUsed` 与共享攻击/豁免/伤害/治疗事件；物品使用效果不再由已挂载 Effect 的 `ItemUsed` 触发器隐式执行。
- 内容格式：严格 JSON、一实体一文件、`<packId>.<kind>.<snake_case>`；逻辑只用 JSON AST + 具名处理器，禁止脚本、表达式字符串、`eval`；同 id 覆盖必须在 manifest 的 `overrides` 中显式声明。
- 版本常量：`PROTOCOL_VERSION = 26`、`GameState.schemaVersion = 13`、`REPLAY_FORMAT_VERSION = 5`、`RULES_VERSION = 0`、内容 `schemaVersion = 10`、`astVersion = 5`、`CATALOG_SCHEMA_VERSION = 4`、`SCENARIO_VERSION = 4`；示例包版本 `0.8.0`；`.tiles` 的 `formatVersion = 1`。版本常量变更须同步对应格式文档、冻结样张与本文。
- 禁重型依赖（Unity/Electron/Node 引擎/游戏服务器框架/数据库）；C# 引擎仅使用 .NET BCL 与 Godot 内置，不引入 NuGet 包。
- 验证以 `dotnet build godot/engine/TacticsDND.Engine.sln`、`dotnet build godot/TacticsDnd.csproj`、`TacticsDND.Conformance`、`TacticsDND.Tools` 的 `validate-pack`/`map-tiles`、`--phase1/2/3/4-smoke`、`--editor --quit` 与 Godot 桌面 UI 实机观察为准。
- 仅以 Godot 4.8 .NET 源码工程方式运行与分发：**取消 EXE 打包需求**，不创建导出预设、不导出可执行文件/PCK、不维护发布目录打包脚本；内置资源包与文档、规则集保持外置（参数 → 项目/可执行文件同级 → 用户数据目录），`--pack-dir` 加载，缺失时明确报错。
- Git 分支：`main` 为可发布快照，不包含 `CLAUDE.md`/`RESERVED.md`/`PROJECT_MAP.md`；`dev` 为开发分支并保留三份内部文档；日常开发在 `dev`，发布时整理到 `main` 并保持三份内部文档在 `main` 删除。旧迁移分支流程已结束。
- 工程约定：`godot/` 为 Godot C# 工程（`engine/` 内为纯 C# 引擎库/工具/一致性测试器，`tests/fixtures/` 为冻结黄金样张）；`rulesets/<id>/` 采用独立目录 + 清晰契约（编译期类库，不动态加载外部 DLL，不承诺加载任意外部 DLL）；Godot 缓存与构建输出不入库，`.uid`/`.import` 提交；`godot/tests/tools/`（旧 Node 样张生成器）已移除，黄金样张不再由 Node 重新生成。

## 改动流程

1. 改规则/协议/内容格式前先查对应格式文档与 `docs/` 契约、`godot/engine/TacticsDND.Core/` 模型与 `rulesets/dnd2024/`。
2. 实现后运行 `dotnet build`、`TacticsDND.Conformance`、相关 `TacticsDND.Tools` 命令与 `--phase1/2/3/4-smoke`；UI/动效改动再用 Godot 实机观察。
3. 更新对应的格式文档（仅结构/字段变化时）与 `CLAUDE.md` 最新进度；文件/文件夹变化更新 `PROJECT_MAP.md`。
4. 需要记录待办/延后事项时，只更新 `RESERVED.md`。
