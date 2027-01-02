using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

public static class DndProbes
{
    public static readonly ProbeRegistry Registry = new(BuildDefinitions())
    {
        EventRefs = EventRefs,
    };

    private static (string? Source, string? Target) EventRefs(JsonObject? ev)
    {
        if (ev is null) return (null, null);
        var kind = J.Str(ev, "kind");
        return kind switch
        {
            "AttackAimed" or "AttackRolled" => (J.StrOrNull(ev, "attackerId"), J.StrOrNull(ev, "targetId")),
            "SpellCast" => (J.StrOrNull(ev, "casterId"), J.ArrAt(ev, "targets").Count > 0 ? J.NodeStrOrNull(J.ArrAt(ev, "targets")[0]) : null),
            "SpellAttackRolled" or "SavingThrowRolled" => (J.StrOrNull(ev, "casterId"), J.StrOrNull(ev, "targetId")),
            "DamageDealt" or "HealingDone" => (J.StrOrNull(ev, "sourceId"), J.StrOrNull(ev, "targetId")),
            "EffectTriggered" => (J.StrOrNull(ev, "sourceId") ?? J.StrOrNull(ev, "ownerId"), J.StrOrNull(ev, "targetId")),
            "ConditionApplied" or "ConditionLevelChanged" => (J.StrOrNull(ev, "sourceId"), J.StrOrNull(ev, "unitId")),
            "ConditionRemoved" => (null, J.StrOrNull(ev, "unitId")),
            "AreaEffectCreated" => (J.StrOrNull(ev, "sourceId"), null),
            "AreaEntered" or "AreaLeft" => (J.StrOrNull(ev, "unitId"), null),
            "AreaOverlapped" => (J.StrOrNull(ev, "areaInstanceId"), J.StrOrNull(ev, "otherAreaInstanceId")),
            "ObjectDamaged" or "ObjectDestroyed" => (J.StrOrNull(ev, "sourceId"), J.StrOrNull(ev, "objectId")),
            "Moved" or "TurnStarted" or "TurnEnded" or "UnitDied" => (J.StrOrNull(ev, "unitId"), null),
            _ => (null, null),
        };
    }

    private static string StringArg(ProbeContext ctx, string key)
    {
        if (ctx.Args[key] is not JsonValue) throw new InvalidOperationException($"INVALID_PROBE_ARG:{key}");
        var text = J.NodeStrOrNull(ctx.Args[key]);
        if (string.IsNullOrEmpty(text)) throw new InvalidOperationException($"INVALID_PROBE_ARG:{key}");
        return text!;
    }

    private static JsonObject UnitById(JsonObject state, string unitId)
    {
        return GridRules.FindUnit(state, unitId) ?? throw new InvalidOperationException($"UNIT_NOT_FOUND:{unitId}");
    }

    private static JsonObject UnitArg(ProbeContext ctx) => UnitById(ctx.State, StringArg(ctx, "unit"));

    private static JsonObject RequireCreature(ProbeContext ctx)
    {
        var unit = UnitById(ctx.State, StringArg(ctx, "unit"));
        if (!Derive.IsCreature(unit)) throw new InvalidOperationException($"CREATURE_NOT_FOUND:{StringArg(ctx, "unit")}");
        return unit;
    }

    private static ProbeDefinition Q(string id, string returns, JsonNode? initial, Func<ProbeContext, JsonNode?> evaluate)
        => new() { Id = id, Kind = "query", Returns = returns, Initial = initial, Evaluate = (_, ctx) => evaluate(ctx) };

    private static JsonArray StringArray(params string[] values) => new(values.Select(v => (JsonNode?)JsonValue.Create(v)).ToArray());

    private static string SinceArg(ProbeContext ctx)
    {
        var value = J.StrOrNull(ctx.Args, "since");
        return value is "roundStart" or "turnStart" ? value : "encounter";
    }

    private static int ReadTotal(JsonNode? state)
    {
        if (state is JsonObject obj && obj.ContainsKey("total") && obj["total"] is not null)
        {
            var value = J.Num(obj, "total", double.NaN);
            if (!double.IsNaN(value) && Math.Truncate(value) == value) return (int)value;
        }
        return 0;
    }

    private static JsonObject WithTotal(int total) => new() { ["total"] = total };

    private static JsonObject ReadDirs(JsonNode? state)
    {
        var dirs = new JsonObject();
        if (state is not JsonObject obj) return dirs;
        var source = J.GetObj(obj, "dirs");
        if (source is null) return dirs;
        foreach (var pair in source)
        {
            if (pair.Value is null) continue;
            var value = J.ToDouble(pair.Value, double.NaN);
            if (!double.IsNaN(value) && Math.Truncate(value) == value && value >= 0) dirs[pair.Key] = value;
        }
        return dirs;
    }

    private static int MaxDir(JsonObject dirs)
    {
        var max = 0;
        foreach (var pair in dirs)
        {
            var value = J.ToDouble(pair.Value);
            if (value > max) max = (int)value;
        }
        return max;
    }

    private static bool ShouldReset(string since, string unitId, JsonObject ev)
    {
        var kind = J.Str(ev, "kind");
        if (since == "encounter") return kind == "EncounterStarted";
        if (since == "roundStart") return kind == "RoundStarted";
        return kind == "TurnStarted" && J.Str(ev, "unitId") == unitId;
    }

    private static List<ProbeDefinition> BuildDefinitions()
    {
        var defs = new List<ProbeDefinition>
        {
            Q("engine.probe.hp", "number", 0, ctx => J.Int(UnitArg(ctx), "hp")),
            Q("engine.probe.hpPercent", "number", 0, ctx =>
            {
                var unit = UnitArg(ctx);
                var max = J.Int(Derive.MaxHp(unit), "final");
                if (max <= 0) return 0;
                return Math.Max(0, Math.Min(100, (int)Math.Floor(J.Int(unit, "hp") * 100.0 / max)));
            }),
            Q("engine.probe.isHit", "boolean", false, ctx =>
            {
                var ev = ctx.Event;
                if (ev is null) return false;
                if (J.Str(ev, "kind") == "AttackRolled") return J.Bool(ev, "hit");
                if (J.Str(ev, "kind") == "DamageDealt") return true;
                return false;
            }),
            Q("engine.probe.isCritical", "boolean", false, ctx =>
            {
                var ev = ctx.Event;
                if (ev is null) return false;
                if (J.Str(ev, "kind") is "AttackRolled" or "DamageDealt") return J.Bool(ev, "critical");
                return false;
            }),
            Q("engine.probe.hasCondition", "boolean", false, ctx =>
            {
                var unit = UnitArg(ctx);
                var conditionId = StringArg(ctx, "conditionId");
                return Derive.IsCreature(unit) && J.ArrAt(unit, "conditions").OfType<JsonObject>().Any(entry => J.Str(entry, "conditionId") == conditionId);
            }),
            Q("engine.probe.conditionLevel", "number", 0, ctx =>
            {
                var unit = UnitArg(ctx);
                var conditionId = StringArg(ctx, "conditionId");
                if (!Derive.IsCreature(unit)) return 0;
                var match = J.ArrAt(unit, "conditions").OfType<JsonObject>().FirstOrDefault(entry => J.Str(entry, "conditionId") == conditionId);
                return match is null ? 0 : J.Int(match, "level");
            }),
            Q("engine.probe.unitInAreaEffect", "boolean", false, ctx =>
            {
                var unit = UnitArg(ctx);
                var mapState = J.GetObj(ctx.State, "map");
                var area = J.ArrAt(mapState, "areas").OfType<JsonObject>().FirstOrDefault(entry => J.Str(entry, "id") == StringArg(ctx, "areaInstanceId"));
                if (area is null || !Derive.IsCreature(unit) || J.Str(unit, "status") != "active") return false;
                var pos = J.GetObj(unit, "position");
                return AreasMembers.AreaContainsCell(area, new JsonObject { ["x"] = J.Num(pos, "x"), ["y"] = J.Num(pos, "y"), ["z"] = GridRules.ZOf(pos) });
            }),
            Q("engine.probe.objectInAreaEffect", "boolean", false, ctx =>
            {
                var mapState = J.GetObj(ctx.State, "map");
                var obj = J.ArrAt(mapState, "objects").OfType<JsonObject>().FirstOrDefault(entry => J.Str(entry, "id") == StringArg(ctx, "objectId"));
                var area = J.ArrAt(mapState, "areas").OfType<JsonObject>().FirstOrDefault(entry => J.Str(entry, "id") == StringArg(ctx, "areaInstanceId"));
                if (obj is null || area is null || J.Str(obj, "status") != "active") return false;
                return AreasMembers.AreaContainsCell(area, AreasMembers.ObjectCell(obj));
            }),
            Q("engine.probe.areaEffectTag", "boolean", false, ctx =>
            {
                var mapState = J.GetObj(ctx.State, "map");
                var area = J.ArrAt(mapState, "areas").OfType<JsonObject>().FirstOrDefault(entry => J.Str(entry, "id") == StringArg(ctx, "areaInstanceId"));
                return area is not null && J.ArrAt(area, "tags").Any(tag => J.NodeStr(tag) == StringArg(ctx, "tag"));
            }),
            Q("engine.probe.hasTag", "boolean", false, ctx =>
                J.ArrAt(UnitArg(ctx), "tags").Any(tag => J.NodeStr(tag) == StringArg(ctx, "tag"))),
            Q("engine.probe.isHostile", "boolean", false, ctx =>
                J.Str(UnitById(ctx.State, StringArg(ctx, "a")), "faction") != J.Str(UnitById(ctx.State, StringArg(ctx, "b")), "faction")),
            Q("engine.probe.isActiveTurn", "boolean", false, ctx =>
            {
                var unitId = StringArg(ctx, "unit");
                var order = J.ArrAt(ctx.State, "order");
                var index = J.Int(ctx.State, "activeIndex");
                return index >= 0 && index < order.Count && J.NodeStrOrNull(order[index]) == unitId;
            }),
            Q("engine.probe.distance", "number", 0, ctx =>
                GridRules.DistanceFt(J.GetObj(UnitById(ctx.State, StringArg(ctx, "a")), "position"), J.GetObj(UnitById(ctx.State, StringArg(ctx, "b")), "position"))),
            // computed
            new ProbeDefinition
            {
                Id = "engine.probe.abilityMod", Kind = "computed", Returns = "number", Initial = 0,
                Evaluate = (_, ctx) => Derive.AbilityModValue(RequireCreature(ctx), StringArg(ctx, "ability")),
            },
            new ProbeDefinition
            {
                Id = "engine.probe.attackBonus", Kind = "computed", Returns = "number", Initial = 0,
                Evaluate = (_, ctx) =>
                {
                    var unit = RequireCreature(ctx);
                    var actionId = J.StrOrNull(ctx.Args, "actionId");
                    JsonObject? action = null;
                    if (!string.IsNullOrEmpty(actionId))
                    {
                        action = J.ArrAt(unit, "actions").OfType<JsonObject>().FirstOrDefault(candidate => J.Str(candidate, "id") == actionId && candidate["attack"] is not null);
                    }
                    else
                    {
                        action = Derive.WeaponAction(unit);
                    }
                    if (action is null) throw new InvalidOperationException("ATTACK_ACTION_NOT_FOUND");
                    return J.Int(Derive.AttackBonus(unit, action), "final");
                },
            },
            // accumulators
            new ProbeDefinition
            {
                Id = "engine.probe.damageTakenSince", Kind = "accumulator",
                ListensTo = new[] { "EncounterStarted", "RoundStarted", "TurnStarted", "DamageDealt" },
                Returns = "number", Initial = new JsonObject { ["total"] = 0 },
                Update = (state, ev, ctx) =>
                {
                    var unitId = StringArg(ctx, "unit");
                    if (ShouldReset(SinceArg(ctx), unitId, ev)) return WithTotal(0);
                    if (J.Str(ev, "kind") != "DamageDealt" || J.StrOrNull(ev, "targetId") != unitId) return state?.DeepClone();
                    var damageType = J.StrOrNull(ctx.Args, "damageType");
                    if (damageType is not null && J.Str(ev, "damageType") != damageType) return state?.DeepClone();
                    var sourceId = J.StrOrNull(ctx.Args, "sourceId");
                    if (sourceId is not null && J.Str(ev, "sourceId") != sourceId) return state?.DeepClone();
                    return WithTotal(ReadTotal(state) + J.Int(ev, "amount"));
                },
                Evaluate = (state, _) => ReadTotal(state),
            },
            new ProbeDefinition
            {
                Id = "engine.probe.movedSince", Kind = "accumulator",
                ListensTo = new[] { "EncounterStarted", "RoundStarted", "TurnStarted", "Moved" },
                Returns = "number", Initial = new JsonObject { ["total"] = 0 },
                Update = (state, ev, ctx) =>
                {
                    var unitId = StringArg(ctx, "unit");
                    if (ShouldReset(SinceArg(ctx), unitId, ev)) return WithTotal(0);
                    if (J.Str(ev, "kind") != "Moved" || J.StrOrNull(ev, "unitId") != unitId) return state?.DeepClone();
                    return WithTotal(ReadTotal(state) + J.Int(ev, "costFt"));
                },
                Evaluate = (state, _) => ReadTotal(state),
            },
            new ProbeDefinition
            {
                Id = "engine.probe.directionalMovedSince", Kind = "accumulator",
                ListensTo = new[] { "EncounterStarted", "RoundStarted", "TurnStarted", "Moved" },
                Returns = "number", Initial = new JsonObject { ["dirs"] = new JsonObject() },
                Update = (state, ev, ctx) =>
                {
                    var unitId = StringArg(ctx, "unit");
                    if (ShouldReset(SinceArg(ctx), unitId, ev)) return new JsonObject { ["dirs"] = new JsonObject() };
                    if (J.Str(ev, "kind") != "Moved" || J.StrOrNull(ev, "unitId") != unitId) return state?.DeepClone();
                    var path = J.ArrAt(ev, "path");
                    var stepCount = path.Count;
                    if (stepCount == 0) return state?.DeepClone();
                    var stepFt = Math.Max(0, JsMath.RoundInt(J.Num(ev, "distanceFt") / stepCount));
                    if (stepFt == 0) return state?.DeepClone();
                    var dirs = ReadDirs(state);
                    var previous = J.GetObj(ev, "from");
                    foreach (var cell in path.OfType<JsonObject>())
                    {
                        var dx = Math.Sign(J.Num(cell, "x") - J.Num(previous, "x"));
                        var dy = Math.Sign(J.Num(cell, "y") - J.Num(previous, "y"));
                        previous = cell;
                        if (dx == 0 && dy == 0) continue;
                        var key = $"{dx},{dy}";
                        var current = dirs.ContainsKey(key) ? J.Num(dirs, key) : 0;
                        dirs[key] = Math.Min(1_000_000, current + stepFt);
                    }
                    return new JsonObject { ["dirs"] = dirs };
                },
                Evaluate = (state, _) => MaxDir(ReadDirs(state)),
            },
            new ProbeDefinition
            {
                Id = "engine.probe.timesAttackedThisRound", Kind = "accumulator",
                ListensTo = new[] { "EncounterStarted", "RoundStarted", "AttackRolled" },
                Returns = "number", Initial = new JsonObject { ["total"] = 0 },
                Update = (state, ev, ctx) =>
                {
                    var unitId = StringArg(ctx, "unit");
                    var kind = J.Str(ev, "kind");
                    if (kind is "EncounterStarted" or "RoundStarted") return WithTotal(0);
                    if (kind != "AttackRolled" || J.StrOrNull(ev, "targetId") != unitId) return state?.DeepClone();
                    return WithTotal(ReadTotal(state) + 1);
                },
                Evaluate = (state, _) => ReadTotal(state),
            },
        };
        return defs;
    }
}
