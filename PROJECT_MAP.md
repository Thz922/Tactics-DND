# PROJECT_MAP.md

## 目录概览

```text
Tactics-DND/
├─ shared/                 UI 与引擎共用的纯契约与工具
├─ engine/                 Node sidecar 引擎
│  ├─ core/                规则集无关循环、骰子、区域、Probe、Effect、地图、事务
│  ├─ rulesets/dnd2024/    2024 规则集实现
│  ├─ content/             资源包与内容加载/校验
│  ├─ net/                 房间 Hub、WebSocket、UDP 发现
│  └─ scenarios/           遭遇与战役开局
├─ src/                    前端 UI（React 面板 + Phaser 棋盘）
│  ├─ app/                 应用流程、屏幕注册、Tauri 桥接
│  ├─ screens/             主菜单 / 战斗 / 结算三屏
│  ├─ components/          通用像素 UI 组件
│  ├─ panels/              战斗界面侧栏与确认面板
│  ├─ render/              Phaser 棋盘、像素纹理、战斗反馈
│  ├─ animations/          声明式动画播放与默认攻击射线
│  ├─ selection/           可选中格视觉投影
│  ├─ fog/                 战争迷雾规则选项读取与展示辅助
│  ├─ state/               战斗会话与设置状态
│  ├─ content/             规则说明、目标与操作帮助文案
│  ├─ sequencer/           事件日志中文转换
│  ├─ transport/           WebSocket 协议客户端
│  └─ styles/              主题 token 与样式
├─ src-tauri/              Tauri 2 外壳与引擎进程管理
├─ packs/                  内置 resourcepack（示例 dnd_5e）
├─ scripts/                冒烟脚本、内容包校验、地图工具
└─ docs/                   格式规范与设计文档
```

## 职责摘要

| 目录 | 职责 |
|---|---|
| `shared/` | 协议、状态、内容、状态效果/区域云、瞄准结果、迷雾视图与回放 zod schema；RNG、哈希、规则集版本 |
| `engine/core/` | 通用战斗循环与规则集无关的纯函数能力（骰子、区域、Probe、Effect、状态/区域契约、地图契约、视图） |
| `engine/rulesets/dnd2024/` | 2024 规则集：先攻、回合、移动、攻击、施法、统一瞄准/轨迹解析、战争迷雾视线/记忆/投影、Effect、状态效果、区域效果云、共用动作执行、派生与合法动作 |
| `engine/content/` | 读取并校验 resourcepack 的 manifest、实体、地图/传送点与资产引用 |
| `engine/net/` | 权威房间 Hub、WebSocket 传输与房间号 UDP 发现 |
| `engine/scenarios/` | 根据战役内容创建遭遇与初始状态 |
| `src/app/` | 屏幕流程、过场、启动 Loading 淡出、设置、玩家状态、Tauri 命令桥接 |
| `src/screens/` | 三屏页面布局与交互编排 |
| `src/components/` | 通用像素面板、按钮、弹窗、滚动区域、过场、楼层选择条、武器/法术卡片组件 |
| `src/panels/` | 先攻、单位/地块检查器、动作/法术选择、日志等业务面板 |
| `src/render/` | Phaser 场景、地图/单位/状态/区域云绘制、内置 SVG token/地砖/状态/云资产、事件动画编排、骰点交互动画、像素弹窗 |
| `src/animations/` | 动画注册表、几何采样、Phaser 播放器、默认攻击模板（多目标射线/区域覆盖/锥形放射） |
| `src/selection/` | 可选中格与预览视觉投影纯函数 |
| `src/fog/` | 战争迷雾规则选项读取、格点不确定性/知识状态等展示辅助纯函数 |
| `src/state/` | 协议会话、快照、选择状态、设置持久化 |
| `src/content/` | 规则集摘要、胜利目标与战斗文案映射 |
| `src/sequencer/` | 将引擎事件转为中文日志条目 |
| `src/transport/` | WebSocket 消息收发 |
| `src/styles/` | 设计 token、基础样式与页面样式 |
| `src-tauri/` | Tauri 命令、窗口配置、打包资源配置与本地引擎启动 |
| `packs/` | resourcepack 内容与示例包（发布时外置分发） |
| `scripts/` | 冒烟/校验/地图编码与发布打包工具 |
| `docs/` | 格式参考、UI 与设计文档 |

## 常用内容索引

| 想找什么 | 入口 |
|---|---|
| 启动与项目入口 | `README.md`、`启动游戏.bat`、`npm run app` |
| 测试版打包 | `README.md`、`scripts/build-engine.mjs`、`scripts/package-portable.mjs`、`src-tauri/tauri.conf.json` |
| 多层地图/传送点 | `shared/map.ts`、`engine/core/map/`、`engine/rulesets/dnd2024/grid.ts`、`src/components/LayerSelector.tsx`、`src/render/BoardScene.ts` |
| 攻击/法术瞄准与轨迹 | `shared/aim.ts`、`shared/point.ts`、`engine/rulesets/dnd2024/aim/`、`engine/core/area/`、`src/selection/selectionVisuals.ts`、`src/animations/defaultAttack.ts` |
| 战争迷雾/视线与信息遮蔽 | `shared/fog.ts`、`engine/rulesets/dnd2024/visibility/`、`src/fog/`、`src/panels/UnitPanel.tsx`、`src/render/BoardScene.ts` |
| 状态效果（condition） | `shared/condition.ts`、`engine/rulesets/dnd2024/conditions/`、`src/panels/UnitPanel.tsx`、`src/render/conditionArt.ts` |
| 区域效果云（area_effect） | `shared/area-effect.ts`、`engine/rulesets/dnd2024/areas/`、`packs/builtin/dnd_5e/area_effects/`、`src/render/areaArt.ts` |
| 双层高塔测试地图 | `packs/builtin/dnd_5e/maps/two_story_tower.json`、`packs/builtin/dnd_5e/campaigns/tower_ambush.json`、`src/render/tileArt.ts` |
| 文档总目录 | `docs/INDEX.md` |
| 待办事项 | `RESERVED.md` |
| 包结构、实体信封、AST、哈希 | `docs/data_format/DATA_FORMAT.md`、`shared/` |
| 物品/放置物件/Backpack | `docs/data_format/ITEM_OBJECT_FORMAT.md`、`shared/{item,object}.ts` |
| 地图与 `.tiles` | `docs/data_format/MAP_FORMAT.md`、`shared/map.ts`、`scripts/map-tiles.mjs` |
| 法术与环位 | `docs/data_format/SPELL_FORMAT.md`、`shared/spell.ts` |
| 战役 | `docs/data_format/CAMPAIGN_FORMAT.md`、`shared/campaign.ts` |
| Effect / Trigger / Probe | `docs/backend_logic/{EFFECT_FORMAT,TRIGGER_PROBE}.md`、`shared/effect.ts` |
| 战斗循环与同步契约 | `docs/backend_logic/GAME_LOOP.md`、`engine/core/loop/`、`shared/state.ts` |
| 规则集边界 | `docs/backend_logic/RULESETS.md`、`engine/rulesets/` |
| 2024 规则实现 | `engine/rulesets/dnd2024/` |
| 内容加载 | `engine/content/`、`packs/builtin/dnd_5e/` |
| 动画格式与播放 | `docs/frontend/ANIMATION_FORMAT.md`、`src/animations/` |
| 回放格式 | `docs/frontend/REPLAY_FORMAT.md`、`shared/replay.ts` |
| 前端界面与交互 | `docs/frontend/UI_DESIGN.md`、`src/screens/`、`src/panels/`、`src/render/` |
| 资源包指南 | `docs/resource_pack/RESOURCE_PACK_GUIDE.md` |
| 许可与署名 | `LICENSE`、`CONTENT-LICENSE.md`、`THIRD_PARTY_NOTICES.md`、`packs/builtin/dnd_5e/README.md` |
| 冒烟与校验 | `package.json`、`scripts/` |
