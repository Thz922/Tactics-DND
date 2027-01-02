using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Godot;
using TacticsDnd.Content;
using TacticsDnd.Logic;
using TacticsDnd.Models;
using TacticsDnd.Net;

namespace TacticsDnd.Board;

/// <summary>
/// 事件动画编排：移植 BoardScene.playEvents/playAttackSequence/playSpellSequence/playEffectSequence/playEvent。
/// 只消费事件与展示设置，不推导规则；动画播放完成后由 GameSession 提交快照。
/// </summary>
public sealed class AnimationSequencer
{
    private static readonly HashSet<string> ResultExtraKinds = new()
    {
        "ConditionApplied", "ConditionLevelChanged", "ConditionRemoved",
        "AreaEffectCreated", "AreaEffectMoved", "AreaEffectRemoved",
        "AreaEntered", "AreaLeft", "AreaOverlapped", "ObjectDamaged", "ObjectDestroyed",
    };

    private static readonly HashSet<string> SpellResultKinds = BuildKinds(
        "SpellAttackRolled", "SavingThrowRolled", "DamageDealt", "HealingDone", "UnitDied", "EffectSkipped", "ProbeSkipped");

    private static readonly HashSet<string> EffectResultKinds = BuildKinds(
        "DamageDealt", "HealingDone", "UnitDied", "EffectSkipped", "ProbeSkipped");

    private static readonly HashSet<string> AttackResultKinds = BuildKinds(
        "DamageDealt", "HealingDone", "UnitDied", "EffectSkipped", "ProbeSkipped");

    private static readonly HashSet<string> AttackFollowKinds = BuildKinds("AttackRolled", "DamageDealt", "HealingDone",
        "UnitDied", "EffectSkipped", "ProbeSkipped");

    private readonly BoardView _board;
    private readonly Func<JsonObject, Task>? _playDiceRoll;

    public AnimationSequencer(BoardView board, Func<JsonObject, Task>? playDiceRoll = null)
    {
        _board = board;
        _playDiceRoll = playDiceRoll;
        foreach (var kind in ResultExtraKinds)
        {
            SpellResultKinds.Add(kind);
            EffectResultKinds.Add(kind);
            AttackResultKinds.Add(kind);
            AttackFollowKinds.Add(kind);
        }
    }

    private static HashSet<string> BuildKinds(params string[] kinds) => new(kinds);

    private GameSession? Session => _board.CurrentSession;
    private UiSettings Settings => _board.CurrentSettings;
    private float Scale => (float)Settings.AnimationScale();

    private float Scaled(float ms) => Mathf.Round(ms * Scale);

    private Task Wait(float ms)
    {
        return _board.Vfx.WaitAsync(Scaled(ms));
    }

    /// <summary>按动画速度/减少动态效果缩放后的外部节奏等待（敌方回合入场 1s、相邻行动 0.5s）。</summary>
    public Task DelayAsync(float ms)
    {
        return Wait(ms);
    }

    private bool DiceEnabled => Settings.DiceRollInteraction && Scale > 0f && _playDiceRoll != null;

    private async Task PlayDiceAsync(JsonObject rollEvent)
    {
        if (!DiceEnabled || _playDiceRoll == null) return;
        await _playDiceRoll(rollEvent);
    }

    public async Task PlayEventsAsync(List<JsonObject> events)
    {
        if (events.Count == 0) return;
        _board.SetEventAnimationActive(true);
        try
        {
            var index = 0;
            while (index < events.Count)
            {
                var ev = events[index];
                var kind = JsonUtil.GetString(ev, "kind") ?? "";
                if (kind is "SpellCast" or "ItemUsed")
                {
                    var (results, nextIndex) = CollectFollowing(events, index + 1, SpellResultKinds);
                    await PlaySpellSequenceAsync(ev, results);
                    index = nextIndex;
                    continue;
                }
                if (kind == "AttackAimed")
                {
                    var (results, nextIndex) = CollectFollowing(events, index + 1, AttackFollowKinds);
                    JsonObject? roll = null;
                    var outcomes = new List<JsonObject>();
                    foreach (var entry in results)
                    {
                        if (JsonUtil.GetString(entry, "kind") == "AttackRolled")
                        {
                            roll ??= entry;
                        }
                        else
                        {
                            outcomes.Add(entry);
                        }
                    }
                    await PlayAttackSequenceAsync(ev, roll, outcomes);
                    index = nextIndex;
                    continue;
                }
                if (kind == "AttackRolled")
                {
                    var (results, nextIndex) = CollectFollowing(events, index + 1, AttackResultKinds);
                    await PlayLegacyAttackSequenceAsync(ev, results);
                    index = nextIndex;
                    continue;
                }
                if (kind == "EffectTriggered")
                {
                    var (results, nextIndex) = CollectFollowing(events, index + 1, EffectResultKinds);
                    await PlayEffectSequenceAsync(ev, results);
                    index = nextIndex;
                    continue;
                }
                await PlayEventAsync(ev);
                index += 1;
            }
        }
        finally
        {
            _board.SetEventAnimationActive(false);
            _board.QueueRedraw();
        }
    }

    private static (List<JsonObject> Results, int NextIndex) CollectFollowing(List<JsonObject> events, int start, HashSet<string> kinds)
    {
        var results = new List<JsonObject>();
        var index = start;
        while (index < events.Count)
        {
            var ev = events[index];
            var kind = JsonUtil.GetString(ev, "kind") ?? "";
            if (!kinds.Contains(kind)) break;
            results.Add(ev);
            index++;
        }
        return (results, index);
    }

    // ---------------- 序列 ----------------

    private async Task PlayDefaultResultsAsync(List<JsonObject> results, Func<Task>? onHit = null)
    {
        if (onHit != null) await onHit();
        foreach (var result in results)
        {
            await PlayEventAsync(result);
        }
    }

    private async Task PlayAttackSequenceAsync(JsonObject aimEvent, JsonObject? rollEvent, List<JsonObject> results)
    {
        var attackerId = JsonUtil.GetString(aimEvent, "attackerId");
        var targetId = JsonUtil.GetString(aimEvent, "targetId");
        var resultHidden = JsonUtil.GetBool(aimEvent, "resultHidden", false);
        if (resultHidden || (!string.IsNullOrEmpty(targetId) && !_board.IsUnitVisibleForEffects(targetId)))
        {
            await PlayDefaultResultsAsync(results);
            return;
        }
        if (rollEvent != null)
        {
            await PlayDiceAsync(rollEvent);
        }
        var aim = aimEvent["aim"] as JsonObject;
        var context = BuildAnimationContext(attackerId, string.IsNullOrEmpty(targetId) ? Array.Empty<string>() : new[] { targetId },
            null, null, aim != null ? new[] { aim } : null, null);
        var aimObj = aim;
        var roll = rollEvent;
        async Task ResultAt()
        {
            if (roll != null)
            {
                var hit = JsonUtil.GetBool(roll, "hit", false);
                var rollTarget = JsonUtil.GetString(roll, "targetId") ?? "";
                if (!hit && _board.IsUnitVisibleForEffects(rollTarget))
                {
                    _board.PopupAtUnit(rollTarget, CombatFeedback.MissPopup(), sourceId: attackerId);
                    await Wait(180);
                }
                await PlayDefaultResultsAsync(results);
                return;
            }
            var impact = context.Aim?.Impact;
            if (impact != null && !resultHidden && aimObj != null)
            {
                var blocked = aimObj["blockedBy"] is JsonObject;
                var runs = blocked
                    ? CombatFeedback.EffectPopup("BLOCKED", Color.FromHtml("#e07c7c"))
                    : CombatFeedback.MissPopup();
                _board.PopupAtPoint(impact.Value, runs);
                await Wait(180);
            }
            await PlayDefaultResultsAsync(results);
        }
        var color = DefaultAttack.DefaultAttackColor(results);
        await _board.Vfx.PlayDefaultAttack(context, color, Scale, ResultAt);
    }

    private async Task PlayLegacyAttackSequenceAsync(JsonObject eventObj, List<JsonObject> results)
    {
        var attackerId = JsonUtil.GetString(eventObj, "attackerId");
        var targetId = JsonUtil.GetString(eventObj, "targetId") ?? "";
        if (!_board.IsUnitVisibleForEffects(targetId))
        {
            await PlayDefaultResultsAsync(results);
            return;
        }
        await PlayDiceAsync(eventObj);
        var hit = JsonUtil.GetBool(eventObj, "hit", false);
        var context = BuildAnimationContext(attackerId, new[] { targetId }, null, null, null, null);
        async Task ResultAt()
        {
            if (!hit && _board.IsUnitVisibleForEffects(targetId))
            {
                _board.PopupAtUnit(targetId, CombatFeedback.MissPopup(), sourceId: attackerId);
                await Wait(180);
            }
            foreach (var result in results) await PlayEventAsync(result);
        }
        var color = DefaultAttack.DefaultAttackColor(results);
        await _board.Vfx.PlayDefaultAttack(context, color, Scale, ResultAt);
    }

    private async Task<bool> PlaySourceNameAsync(string? unitId, string? name)
    {
        if (string.IsNullOrEmpty(unitId) || string.IsNullOrWhiteSpace(name) || !_board.IsUnitVisibleForEffects(unitId))
        {
            return false;
        }
        var total = Scaled(800f);
        if (total <= 0) return false;
        _board.SourceNamePopup(unitId, name!);
        await Wait(800f);
        return true;
    }

    private async Task PlaySpellSequenceAsync(JsonObject spellEvent, List<JsonObject> results)
    {
        if (DiceEnabled)
        {
            foreach (var roll in DiceRollLogic.RollEventsOf(results))
            {
                await PlayDiceAsync(roll);
            }
        }
        var casterId = JsonUtil.GetString(spellEvent, "casterId") ?? JsonUtil.GetString(spellEvent, "unitId");
        var spellId = JsonUtil.GetString(spellEvent, "spellId") ?? JsonUtil.GetString(spellEvent, "itemId") ?? "";
        var spellName = JsonUtil.GetString(spellEvent, "spellName") ?? JsonUtil.GetString(spellEvent, "itemName");
        await PlaySourceNameAsync(casterId, spellName);
        var targets = new List<string>();
        if (spellEvent["targets"] is JsonArray targetsArray)
        {
            foreach (var node in targetsArray)
            {
                if (node is JsonValue value && value.TryGetValue<string>(out var id)) targets.Add(id);
            }
        }
        var aims = new List<JsonObject>();
        if (spellEvent["aims"] is JsonArray aimsArray)
        {
            foreach (var node in aimsArray)
            {
                if (node is JsonObject aimObj) aims.Add(aimObj);
            }
        }
        var areaOrigin = spellEvent["areaOrigin"] as JsonObject;
        var cells = new List<JsonObject>();
        if (spellEvent["areaCells"] is JsonArray cellsArray)
        {
            foreach (var node in cellsArray)
            {
                if (node is JsonObject cell) cells.Add(cell);
            }
        }
        var areaShape = (spellEvent["area"] as JsonObject != null)
            ? JsonUtil.GetString(spellEvent["area"], "shape")
            : null;
        var context = BuildAnimationContext(casterId, targets, areaOrigin, cells, aims, areaShape);
        var definition = _board.Vfx.Registry.FindBinding("spell", spellId);
        if (definition != null)
        {
            await _board.Vfx.PlayDefinition(definition.Id, context, Scale, 0, () => PlayDefaultResultsAsync(results));
            return;
        }
        var color = DefaultAttack.DefaultAttackColor(results);
        await _board.Vfx.PlayDefaultAttack(context, color, Scale, () => PlayDefaultResultsAsync(results));
    }

    private async Task PlayEffectSequenceAsync(JsonObject effectEvent, List<JsonObject> results)
    {
        var ownerId = JsonUtil.GetString(effectEvent, "ownerId");
        var sourceId = JsonUtil.GetString(effectEvent, "sourceId");
        var bannerUnitId = !string.IsNullOrEmpty(sourceId) && Session?.Snapshot?.FindUnit(sourceId) != null ? sourceId : ownerId;
        var effectName = JsonUtil.GetString(effectEvent, "effectName");
        await PlaySourceNameAsync(bannerUnitId, effectName);
        var targetId = JsonUtil.GetString(effectEvent, "targetId");
        var context = BuildAnimationContext(sourceId ?? ownerId,
            string.IsNullOrEmpty(targetId) ? Array.Empty<string>() : new[] { targetId }, null, null, null, null);
        var effectId = JsonUtil.GetString(effectEvent, "effectId") ?? "";
        var definition = _board.Vfx.Registry.FindBinding("effect", effectId);
        if (definition != null)
        {
            await _board.Vfx.PlayDefinition(definition.Id, context, Scale, 0, () => PlayDefaultResultsAsync(results));
            return;
        }
        var color = DefaultAttack.DefaultAttackColor(results);
        await _board.Vfx.PlayDefaultAttack(context, color, Scale, () => PlayDefaultResultsAsync(results));
    }

    // ---------------- 单事件弹窗 ----------------

    public async Task PlayEventAsync(JsonObject ev, bool suppressAttackLine = false)
    {
        _ = suppressAttackLine;
        var kind = JsonUtil.GetString(ev, "kind") ?? "";
        switch (kind)
        {
            case "Moved":
            {
                var unitId = JsonUtil.GetString(ev, "unitId") ?? "";
                var path = ParseCells(ev["path"] as JsonArray);
                await _board.MoveUnitAlongAsync(unitId, path);
                return;
            }
            case "AttackRolled":
            case "SpellAttackRolled":
            {
                var attackerId = kind == "AttackRolled"
                    ? JsonUtil.GetString(ev, "attackerId")
                    : JsonUtil.GetString(ev, "casterId");
                var targetId = JsonUtil.GetString(ev, "targetId") ?? "";
                if (!string.IsNullOrEmpty(attackerId) && _board.IsUnitVisibleForEffects(attackerId) &&
                    _board.IsUnitVisibleForEffects(targetId) && Session?.Snapshot != null)
                {
                    var attacker = Session.Snapshot.FindUnit(attackerId);
                    var target = Session.Snapshot.FindUnit(targetId);
                    if (attacker != null && target != null)
                    {
                        var direction = CombatFeedback.HorizontalBounceDirection(attacker.Position.X, target.Position.X);
                        if (!JsonUtil.GetBool(ev, "hit", false))
                        {
                            _board.PopupAtUnit(targetId, CombatFeedback.MissPopup(), direction);
                        }
                        await Wait(180);
                    }
                    else
                    {
                        await Wait(120);
                    }
                }
                else
                {
                    await Wait(120);
                }
                return;
            }
            case "SavingThrowRolled":
            {
                var targetId = JsonUtil.GetString(ev, "targetId");
                if (!string.IsNullOrEmpty(targetId) && Session?.Snapshot?.FindUnit(targetId) != null)
                {
                    _board.PopupAtUnit(targetId, CombatFeedback.SavingThrowPopup(JsonUtil.GetBool(ev, "success", false)),
                        sourceId: JsonUtil.GetString(ev, "casterId"));
                    await Wait(170);
                }
                else
                {
                    await Wait(80);
                }
                return;
            }
            case "DamageDealt":
            {
                var targetId = JsonUtil.GetString(ev, "targetId") ?? "";
                if (_board.IsUnitVisibleForEffects(targetId))
                {
                    var amount = JsonUtil.GetInt(ev, "amount") ?? 0;
                    var critical = JsonUtil.GetBool(ev, "critical", false);
                    _board.PopupAtUnit(targetId,
                        CombatFeedback.DamagePopup(amount, JsonUtil.GetString(ev, "damageType"), critical),
                        sourceId: JsonUtil.GetString(ev, "sourceId"), emphasis: critical);
                    await Wait(180);
                }
                else
                {
                    await Wait(80);
                }
                return;
            }
            case "HealingDone":
            {
                var targetId = JsonUtil.GetString(ev, "targetId") ?? "";
                if (_board.IsUnitVisibleForEffects(targetId))
                {
                    _board.PopupAtUnit(targetId, CombatFeedback.HealPopup(JsonUtil.GetInt(ev, "amount") ?? 0),
                        sourceId: JsonUtil.GetString(ev, "sourceId"));
                    await Wait(180);
                }
                return;
            }
            case "UnitDied":
            {
                var unitId = JsonUtil.GetString(ev, "unitId") ?? "";
                if (_board.IsUnitVisibleForEffects(unitId))
                {
                    await Wait(220);
                }
                return;
            }
            case "TurnStarted":
                await Wait(120);
                return;
            case "TurnEnded":
            case "RoundStarted":
                await Wait(70);
                return;
            case "ConditionApplied":
            {
                var unitId = JsonUtil.GetString(ev, "unitId") ?? "";
                var name = JsonUtil.GetString(ev, "conditionName") ?? "状态";
                var level = JsonUtil.GetInt(ev, "level") ?? 1;
                var label = level > 1 ? $"{name} Lv.{level}" : name;
                _board.PopupAtUnit(unitId, CombatFeedback.EffectPopup(label, ConditionColor(JsonUtil.GetString(ev, "conditionId"))));
                await Wait(180);
                return;
            }
            case "ConditionLevelChanged":
            {
                var unitId = JsonUtil.GetString(ev, "unitId") ?? "";
                var name = JsonUtil.GetString(ev, "conditionName") ?? "状态";
                var toLevel = JsonUtil.GetInt(ev, "toLevel") ?? 1;
                _board.PopupAtUnit(unitId, CombatFeedback.EffectPopup($"{name} Lv.{toLevel}", ConditionColor(JsonUtil.GetString(ev, "conditionId"))));
                await Wait(160);
                return;
            }
            case "ConditionRemoved":
            {
                var unitId = JsonUtil.GetString(ev, "unitId") ?? "";
                var name = JsonUtil.GetString(ev, "conditionName") ?? "状态";
                _board.PopupAtUnit(unitId, CombatFeedback.EffectPopup($"解除 {name}", Color.FromHtml("#b8b6ac")));
                await Wait(140);
                return;
            }
            case "AreaEffectCreated":
            {
                var color = AreaColor(JsonUtil.GetString(ev, "areaId"), false);
                var cells = ParseCells(ev["cells"] as JsonArray);
                _board.FlashAreaCells(cells, color, 0.42f, 320);
                await Wait(Math.Min(180, 320));
                return;
            }
            case "AreaEffectMoved":
            {
                var color = AreaColor(JsonUtil.GetString(ev, "areaId"), false);
                var cells = ParseCells(ev["cells"] as JsonArray);
                _board.FlashAreaCells(cells, color, 0.28f, 200);
                await Wait(Math.Min(180, 200));
                return;
            }
            case "AreaEffectRemoved":
            {
                var color = AreaColor(JsonUtil.GetString(ev, "areaId"), true);
                var cells = ParseCells(ev["cells"] as JsonArray);
                _board.FlashAreaCells(cells, color, 0.32f, 300);
                await Wait(Math.Min(180, 300));
                return;
            }
            case "AreaEntered":
            case "AreaLeft":
            {
                var cellObj = ev["cell"] as JsonObject;
                if (cellObj != null)
                {
                    var cells = ParseCells(new JsonArray(cellObj.DeepClone()));
                    _board.FlashAreaCells(cells, Color.FromHtml("#e4cf7a"), 0.28f, 130);
                }
                await Wait(Math.Min(180, 130));
                return;
            }
            case "AreaOverlapped":
                await Wait(60);
                return;
            case "ObjectDamaged":
            {
                var objectId = JsonUtil.GetString(ev, "objectId") ?? "";
                var cell = ObjectCell(objectId);
                if (cell != null && _board.IsCellVisibleForEffects(cell.Value.Cell))
                {
                    _board.PopupAtPoint(cell.Value.Local,
                        CombatFeedback.DamagePopup(JsonUtil.GetInt(ev, "amount") ?? 0, JsonUtil.GetString(ev, "damageType"), false));
                    await Wait(160);
                }
                return;
            }
            case "ObjectDestroyed":
            {
                var objectId = JsonUtil.GetString(ev, "objectId") ?? "";
                var cell = ObjectCell(objectId);
                if (cell != null && _board.IsCellVisibleForEffects(cell.Value.Cell))
                {
                    _board.PopupAtPoint(cell.Value.Local, CombatFeedback.EffectPopup("DESTROYED", Color.FromHtml("#e07c7c")));
                    await Wait(140);
                }
                return;
            }
            default:
                return;
        }
    }

    private static List<CellPos> ParseCells(JsonArray? array)
    {
        var list = new List<CellPos>();
        if (array == null) return list;
        foreach (var node in array)
        {
            if (node is not JsonObject obj) continue;
            list.Add(new CellPos
            {
                X = Mathf.RoundToInt(Number(obj, "x")),
                Y = Mathf.RoundToInt(Number(obj, "y")),
                Z = Mathf.Max(1, Mathf.RoundToInt(Number(obj, "z", 1f))),
            });
        }
        return list;
    }

    private Color AreaColor(string? areaId, bool accent)
    {
        var views = Session?.AreaEffectViews;
        if (!string.IsNullOrEmpty(areaId) && views != null)
        {
            foreach (var view in views)
            {
                if (view.Id != areaId) continue;
                var hex = accent ? view.Presentation?.Accent : view.Presentation?.Color;
                if (!string.IsNullOrWhiteSpace(hex))
                {
                    try
                    {
                        return Color.FromHtml(hex);
                    }
                    catch
                    {
                        break;
                    }
                }
            }
        }
        return Color.FromHtml(accent ? "#b8b6ac" : "#9b8fd0");
    }

    private Color ConditionColor(string? conditionId)
    {
        if (!string.IsNullOrEmpty(conditionId) && Session?.ConditionViews != null)
        {
            foreach (var view in Session.ConditionViews)
            {
                if (view.Id == conditionId && !string.IsNullOrWhiteSpace(view.Color))
                {
                    try
                    {
                        return Color.FromHtml(view.Color);
                    }
                    catch
                    {
                        break;
                    }
                }
            }
        }
        return Color.FromHtml("#e4cf7a");
    }

    private (CellPos Cell, Vector2 Local)? ObjectCell(string objectId)
    {
        var objects = Session?.Snapshot?.Map?.Objects;
        if (objects == null) return null;
        foreach (var obj in objects)
        {
            if (obj.Id == objectId || obj.ObjectId == objectId)
            {
                var cell = new CellPos { X = obj.X, Y = obj.Y, Z = obj.Z };
                return (cell, _board.CellCenterLocal(cell));
            }
        }
        return null;
    }

    // ---------------- 上下文构建 ----------------

    private static float Number(JsonNode? node, string key, float fallback = 0f)
    {
        if (node is not JsonObject obj || !obj.TryGetPropertyValue(key, out var value) || value is not JsonValue jsonValue)
        {
            return fallback;
        }
        if (jsonValue.TryGetValue<double>(out var d)) return (float)d;
        if (jsonValue.TryGetValue<long>(out var l)) return l;
        if (double.TryParse(jsonValue.ToJsonString(), NumberStyles.Float, CultureInfo.InvariantCulture, out var parsed))
        {
            return (float)parsed;
        }
        return fallback;
    }

    private static Vector2? PositionLocal(JsonNode? node, float cell = BoardView.CELL)
    {
        if (node is not JsonObject obj) return null;
        var x = Number(obj, "x");
        var y = Number(obj, "y");
        return new Vector2((x + 0.5f) * cell, (y + 0.5f) * cell);
    }

    private static float PositionZ(JsonNode? node)
    {
        return Number(node, "z", 1f);
    }

    private Vector2 AimImpactLocal(JsonObject aim)
    {
        var impact = aim["impact"] as JsonObject;
        var edge = aim["impactEdge"] as JsonObject;
        if (edge != null)
        {
            var axis = JsonUtil.GetString(edge, "axis") ?? "horizontal";
            var ex = Number(edge, "x");
            var ey = Number(edge, "y");
            var cellPos = new CellPos { X = (int)ex, Y = (int)ey, Z = Mathf.RoundToInt(Number(impact, "z", 1f)) };
            var aimEdge = new AimEdge { Axis = axis, X = (int)ex, Y = (int)ey };
            return _board.AimImpactLocal(cellPos, aimEdge);
        }
        return PositionLocal(impact) ?? Vector2.Zero;
    }

    private AnimationAimContext? ParseAim(JsonObject aim, Vector2? sourceLocal)
    {
        var requested = PositionLocal(aim["requested"]) ?? Vector2.Zero;
        var impact = AimImpactLocal(aim);
        var edge = aim["impactEdge"] as JsonObject;
        var edgeAxis = edge != null ? JsonUtil.GetString(edge, "axis") : null;
        float? edgeX = edge != null ? Number(edge, "x") : null;
        float? edgeY = edge != null ? Number(edge, "y") : null;
        var blocked = aim["blockedBy"] is JsonObject;
        var method = JsonUtil.GetString(aim, "method") ?? "ray";
        var waypoints = new List<Vector2>();
        if (sourceLocal != null) waypoints.Add(sourceLocal.Value);
        if ((method == "path" || method == "thrown") && aim["trajectory"] is JsonArray trajectory)
        {
            foreach (var node in trajectory)
            {
                var point = PositionLocal(node);
                if (point == null) continue;
                if (waypoints.Count == 0 || waypoints[^1] != point.Value) waypoints.Add(point.Value);
            }
        }
        if (waypoints.Count == 0 || waypoints[^1] != impact) waypoints.Add(impact);
        List<Vector2> finalTrajectory;
        if (method == "path" || method == "thrown")
        {
            finalTrajectory = AnimationGeometry.SmoothPolyline(waypoints, 8);
        }
        else
        {
            finalTrajectory = waypoints.Count >= 2
                ? new List<Vector2> { waypoints[0], waypoints[^1] }
                : new List<Vector2>(waypoints);
        }
        return new AnimationAimContext
        {
            Method = method,
            Requested = requested,
            Impact = impact,
            ImpactEdgeAxis = edgeAxis,
            ImpactEdgeX = edgeX,
            ImpactEdgeY = edgeY,
            BlockedBy = blocked ? JsonUtil.GetString(aim["blockedBy"], "kind") ?? "blocked" : null,
            Trajectory = finalTrajectory,
        };
    }

    private int UnitZ(string? unitId)
    {
        if (string.IsNullOrEmpty(unitId) || Session?.Snapshot == null) return 1;
        var unit = Session.Snapshot.FindUnit(unitId);
        return unit != null ? Mathf.RoundToInt(unit.Position.Z) : 1;
    }

    private AnimationContext BuildAnimationContext(
        string? sourceId,
        IReadOnlyList<string> targetIds,
        JsonObject? poiObj,
        IReadOnlyList<JsonObject>? cellObjs,
        IReadOnlyList<JsonObject>? aims,
        string? areaShape)
    {
        var snapshot = Session?.Snapshot;
        var map = Session?.Map;
        AnimatedUnit? source = null;
        if (!string.IsNullOrEmpty(sourceId))
        {
            var sourceLocal = _board.UnitLocalCenter(sourceId);
            if (sourceLocal != null) source = new AnimatedUnit(sourceId!, sourceLocal.Value);
        }
        var targets = new List<AnimatedUnit>();
        foreach (var targetId in targetIds)
        {
            var local = _board.UnitLocalCenter(targetId);
            if (local != null) targets.Add(new AnimatedUnit(targetId, local.Value));
        }
        Vector2? poi = poiObj != null ? PositionLocal(poiObj) : null;
        var cells = new List<Vector2>();
        if (cellObjs != null)
        {
            foreach (var cell in cellObjs)
            {
                var local = PositionLocal(cell);
                if (local != null) cells.Add(local.Value);
            }
        }
        var layers = map?.Layers ?? new List<MapViewLayer>();
        var sorted = new List<MapViewLayer>(layers);
        sorted.Sort((a, b) => a.Z.CompareTo(b.Z));
        var mapLayerZ = sorted.Count > 0 ? sorted[^1].Z : 1;
        int? layerZ = targetIds.Count > 0 ? UnitZ(targetIds[0]) : null;
        if (layerZ == null && poiObj != null) layerZ = Mathf.RoundToInt(PositionZ(poiObj));
        if (layerZ == null && cellObjs != null && cellObjs.Count > 0) layerZ = Mathf.RoundToInt(PositionZ(cellObjs[0]));
        if (layerZ == null && aims != null && aims.Count > 0) layerZ = Mathf.RoundToInt(PositionZ(aims[0]["impact"]));
        if (layerZ == null && sourceId != null) layerZ = UnitZ(sourceId);
        layerZ ??= mapLayerZ;
        if (layerZ == 0) layerZ = mapLayerZ;

        var objects = new List<AnimatedObject>();
        var mapObjects = snapshot?.Map?.Objects;
        if (mapObjects != null)
        {
            foreach (var obj in mapObjects)
            {
                if (obj.Z != mapLayerZ) continue;
                var cell = new CellPos { X = obj.X, Y = obj.Y, Z = obj.Z };
                objects.Add(new AnimatedObject(obj.Id, obj.ObjectId, _board.CellCenterLocal(cell)));
            }
        }
        Vector2? primary = targets.Count > 0 ? targets[0].Pos : poi ?? (source != null ? source.Pos : null);
        float? orientationDeg = null;
        if (source != null && primary != null && (source.Pos.X != primary.Value.X || source.Pos.Y != primary.Value.Y))
        {
            var deg = Mathf.Atan2(primary.Value.Y - source.Pos.Y, primary.Value.X - source.Pos.X) * 180f / Mathf.Pi;
            orientationDeg = ((deg % 360f) + 360f) % 360f;
        }
        AnimationAimContext? aim = null;
        if (aims != null && aims.Count > 0)
        {
            aim = ParseAim(aims[0], source?.Pos);
        }
        return new AnimationContext
        {
            Source = source,
            Aim = aim,
            Targets = targets,
            Poi = poi,
            Cells = cells,
            Objects = objects,
            OrientationDeg = orientationDeg,
            LayerZ = layerZ,
            AreaShape = areaShape,
            GridWidth = map?.Width ?? 0,
            GridHeight = map?.Height ?? 0,
            TileFt = map?.TileFt ?? 5,
            CellPx = BoardView.CELL,
        };
    }
}
