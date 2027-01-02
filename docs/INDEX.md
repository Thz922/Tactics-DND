# docs 文档索引

| 文档 | 职责 |
|---|---|
| [data_format/DATA_FORMAT.md](data_format/DATA_FORMAT.md) | 内容包结构、实体信封、ID/覆盖、JSON AST、加载哈希与导入规则 |
| [data_format/ITEM_OBJECT_FORMAT.md](data_format/ITEM_OBJECT_FORMAT.md) | 物品、放置物件、共享 Backpack 与地图 placement 格式 |
| [data_format/MAP_FORMAT.md](data_format/MAP_FORMAT.md) | 地图 base+overlays、边界墙、tileset、放置物与 `.tiles` 二进制 |
| [data_format/SPELL_FORMAT.md](data_format/SPELL_FORMAT.md) | 法术内容、VSM、targeting/propagation、effects、升环与环位 |
| [data_format/CAMPAIGN_FORMAT.md](data_format/CAMPAIGN_FORMAT.md) | 战役清单、玩家/敌人、spawn、requirements 与开局映射 |
| [backend_logic/EFFECT_FORMAT.md](backend_logic/EFFECT_FORMAT.md) | Effect 结构、触发树、动作、持续时间、区域、叠加与实例 |
| [backend_logic/CONDITION_FORMAT.md](backend_logic/CONDITION_FORMAT.md) | 状态效果（condition）结构、级别定义、规则与运行时实例 |
| [backend_logic/AREA_EFFECT_FORMAT.md](backend_logic/AREA_EFFECT_FORMAT.md) | 区域效果云（area_effect）结构、规则、视野与运行时实例 |
| [backend_logic/TRIGGER_PROBE.md](backend_logic/TRIGGER_PROBE.md) | Trigger 树、条件表达式、Probe 定义/运行时与事件接口 |
| [backend_logic/GAME_LOOP.md](backend_logic/GAME_LOOP.md) | 战斗循环、命令、合法动作、Prompt/Respond 与事件同步契约 |
| [backend_logic/RULESETS.md](backend_logic/RULESETS.md) | 规则集边界、通用战斗进程契约与接入方式 |
| [backend_logic/AI.md](backend_logic/AI.md) | 战斗行动 AI：观察、移动图、锚点场、关系带场、评分场、动作期望与 `BrainDef` |
| [frontend/README.md](frontend/README.md) | 前端文档入口 |
| [frontend/UI_DESIGN.md](frontend/UI_DESIGN.md) | 三屏布局、交互、视觉规范与 Godot 界面实现 |
| [frontend/ANIMATION_FORMAT.md](frontend/ANIMATION_FORMAT.md) | 声明式战斗动画 JSON、锚点、图层、触发与默认射线 |
| [frontend/REPLAY_FORMAT.md](frontend/REPLAY_FORMAT.md) | 回放文件格式、步骤语义、协议与导出 |
| [resource_pack/RESOURCE_PACK_GUIDE.md](resource_pack/RESOURCE_PACK_GUIDE.md) | 资源包快速上手：位置、最小包、常用字段与校验 |
| [resource_pack/RESOURCE_PACK.md](resource_pack/RESOURCE_PACK.md) | 资源包目录、资产约定、示例包与作者流程 |
| [MIGRATION_PLAN.md](MIGRATION_PLAN.md) | Godot 迁移记录：阶段次序、核心守则与完成状态 |

其他入口：

- 内部开发过程文档（仅 `dev` 分支）：[PROJECT_MAP.md](https://github.com/Thz922/Tactics-DND/blob/dev/PROJECT_MAP.md)（粗粒度目录、职责摘要与常用内容索引）、[RESERVED.md](https://github.com/Thz922/Tactics-DND/blob/dev/RESERVED.md)（待办事项唯一清单）、[CLAUDE.md](https://github.com/Thz922/Tactics-DND/blob/dev/CLAUDE.md)（最新进度、文档纪律、常用命令与硬规则）。
- [README.md](../README.md)：项目简介、快速开始与授权。
- [LICENSE](../LICENSE)：代码许可证（MIT）。
- [CONTENT-LICENSE.md](../CONTENT-LICENSE.md)：原创文档与原创内容许可（CC BY-NC-SA 4.0）。
- [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)：SRD 5.2.1 署名、修改声明与非官方/商标声明。
