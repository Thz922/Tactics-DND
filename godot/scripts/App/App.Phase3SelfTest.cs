using System;
using System.Collections.Generic;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Godot;
using TacticsDnd.Board;
using TacticsDnd.Logic;
using TacticsDnd.Models;
using TacticsDnd.Net;
using TacticsDnd.UI;

namespace TacticsDnd.App;

public partial class App
{
    private static void Check(bool condition, string message)
    {
        if (!condition)
        {
            throw new InvalidOperationException("断言失败：" + message);
        }
    }

    private static bool Near(float a, float b, float eps = 0.01f) => Mathf.Abs(a - b) <= eps;

    private static void AssertPhase3PureLogic()
    {
        // 像素字库
        Check(PixelGlyphFont.HasGlyph('A') && PixelGlyphFont.HasGlyph('0') && PixelGlyphFont.HasGlyph('+'), "像素字库缺少基础字符");
        Check(!PixelGlyphFont.HasGlyph('中'), "像素字库不应包含中文字符");
        var runs = new List<PopupRun>
        {
            new("CRIT ", Color.FromHtml("#f0c75e")),
            new("12", Color.FromHtml("#ff8a3d")),
        };
        var measure = PixelGlyphFont.Measure(runs, 2);
        Check(measure.X > 0 && measure.Y == 20, "像素字库尺寸计算错误");
        var tex = PixelGlyphFont.GetTexture(runs, 2);
        Check(tex != null && tex.GetSize() == measure, "像素字库纹理尺寸与测量不一致");

        // 战斗反馈
        Check(CombatFeedback.DamageTypeColor("fire") == Color.FromHtml("#ff8a3d"), "火伤害颜色映射错误");
        Check(CombatFeedback.DamageTypeColor("unknown") == CombatFeedback.FallbackDamage, "未知伤害颜色回退错误");
        Check(CombatFeedback.DamagePopup(7, "fire", true).Count == 2 && CombatFeedback.DamagePopup(7, "fire", true)[0].Text == "CRIT ", "暴击弹窗文本错误");
        Check(CombatFeedback.HealPopup(4)[0].Text == "+4", "治疗弹窗文本错误");
        Check(CombatFeedback.SavingThrowPopup(false)[0].Text == "SV failed", "豁免失败文本错误");
        Check(CombatFeedback.HorizontalBounceDirection(2, 5) == -1 && CombatFeedback.HorizontalBounceDirection(5, 2) == 1, "弹窗方向错误");
        var m0 = CombatFeedback.SamplePopupMotion(0f, -1);
        Check(Near(m0.Scale, 0.45f) && Near(m0.Alpha, 1f) && Near(m0.OffsetX, 0f) && Near(m0.OffsetY, 0f), "弹窗运动 t=0 错误");
        var mHalf = CombatFeedback.SamplePopupMotion(0.5f, 1);
        Check(mHalf.OffsetX > 10f && mHalf.OffsetY > 0f && Near(mHalf.Alpha, 1f), "弹窗运动 t=0.5 错误");
        var mEnd = CombatFeedback.SamplePopupMotion(1f, 1);
        Check(Near(mEnd.OffsetX, 16f + 24f * 0.168f, 0.02f) && Near(mEnd.Alpha, 0f), "弹窗运动 t=1 错误");

        // 默认攻击模板
        Check(Near(DefaultAttack.RayProgress(0f), 0f) && Near(DefaultAttack.RayProgress(0.25f), 0.25f) &&
              Near(DefaultAttack.RayProgress(0.5f), 1f) && Near(DefaultAttack.RayProgress(0.75f), 0.25f) &&
              Near(DefaultAttack.RayProgress(1f), 0f), "默认射线进度错误");
        var seg = DefaultAttack.RaySegment(new Vector2(0, 0), new Vector2(100, 0), 0.25f);
        Check(Near(seg.Head.X, 25f) && Near(seg.Tail.X, 0f), "默认射线伸展段错误");
        var segBack = DefaultAttack.RaySegment(new Vector2(0, 0), new Vector2(100, 0), 0.75f);
        Check(Near(segBack.Head.X, 100f) && Near(segBack.Tail.X, 75f), "默认射线收回段错误");
        var damageEvent = new JsonObject { ["kind"] = "DamageDealt", ["damageType"] = "cold" };
        Check(DefaultAttack.DefaultAttackColor(new[] { damageEvent }) == CombatFeedback.DamageTypeColor("cold"), "默认射线伤害色错误");
        Check(DefaultAttack.DefaultAttackColor(new[] { new JsonObject { ["kind"] = "HealingDone" } }) == CombatFeedback.Heal, "默认射线治疗色错误");
        Check(DefaultAttack.DefaultAttackColor(Array.Empty<JsonObject>()) == CombatFeedback.Miss, "默认射线无结果色错误");
        var coneContext = new AnimationContext
        {
            AreaShape = "cone",
            Poi = new Vector2(0, 0),
            Cells = new List<Vector2> { new(0, 0), new(5, 0), new(10, 0) },
        };
        var ratios = DefaultAttack.DefaultAreaAttackCellRatios(coneContext);
        Check(ratios.Length == 3 && Near(ratios[0], 0f) && Near(ratios[1], 0.5f) && Near(ratios[2], 1f), "锥形格点距离比例错误");
        Check(Near(DefaultAttack.DefaultAreaAttackCellAlpha(0.5f, 0.5f, false), 0.42f), "范围格点透明度错误");
        Check(Near(DefaultAttack.DefaultAreaAttackCellAlpha(0.25f, 0f, true), 0.42f, 0.02f) &&
              Near(DefaultAttack.DefaultAreaAttackCellAlpha(0.25f, 1f, true), 0f, 0.02f) &&
              Near(DefaultAttack.DefaultAreaAttackCellAlpha(0.25f, 0.5f, true), 0.2625f, 0.02f), "锥形波前覆盖错误");
        Check(DefaultAttack.IsDefaultAreaAttack(new AnimationContext { AreaShape = "sphere", Cells = new List<Vector2> { new(0, 0) } }), "范围默认模板判定错误");
        Check(!DefaultAttack.IsDefaultAreaAttack(new AnimationContext { AreaShape = "point", Cells = new List<Vector2> { new(0, 0) } }), "point 区域不应走范围模板");

        // 动画几何
        var geometryContext = new AnimationContext
        {
            Source = new AnimatedUnit("caster", new Vector2(0, 0)),
            Targets = new List<AnimatedUnit> { new("t0", new Vector2(10, 0)), new("t1", new Vector2(20, 0)) },
            Poi = new Vector2(5, 5),
            Cells = new List<Vector2> { new(2, 2), new(4, 4) },
        };
        Check(AnimationGeometry.ResolveAnchorPoints(new AnimationAnchor { At = "caster" }, geometryContext).Count == 1, "caster 锚点解析错误");
        Check(AnimationGeometry.ResolveAnchorPoints(new AnimationAnchor { At = "targets" }, geometryContext).Count == 2, "targets 锚点解析错误");
        var indexed = AnimationGeometry.ResolveAnchorPoints(new AnimationAnchor { At = "target", Index = 1, OffsetX = 3, OffsetY = -2 }, geometryContext);
        Check(indexed.Count == 1 && indexed[0] == new Vector2(23, -2), "带偏移/索引锚点解析错误");
        var center = AnimationGeometry.ResolveAnchorPoints(new AnimationAnchor { At = "cellCenter" }, geometryContext);
        Check(center.Count == 1 && center[0] == new Vector2(3, 3), "cellCenter 锚点解析错误");
        var emptyTargets = new AnimationContext { Source = new AnimatedUnit("c", new Vector2(1, 1)), Poi = new Vector2(6, 6) };
        Check(AnimationGeometry.ResolveAnchorPoints(new AnimationAnchor { At = "target" }, emptyTargets)[0] == new Vector2(6, 6), "空 targets 回退 poi 错误");
        Check(Near(AnimationGeometry.ApplyEasing("easeIn", 0.5f), 0.25f) &&
              Near(AnimationGeometry.ApplyEasing("easeOut", 0.5f), 0.75f) &&
              Near(AnimationGeometry.ApplyEasing("easeInOut", 0.25f), 0.125f), "缓动函数错误");
        var curveMid = AnimationGeometry.QuadraticCurvePoint(new Vector2(0, 0), new Vector2(10, 0), 5f, 0.5f);
        Check(Near(curveMid.X, 5f) && Near(curveMid.Y, 5f), "二次曲线弹道中点错误");
        var line = AnimationGeometry.SmoothPolyline(new[] { new Vector2(0, 0), new Vector2(5, 0), new Vector2(10, 0) });
        Check(line.Count > 3, "平滑折线采样不足");
        var at = AnimationGeometry.PolylinePointAt(new[] { new Vector2(0, 0), new Vector2(10, 0) }, 0.25f);
        Check(at != null && Near(at.Value.X, 2.5f), "折线弧长采样错误");

        // 声明式动画注册表（多态 JSON 解析）
        var raw = new JsonArray
        {
            JsonNode.Parse("""
            {
              "formatVersion": 1,
              "id": "test:animation.mix",
              "name": "Mix",
              "durationMs": 400,
              "resultAt": 0.5,
              "bindings": [ { "kind": "spell", "id": "test.spell.mix" } ],
              "layers": [
                { "type": "projectile", "start": 0, "end": 0.5, "from": { "at": "caster" }, "to": { "at": "targets" }, "color": "#ffffff", "radiusPx": 4 },
                { "type": "burst", "start": 0.5, "end": 0.9, "at": { "at": "poi" }, "count": 4, "colors": ["#ff0000"], "sizePx": 4, "speedPx": 100, "lifeMs": 200 },
                { "type": "ring", "start": 0, "end": 0.4, "at": { "at": "caster" }, "radiusFromPx": 1, "radiusToPx": 10, "color": "#00ff00", "widthPx": 2 },
                { "type": "flash", "start": 0, "end": 0.3, "at": { "at": "targets" }, "radiusPx": 12, "color": "#0000ff" }
              ],
              "triggers": [ { "at": 0.5, "animation": "test:animation.child" } ]
            }
            """),
            JsonNode.Parse("""
            {
              "formatVersion": 1,
              "id": "test:animation.child",
              "durationMs": 100,
              "layers": [ { "type": "flash", "start": 0, "end": 1, "at": { "at": "poi" }, "radiusPx": 6, "color": "#ffffff" } ]
            }
            """),
        };
        var registry = new AnimationRegistry();
        registry.Load(JsonModel.EventList(raw));
        var mix = registry.Get("test:animation.mix");
        Check(mix != null && mix.Layers.Count == 4 && mix.Triggers != null && mix.Triggers.Count == 1, "声明式动画解析失败");
        Check(mix!.Layers[0] is AnimationProjectileLayer && mix.Layers[1] is AnimationBurstLayer &&
              mix.Layers[2] is AnimationRingLayer && mix.Layers[3] is AnimationFlashLayer, "动画图层多态类型解析错误");
        Check(registry.FindBinding("spell", "test.spell.mix")?.Id == "test:animation.mix", "动画 binding 查找错误");
        Check(registry.Get("test:animation.child") != null, "子动画查找错误");

        // 骰点逻辑
        var schedule = DiceRollLogic.RollSchedule(2);
        Check(schedule.BoxMs == 600 && schedule.ScrambleStartMs == 1400 && schedule.SettleMs == 3900 &&
              schedule.BonusStartMs == 4400 && schedule.Bonuses.Count == 2, "骰点时间轴前半段错误");
        Check(schedule.Bonuses[0] == new DiceBonusWindow(4400, 4560, 4920) &&
              schedule.Bonuses[1] == new DiceBonusWindow(4920, 5080, 5440), "骰点加值窗口错误");
        Check(schedule.BonusesDoneMs == 5440 && schedule.ResultMs == 6240 && schedule.HoldEndMs == 8440, "骰点时间轴后半段错误");
        Check(DiceRollLogic.DiceRollValueText(3) == "03" && DiceRollLogic.DiceRollValueText(12) == "12", "骰点补零错误");
        var normalized = DiceRollLogic.NormalizeBonuses(new List<DiceRollBonus>
        {
            new() { SourceId = "a", Label = "力量", Value = 3 },
            new() { SourceId = "b", Label = "零", Value = 0 },
            new() { SourceId = "c", Label = "护盾", Value = -1 },
        }, 2);
        Check(normalized.Count == 2 && normalized[0].Label == "力量" && normalized[1].SignedText == "-1", "加值规范化错误");
        var fallback = DiceRollLogic.NormalizeBonuses(null, 5);
        Check(fallback.Count == 1 && fallback[0].Label == "调整值" && fallback[0].SignedText == "+5", "无 breakdown 回退错误");
        var remainder = DiceRollLogic.NormalizeBonuses(new List<DiceRollBonus> { new() { SourceId = "a", Label = "力量", Value = 4 } }, 6);
        Check(remainder.Count == 2 && remainder[1].Label == "其他修正" && remainder[1].Value == 2, "差值补项错误");
        var attackEvent = (JsonObject)JsonNode.Parse("""
        { "kind": "AttackRolled", "attackerId": "a", "targetId": "t", "d20": 12, "total": 15, "ac": 14, "hit": true, "critical": false }
        """)!;
        var partyView = DiceRollLogic.Presentation(attackEvent, id => id == "t" ? "party" : "enemy");
        Check(partyView.RequiredText == "14" && partyView.RequiredValue == 14 && partyView.Result == "success" &&
              partyView.Title == "ATTACK ROLL" && partyView.Bonuses.Count == 1 && partyView.Bonuses[0].Label == "调整值", "攻击骰点队伍展示错误");
        var enemyView = DiceRollLogic.Presentation(attackEvent, id => id == "t" ? "enemy" : "party");
        Check(enemyView.RequiredText == "?" && enemyView.RequiredValue == null, "敌方 AC 应遮蔽为 ?");
        var nat1 = (JsonObject)JsonNode.Parse("""
        { "kind": "AttackRolled", "attackerId": "a", "targetId": "t", "d20": 1, "total": 30, "ac": 10, "hit": true, "critical": true }
        """)!;
        Check(DiceRollLogic.Presentation(nat1, _ => "party").Result == "criticalFailure", "自然 1 应必定大失败");
        var nat20 = (JsonObject)JsonNode.Parse("""
        { "kind": "AttackRolled", "attackerId": "a", "targetId": "t", "d20": 20, "total": 20, "ac": 30, "hit": false, "critical": false }
        """)!;
        Check(DiceRollLogic.Presentation(nat20, _ => "party").Result == "criticalSuccess", "自然 20 应为大成功");
        var saveEvent = (JsonObject)JsonNode.Parse("""
        { "kind": "SavingThrowRolled", "casterId": "c", "targetId": "t", "ability": "dex", "d20": 1, "total": 99, "dc": 15, "success": true }
        """)!;
        var saveParty = DiceRollLogic.Presentation(saveEvent, id => id == "c" ? "party" : "enemy");
        Check(saveParty.Title == "DEX SAVE" && saveParty.RequiredLabel == "DC" && saveParty.RequiredText == "15" &&
              saveParty.Result == "criticalFailure", "豁免骰点展示错误");
        var saveEnemy = DiceRollLogic.Presentation(saveEvent, id => id == "c" ? "enemy" : "party");
        Check(saveEnemy.RequiredText == "?", "敌方施法者 DC 应遮蔽为 ?");
        // 进程内 C# 引擎事件为原语 int/long/double（非 JsonElement），数值读取必须同样成功。
        var primitiveDamage = new JsonObject
        {
            ["kind"] = "DamageDealt", ["targetId"] = "t", ["amount"] = 12,
            ["damageType"] = "fire", ["hpAfter"] = 0, ["critical"] = false,
        };
        Check(JsonUtil.GetInt(primitiveDamage, "amount") == 12, "原语 int 数值读取失败");
        Check(JsonUtil.GetString(primitiveDamage, "damageType") == "fire", "原语字符串读取失败");
        var primitiveSave = new JsonObject
        {
            ["kind"] = "SavingThrowRolled", ["casterId"] = "c", ["targetId"] = "t", ["ability"] = "dex",
            ["d20"] = 15, ["total"] = 17, ["dc"] = 14, ["success"] = true,
            ["bonusBreakdown"] = new JsonArray
            {
                new JsonObject { ["sourceId"] = "ability.dex", ["label"] = "DEX 调整值", ["value"] = 2 },
            },
        };
        var primitiveSaveView = DiceRollLogic.Presentation(primitiveSave, id => id == "c" ? "party" : "enemy");
        Check(primitiveSaveView.Title == "DEX SAVE" && primitiveSaveView.RequiredText == "14" &&
              primitiveSaveView.D20 == 15 && primitiveSaveView.Total == 17 && primitiveSaveView.TotalText == "17" &&
              primitiveSaveView.Bonuses.Count == 1 && primitiveSaveView.Bonuses[0].Value == 2,
            "原语豁免事件骰点数值展示错误");
        Check(JsonUtil.GetLong(new JsonObject { ["seed"] = 20261212 }, "seed") == 20261212, "原语 long 读取失败");
        Check(JsonUtil.GetInt(JsonNode.Parse("{\"amount\":12}")!, "amount") == 12, "解析 JSON 数值读取回归");
        var placement = DiceRollLogic.ChooseDicePanelPlacement(new Vector2(800, 600), new Vector2(344, 104),
            new[] { new DicePanelRect(228, 0, 344, 140) });
        var panelRect = new DicePanelRect(placement.X, placement.Y, 344, 104);
        var blocked = new DicePanelRect(228, 0, 344, 140);
        var ow = Math.Min(panelRect.X + panelRect.Width, blocked.X + blocked.Width) - Math.Max(panelRect.X, blocked.X);
        var oh = Math.Min(panelRect.Y + panelRect.Height, blocked.Y + blocked.Height) - Math.Max(panelRect.Y, blocked.Y);
        Check(ow <= 0 || oh <= 0, "骰点面板未避开目标单位");
        var floatPlacement = DiceRollLogic.ChooseDiceFloatPlacement(new DicePanelRect(300, 300, 60, 60), new Vector2(800, 600));
        Check(floatPlacement.Scale > 0f && floatPlacement.Scale <= 1f && floatPlacement.Y + floatPlacement.Height <= 300 - 14 + 0.01f &&
              floatPlacement.X >= 12f, "骰点悬浮区放置错误");
    }

    private async Task AssertAnimationRuntimeAsync()
    {
        var raw = new JsonArray
        {
            JsonNode.Parse("""
            {
              "formatVersion": 1, "id": "test:animation.parent", "durationMs": 400, "resultAt": 0.5,
              "layers": [
                { "type": "projectile", "start": 0, "end": 0.5, "from": { "at": "caster" }, "to": { "at": "targets" }, "curvePx": 8, "easing": "easeIn", "color": "#ffffff", "radiusPx": 4,
                  "trail": { "lengthPx": 20, "widthPx": 6 }, "shards": { "count": 4, "colors": ["#ffffff"], "sizePx": 3, "lifeMs": 200, "spreadPx": 8 } },
                { "type": "burst", "start": 0.4, "end": 0.8, "at": { "at": "targets" }, "count": 4, "colors": ["#ff0000"], "sizePx": 4, "speedPx": 60, "lifeMs": 200, "gravityPx": 20 },
                { "type": "ring", "start": 0, "end": 0.4, "at": { "at": "caster" }, "radiusFromPx": 1, "radiusToPx": 10, "color": "#00ff00", "widthPx": 2 },
                { "type": "flash", "start": 0, "end": 0.3, "at": { "at": "targets" }, "radiusPx": 12, "color": "#0000ff" }
              ],
              "triggers": [ { "at": 0.5, "animation": "test:animation.child", "anchor": { "at": "targets", "index": 0 } } ]
            }
            """),
            JsonNode.Parse("""
            {
              "formatVersion": 1, "id": "test:animation.child", "durationMs": 100,
              "layers": [ { "type": "flash", "start": 0, "end": 1, "at": { "at": "poi" }, "radiusPx": 6, "color": "#ffffff" } ]
            }
            """),
        };
        var runtime = new AnimationRuntime();
        runtime.SetDefinitions(JsonModel.EventList(raw));
        var context = new AnimationContext
        {
            Source = new AnimatedUnit("caster", new Vector2(0, 0)),
            Targets = new List<AnimatedUnit> { new("t", new Vector2(40, 0)) },
            Poi = new Vector2(40, 0),
            LayerZ = 1,
        };
        var resultCount = 0;
        var task = runtime.PlayDefinition("test:animation.parent", context, 1f, 0, () =>
        {
            resultCount++;
            return Task.CompletedTask;
        });
        for (var frame = 0; frame < 60 && !task.IsCompleted; frame++)
        {
            runtime.Tick(1.0 / 60.0);
            await ToSignal(GetTree(), SceneTree.SignalName.ProcessFrame);
        }
        Check(task.IsCompleted, "声明式动画时间轴未在 1 秒内完成");
        Check(resultCount == 1, $"resultAt 应只触发一次（实际 {resultCount}）");
        Check(runtime.PlayedCount == 2, $"子动画 trigger 未触发（播放数 {runtime.PlayedCount}）");
        var fired = 0;
        var missing = runtime.PlayDefinition("test:animation.missing", context, 1f, 0, () =>
        {
            fired++;
            return Task.CompletedTask;
        });
        await missing;
        Check(fired == 1, "未知动画应直接执行结果回调");
    }

    private async Task RunPhase3SelfTestAsync()
    {
        var start = Time.GetTicksMsec();
        try
        {
            AssertPhase3PureLogic();
            await AssertAnimationRuntimeAsync();
            if (Catalog == null) throw new InvalidOperationException($"战役目录加载失败：{CatalogError}");
            var defaultId = Catalog.DefaultCampaignId;
            await StartSolo(defaultId, 20261212, playerControlsEnemies: true);
            var entered = await WaitUntil(() =>
                _screen == "battle" && _battleTransition == null && _currentScreen is BattleScreen &&
                _session != null && _session.Status == "ready" && _session.EventAnimationHandler != null,
                20000, "战斗过场进入战斗界面");
            if (!entered) throw new InvalidOperationException("战斗过场未在限定时间内进入战斗界面");
            var screen = (BattleScreen)_currentScreen!;
            var board = screen.Board;
            var session = _session!;
            Check(board.Vfx.Registry.Get("dnd_5e:animation.magic_missile") != null, "未加载 Magic Missile 声明式动画");
            Check(board.Vfx.Registry.Get("dnd_5e:animation.magic_missile_impact") != null, "未加载 Magic Missile Impact 声明式动画");
            Check(board.Vfx.Registry.Get("dnd_5e:animation.generic_impact") != null, "未加载 Generic Impact 声明式动画");
            Check(board.Vfx.Registry.FindBinding("spell", "dnd_5e.spell.magic_missile") != null, "Magic Missile 动画 binding 未注册");
            if (board.VfxPlayedCount != 0) throw new InvalidOperationException("开局不应已有动画播放");

            UpdateSetting(s =>
            {
                s.DiceRollInteraction = true;
                s.AnimationSpeed = "fast";
            });

            // 1) 移动并攻击：移动逐格动画 + 骰点交互动画 + 默认攻击射线 + 结果弹窗。
            var moveCell = PickAdjacentMoveCell(session) ?? throw new InvalidOperationException("没有可移动格");
            session.HandleCellClick(moveCell);
            if (session.MovePreview == null) throw new InvalidOperationException("移动预览未建立");
            var moveBefore = session.ResultCount;
            var moveAnimBefore = board.MoveAnimationCount;
            session.ConfirmMove();
            if (!await WaitForResult(session, moveBefore, 12000, "Phase3 Move")) throw new InvalidOperationException("Move 未完成");
            await WaitUntil(() => !session.Busy, 12000, "移动动画收尾");
            if (board.MoveAnimationCount <= moveAnimBefore) throw new InvalidOperationException("移动未播放逐格移动动画");
            if (session.Busy) throw new InvalidOperationException("移动动画未播放完毕即进入下一步");

            var vfxBeforeAttack = board.VfxPlayedCount;
            var attackOk = await TryAttack(session);
            if (!attackOk) throw new InvalidOperationException("Phase3 无法执行攻击");
            await WaitUntil(() => board.VfxIdle && !session.Busy, 25000, "攻击动画收尾");
            if (board.VfxPlayedCount <= vfxBeforeAttack) throw new InvalidOperationException("攻击未播放攻击动画");

            // 2) 结束回合直到有可施法角色，施放法术：来源名 + 绑定/默认法术动画。
            var spellOk = false;
            for (var turns = 0; turns < 6 && !spellOk; turns++)
            {
                var vfxBeforeSpell = board.VfxPlayedCount;
                spellOk = await TryCastSpell(session);
                if (spellOk)
                {
                    await WaitUntil(() => board.VfxIdle && !session.Busy, 25000, "法术动画收尾");
                    if (board.VfxPlayedCount <= vfxBeforeSpell) throw new InvalidOperationException("法术未播放法术动画");
                    break;
                }
                if (!session.CanEndTurn)
                {
                    throw new InvalidOperationException($"无法结束回合：status={session.Status} busy={session.Busy} prompt={(session.Prompt != null)} actor={session.Legal?.ActorId} notice={session.Notice}");
                }
                var turnBefore = session.ResultCount;
                var actorBefore = session.Legal?.ActorId ?? "";
                session.EndTurn();
                if (!await WaitForResult(session, turnBefore, 12000, "Phase3 EndTurn"))
                {
                    var logs = new List<string>();
                    for (var li = Math.Max(0, session.Log.Count - 6); li < session.Log.Count; li++) logs.Add(session.Log[li].Text);
                    throw new InvalidOperationException($"EndTurn 未完成：actor={actorBefore} status={session.Status} busy={session.Busy} prompt={(session.Prompt != null)} notice={session.Notice} reason={session.LastResultReason} logs=[{string.Join(" || ", logs)}]");
                }
                // ResultCount 在动画开始前递增；等待事件动画完成并提交新快照后再继续。
                await WaitUntil(() => !session.Busy && board.VfxIdle, 25000, "回合切换动画收尾");
            }
            if (!spellOk) throw new InvalidOperationException("Phase3 无法执行法术");

            var summary = $"attackVfx={board.VfxPlayedCount} events={session.EventCount} popups={board.PopupCount}";

            // 3) 结算过场：停顿 → 合幕 → 切结算页 → 幕布淡出/内容揭示。
            var endCompleted = false;
            _resultTransitionActive = true;
            _transitionLayer.ShowBattleEnd(
                Settings.ReducedMotion,
                onCovered: () =>
                {
                    if (_session == session)
                    {
                        SwitchToResult(session, startHidden: true);
                    }
                },
                onReveal: () =>
                {
                    if (_currentScreen is ResultScreen result)
                    {
                        result.RevealContent(Settings.ReducedMotion);
                    }
                },
                onEndComplete: () =>
                {
                    _resultTransitionActive = false;
                    endCompleted = true;
                });
            var endOk = await WaitUntil(() => endCompleted && _screen == "result" && _currentScreen is ResultScreen, 8000, "结算过场");
            if (!endOk) throw new InvalidOperationException("结算过场未完成");

            await BackToMenu();
            if (_session != null || _csharp.GetStatus().Running) throw new InvalidOperationException("返回主菜单后会话或引擎未停止");
            var elapsed = Time.GetTicksMsec() - start;
            GD.Print($"PHASE3_SMOKE_OK {summary} elapsedMs={elapsed}");
            GetTree().Quit(0);
        }
        catch (Exception error)
        {
            GD.Print($"PHASE3_SMOKE_FAIL {error.GetType().Name}: {error.Message}");
            GD.PrintErr(error.ToString());
            try
            {
                CancelBattleTransition();
                CloseSession();
                _csharp.Stop();
            }
            catch
            {
                // ignore
            }
            GetTree().Quit(1);
        }
    }
}
