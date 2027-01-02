using System.Text;
using System.Text.Json.Nodes;

namespace TacticsDND.Core;

public sealed class ProbeContext
{
    public JsonObject State { get; init; } = new();
    public JsonObject? Event { get; init; }
    public string? Owner { get; init; }
    public string? Source { get; init; }
    public string? Target { get; init; }
    public int Round { get; init; }
    public int ActiveIndex { get; init; }
    public JsonObject Args { get; init; } = new();
}

public sealed class ProbeDefinition
{
    public string Id { get; init; } = "";
    public string Kind { get; init; } = "query";
    public string[] ListensTo { get; init; } = Array.Empty<string>();
    public string Returns { get; init; } = "number";
    public JsonNode? Initial { get; init; }
    public Func<JsonNode?, JsonObject, ProbeContext, JsonNode?>? Update { get; init; }
    public Func<JsonNode?, ProbeContext, JsonNode?> Evaluate { get; init; } = (_, _) => null;
    public Func<JsonObject, bool>? ValidateArgs { get; init; }
}

public sealed class ProbeRegistry
{
    private readonly Dictionary<string, ProbeDefinition> _byId = new();

    public ProbeRegistry() { }

    public ProbeRegistry(IEnumerable<ProbeDefinition> definitions)
    {
        foreach (var definition in definitions) _byId[definition.Id] = definition;
    }

    public ProbeDefinition? Get(string id) => _byId.TryGetValue(id, out var definition) ? definition : null;

    public string[] Ids() => _byId.Keys.OrderBy(key => key, StringComparer.Ordinal).ToArray();

    public Func<JsonObject?, (string? Source, string? Target)>? EventRefs { get; init; }
}

public sealed class ProbeResult
{
    public bool Ok { get; init; }
    public JsonNode? Value { get; init; }
    public string Reason { get; init; } = "";
}

public sealed class ProbeSkipInfo
{
    public string? ProbeId { get; init; }
    public string? DefinitionId { get; init; }
    public string Reason { get; init; } = "";
}

public sealed class RegisterProbeResult
{
    public bool Ok { get; init; }
    public string Id { get; init; } = "";
    public JsonObject? State { get; init; }
    public string Reason { get; init; } = "";
}

public static class ProbeSystem
{
    public const int MaxProbesPerOwner = 16;
    public const int MaxProbeEvalsPerEvent = 256;
    public const int MaxProbeStateBytes = 1024;

    private static int Utf8Length(string text) => Encoding.UTF8.GetByteCount(text);

    private static bool IsValidJsonValue(JsonNode? node, int depth = 0)
    {
        if (depth > 64) return false;
        if (node is null) return true;
        if (node is JsonObject obj)
        {
            foreach (var pair in obj)
            {
                if (!IsValidJsonValue(pair.Value, depth + 1)) return false;
            }
            return true;
        }
        if (node is JsonArray arr)
        {
            foreach (var item in arr)
            {
                if (!IsValidJsonValue(item, depth + 1)) return false;
            }
            return true;
        }
        if (node is JsonValue value)
        {
            if (value.TryGetValue<bool>(out _)) return true;
            if (value.TryGetValue<string>(out _)) return true;
            if (value.TryGetValue<System.Text.Json.JsonElement>(out var el))
            {
                if (el.ValueKind == System.Text.Json.JsonValueKind.Number) return el.GetDouble() == Math.Truncate(el.GetDouble());
                return el.ValueKind is System.Text.Json.JsonValueKind.String or System.Text.Json.JsonValueKind.True or System.Text.Json.JsonValueKind.False or System.Text.Json.JsonValueKind.Null;
            }
            if (value.TryGetValue<double>(out var d)) return !double.IsNaN(d) && !double.IsInfinity(d) && Math.Truncate(d) == d;
            if (value.TryGetValue<int>(out _) || value.TryGetValue<long>(out _)) return true;
        }
        return false;
    }

    private static bool ParseArgs(ProbeDefinition definition, JsonNode? raw, out JsonObject args, out string reason)
    {
        reason = "";
        args = new JsonObject();
        if (raw is not JsonObject rawObj)
        {
            // 无参数 probe 允许空对象。
            if (definition.ValidateArgs is not null && !definition.ValidateArgs(new JsonObject()))
            {
                reason = $"INVALID_PROBE_ARGS:{definition.Id}";
                return false;
            }
            return true;
        }
        foreach (var pair in rawObj)
        {
            if (!IsValidJsonValue(pair.Value))
            {
                reason = $"PROBE_ARGS_NOT_JSON_OBJECT:{definition.Id}";
                return false;
            }
        }
        if (definition.ValidateArgs is not null && !definition.ValidateArgs(rawObj))
        {
            reason = $"INVALID_PROBE_ARGS:{definition.Id}";
            return false;
        }
        args = (JsonObject)rawObj.DeepClone();
        return true;
    }

    private static ProbeContext ContextFor(ProbeRegistry registry, JsonObject state, JsonObject? ev, string? owner, JsonObject args, string? sourceOverride = null, string? targetOverride = null)
    {
        string? source = null;
        string? target = null;
        if (ev is not null && registry.EventRefs is not null)
        {
            var refs = registry.EventRefs(ev);
            source = refs.Source;
            target = refs.Target;
        }
        return new ProbeContext
        {
            State = state,
            Event = ev,
            Owner = owner,
            Source = sourceOverride ?? source,
            Target = targetOverride ?? target,
            Round = J.Int(state, "round"),
            ActiveIndex = J.Int(state, "activeIndex"),
            Args = args,
        };
    }

    private static int CompareProbe(JsonObject a, JsonObject b)
    {
        return string.CompareOrdinal(J.Str(a, "id"), J.Str(b, "id"));
    }

    public static (JsonObject State, List<ProbeSkipInfo> Skipped) Dispatch(ProbeRegistry registry, JsonObject state, JsonObject ev)
    {
        var skipped = new List<ProbeSkipInfo>();
        var kind = J.StrOrNull(ev, "kind");
        if (kind is null) return (state, skipped);

        var sorted = J.ArrAt(state, "probes").OfType<JsonObject>().Select(node => (JsonObject)node.DeepClone()).ToList();
        sorted.Sort(CompareProbe);
        var pruned = sorted;
        if (kind == "RoundStarted" && ev.ContainsKey("round") && ev["round"] is not null)
        {
            var round = J.Num(ev, "round");
            pruned = sorted.Where(runtime =>
            {
                var expires = J.GetObj(runtime, "expiresAt");
                if (expires is null || J.Str(expires, "kind") != "round") return true;
                return round <= J.Num(expires, "value");
            }).ToList();
        }

        var working = pruned.Count == sorted.Count ? state : (JsonObject)state.DeepClone();
        if (pruned.Count != sorted.Count) working["probes"] = new JsonArray(pruned.Select(p => (JsonNode?)p.DeepClone()).ToArray());
        var evaluated = 0;

        foreach (var runtime in pruned)
        {
            var definition = registry.Get(J.Str(runtime, "definitionId"));
            if (definition is null)
            {
                skipped.Add(new ProbeSkipInfo { ProbeId = J.Str(runtime, "id"), DefinitionId = J.Str(runtime, "definitionId"), Reason = "UNKNOWN_PROBE_DEFINITION" });
                continue;
            }
            if (definition.Kind != "accumulator")
            {
                skipped.Add(new ProbeSkipInfo { ProbeId = J.Str(runtime, "id"), DefinitionId = definition.Id, Reason = "PROBE_NOT_ACCUMULATOR" });
                continue;
            }
            if (!definition.ListensTo.Contains(kind)) continue;
            if (definition.Update is null)
            {
                skipped.Add(new ProbeSkipInfo { ProbeId = J.Str(runtime, "id"), DefinitionId = definition.Id, Reason = "PROBE_MISSING_UPDATE" });
                continue;
            }
            if (evaluated >= MaxProbeEvalsPerEvent)
            {
                skipped.Add(new ProbeSkipInfo { ProbeId = J.Str(runtime, "id"), DefinitionId = definition.Id, Reason = "PROBE_EVAL_LIMIT" });
                continue;
            }
            if (!ParseArgs(definition, runtime["args"], out var parsedArgs, out var parseReason))
            {
                skipped.Add(new ProbeSkipInfo { ProbeId = J.Str(runtime, "id"), DefinitionId = definition.Id, Reason = parseReason });
                continue;
            }
            evaluated += 1;
            try
            {
                var ctx = ContextFor(registry, working, ev, J.StrOrNull(runtime, "ownerId"), parsedArgs);
                var updated = definition.Update(runtime["state"]?.DeepClone(), ev, ctx);
                var candidate = (JsonObject)runtime.DeepClone();
                candidate["state"] = J.CloneIfParented(updated);
                if (!IsValidJsonValue(candidate["state"]))
                {
                    skipped.Add(new ProbeSkipInfo { ProbeId = J.Str(runtime, "id"), DefinitionId = definition.Id, Reason = "INVALID_PROBE_STATE" });
                    continue;
                }
                var byteLength = Utf8Length(JsJson.Stringify(candidate["state"]));
                if (byteLength > MaxProbeStateBytes)
                {
                    skipped.Add(new ProbeSkipInfo { ProbeId = J.Str(runtime, "id"), DefinitionId = definition.Id, Reason = "PROBE_STATE_TOO_LARGE" });
                    continue;
                }
                var probes = J.CloneArr(working["probes"]);
                var runtimeId = J.Str(runtime, "id");
                for (var i = 0; i < probes.Count; i++)
                {
                    if (probes[i] is JsonObject existing && J.Str(existing, "id") == runtimeId)
                    {
                        probes[i] = candidate;
                        break;
                    }
                }
                working["probes"] = probes;
            }
            catch
            {
                skipped.Add(new ProbeSkipInfo { ProbeId = J.Str(runtime, "id"), DefinitionId = definition.Id, Reason = "PROBE_UPDATE_ERROR" });
            }
        }
        return (working, skipped);
    }

    public static RegisterProbeResult Register(JsonObject state, ProbeRegistry registry, string definitionId, string ownerId, JsonNode? rawArgs, JsonObject? expiresAt = null)
    {
        var definition = registry.Get(definitionId);
        if (definition is null) return FailResult($"UNKNOWN_PROBE_DEFINITION:{definitionId}");
        if (definition.Kind != "accumulator") return FailResult($"PROBE_NOT_ACCUMULATOR:{definitionId}");
        if (ownerId.Length == 0) return FailResult("PROBE_OWNER_REQUIRED");
        var owners = J.ArrAt(state, "probes").OfType<JsonObject>().Count(probe => J.Str(probe, "ownerId") == ownerId);
        if (owners >= MaxProbesPerOwner) return FailResult($"PROBE_OWNER_LIMIT:{ownerId}");
        if (!ParseArgs(definition, rawArgs, out var parsedArgs, out var parseReason)) return FailResult(parseReason);
        if (Utf8Length(JsJson.Stringify(definition.Initial)) > MaxProbeStateBytes) return FailResult($"PROBE_STATE_TOO_LARGE:{definitionId}");
        var seq = J.Int(state, "probeSeq") + 1;
        var runtime = new JsonObject
        {
            ["id"] = $"probe:{seq}",
            ["definitionId"] = definitionId,
            ["ownerId"] = ownerId,
            ["args"] = parsedArgs.DeepClone(),
            ["state"] = definition.Initial?.DeepClone(),
            ["expiresAt"] = expiresAt?.DeepClone(),
        };
        var probes = J.ArrAt(state, "probes").OfType<JsonObject>().Select(node => (JsonObject)node.DeepClone()).ToList();
        probes.Add(runtime);
        probes.Sort(CompareProbe);
        var next = (JsonObject)state.DeepClone();
        next["probeSeq"] = seq;
        next["probes"] = new JsonArray(probes.Select(p => (JsonNode?)p).ToArray());
        return new RegisterProbeResult { Ok = true, Id = $"probe:{seq}", State = next };
    }

    private static RegisterProbeResult FailResult(string reason) => new() { Ok = false, Reason = reason };

    public static JsonObject Unregister(JsonObject state, string probeId)
    {
        var next = (JsonObject)state.DeepClone();
        next["probes"] = new JsonArray(J.ArrAt(state, "probes").Where(probe => J.Str(probe, "id") != probeId).Select(probe => probe?.DeepClone()).ToArray());
        return next;
    }

    private static bool MatchesReturns(string type, JsonNode? value)
    {
        switch (type)
        {
            case "boolean":
                return value is JsonValue bv && bv.TryGetValue<bool>(out _);
            case "number":
                if (value is not JsonValue nv) return false;
                var d = J.ToDouble(value, double.NaN);
                return !double.IsNaN(d) && Math.Truncate(d) == d;
            case "string":
            case "unitId":
                return J.NodeStrOrNull(value) is not null;
            case "unitId[]":
                return value is JsonArray arr && arr.All(item => J.NodeStrOrNull(item) is not null);
            default:
                return false;
        }
    }

    public static ProbeResult Resolve(ProbeRegistry registry, JsonObject state, string definitionId, JsonNode? rawArgs, JsonObject? options = null)
    {
        var definition = registry.Get(definitionId);
        if (definition is null) return new ProbeResult { Ok = false, Reason = $"UNKNOWN_PROBE_DEFINITION:{definitionId}" };
        if (!ParseArgs(definition, rawArgs, out var parsedArgs, out var reason)) return new ProbeResult { Ok = false, Reason = reason };

        JsonNode? probeState = definition.Initial?.DeepClone();
        var owner = options is null ? null : J.StrOrNull(options, "ownerId");
        if (definition.Kind == "accumulator" && owner is not null)
        {
            var wantedArgs = JsJson.Canonical(parsedArgs);
            var runtime = J.ArrAt(state, "probes").OfType<JsonObject>()
                .OrderBy(probe => J.Str(probe, "id"), StringComparer.Ordinal)
                .FirstOrDefault(candidate =>
                    J.Str(candidate, "definitionId") == definitionId &&
                    J.StrOrNull(candidate, "ownerId") == owner &&
                    JsJson.Canonical(candidate["args"]) == wantedArgs);
            if (runtime is not null)
            {
                probeState = runtime["state"]?.DeepClone();
                owner = J.StrOrNull(runtime, "ownerId");
            }
        }
        var ev = options is null ? null : J.GetObj(options, "event");
        var sourceOverride = options is null ? null : J.StrOrNull(options, "source");
        var targetOverride = options is null ? null : J.StrOrNull(options, "target");
        var ctx = ContextFor(registry, state, ev, owner, parsedArgs, sourceOverride, targetOverride);
        try
        {
            var value = definition.Evaluate(probeState, ctx);
            if (!MatchesReturns(definition.Returns, value))
            {
                return new ProbeResult { Ok = false, Reason = $"PROBE_RETURN_TYPE_MISMATCH:{definitionId}" };
            }
            return new ProbeResult { Ok = true, Value = value };
        }
        catch
        {
            return new ProbeResult { Ok = false, Reason = $"PROBE_EVALUATION_ERROR:{definitionId}" };
        }
    }
}
