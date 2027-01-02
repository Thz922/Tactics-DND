# Tactics DND

> **注意：当前 0.0.1 为不稳定测试版。** 功能、协议与存档格式随时可能变化。

这是一个以**战棋**形式呈现的 **D&D 5E 战斗模拟器**：回合制、格子制、无物理引擎、无实时性要求。

在一场欢快的 DND 游戏中，巧妙的战斗也是与同行的队友创造美好回忆的环节。无论是在经历了一场印象深刻的战斗后复盘重演，亦或者去构建属于自己的幻想大陆，激发未知的战役，希望这个工程可以给大家提供一个自由模拟战役的方式。

鉴于玩家手册、城主手册等的内容过多，制作的成品难免会在规则还原上产生疏漏，我们也会在未来的更新计划中考虑逐渐弥补空缺。敬请理解 (>^<)

---

## 快速开始 / Quick Start

本工程以 **Godot 4.8 .NET（C#）源码工程**方式运行，不提供独立 EXE 打包。

前置工具：

- **Godot 4.8-stable .NET/mono win64**（设置 `GODOT_EXE` 指向 `Godot_v4.8-stable_mono_win64.exe`）
- **.NET 10 SDK**（设置 `DOTNET_ROOT` 指向 SDK 目录）

配置好环境变量后，双击根目录 `启动游戏.bat`（会自动构建 `godot/TacticsDnd.csproj` 并启动 Godot 工程）。也可在终端执行：

```bash
export DOTNET_ROOT="<你的 .NET 10 SDK 目录>"
export PATH="$DOTNET_ROOT:$PATH"
GODOT="<你的 Godot 4.8 .NET 可执行文件>"
"$DOTNET_ROOT/dotnet.exe" build godot/TacticsDnd.csproj
"$GODOT" --path godot
```

在正式开始战役前，建议先浏览规则与设置栏，根据自己的喜好与需求进行调整。

### 常见问题 / FAQ

| 问题 | 处理 |
|---|---|
| 启动提示找不到 .NET 10 SDK 或 Godot 4.8 .NET | 设置环境变量 `DOTNET_ROOT`（SDK 目录）与 `GODOT_EXE`（Godot 可执行文件），或确认工具位于 `C:\Users\32474\Tools\` 下的默认目录；安装对应版本后重试。 |
| 首次启动较慢或构建失败 | 启动脚本会先执行 `dotnet build godot/TacticsDnd.csproj`，首次构建需要数秒；若失败请查看终端输出，确认 .NET 10 SDK 可用后重试。 |
| 资源包加载失败 | 确认 `packs/builtin/dnd_5e/pack.json` 与各内容目录完整；开发者可运行 `dotnet run --project godot/engine/TacticsDND.Tools -c Release -- validate-pack packs/builtin/dnd_5e` 检查。 |
| 地图 `.tiles` 文件异常 | 使用 `dotnet run --project godot/engine/TacticsDND.Tools -c Release -- map-tiles verify <map.json>` 校验；改写内联地图后可用 `map-tiles encode` 重新生成二进制负载。 |
| 联机搜索不到房间 / 无法加入 | 确认双方处于同一局域网，并在 Windows 防火墙中允许相关进程访问本地网络（房间发现 UDP 47891 及引擎 WebSocket 端口）。当前仅支持本机/局域网房间发现。 |
| 存档与导出文件在哪 | 玩家数据目录为 `%APPDATA%\com.tactical5e.dev`（回放导出在其 `exports/replays/`）；升级或删除工程不会自动删除。 |

---

## 目前功能概览 / Feature Overview

- **D&D 2024 战棋战斗**：回合制、格子制；规则层为确定性纯函数 + 播种 RNG + 状态哈希，使得同一对局的结果可稳定复现。支持移动、武器攻击、法术与环位、豁免、状态效果、区域效果云与多层地图。

- **自定义战役机制**：单位、法术、地图、战役等内容全部位于资源包中，逻辑使用受控 JSON AST + 具名处理器，扩展内容无需改动代码。可以自行编辑或创建资源包来制作新的战役

- **视野遮蔽（战争迷雾）**：以队伍活跃单位的三维视线并集决定可见范围；光照（明亮/微光/黑暗）与黑暗视觉决定可见距离；格点遮罩取地面覆盖率，单位取身体采样点暴露；未暴露敌人隐藏并仅在实时视野内揭示先攻，记忆保留最后目击位置，隐藏单位的装备与效果同步遮蔽。

- **实际攻击点与目标点不一致的考量**：所有瞄准走固定管线 **目标点 → 路径碰撞 → 落点更正 → 影响范围**。玩家选定的只是期望目标点，实际落点路径与墙、地形、物件及其他单位的精确交点决定，并据此判定命中与误伤。可以通过设置调整同时标出选定目标点、实际落点与影响范围
。
- **联机（计划中）**：单机与联机共用同一 WebSocket + JSON 协议，目前已有本机/局域网房间发现与房间界面的基础。公网/NAT 穿透、按座位信息隐藏、重连与多人座位映射仍在计划中。

---

## 数据包结构存储 / Resource Pack Structure

```text
packs/builtin/dnd_5e/          # 内置示例包（随程序分发，只读）
├─ pack.json                   # 清单：id、version、schemaVersion、依赖、覆盖、许可
├─ units/                      # unit：怪物 / NPC / 基础身体
├─ characters/                 # character：玩家角色模板
├─ items/                      # item：武器、护甲、消耗品等
├─ objects/                    # object：门、宝箱等放置物件
├─ spells/                     # spell：法术
├─ effects/                    # effect：事件驱动效果
├─ conditions/                 # condition：状态效果
├─ area_effects/               # area_effect：区域效果云
├─ maps/                       # map：地图（可附 RLE .tiles）
├─ campaigns/                  # campaign：战役开局清单
└─ assets/                     # 表现资源（不参与 contentHash）
   ├─ animations/ areas/ backgrounds/ conditions/ items/
   └─ maps/ objects/ tiles/ tokens/ walls/
```

- 一实体一文件、严格 JSON，实体 id 为 `<packId>.<kind>.<snake_case>`，`schemaVersion` 与 `pack.json` 一致；覆盖其他包实体须在 `pack.json.overrides` 声明。
- 包的位置：`packs/builtin/<packId>/`（内置）、`packs/local/<packId>/`（开发期本地包）、`<数据目录>/packs/<packId>/`（用户导入）。
- 具体设计说明：
  - 包结构、信封、ID、覆盖、哈希与导入：[DATA_FORMAT.md](docs/data_format/DATA_FORMAT.md)
  - 制作快速上手 / 目录与资产规范：[RESOURCE_PACK_GUIDE.md](docs/resource_pack/RESOURCE_PACK_GUIDE.md)、[RESOURCE_PACK.md](docs/resource_pack/RESOURCE_PACK.md)
  - 地图：[MAP_FORMAT.md](docs/data_format/MAP_FORMAT.md) · 法术：[SPELL_FORMAT.md](docs/data_format/SPELL_FORMAT.md) · 战役：[CAMPAIGN_FORMAT.md](docs/data_format/CAMPAIGN_FORMAT.md) · 物品与物件：[ITEM_OBJECT_FORMAT.md](docs/data_format/ITEM_OBJECT_FORMAT.md)
  - 效果与触发：[EFFECT_FORMAT.md](docs/backend_logic/EFFECT_FORMAT.md)、[TRIGGER_PROBE.md](docs/backend_logic/TRIGGER_PROBE.md) · 状态：[CONDITION_FORMAT.md](docs/backend_logic/CONDITION_FORMAT.md) · 区域云：[AREA_EFFECT_FORMAT.md](docs/backend_logic/AREA_EFFECT_FORMAT.md)
- 示例包内容与许可划分见 [packs/builtin/dnd_5e/README.md](packs/builtin/dnd_5e/README.md)。

---

## 技术栈 / Tech Stack

| 层 | 技术 |
|---|---|
| UI | Godot 4.8 .NET（C#），二维棋盘与像素/矢量资源 |
| 引擎 | C# 规则引擎（单机进程内直接驱动 `GameHub`；主机提供 WebSocket 服务端） |
| 桌面窗口 | Godot 4.8 .NET（Windows x64；源码工程运行） |
| 通信 | WebSocket + JSON 信封（单机进程内与联机共用同一协议） |
| 语言 | C#（.NET 10） |

规则层为**纯函数** + 播种 RNG + 状态哈希：无 I/O、无挂钟时间、无 `Math.random`，因此同一对局可逐字节回放。

### 待办事项 / Roadmap

开发过程中记录的部分构想与预留会在 `dev` 分支的 [RESERVED.md](https://github.com/Thz922/Tactics-DND/blob/dev/RESERVED.md)中呈现，这些内容应当是会同步至issue的，仅供参考。

---

## 分支约定 / Branch Convention

- `main`：可发布版本快照，不包含内部开发过程文档。
- `dev`：开发分支，保留上述内部过程文档与进行中的改动；日常开发在 `dev` 提交。
- 旧 Tauri/React/Phaser/TypeScript 实现已从当前工作树移除，可在 git 历史与 `v0.0.1` 标签中查看；迁移记录见 [docs/MIGRATION_PLAN.md](docs/MIGRATION_PLAN.md)。

---

## 文档导航 / Documentation

| 文件夹 | 职能 |
|---|---|
| [docs/data_format/](docs/data_format/) | 数据格式：资源包与实体、地图、法术、战役、物品与物件 |
| [docs/backend_logic/](docs/backend_logic/) | 引擎规则与运行契约：战斗循环、规则集、Effect/Trigger、状态效果、区域效果云 |
| [docs/frontend/](docs/frontend/) | 前端：界面与交互、战斗动画格式、回放格式 |
| [docs/resource_pack/](docs/resource_pack/) | 资源包制作：快速上手、目录与资产规范 |

完整文档索引见 [docs/INDEX.md](docs/INDEX.md)；Godot 迁移记录见 [docs/MIGRATION_PLAN.md](docs/MIGRATION_PLAN.md) 与 [godot/README.md](godot/README.md)。

---

## 内容与授权 / Content & Licensing

- 规则文本与数据基于 **System Reference Document 5.2.1（SRD 5.2.1）**，© Wizards of the Coast LLC，依 [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/legalcode) 授权使用；本项目将其翻译为中文并转换为 JSON 数据与规则实现。完整署名、修改声明与商标免责见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
- 本项目为**非官方**独立业余作品，与 Wizards of the Coast 无关联且未获其背书；不收录 SRD 5.2.1 之外的产品内容（第三方 MOD 内容责任由作者自负）。

---

## 许可证 / Licenses

| 范围 | 许可证 |
|---|---|
| 源代码（`godot/`、`rulesets/`、启动脚本等） | [MIT](LICENSE) |
| 原创文档与原创内容（`docs/`、`README.md`、原创战役/地图/角色/剧情与自定义法术物品等） | [CC BY-NC-SA 4.0](CONTENT-LICENSE.md) |
| SRD 5.2.1 衍生内容（内置示例包中来自 SRD 的法术、怪物、物品及其译文/JSON 改编） | [CC-BY-4.0](THIRD_PARTY_NOTICES.md) |
| `packs/builtin/dnd_5e/assets/` 占位与原创 SVG 素材 | [CC0](packs/builtin/dnd_5e/assets/README.md) |
| Godot Engine | MIT；按其要求附带 Godot 许可声明 |

“禁止商用”仅适用于原创文档与原创内容；代码（MIT）与 SRD 衍生内容允许商业使用。示例包内 SRD 衍生与原创条目的具体划分见[包说明](packs/builtin/dnd_5e/README.md)，第三方依赖遵循各自许可证。
