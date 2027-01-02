using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

public sealed class AttachResult
{
    public bool Ok { get; init; }
    public string Id { get; init; } = "";
    public string Reason { get; init; } = "";
    public JsonObject? State { get; init; }
}

public static class EffectAttach
{
    private sealed class AccumulatorBinding
    {
        public string DefinitionId { get; init; } = "";
        public JsonObject Args { get; init; } = new();
    }

    private static bool IsInteger(double value) => !double.IsNaN(value) && !double.IsInfinity(value) && Math.Truncate(value) == value;

    private static bool TryNumber(JsonNode? node, out double value)
    {
        value = 0;
        if (node is not JsonValue) return false;
        if (node is JsonObject || node is JsonArray) return false;
        value = J.ToDouble(node, double.NaN);
        return !double.IsNaN(value) && !double.IsInfinity(value);
    }

    private static bool TryResolveStaticArg(JsonNode? value, string ownerId, out JsonNode? resolved, int depth = 0)
    {
        resolved = null;
        if (depth > 8) return false;
        if (value is null) { resolved = null; return true; }
        if (value is JsonArray) return false;
        if (value is JsonObject obj)
        {
            var refText = J.StrOrNull(obj, "ref");
            if (refText is not null)
            {
                if (refText == "$self") { resolved = JsonValue.Create(ownerId); return true; }
                return false;
            }
            var op = J.StrOrNull(obj, "op");
            if (op is not null && obj["args"] is JsonArray args && args.Count > 0 && args.Count <= 16)
            {
                var values = new List<double>();
                foreach (var arg in args)
                {
                    if (!TryResolveStaticArg(arg, ownerId, out var resolvedArg, depth + 1) || !TryNumber(resolvedArg, out var number) || !IsInteger(number)) return false;
                    values.Add(number);
                }
                var result = values[0];
                for (var i = 1; i < values.Count; i++)
                {
                    var next = values[i];
                    switch (op)
                    {
                        case "add": result += next; break;
                        case "sub": result -= next; break;
                        case "mul": result *= next; break;
                        case "div":
                            if (next == 0) return false;
                            result = Math.Floor(result / next);
                            break;
                        case "min": result = Math.Min(result, next); break;
                        case "max": result = Math.Max(result, next); break;
                        default: return false;
                    }
                }
                resolved = JsonValue.Create(result);
                return true;
            }
            return false;
        }
        if (value is JsonValue jv)
        {
            if (jv.TryGetValue<bool>(out _)) { resolved = value.DeepClone(); return true; }
            if (jv.TryGetValue<string>(out _)) { resolved = value.DeepClone(); return true; }
            if (TryStringValue(value, out _)) { resolved = value.DeepClone(); return true; }
            if (TryNumber(value, out var number)) { resolved = JsonValue.Create(number); return true; }
        }
        return false;
    }

    private static bool TryStringValue(JsonNode? node, out string text)
    {
        text = "";
        if (node is JsonValue jv && jv.TryGetValue<System.Text.Json.JsonElement>(out var el) && el.ValueKind == System.Text.Json.JsonValueKind.String)
        {
            text = el.GetString() ?? "";
            return true;
        }
        return false;
    }

    private static void CollectProbeRef(JsonNode? probeRef, string ownerId, List<AccumulatorBinding> output, int depth)
    {
        string id;
        JsonObject? rawArgs = null;
        if (probeRef is JsonObject obj)
        {
            id = J.Str(obj, "id");
            rawArgs = J.GetObj(obj, "args");
        }
        else
        {
            id = J.NodeStr(probeRef);
        }
        var definition = DndProbes.Registry.Get(id);
        if (definition is null || definition.Kind != "accumulator") return;
        if (probeRef is not JsonObject || rawArgs is null)
        {
            output.Add(new AccumulatorBinding { DefinitionId = id });
            return;
        }
        var args = new JsonObject();
        foreach (var pair in rawArgs)
        {
            if (!TryResolveStaticArg(pair.Value, ownerId, out var resolved, depth)) return;
            args[pair.Key] = resolved?.DeepClone();
        }
        output.Add(new AccumulatorBinding { DefinitionId = id, Args = args });
    }

    private static void CollectProbeBindings(JsonNode? value, string ownerId, List<AccumulatorBinding> output, int depth = 0)
    {
        if (depth > 16 || value is null) return;
        if (value is JsonArray arr)
        {
            foreach (var entry in arr) CollectProbeBindings(entry, ownerId, output, depth + 1);
            return;
        }
        if (value is not JsonObject obj) return;
        if (obj.ContainsKey("probe")) CollectProbeRef(obj["probe"], ownerId, output, depth + 1);
        foreach (var pair in obj)
        {
            if (pair.Key == "probe") continue;
            CollectProbeBindings(pair.Value, ownerId, output, depth + 1);
        }
    }

    private static (bool Ok, JsonObject? State, string Reason) RegisterEffectProbes(
        JsonObject state, DefinitionRegistry registry, string effectId, string ownerId)
    {
        var definition = registry.Get(effectId);
        if (definition is null) return (true, state, "");
        var bindings = new List<AccumulatorBinding>();
        CollectProbeBindings(definition["trigger"], ownerId, bindings);
        CollectProbeBindings(definition["actions"], ownerId, bindings);
        var seen = new HashSet<string>();
        var next = state;
        foreach (var binding in bindings)
        {
            var argsKey = JsJson.Canonical(binding.Args);
            var key = $"{binding.DefinitionId}\0{ownerId}\0{argsKey}";
            if (!seen.Add(key)) continue;
            var exists = J.ArrAt(next, "probes").OfType<JsonObject>().Any(probe =>
                J.Str(probe, "definitionId") == binding.DefinitionId &&
                J.Str(probe, "ownerId") == ownerId &&
                JsJson.Canonical(probe["args"]) == argsKey);
            if (exists) continue;
            var registered = ProbeSystem.Register(next, DndProbes.Registry, binding.DefinitionId, ownerId, binding.Args, null);
            if (!registered.Ok)
            {
                return (false, null, $"PROBE_ATTACH_FAILED:{binding.DefinitionId}:{registered.Reason}");
            }
            next = registered.State!;
        }
        return (true, next, "");
    }

    public static AttachResult AttachEffect(JsonObject state, DefinitionRegistry registry, string effectId, string ownerId, string? sourceId = null)
    {
        var definition = registry.Get(effectId);
        if (definition is null) return new AttachResult { Ok = false, Reason = $"UNKNOWN_EFFECT:{effectId}" };
        var owner = GridRules.FindUnit(state, ownerId);
        if (owner is null) return new AttachResult { Ok = false, Reason = $"OWNER_NOT_FOUND:{ownerId}" };
        var seq = J.Int(state, "effectSeq") + 1;
        var id = $"effect:{seq}";
        var instance = new JsonObject
        {
            ["id"] = id,
            ["effectId"] = effectId,
            ["sourceId"] = sourceId,
            ["modifiers"] = new JsonArray(),
        };
        var next = (JsonObject)state.DeepClone();
        var units = J.CloneArr(state["units"]);
        foreach (var unit in units.OfType<JsonObject>())
        {
            if (J.Str(unit, "id") != ownerId) continue;
            var effects = J.CloneArr(unit["effects"]);
            effects.Add(instance.DeepClone());
            unit["effects"] = effects;
        }
        next["units"] = units;
        next["effectSeq"] = seq;
        var probed = RegisterEffectProbes(next, registry, effectId, ownerId);
        if (!probed.Ok) return new AttachResult { Ok = false, Reason = probed.Reason };
        return new AttachResult { Ok = true, Id = id, State = probed.State };
    }
}
