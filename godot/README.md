# Tactics DND — Godot 工程（Godot 4.8 .NET / C#）

本目录是当前唯一的运行工程（Phase 5 已完成切换）：Godot 4.8 .NET 三屏 UI、棋盘与美术/动效；C# 引擎分层位于 `engine/`：`TacticsDND.Core`（纯契约/循环/骰子/几何/Probe/Effect/状态 JSON 模型、JS 兼容 canonical JSON 与哈希）、`TacticsDND.Content`（资源包加载/校验、地图编译与 `.tiles` 编解码）、`TacticsDND.Engine`（遭遇工厂、`GameHub`、回放、协议编解码、最小 WebSocket 服务端与 UDP 发现）、`TacticsDND.Conformance`（黄金样张与工具一致性测试器）与 `TacticsDND.Tools`（`validate-pack` / `map-tiles` 控制台工具）。规则集位于仓库 `../rulesets/dnd2024/`。

应用使用**进程内 C# 引擎**：单机经 `GameSession` → 进程内适配器直接驱动 `GameHub`；创建主机房间由 C# 承载 WebSocket 与 UDP 发现，加入房间走 WebSocket 客户端。旧 Tauri/React/Phaser/TypeScript 实现与 Node 回退已移除（保留在 git 历史与 `v0.0.1` 标签）。不提供 EXE/PCK 导出或发布打包，仅以 Godot 源码工程方式运行。`tests/fixtures/` 保存冻结的黄金样张与工具基线，用于回归验证。布局组织见 [LAYOUT.md](LAYOUT.md)，迁移记录见 [docs/MIGRATION_PLAN.md](../docs/MIGRATION_PLAN.md)。

## 前置条件

- **Godot 4.8-stable .NET/mono win64**（`Godot_v4.8-stable_mono_win64.zip`）
- **.NET 10 SDK**（Godot 4.8 要求 .NET 10 或更高；本机工具位于仓库外，不提交）
- 运行、构建、测试与 C# 工具均不需要 Node.js

本机验证工具链（不入库）：

```text
C:\Users\32474\Tools\godot-4.8-mono\Godot_v4.8-stable_mono_win64\Godot_v4.8-stable_mono_win64.exe
C:\Users\32474\Tools\dotnet-sdk-10.0.405\dotnet.exe
```

Godot 4.8 需要 .NET 10 运行时；本机系统 `dotnet` 指向旧版本，启动 Godot 前需将工具目录置于 `DOTNET_ROOT` 与 `PATH`：

```bash
export DOTNET_ROOT="C:/Users/32474/Tools/dotnet-sdk-10.0.405"
export PATH="$DOTNET_ROOT:$PATH"
GODOT="C:/Users/32474/Tools/godot-4.8-mono/Godot_v4.8-stable_mono_win64/Godot_v4.8-stable_mono_win64.exe"

"$DOTNET_ROOT/dotnet.exe" build godot/TacticsDnd.csproj
"$DOTNET_ROOT/dotnet.exe" build godot/engine/TacticsDND.Engine.sln   # C# 引擎库 + 工具 + 一致性测试器
"$DOTNET_ROOT/dotnet.exe" run --project godot/engine/TacticsDND.Conformance -c Release -- --fixtures godot/tests/fixtures
"$GODOT" --path godot                                     # 打开窗口测试
"$GODOT" --path godot --editor --quit                     # 验证编辑器加载
```

Windows 快捷启动与测试：

- `启动游戏.bat`：探测 `DOTNET_ROOT`/`GODOT_EXE`（可用环境变量覆盖），构建 `godot\TacticsDnd.csproj` 后以 Godot 工程方式启动，可追加 `--campaign`/`--seed` 等参数。
- `启动Godot测试.bat`：参数 `smoke1`、`smoke2`、`smoke3`、`smoke4`、`both` 或 `all` 运行对应无头自测；无参数时启动窗口。

PowerShell 对应设置：

```powershell
$env:DOTNET_ROOT = "C:\Users\32474\Tools\dotnet-sdk-10.0.405"
$env:Path = "$env:DOTNET_ROOT;$env:Path"
$env:GODOT_EXE = "C:\Users\32474\Tools\godot-4.8-mono\Godot_v4.8-stable_mono_win64\Godot_v4.8-stable_mono_win64.exe"
```

当前 Godot 4.8 在此机器上的 `--headless --editor` 会崩溃；编辑器验证请用非 headless 方式。`--headless --path godot` 运行游戏/自测正常。

## C# 控制台工具

`TacticsDND.Tools` 仅使用 .NET BCL，提供与旧工具语义一致的两个命令（成功退出码 0，失败 1）：

```bash
# 资源包校验（缺省校验 packs/builtin/dnd_5e；输出 ok/counts/errors/warnings JSON）
"$DOTNET_ROOT/dotnet.exe" run --project godot/engine/TacticsDND.Tools -c Release -- validate-pack packs/builtin/dnd_5e
"$DOTNET_ROOT/dotnet.exe" run --project godot/engine/TacticsDND.Tools -c Release -- validate-pack packs/local/<id>

# 地图 .tiles 二进制负载（RLE + 可选 gzip，formatVersion 1）
"$DOTNET_ROOT/dotnet.exe" run --project godot/engine/TacticsDND.Tools -c Release -- map-tiles encode <map.json> -o <out.tiles> [--gzip]
"$DOTNET_ROOT/dotnet.exe" run --project godot/engine/TacticsDND.Tools -c Release -- map-tiles decode <map.tiles> -o <out.json> [--map <map.json>]
"$DOTNET_ROOT/dotnet.exe" run --project godot/engine/TacticsDND.Tools -c Release -- map-tiles verify <map.json>
```

`PackValidator` 检查 manifest/信封/ID/引用、地图平面/placement/spawn/portal/`.tiles`、法术/效果/状态/区域规则、动画与资产键；`TileCodec` 负责 `T5MP` v1 头、三平面 RLE、gzip、FNV-1a 逻辑负载哈希与 `BINARY_*` 错误；`MapLoader`/`PackLoader` 可直接加载含外置 `.tiles` 的地图并校验 header/hash/压缩方式。

## 无头自测

- **Phase 1 外壳/联机回归**：目录读取（3 个战役）、`contentHash("2024") == "8ac5137e"`、设置/规则选项落盘回读、solo 引擎启动与握手、`EndTurn`、`Resync`、回放导出、host 建房、UDP 房间发现与加入握手。
- **Phase 2 战斗闭环**：DTO 解析（地图/单位/合法动作/迷雾）、移动预览与确认、攻击（选择武器→目标格→确认）、两阶段施法与环位、EndTurn 循环、回放导出、联机建房/发现/加入回归。
- **Phase 3 表现/动效**：像素字库与纹理、战斗反馈运动/颜色断言，声明式动画多态解析与运行时子动画触发/resultAt 断言，默认射线与范围/锥形公式，骰点时间轴/加值规范化/敌方 AC·DC 遮蔽/面板与悬浮区放置；进入战斗过场后执行带骰点交互与默认射线的攻击、带施法动画的法术，校验动画播放计数，并跑通结算合幕/揭示与返回主菜单。
- **Phase 4 引擎**：C# 进程内单机（EndTurn / Resync / 回放导出 formatVersion 5）与 C# 主机（本机进程内席位 + UDP 发现 + 真实 WebSocket 加入、命令广播、双方哈希一致、WS Resync、主机回放）；断言 C# 引擎停止。

```bash
"$GODOT" --headless --path godot -- --phase1-smoke --data-dir "$TEMP/tactics-dnd-phase1"
"$GODOT" --headless --path godot -- --phase2-smoke --data-dir "$TEMP/tactics-dnd-phase2"
"$GODOT" --headless --path godot -- --phase3-smoke --data-dir "$TEMP/tactics-dnd-phase3"
"$GODOT" --headless --path godot -- --phase4-smoke --data-dir "$TEMP/tactics-dnd-phase4"
```

成功分别输出 `PHASE1_SMOKE_OK ...` / `PHASE2_SMOKE_OK ...` / `PHASE3_SMOKE_OK ...` / `PHASE4_SMOKE_OK ...` 并退出 0；失败输出 `*_FAIL ...` 并退出 1。Phase 3 自测包含约 4 秒开局过场与快速动画时间轴，耗时约 18 秒。

## C# 引擎一致性测试

`TacticsDND.Conformance` 读取 `tests/fixtures/` 的黄金样张，逐项对比 canonical JSON 与快照哈希：`primitives/core.json`（canonical 哈希/RNG/骰子/缩放/区域几何/传送点消耗）、`content/`（目录、注册表 ID、状态/区域视图、contentHash）、`encounters/`（3 个内置战役 × 2 个种子的初始状态/事件/合法动作/派生表/迷雾/地图视图）、`scenarios/`（自动游玩与脚本化命令序列：移动/攻击/法术/火球多目标豁免/区域云/借机攻击 Respond/Effect 触发/条件时限，含逐步哈希、事件、`fogEvents` 与关键检查点完整状态）、`protocol/hub.json`（Join/Welcome、命令幂等/越权拒绝、Resync、Ping、GetReplay、各类 Join 拒绝）、`replay/replay.json`，以及 `tools/`（`validate-pack` 样本/非法包输出、`TileCodec` 黄金向量、外置 `.tiles` 地图加载与校验）。

运行 `dotnet run --project godot/engine/TacticsDND.Conformance -c Release -- --fixtures godot/tests/fixtures`，成功输出 `PHASE4_CONFORMANCE_OK checks=<n>`。样张与工具基线为冻结 JSON（原 Node 生成器已随旧栈移除，不再重新生成）；如扩展检查，在实现中新增断言与基线文件并重新校验。

## 命令行参数

通过 Godot 的 `--` 之后传入：

| 参数 | 说明 |
|---|---|
| `--data-dir <dir>` | 玩家数据目录；缺省 `%APPDATA%\com.tactical5e.dev` |
| `--pack-dir <dir>` | 外置资源包目录（含 `pack.json`）；也可指向 `packs/` 根目录 |
| `--docs-dir <dir>` / `--rulesets-dir <dir>` | 外置文档/规则集目录（解析并展示） |
| `--campaign <id>` / `--seed <n>` | 启动后自动以该战役/种子开始本地战斗（测试用） |
| `--phase1-smoke` / `--phase2-smoke` / `--phase3-smoke` / `--phase4-smoke` | 无头自测（外壳与联机 / 战斗闭环 / 表现与动效 / C# 引擎单机与主机） |

外置目录解析顺序：命令行参数 → 环境变量（`TACTICS_DND_PACK_DIR` / `TACTICS_DND_DOCS_DIR` / `TACTICS_DND_RULESETS_DIR`）→ 仓库根或可执行文件同级 `packs/builtin/dnd_5e`、`docs/`、`rulesets/` → 数据目录。`packs/`、`docs/`、`rulesets/` 不嵌入可执行文件或 PCK；资源包缺失时给出明确错误与重试按钮。

## 手动测试清单

1. 启动窗口出现 Boot Loading，加载完成后淡出进入主菜单（整页可滚动、右侧 overlay 滚动条，准备卡片标题/描述/统计有解码与打字机揭示）；主菜单显示 3 个真实战役（Goblin Warren / Muster Field Betrayal / Tower Ambush）。
2. 「战役」选择战役、填写或随机种子 → `开始本地战斗`：准备卡移动到中央 → 宣告“战役开始” → 幕布向两侧分开进入战斗界面。顶栏轮次/状态、左栏胜利目标与先攻、中央棋盘（金色外框 + 深木内边，下沿与右栏卡片齐平并距窗口底 12px）与楼层选择、右栏选中对象与行动卡、`>_` 日志抽屉、`?` 操作帮助。
3. 棋盘交互：点击蓝色格预览移动 → 按“移动”或 `M` 确认；点击单位/地块查看检查器（我方完整、敌方 `?` 与最后目击遮蔽）；`A` 选择武器 → 点击淡黄色格选目标点（橙色遮罩）→ 确认攻击；`C` 选择法术与环位 → 点击目标/落点（锥形/直线可用滚轮调角）→ 确认施法；`E` 结束回合；`Esc` 取消/关闭。战争迷雾与“显示全图视野/全部显示先攻状态”规则开关即时生效。
4. 战斗结束：短暂停顿后幕布合拢 → 结算页揭示，显示统计（总伤害/总治疗/施法次数/倒下单位/回合数/事件总数）、幸存者、导出回放 JSON、再战一局/返回主菜单。
5. 「联机」：`创建主机房间` 显示 4 位房间码、本机/局域网地址；可复制房间码、进入房间（走同一战斗界面）、停止房间。另开一个 Godot 进程，在「加入房间」输入房间码即可通过 UDP 47891 发现并加入。
6. 「规则」开关与「设置」各项修改后重启应用仍保留；数据目录中 `player-state.json` 保持旧版格式，`ui-settings.json` 保存界面设置。
7. 设置中开启“战斗骰点交互”（默认关）后，攻击/法术战斗动画前播放骰点动画：顶部黑色面板只显示检定点标题与 AC/DC（敌方显示 `?`），d20/加值/结果悬浮在投掷者上方，加值逐个融入主数字后显示结果；多目标豁免逐个播放。关闭时直接播放声明式动画/默认射线/范围覆盖与 5×7 像素伤害/治疗/未命中/豁免/状态/区域/物件弹窗。
8. 结束窗口或返回主菜单后无残留引擎线程/端口；`--pack-dir` 指向不存在目录时主菜单显示“未找到外置资源包”并可重试。

## 布局组织

- 外层布局骨架位于 `scenes/{MainMenu,Battle,Result}.tscn`；内容组件与面板在 `scripts/UI/Components/`、`scripts/UI/Panels/`；棋盘绘制在 `scripts/Board/BoardView.cs`。
- 尺寸常量集中在 `scripts/UI/LayoutSpec.cs`，色板/主题在 `scripts/UI/ThemeTokens.cs` / `TacticsTheme.cs`；节点/脚本/尺寸对应关系见 [LAYOUT.md](LAYOUT.md)。

## 数据与兼容

- 数据目录缺省 `%APPDATA%\com.tactical5e.dev`。
- `player-state.json`：`schemaVersion 1`，通关记录 `unix:<秒>`，规则选项；沿用旧版数据目录与格式。
- `ui-settings.json`：Godot 界面设置（动画速度、减少动态、坐标/网格/提示/攻击路径/骰点交互、玩家名）。旧版界面设置不会自动迁移。
- 房间发现 UDP 端口 `47891`，协议版本 1；单机与主机由 C# 引擎承载，加入房间始终为 WebSocket 客户端。

## 目录职责

| 目录 | 职责 |
|---|---|
| `scenes/` | `App`、`BootSplash`、`MainMenu`、`Battle`、`Result` 场景骨架 |
| `scripts/App/` | 应用流程与启动 Loading、过场阶段机、命令行参数与外置路径、`CSharpEngineHost`（进程内/主机宿主）、Phase 1/2/3/4 无头自测 |
| `scripts/Content/` | 战役目录解析、玩家状态/界面设置存储、回放保存 |
| `scripts/Models/` | 协议/状态/地图/合法动作/迷雾/视图/动画定义 DTO（System.Text.Json） |
| `scripts/Logic/` | 纯逻辑移植：迷雾、选择遮罩、事件日志/战斗文案、规则书、资源解析、战斗反馈、5×7 像素字库、骰点逻辑 |
| `scripts/Net/` | `IProtocolClient` 协议客户端抽象（WebSocket 加入 + `InProcessProtocolClient` 进程内 C# 适配器）、完整 `GameSession` 会话控制器、contentHash、房间发现 |
| `scripts/Board/` | `BoardView` 棋盘渲染与输入、程序化像素纹理、动画几何/默认攻击/声明式动画运行时与事件编排 |
| `scripts/UI/` | 主题 token/Theme/LayoutSpec、屏幕脚本、过场层、骰点覆盖层、`Components/`（背景/像素滚动条/准备卡/解码文本/棋盘外框等）与 `Panels/` 内容组件 |
| `assets/` | 原创或许可兼容的字体、图标与纹理（当前使用系统字体，无新增资产） |
| `engine/` | C# 引擎分层工程：`TacticsDND.Core`（纯契约/循环/骰子/几何/Probe/Effect/JSON/哈希）、`TacticsDND.Content`（资源包加载/校验、地图与 `.tiles` 编解码）、`TacticsDND.Engine`（遭遇工厂、`GameHub`、回放、协议编解码、最小 WebSocket 服务端、UDP 发现）、`TacticsDND.Conformance`（样张与工具一致性控制台）、`TacticsDND.Tools`（`validate-pack`/`map-tiles` 控制台）与 `TacticsDND.Engine.sln` |
| `../rulesets/dnd2024/` | C# 2024 规则集类库（`IRuleset` 实现；编译期引用，不动态加载外部 DLL） |
| `tests/fixtures/` | 冻结黄金样张（含 `tools/` 校验与 `.tiles` 基线）；不再维护 Node 生成器 |

## 许可

- 本目录 C# 代码沿用仓库 [MIT](../LICENSE) 许可。
- Godot Engine 为 MIT 许可；按其要求附带 Godot 许可声明。
- 新增字体/图标/纹理须为原创或兼容许可，并同步更新 [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)。
