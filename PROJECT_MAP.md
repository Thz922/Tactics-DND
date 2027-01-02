# PROJECT_MAP.md

## 目录概览

```text
Tactics-DND/
├─ godot/                    Godot 4.8 .NET（C#）工程
│  ├─ scenes/                App / BootSplash / MainMenu / Battle / Result 场景骨架
│  ├─ scripts/               App、Content、Models、Logic、Net、Board、UI 脚本
│  ├─ engine/                C# 引擎库与工具
│  │  ├─ TacticsDND.Core/        纯契约、循环、骰子、几何、Probe/Effect、JSON/哈希
│  │  ├─ TacticsDND.Ai/          纯 AI 求解：移动图距离场、锚点场/关系带场/评分场与动作比较
│  │  ├─ TacticsDND.Content/     资源包加载、校验与地图 .tiles 编解码
│  │  ├─ TacticsDND.Engine/      遭遇工厂、GameHub、回放、协议、WS 服务端、UDP 发现
│  │  ├─ TacticsDND.Conformance/ 黄金样张与工具/地块一致性测试器
│  │  └─ TacticsDND.Tools/       validate-pack 与 map-tiles 控制台工具
│  ├─ tests/fixtures/        冻结黄金样张（引擎/协议/回放/工具与地块）
│  ├─ tests/ui/              实机 UI 辅助脚本（窗口相对坐标截图/点击/按键/启停）
│  └─ assets/                UI/棋盘资源
├─ rulesets/dnd2024/         C# 2024 规则集类库（编译期引用）
├─ packs/                    外置 resourcepack（示例 dnd_5e）
├─ docs/                     格式规范、设计文档与迁移记录
├─ 启动游戏.bat              Godot 工程快捷启动
├─ 启动Godot测试.bat         窗口启动 + 无头自测（smoke1–4 / both / all）
└─ refs/                     本地参考资料（不随仓库分发）
```

## 职责摘要

| 目录 / 文件 | 职责 |
|---|---|
| `godot/scenes/` | `App`、`BootSplash`、`MainMenu`、`Battle`、`Result` 场景骨架与节点布局 |
| `godot/scripts/App/` | 应用流程、启动 Loading、过场阶段机、命令行参数与外置路径、`CSharpEngineHost`（进程内单机/主机宿主）、Phase 1–4 无头自测 |
| `godot/scripts/Content/` | 战役目录解析、玩家状态/界面设置存储、回放保存 |
| `godot/scripts/Models/` | 协议/状态/地图/合法动作/迷雾/视图/动画 DTO（System.Text.Json） |
| `godot/scripts/Logic/` | 纯逻辑：迷雾、选择遮罩、事件日志/战斗文案、规则书、资源解析、战斗反馈、5×7 像素字库、骰点逻辑 |
| `godot/scripts/Net/` | `IProtocolClient`（WebSocket 加入 + 进程内适配器）、`GameSession`、contentHash、房间发现 |
| `godot/scripts/Board/` | 棋盘渲染与输入、程序化像素纹理、动画几何/默认攻击/声明式动画运行时与事件编排 |
| `godot/scripts/UI/` | 主题 token/Theme/LayoutSpec、主菜单/战斗/结算三屏、过场层、骰点覆盖层、通用组件与业务面板 |
| `godot/engine/TacticsDND.Core/` | 纯 C# 契约/循环/骰子/区域几何/Probe/Effect/状态 DOM 模型、JS 兼容 canonical JSON 与 FNV-1a 哈希、常量；不引用 Godot、不做 I/O |
| `godot/engine/TacticsDND.Ai/` | 行动 AI 纯求解：移动图距离场、锚点场/关系带场/评分场、动作期望加权与单命令选择；不引用规则集 |
| `godot/engine/TacticsDND.Content/` | 读取并校验 resourcepack（`PackLoader`/`PackValidator`）、地图编译与 `.tiles` 编解码（`MapLoader`/`TileCodec`）、目录构建 |
| `godot/engine/TacticsDND.Engine/` | 遭遇工厂、`LocalEngine`、`GameHub`、回放导出、协议编解码、最小 RFC6455 WebSocket 服务端、UDP 房间发现 |
| `godot/engine/TacticsDND.Tools/` | C# 控制台：`validate-pack` 资源包校验；`map-tiles encode|decode|verify` 地图 `.tiles` 工具 |
| `godot/engine/TacticsDND.Conformance/` | 黄金样张一致性测试器：primitives/content/encounters/scenarios/protocol/replay 与工具/`.tiles` 检查 |
| `godot/tests/fixtures/` | 冻结黄金样张（来自旧 Node 引擎与旧工具，用于回归；`tools/` 为校验/地块基线） |
| `godot/tests/ui/` | 实机 UI 验证辅助脚本 `GameUi.ps1`（launch/shot/click/move/wheel/key/rect/stop；窗口相对坐标，已处理 DPI） |
| `rulesets/dnd2024/` | C# 2024 规则集（Core 契约实现：先攻/回合/移动/攻击/施法/瞄准/迷雾/状态/云/Effect/合法动作），由组合根显式注册 |
| `packs/` | 外置 resourcepack 内容与示例包（发布/运行时保持外置） |
| `docs/` | 格式参考、UI/回放/动画文档与迁移记录；`MIGRATION_PLAN.md` 记录迁移次序与完成状态 |
| `godot/LAYOUT.md` | 三屏与棋盘布局分区、节点/脚本/尺寸常量对应关系 |
| `启动游戏.bat` | 探测 `DOTNET_ROOT`/`GODOT_EXE`、构建 `godot/TacticsDnd.csproj` 并启动 Godot 工程 |
| `启动Godot测试.bat` | 同上构建后按参数运行 `--phase1/2/3/4-smoke` 或启动窗口（`smoke1..4`/`both`/`all`） |

## 常用内容索引

| 想找什么 | 入口 |
|---|---|
| 启动与项目入口 | `README.md`、`启动游戏.bat`、`启动Godot测试.bat`、`godot/project.godot`、`godot/scenes/App.tscn` |
| 构建与自测命令 / 实机 UI 快速验证 | `CLAUDE.md`、`godot/README.md`、`启动Godot测试.bat`、`godot/tests/ui/GameUi.ps1` |
| 资源包校验 | `godot/engine/TacticsDND.Tools/Program.cs`、`godot/engine/TacticsDND.Content/PackValidator.cs` |
| 地图 `.tiles` 工具/格式 | `godot/engine/TacticsDND.Tools/Program.cs`、`godot/engine/TacticsDND.Content/TileCodec.cs`、`docs/data_format/MAP_FORMAT.md` |
| 多层地图/传送点 | `godot/engine/TacticsDND.Content/MapLoader.cs`、`rulesets/dnd2024/Grid.cs`、`godot/scripts/Board/BoardView.cs`、`docs/data_format/MAP_FORMAT.md` |
| 攻击/法术瞄准与轨迹 | `godot/engine/TacticsDND.Core/AreaGeometry.cs`、`rulesets/dnd2024/Aim*.cs`、`rulesets/dnd2024/Spells*.cs`、`godot/scripts/Logic/SelectionVisuals.cs`、`godot/scripts/Board/DefaultAttack.cs` |
| 战争迷雾/视线与信息遮蔽 | `rulesets/dnd2024/Visibility*.cs`、`godot/scripts/Logic/FogLogic.cs`、`godot/scripts/UI/Panels/`、`godot/scripts/Board/BoardView.cs` |
| 状态效果（condition） | `rulesets/dnd2024/Condition*.cs`、`packs/builtin/dnd_5e/conditions/`、`godot/scripts/UI/Panels/` |
| 区域效果云（area_effect） | `rulesets/dnd2024/Areas*.cs`、`packs/builtin/dnd_5e/area_effects/`、`godot/scripts/UI/Panels/` |
| 双层高塔测试地图 | `packs/builtin/dnd_5e/maps/two_story_tower.json`、`packs/builtin/dnd_5e/campaigns/tower_ambush.json` |
| 文档总目录 | `docs/INDEX.md` |
| 待办事项 | `RESERVED.md` |
| 包结构、实体信封、AST、哈希 | `docs/data_format/DATA_FORMAT.md`、`godot/engine/TacticsDND.Content/PackLoader.cs`、`godot/engine/TacticsDND.Core/` |
| 物品/放置物件/Backpack | `docs/data_format/ITEM_OBJECT_FORMAT.md`、`godot/scripts/Models/`、`godot/engine/TacticsDND.Content/PackValidator.cs` |
| 地图与 `.tiles` | `docs/data_format/MAP_FORMAT.md`、`godot/engine/TacticsDND.Content/MapLoader.cs`、`TileCodec.cs` |
| 法术与环位 | `docs/data_format/SPELL_FORMAT.md`、`rulesets/dnd2024/Spells*.cs`、`godot/scripts/Models/` |
| 战役 | `docs/data_format/CAMPAIGN_FORMAT.md`、`godot/engine/TacticsDND.Engine/CampaignEncounters.cs` |
| Effect / Trigger / Probe | `docs/backend_logic/{EFFECT_FORMAT,TRIGGER_PROBE}.md`、`godot/engine/TacticsDND.Core/{EffectEval,ProbeSystem}.cs` |
| 战斗循环与同步契约 | `docs/backend_logic/GAME_LOOP.md`、`godot/engine/TacticsDND.Core/Loop.cs`、`godot/engine/TacticsDND.Engine/GameHub.cs` |
| 行动 AI | `docs/backend_logic/AI.md`、`godot/engine/TacticsDND.Ai/`、`rulesets/dnd2024/AiOracle.cs`、`rulesets/dnd2024/GridMoveGraph.cs` |
| 规则集边界 | `docs/backend_logic/RULESETS.md`、`rulesets/dnd2024/Dnd2024Ruleset.cs` |
| 2024 规则实现 | `rulesets/dnd2024/` |
| 内容加载 | `godot/engine/TacticsDND.Content/PackLoader.cs`、`packs/builtin/dnd_5e/` |
| 动画格式与播放 | `docs/frontend/ANIMATION_FORMAT.md`、`godot/scripts/Board/Animation*.cs` |
| 回放格式 | `docs/frontend/REPLAY_FORMAT.md`、`godot/engine/TacticsDND.Engine/GameHub.cs`、`godot/scripts/Content/ReplayStore.cs` |
| 前端界面与交互 | `docs/frontend/UI_DESIGN.md`、`godot/scripts/UI/`、`godot/scripts/Board/` |
| 资源包指南 | `docs/resource_pack/RESOURCE_PACK_GUIDE.md` |
| Godot 迁移记录 | `docs/MIGRATION_PLAN.md`、`godot/README.md` |
| 许可与署名 | `LICENSE`、`CONTENT-LICENSE.md`、`THIRD_PARTY_NOTICES.md`、`packs/builtin/dnd_5e/README.md` |
| 一致性测试与样张 | `godot/engine/TacticsDND.Conformance/`、`godot/tests/fixtures/`、`godot/engine/TacticsDND.Tools/` |
| 无头自测 | `godot/scripts/App/App.*SelfTest.cs`、`启动Godot测试.bat` |
