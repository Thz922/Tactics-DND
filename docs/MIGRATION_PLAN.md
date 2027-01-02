# Godot 迁移计划（UI 优先 / C# 引擎）

| 项 | 值 |
|---|---|
| 目标产物 | Godot 4.8 .NET（Windows x64 桌面端，C#） |
| 当前基线 | 协议 26 / 状态 schema 13 / 回放 5 / 规则 0 / 内容 schema 10、AST 5 / 目录 4 / 场景 4 / 示例包 0.8.0 |
| 迁移原则 | 先迁移 UI 并对齐行为，再按你的布局说明调整元素；最后逐层转译引擎至 C# |
| 保留外置 | `packs/`、`docs/`、`rulesets/` 不嵌入可执行文件与 PCK |

---

## 迁移次序

### Phase 0 — 基线冻结与契约样张

- 冻结上述版本常量；UI 迁移期不改 `packs/` 与 `docs/` 格式，不改当前 TS 引擎行为。
- 用当前 Node 引擎导出黄金样张（固定种子、固定命令序列）：目录与内容哈希、三场示例战役开局、移动/攻击/法术/豁免/状态/区域云/迷雾/多层地图快照与事件流、回放文件、协议消息；存于 `godot/tests/fixtures/`。
- 保留 18 个 `smoke:*` 作为旧引擎基线；旧版继续可维护、可发布。

### Phase 1 — Godot 外壳与引擎桥接

- 三屏流程骨架、启动 Loading、Theme token（由 `src/styles/tokens.css` 迁移）、中文字体回退、设置与 `player-state.json` 兼容读写、数据目录沿用 `%APPDATA%\com.tactical5e.dev`。
- `EngineHost`：开发期启动 `node engine/main.ts`，打包期启动外置 `engine/engine.exe`；参数、端口与日志握手参照 `src-tauri/src/lib.rs`；Godot 通过 WebSocket + JSON 协议（25）连接当前 Node 引擎。
- 外置目录解析：命令行 `--pack-dir` / `--docs-dir` / `--rulesets-dir` 优先，其次可执行文件同级 `packs/`、`docs/`、`rulesets/`，再次用户数据目录；缺失时报错，不静默回退到内置副本。
- 补齐 Tauri 命令的 Godot/C# 等价实现：引擎启停与状态、战役目录、本机 IP、回放保存、房间号 UDP 发现（47891）、玩家状态读写。

### Phase 2 — 三屏 UI 与棋盘迁移

- 主菜单（战役/联机/规则/设置、准备卡片的解码与打字机）、战斗界面、结算界面；组件覆盖像素面板、按钮、滚动区域、武器/法术卡、弹窗、日志抽屉。
- 棋盘：Godot 2D 节点重建 `BoardScene` 能力——多层地面/墙/物件、相机平移与锚点缩放、楼层聚焦与阴影、战争迷雾、token/状态/区域云、可选中格投影、战斗弹窗、攻击路径调试覆盖层、骰点交互动画、声明式动画与默认射线/区域/锥形表现。
- 交互对齐 `docs/frontend/UI_DESIGN.md`：inspect/attack/spell 模式、移动预览与确认、两阶段攻击/施法、橙色目标点遮罩、悬停与落点预览、迷雾信息遮蔽、快捷键、多目标豁免逐个骰点。
- 验收：3 个内置战役可完整游玩至结算；与旧 UI 共用同一 Node 引擎时协议消息与行为一致；棋盘与面板逻辑同布局分离。

### Phase 3 — 元素布局与视觉调整

- 按后续给出的布局说明，在 Godot 容器、锚点与 Theme 层调整三屏与棋盘元素；保持数据绑定与交互行为不变，不把业务规则写进场景脚本。

### Phase 4 — C# 引擎转译

- 结构：`TacticsDND.Core`（纯契约、循环、骰子/区域/Probe/Effect/状态/区域云/地图、RNG/哈希）、`TacticsDND.Rulesets.Dnd2024`（独立 `rulesets/dnd2024/` 目录，实现 `IRuleset` 契约）、内容加载与校验、网络房间、场景与战役工厂、Godot 前端。
- 转译顺序（每层以黄金样张门禁）：
  1. 契约/DTO、严格 JSON、canonical 序列化与哈希、RNG、点/区域几何；
  2. 内容包加载/校验、目录、战役开局；
  3. 通用循环、骰子、Probe、Effect、条件/区域云运行期；
  4. 2024 规则集：身份/属性派生、网格/多层/寻路、先攻/回合/经济、移动/攻击/法术/豁免、统一瞄准与传播、战争迷雾/视野/记忆、状态/区域/效果/反应、合法动作与视图；
  5. 回放、房间 Hub/WS/UDP 发现、命令接入；
  6. 单机切换为进程内 C# 引擎适配器（仍走同一协议信封抽象），联机保留 WebSocket；Node 引擎在验收前作为回退。
- 发现旧引擎缺陷时先记录样张与差异，按版本规则修复并同步双端，不在转译提交中静默改变行为。

### Phase 5 — 切换、清理与 C# 作者工具（已完成）

- 一致性验收通过后删除旧 Tauri/React/Phaser/TS 引擎、`shared/`、Node 工具链与旧构建产物（旧实现保留在 git 历史与 `v0.0.1` 标签），移除 Godot 的 `--engine=node` 回退。
- 取消 EXE 打包需求：仅以 Godot 4.8 .NET 源码工程方式运行，不创建导出预设、不导出 EXE/PCK、不生成发布目录；`启动游戏.bat` 改为调用 Godot 启动工程。
- Node 作者工具 `validate-pack` 与 `map:tiles` 由 `godot/engine/TacticsDND.Tools` 以 C# 重做；C# 加载器补齐外置 `.tiles` 地图支持；新增旧工具基线与一致性检查。
- 更新 README、文档、CLAUDE、PROJECT_MAP 与 RESERVED；协议/状态/回放/规则/内容版本常量保持不变。

---

## 核心守则

1. **UI 不写规则、不改状态**：只消费引擎 `legal`、快照与事件；合法动作来源唯一是引擎。
2. **引擎纯函数与确定性**：C# `Core`/`Rulesets` 不引用 Godot、不做 I/O、不读挂钟时间、不使用注入 RNG 之外的随机源；固定种子、canonical 哈希与回放结果一致。
3. **数据唯一来源**：`packs/`、`docs/`、`rulesets/` 为共享根目录；内容格式、协议、状态、回放 schema 改动必须同步模型/校验、提升对应版本常量并更新格式文档。
4. **外置优先**：`packs/`、`docs/`、`rulesets/` 不嵌入可执行文件/PCK，由启动参数或同级目录定位；缺失时友好报错。
5. **先对等、后演进**：C# 迁移以黄金样张锁定行为；后续演进保持规则集与通用循环边界。
6. **轻量依赖**：优先 Godot 内置节点与 .NET 标准库，不引入重型框架/NuGet 包；新增字体、图标、音频必须为原创或兼容许可并登记 `THIRD_PARTY_NOTICES.md`。
7. **UI 分层**：场景脚本只处理展示与输入，状态/协议/命令构造放在独立 C# 服务；Theme token 集中管理，布局可调。
8. **规则集边界**：`rulesets/<id>/` 实现显式契约并由组合根注册；通用循环不得反向依赖具体规则集；多规则集可共存。
9. **版本同步**：`PROTOCOL_VERSION`、状态 `schemaVersion`、`REPLAY_FORMAT_VERSION`、`RULES_VERSION`、内容 `schemaVersion`/`astVersion` 等与文档、README、CLAUDE 同步更新，不写变更历史文件。
10. **数据与兼容**：保留玩家数据目录、`player-state.json`、回放 JSON 与房间发现端口语义；界面设置迁移不丢用户偏好。
11. **验证为准**：以 `dotnet build`、`TacticsDND.Conformance`、`TacticsDND.Tools validate-pack/map-tiles`、`--phase1/2/3/4-smoke`、编辑器加载与桌面实机观察为准。
12. **主线程不阻塞与串行表现**：Godot 主线程不得同步等待或竞争引擎/网络/AI 后台计算锁，不得在主线程执行 AI 规划、整回合 `PumpAi`、连接期 AI 或重计算；这些只在后台工作线程执行。UI 读取的开关/状态使用主线程缓存或不可变/volatile 值，禁止 UI 路径调用持锁 getter/setter；跨线程数据只经线程安全队列 + 主线程 `Poll` 排水。批量结果（敌方 AI、自动战斗等连续命令）必须走 FIFO 结果队列，一次只解析/应用/播放一条，前一条动画提交后再取下一条；表现节奏（如进入敌方单位行动等待 1s、同一单位相邻动画间隔 0.5s）只能在前端动画队列等待，不得在引擎锁内 sleep 或阻塞，禁止无界并发解析或覆盖丢弃结果。新增任何会一次产生多条结果或触发整回合计算的入口，都必须按上述要求接入后台线程、结果队列与节奏，并补充实机帧时间与播放顺序验证。

---

## Git 协作声明

- **单仓库切换完成**：迁移完成后 `src/`、`engine/`、`shared/`、`src-tauri/`、`scripts/` 等旧栈已从当前工作树移除，仅保留在 git 历史与 `v0.0.1` 标签；当前工程由 `godot/`（含 C# 引擎/C# 工具/一致性测试）、`rulesets/`、`packs/`、`docs/` 组成。
- **分支约定**：
  - `main`：可发布快照，不包含 `CLAUDE.md`/`RESERVED.md`/`PROJECT_MAP.md`，仅在里程碑同步。
  - `dev`：日常开发分支，保留内部过程文档；共享的 `packs/`、`docs/` 改动落在这里。
- **提交与忽略**：小步、可构建提交；`godot/.godot/`、`bin/`、`obj/`、下载的 Godot/.NET 工具与本地编辑器设置不提交；Godot 需要的 `.uid`/`.import` 提交；`packs/` 资产保持小体积文本/矢量；黄金样张为文本 JSON，便于审阅 diff。
- **协作与审查**：不 force-push 共享分支；合并说明列出验证命令与版本常量变化；具体待办仍只记于 `RESERVED.md`。
- **许可延续**：Godot 引擎 MIT；C# 代码沿用 MIT；原创文档与内容沿用 CC BY-NC-SA 4.0；SRD 衍生内容 CC-BY-4.0；新增第三方资产单独登记并保持兼容。
