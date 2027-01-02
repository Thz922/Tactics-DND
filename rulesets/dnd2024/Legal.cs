using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

public static class LegalBuilder
{
    private static List<JsonObject> AsPoints(object result)
    {
        if (result is JsonArray arr) return arr.OfType<JsonObject>().ToList();
        if (result is List<JsonObject> list) return list;
        if (result is IEnumerable<JsonObject> seq) return seq.ToList();
        throw new InvalidOperationException("Unexpected ideal aim cells result type");
    }

    private static List<string> TargetsForAttack(JsonObject state, JsonObject actor, List<JsonObject> aims)
    {
        var economy = J.GetObj(actor, "economy");
        if (economy is null || !J.Bool(economy, "action")) return new List<string>();
        var targetSet = new HashSet<string>();
        foreach (var aim in aims)
        {
            foreach (var id in J.ArrAt(aim, "targetIds")) targetSet.Add(J.NodeStr(id));
        }
        var actorFaction = J.Str(actor, "faction");
        var actorId = J.Str(actor, "id");
        var targets = new List<string>();
        foreach (var unit in J.ArrAt(state, "units").OfType<JsonObject>())
        {
            if (!Derive.IsCreature(unit) || J.Str(unit, "status") != "active" || J.Str(unit, "id") == actorId) continue;
            if (J.Str(unit, "faction") == actorFaction) continue;
            if (targetSet.Contains(J.Str(unit, "id"))) targets.Add(J.Str(unit, "id"));
        }
        return targets;
    }

    private static JsonObject ResolveAttackAim(
        JsonObject state,
        CompiledMap map,
        JsonObject actorPos,
        string actorId,
        string method,
        double rangeFt,
        JsonNode? parameters,
        JsonObject cell)
    {
        var request = new JsonObject
        {
            ["method"] = method,
            ["from"] = actorPos.DeepClone(),
            ["requested"] = cell.DeepClone(),
            ["rangeFt"] = rangeFt,
            ["includeOrigin"] = false,
            ["ignoreWallsBelowFt"] = 0,
            ["parameters"] = parameters?.DeepClone(),
        };
        var aim = AimMethods.ResolveAim(state, map, request);
        var blockedBy = J.GetObj(aim, "blockedBy");
        var blockedUnitId = blockedBy is not null && J.Str(blockedBy, "kind") == "unit" ? J.StrOrNull(blockedBy, "unitId") : null;
        var targetIds = SpellsAim.ActiveCreatureIdsAtImpactForAttack(state, map, aim["impact"], actorId, blockedUnitId);
        var option = (JsonObject)aim.DeepClone();
        option["targetIds"] = new JsonArray(targetIds.Select(id => (JsonNode?)JsonValue.Create(id)).ToArray());
        return option;
    }

    private static (List<JsonObject> Cells, List<JsonObject> Aims) AttackAimsFor(JsonObject state, JsonObject actor, CompiledMap map, double rangeFt, string method, JsonNode? parameters)
    {
        var actorPos = J.GetObj(actor, "position")!;
        var actorId = J.Str(actor, "id");
        var cells = AsPoints(AimMethods.IdealAimCells(map, actorPos, method, rangeFt, false, state));
        var aims = new List<JsonObject>();
        foreach (var cell in cells)
        {
            aims.Add(ResolveAttackAim(state, map, actorPos, actorId, method, rangeFt, parameters, cell));
        }
        return (aims.Select(aim => (JsonObject)J.GetObj(aim, "requested")!.DeepClone()).ToList(), aims);
    }

    private static bool SegmentIntersectsUnitBox(CompiledMap map, JsonObject from, JsonObject cell, JsonObject unitPos)
    {
        var z = (int)GridRules.ZOf(unitPos);
        var layer = MapContract.LayerOf(map, z);
        if (layer is null) return false;
        const double eps = 1e-5;
        var px = J.Num(unitPos, "x");
        var py = J.Num(unitPos, "y");
        var fromAlt = AimSpace.AltitudeAtZ(map, AimSpace.ZOfPoint(from));
        var cellAlt = AimSpace.AltitudeAtZ(map, AimSpace.ZOfPoint(cell));
        var a = new[] { J.Num(from, "x"), J.Num(from, "y"), fromAlt };
        var b = new[] { J.Num(cell, "x"), J.Num(cell, "y"), cellAlt };
        var lo = new[] { px - 0.5 - eps, py - 0.5 - eps, layer.ElevationFt - eps };
        var hi = new[] { px + 0.5 + eps, py + 0.5 + eps, layer.ElevationFt + layer.HeightFt + eps };
        double tMin = 0;
        double tMax = 1;
        for (var axis = 0; axis < 3; axis++)
        {
            var delta = b[axis] - a[axis];
            if (Math.Abs(delta) < 1e-12)
            {
                if (a[axis] < lo[axis] || a[axis] > hi[axis]) return false;
                continue;
            }
            var t1 = (lo[axis] - a[axis]) / delta;
            var t2 = (hi[axis] - a[axis]) / delta;
            if (t1 > t2) (t1, t2) = (t2, t1);
            tMin = Math.Max(tMin, t1);
            tMax = Math.Min(tMax, t2);
            if (tMin > tMax) return false;
        }
        return true;
    }

    private static bool SameCell(JsonObject cell, JsonObject unitPos)
    {
        return J.Num(cell, "x") == J.Num(unitPos, "x") &&
            J.Num(cell, "y") == J.Num(unitPos, "y") &&
            J.Int(cell, "z") == (int)GridRules.ZOf(unitPos);
    }

    private static bool AiAimMayHitHostile(CompiledMap map, JsonObject actorPos, string method, JsonObject cell, List<JsonObject> hostilePositions)
    {
        if (hostilePositions.Count == 0) return false;
        if (method == "simultaneous")
        {
            foreach (var unitPos in hostilePositions)
            {
                if (SameCell(cell, unitPos)) return true;
            }
            return false;
        }
        if (method is "path" or "thrown") return true;
        foreach (var unitPos in hostilePositions)
        {
            if (SegmentIntersectsUnitBox(map, actorPos, cell, unitPos)) return true;
        }
        return false;
    }

    /// <summary>
    /// AI 专用：仅生成针对给定已知敌对单位的可用武器攻击选项。跳过移动格与法术选项，
    /// 并用与完整瞄准相同的解析逻辑只处理可能命中敌对单位所在空间的瞄准格。
    /// 结果与过滤完整 LegalActions 的 attackOptions 中目标属于 hostileUnitIds 的条目一致。
    /// </summary>
    public static List<JsonObject> AiAttackOptions(JsonObject state, CompiledMap map, DeriveContent? content, IReadOnlyCollection<string> hostileUnitIds)
    {
        var options = new List<JsonObject>();
        var actor = TurnRules.ActiveUnit(state);
        if (actor is null || J.ArrAt(state, "pending").Count > 0 || J.Str(state, "phase") == "ended") return options;
        var economy = J.GetObj(actor, "economy") ?? new JsonObject();
        if (!J.Bool(economy, "action")) return options;
        if (hostileUnitIds.Count == 0) return options;
        var actorPos = J.GetObj(actor, "position")!;
        var actorId = J.Str(actor, "id");
        var hostilePositions = new List<JsonObject>();
        foreach (var unit in J.ArrAt(state, "units").OfType<JsonObject>())
        {
            if (!Derive.IsCreature(unit) || J.Str(unit, "status") != "active") continue;
            if (!hostileUnitIds.Contains(J.Str(unit, "id"))) continue;
            var pos = J.GetObj(unit, "position");
            if (pos is not null) hostilePositions.Add(pos);
        }
        if (hostilePositions.Count == 0) return options;
        foreach (var action in J.ArrAt(actor, "actions").OfType<JsonObject>())
        {
            var attack = J.GetObj(action, "attack");
            if (attack is null) continue;
            var projection = Derive.WeaponProjection(actor, action, content);
            if (projection is null) continue;
            var method = J.StrOrNull(attack, "method") ?? J.Str(attack, "kind");
            var rangeFt = J.Num(attack, "rangeFt");
            var parameters = projection["parameters"];
            var cells = AsPoints(AimMethods.IdealAimCells(map, actorPos, method, rangeFt, false, state));
            if (cells.Count == 0) continue;
            var aims = new JsonArray();
            foreach (var cell in cells)
            {
                if (!AiAimMayHitHostile(map, actorPos, method, cell, hostilePositions)) continue;
                var aim = ResolveAttackAim(state, map, actorPos, actorId, method, rangeFt, parameters, cell);
                var targetIds = J.ArrAt(aim, "targetIds").Select(J.NodeStrOrNull).OfType<string>().ToList();
                if (!targetIds.Any(hostileUnitIds.Contains)) continue;
                aims.Add(new JsonObject
                {
                    ["requested"] = J.GetObj(aim, "requested")!.DeepClone(),
                    ["targetIds"] = J.CloneArr(aim["targetIds"]),
                });
            }
            if (aims.Count == 0) continue;
            options.Add(new JsonObject
            {
                ["actionId"] = J.Str(action, "id"),
                ["method"] = method,
                ["available"] = true,
                ["aims"] = aims,
            });
        }
        return options;
    }

    public static JsonObject LegalActions(JsonObject state, MapRegistry maps, DefinitionRegistry? spells, DeriveContent? content = null)
    {
        var actor = TurnRules.ActiveUnit(state);
        if (actor is null || J.ArrAt(state, "pending").Count > 0 || J.Str(state, "phase") == "ended")
        {
            return new JsonObject
            {
                ["actorId"] = actor is null ? null : J.Str(actor, "id"),
                ["moveCells"] = new JsonArray(),
                ["attackTargets"] = new JsonArray(),
                ["attackOptions"] = new JsonArray(),
                ["spellOptions"] = new JsonArray(),
                ["canEndTurn"] = false,
            };
        }
        var moveCells = GridRules.ReachableCells(state, actor, maps);
        var map = GridRules.LocateGrid(state, maps);
        var attackOptions = new List<JsonObject>();
        var actorEconomy = J.GetObj(actor, "economy") ?? new JsonObject();
        if (map is not null)
        {
            foreach (var action in J.ArrAt(actor, "actions").OfType<JsonObject>())
            {
                var attack = J.GetObj(action, "attack");
                if (attack is null) continue;
                var projection = Derive.WeaponProjection(actor, action, content);
                if (projection is null) continue;
                var method = J.StrOrNull(attack, "method") ?? J.Str(attack, "kind");
                var (cells, aims) = AttackAimsFor(state, actor, map, J.Num(attack, "rangeFt"), method, projection["parameters"]);
                var targets = TargetsForAttack(state, actor, aims);
                string? disabledReason = !J.Bool(actorEconomy, "action") ? "NO_ACTION" : cells.Count == 0 ? "NO_VALID_AIM" : null;
                var option = (JsonObject)projection.DeepClone();
                option["method"] = method;
                option["available"] = disabledReason is null;
                option["disabledReason"] = disabledReason;
                option["rangeCells"] = new JsonArray(cells.Select(cell => (JsonNode?)cell.DeepClone()).ToArray());
                option["targets"] = new JsonArray(targets.Select(id => (JsonNode?)JsonValue.Create(id)).ToArray());
                option["aims"] = new JsonArray(aims.Select(aim => (JsonNode?)aim.DeepClone()).ToArray());
                attackOptions.Add(option);
            }
        }
        var defaultAction = Derive.WeaponAction(actor);
        var defaultOption = defaultAction is null ? null : attackOptions.FirstOrDefault(option => J.Str(option, "actionId") == J.Str(defaultAction, "id"));
        var attackTargets = defaultOption is null ? new JsonArray() : J.CloneArr(defaultOption["targets"]);
        var spellOptions = SpellsOptions.BuildSpellOptions(state, actor, maps, spells);
        return new JsonObject
        {
            ["actorId"] = J.Str(actor, "id"),
            ["moveCells"] = moveCells,
            ["attackTargets"] = attackTargets,
            ["attackOptions"] = new JsonArray(attackOptions.Select(option => (JsonNode?)option).ToArray()),
            ["spellOptions"] = spellOptions,
            ["canEndTurn"] = true,
        };
    }
}
