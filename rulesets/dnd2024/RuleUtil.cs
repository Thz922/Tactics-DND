using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

public sealed class MutationResult
{
    public bool Ok { get; init; }
    public string Reason { get; init; } = "";
    public JsonObject? State { get; init; }
    public List<JsonObject> Events { get; init; } = new();

    public static MutationResult Fail(string reason) => new() { Ok = false, Reason = reason };
    public static MutationResult Success(JsonObject state, List<JsonObject>? events = null) => new() { Ok = true, State = state, Events = events ?? new List<JsonObject>() };
}

public static class RuleUtil
{
    public static JsonObject ReplaceUnit(JsonObject state, JsonObject unit)
    {
        var next = (JsonObject)state.DeepClone();
        var units = J.CloneArr(next["units"]);
        var id = J.Str(unit, "id");
        for (var i = 0; i < units.Count; i++)
        {
            if (units[i] is JsonObject existing && J.Str(existing, "id") == id)
            {
                units[i] = unit.DeepClone();
                break;
            }
        }
        next["units"] = units;
        return next;
    }


    public static JsonObject ReplaceUnits(JsonObject state, IEnumerable<JsonObject> replacements)
    {
        var byId = replacements.ToDictionary(unit => J.Str(unit, "id"));
        var next = (JsonObject)state.DeepClone();
        var units = new JsonArray();
        foreach (var unit in J.ArrAt(state, "units").OfType<JsonObject>())
        {
            var id = J.Str(unit, "id");
            units.Add(byId.TryGetValue(id, out var replacement) ? replacement.DeepClone() : unit.DeepClone());
        }
        next["units"] = units;
        return next;
    }

    public static JsonObject ReplaceObject(JsonObject state, JsonObject obj)
    {
        var next = (JsonObject)state.DeepClone();
        var map = J.CloneObj(next["map"]);
        var objects = J.CloneArr(map["objects"]);
        var id = J.Str(obj, "id");
        for (var i = 0; i < objects.Count; i++)
        {
            if (objects[i] is JsonObject existing && J.Str(existing, "id") == id)
            {
                objects[i] = obj.DeepClone();
                break;
            }
        }
        map["objects"] = objects;
        next["map"] = map;
        return next;
    }

    public static JsonObject ReplaceAreas(JsonObject state, JsonArray areas)
    {
        var next = (JsonObject)state.DeepClone();
        var map = J.CloneObj(next["map"]);
        map["areas"] = areas.DeepClone();
        next["map"] = map;
        return next;
    }

    public static JsonObject PositionOf(JsonNode? position)
    {
        return new JsonObject
        {
            ["x"] = J.Num(position, "x"),
            ["y"] = J.Num(position, "y"),
            ["z"] = GridRules.ZOf(position),
        };
    }

    public static JsonObject? RuntimeDurationOf(JsonNode? spec)
    {
        if (spec is null) return null;
        var kind = J.Str(spec, "kind");
        if (kind == "instant") return null;
        if (kind is "permanent" or "untilRest") return new JsonObject { ["kind"] = "permanent", ["remaining"] = null };
        if (kind == "untilDispelled") return new JsonObject { ["kind"] = "untilDispelled", ["remaining"] = null };
        var amount = J.Int(spec, "amount");
        var unitName = J.Str(spec, "unit");
        if (unitName == "turn") return new JsonObject { ["kind"] = "turns", ["remaining"] = amount };
        var multiplier = unitName == "round" ? 1 : unitName == "minute" ? 10 : unitName == "hour" ? 600 : 14400;
        return new JsonObject { ["kind"] = "rounds", ["remaining"] = Math.Max(1, amount * multiplier) };
    }

    public static (string? Source, string? Target) EventRefs(JsonObject? ev)
    {
        if (ev is null) return (null, null);
        return DndProbes.Registry.EventRefs!(ev);
    }

    public static bool IsCreature(JsonObject unit) => Derive.IsCreature(unit);

    public static JsonObject? FindUnit(JsonObject state, string id) => GridRules.FindUnit(state, id);

    public static JsonObject CloneNode(JsonNode? node) => node is null ? null! : (JsonObject)node.DeepClone();

    public static string StringArg(JsonNode? node, string key)
    {
        var value = J.StrOrNull(node, key);
        if (string.IsNullOrEmpty(value)) throw new InvalidOperationException($"INVALID_PROBE_ARG:{key}");
        return value;
    }

    public static JsonObject Event(string kind, params (string Key, JsonNode? Value)[] entries)
    {
        var obj = new JsonObject { ["kind"] = kind };
        foreach (var (key, value) in entries) J.Set(obj, key, value);
        return obj;
    }
}
