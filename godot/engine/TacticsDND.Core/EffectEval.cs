using System.Text.Json.Nodes;

namespace TacticsDND.Core;

public sealed class EffectEvaluationContext
{
    public JsonObject State { get; init; } = new();
    public JsonObject? Event { get; init; }
    public string? Self { get; init; }
    public string? Source { get; init; }
    public string? Target { get; init; }
    public JsonObject Args { get; init; } = new();
    public Dictionary<string, JsonNode?> Variables { get; init; } = new();
    public ProbeRegistry Probes { get; init; } = new();
    public JsonObject? SpellDuration { get; init; }
}

public sealed class ValueResult
{
    public bool Ok { get; init; }
    public JsonNode? Value { get; init; }
    public string Reason { get; init; } = "";
    public static ValueResult Success(JsonNode? value) => new() { Ok = true, Value = value };
    public static ValueResult Fail(string reason) => new() { Ok = false, Reason = reason };
}

public sealed class TriggerResult
{
    public bool Ok { get; init; }
    public bool Value { get; init; }
    public string Reason { get; init; } = "";
    public static TriggerResult True() => new() { Ok = true, Value = true };
    public static TriggerResult False() => new() { Ok = true, Value = false };
    public static TriggerResult Fail(string reason) => new() { Ok = false, Reason = reason };
}

public static class EffectEval
{
    private static readonly HashSet<string> ForbiddenKeys = new() { "__proto__", "constructor", "prototype" };

    private static bool IsJsonInteger(JsonNode? node, out double value)
    {
        value = 0;
        if (node is not JsonValue jv) return false;
        if (jv.TryGetValue<System.Text.Json.JsonElement>(out var el))
        {
            if (el.ValueKind != System.Text.Json.JsonValueKind.Number) return false;
            value = el.GetDouble();
            return !double.IsNaN(value) && !double.IsInfinity(value) && Math.Truncate(value) == value;
        }
        if (jv.TryGetValue<double>(out value)) return !double.IsNaN(value) && !double.IsInfinity(value) && Math.Truncate(value) == value;
        if (jv.TryGetValue<int>(out var i)) { value = i; return true; }
        if (jv.TryGetValue<long>(out var l)) { value = l; return true; }
        if (jv.TryGetValue<float>(out var f)) { value = f; return Math.Truncate(f) == f; }
        return false;
    }

    private static bool IsJsonNumber(JsonNode? node, out double value)
    {
        value = 0;
        if (node is not JsonValue jv) return false;
        if (jv.TryGetValue<System.Text.Json.JsonElement>(out var el))
        {
            if (el.ValueKind != System.Text.Json.JsonValueKind.Number) return false;
            value = el.GetDouble();
            return !double.IsNaN(value) && !double.IsInfinity(value);
        }
        if (jv.TryGetValue<double>(out value)) return !double.IsNaN(value) && !double.IsInfinity(value);
        if (jv.TryGetValue<int>(out var i)) { value = i; return true; }
        if (jv.TryGetValue<long>(out var l)) { value = l; return true; }
        return false;
    }

    private static bool ToJsonValue(JsonNode? node, out JsonNode? converted, int depth = 0)
    {
        converted = null;
        if (depth > 32) return false;
        if (node is null) { converted = null; return true; }
        if (node is JsonObject obj)
        {
            var result = new JsonObject();
            foreach (var pair in obj)
            {
                if (ForbiddenKeys.Contains(pair.Key)) continue;
                if (!ToJsonValue(pair.Value, out var child, depth + 1)) return false;
                result[pair.Key] = child?.DeepClone();
            }
            converted = result;
            return true;
        }
        if (node is JsonArray arr)
        {
            var result = new JsonArray();
            foreach (var item in arr)
            {
                if (!ToJsonValue(item, out var child, depth + 1)) return false;
                result.Add(child?.DeepClone());
            }
            converted = result;
            return true;
        }
        if (node is JsonValue jv)
        {
            if (jv.TryGetValue<bool>(out _)) { converted = node.DeepClone(); return true; }
            if (jv.TryGetValue<string>(out _)) { converted = node.DeepClone(); return true; }
            if (TryStringValue(node, out _)) { converted = node.DeepClone(); return true; }
            if (IsJsonNumber(node, out var d)) { converted = JsonValue.Create(d); return true; }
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

    private static bool IsString(JsonNode? node, out string text)
    {
        text = J.NodeStrOrNull(node) ?? "";
        if (node is null) return false;
        if (node is JsonValue jv)
        {
            if (jv.TryGetValue<string>(out var s)) { text = s; return true; }
            if (jv.TryGetValue<System.Text.Json.JsonElement>(out var el) && el.ValueKind == System.Text.Json.JsonValueKind.String) { text = el.GetString() ?? ""; return true; }
        }
        return false;
    }

    private static bool IsBool(JsonNode? node, out bool flag)
    {
        flag = false;
        if (node is JsonValue jv)
        {
            if (jv.TryGetValue<bool>(out flag)) return true;
            if (jv.TryGetValue<System.Text.Json.JsonElement>(out var el))
            {
                if (el.ValueKind == System.Text.Json.JsonValueKind.True) { flag = true; return true; }
                if (el.ValueKind == System.Text.Json.JsonValueKind.False) { flag = false; return true; }
            }
        }
        return false;
    }

    private static ValueResult WalkPath(JsonNode? value, string[] segments, string fullPath)
    {
        var current = value;
        foreach (var segment in segments)
        {
            if (ForbiddenKeys.Contains(segment) || current is not JsonObject obj)
            {
                return ValueResult.Fail($"INVALID_REF_PATH:{fullPath}");
            }
            if (!obj.TryGetPropertyValue(segment, out var next))
            {
                return ValueResult.Fail($"REF_PATH_NOT_FOUND:{fullPath}");
            }
            current = next;
        }
        if (!ToJsonValue(current, out var converted))
        {
            return ValueResult.Fail("REF_NOT_JSON_VALUE");
        }
        return ValueResult.Success(converted);
    }

    private static ValueResult ResolveRef(string reference, EffectEvaluationContext ctx)
    {
        if (!reference.StartsWith('$')) return ValueResult.Fail($"INVALID_REF:{reference}");
        var body = reference[1..];
        var parts = body.Split('.');
        var root = parts[0];
        var segments = parts.Skip(1).ToArray();
        var joined = string.Join('.', segments);
        switch (root)
        {
            case "self":
                return ctx.Self is null ? ValueResult.Fail($"REF_UNBOUND:$self") : WalkPath(JsonValue.Create(ctx.Self), segments, joined);
            case "source":
                return ctx.Source is null ? ValueResult.Fail($"REF_UNBOUND:$source") : WalkPath(JsonValue.Create(ctx.Source), segments, joined);
            case "target":
                return ctx.Target is null ? ValueResult.Fail($"REF_UNBOUND:$target") : WalkPath(JsonValue.Create(ctx.Target), segments, joined);
            case "event":
                return WalkPath(ctx.Event, segments, joined);
            case "args":
                return WalkPath(ctx.Args, segments, joined);
            default:
                if (!ctx.Variables.TryGetValue(root, out var variable))
                {
                    return ValueResult.Fail($"REF_UNBOUND:${root}");
                }
                return WalkPath(variable, segments, joined);
        }
    }

    public static ValueResult ResolveProbeRef(JsonNode? probeRef, EffectEvaluationContext ctx)
    {
        string id;
        JsonObject? rawArgs = null;
        if (probeRef is JsonObject refObj)
        {
            id = J.Str(refObj, "id");
            rawArgs = J.GetObj(refObj, "args");
        }
        else
        {
            id = J.NodeStr(probeRef);
        }
        var args = new JsonObject();
        if (rawArgs is not null)
        {
            foreach (var pair in rawArgs)
            {
                var resolved = ResolveValueExpr(pair.Value, ctx);
                if (!resolved.Ok) return resolved;
                args[pair.Key] = resolved.Value?.DeepClone();
            }
        }
        var options = new JsonObject
        {
            ["event"] = ctx.Event?.DeepClone(),
            ["ownerId"] = ctx.Self,
            ["source"] = ctx.Source,
            ["target"] = ctx.Target,
        };
        var result = ProbeSystem.Resolve(ctx.Probes, ctx.State, id, args, options);
        if (!result.Ok) return ValueResult.Fail(result.Reason);
        if (!ToJsonValue(result.Value, out var converted)) return ValueResult.Fail($"PROBE_NOT_JSON:{id}");
        return ValueResult.Success(converted);
    }

    public static ValueResult ResolveValueExpr(JsonNode? expr, EffectEvaluationContext ctx)
    {
        if (expr is null) return ValueResult.Success(null);
        if (IsString(expr, out var text) && expr is not JsonObject && expr is not JsonArray) return ValueResult.Success(JsonValue.Create(text));
        if (IsBool(expr, out var flag)) return ValueResult.Success(JsonValue.Create(flag));
        if (expr is JsonValue jv && IsJsonNumber(expr, out var number))
        {
            if (Math.Truncate(number) != number) return ValueResult.Fail("NON_INTEGER_VALUE");
            return ValueResult.Success(JsonValue.Create(number));
        }
        if (expr is not JsonObject obj) return ValueResult.Fail("UNSUPPORTED_VALUE_EXPR");
        if (obj.ContainsKey("ref"))
        {
            return ResolveRef(J.Str(obj, "ref"), ctx);
        }
        if (obj.ContainsKey("probe"))
        {
            return ResolveProbeRef(obj["probe"], ctx);
        }
        if (obj.ContainsKey("op"))
        {
            var op = J.Str(obj, "op");
            var values = new List<double>();
            foreach (var arg in J.ArrAt(obj, "args"))
            {
                var resolved = ResolveValueExpr(arg, ctx);
                if (!resolved.Ok) return resolved;
                if (!IsJsonInteger(resolved.Value, out var value))
                {
                    return ValueResult.Fail($"INTEGER_REQUIRED:{op}");
                }
                values.Add(value);
            }
            if (op == "min") return ValueResult.Success(JsonValue.Create(values.Count == 0 ? double.PositiveInfinity : values.Min()));
            if (op == "max") return ValueResult.Success(JsonValue.Create(values.Count == 0 ? double.NegativeInfinity : values.Max()));
            var acc = values.Count > 0 ? values[0] : 0;
            for (var i = 1; i < values.Count; i++)
            {
                var value = values[i];
                switch (op)
                {
                    case "add": acc += value; break;
                    case "sub": acc -= value; break;
                    case "mul": acc *= value; break;
                    case "div":
                        if (value == 0) return ValueResult.Fail("DIVISION_BY_ZERO");
                        acc = Math.Floor(acc / value);
                        break;
                }
            }
            return ValueResult.Success(JsonValue.Create(acc));
        }
        return ValueResult.Fail("UNSUPPORTED_VALUE_EXPR");
    }

    private static bool LeafEventMatches(JsonObject leaf, string? eventKind)
    {
        if (eventKind is null || !leaf.ContainsKey("event")) return false;
        var ev = leaf["event"];
        if (IsString(ev, out var single)) return single == eventKind;
        if (ev is JsonArray arr) return arr.Any(item => IsString(item, out var name) && name == eventKind);
        return false;
    }

    private static TriggerResult CompareValues(JsonNode? left, string op, JsonNode? right)
    {
        if (op == "eq" || op == "neq")
        {
            var equal = JsJson.Canonical(left) == JsJson.Canonical(right);
            return op == "eq" ? new TriggerResult { Ok = true, Value = equal } : new TriggerResult { Ok = true, Value = !equal };
        }
        if (IsJsonNumber(left, out var ln) && IsJsonNumber(right, out var rn))
        {
            return op switch
            {
                "lt" => new TriggerResult { Ok = true, Value = ln < rn },
                "lte" => new TriggerResult { Ok = true, Value = ln <= rn },
                "gt" => new TriggerResult { Ok = true, Value = ln > rn },
                "gte" => new TriggerResult { Ok = true, Value = ln >= rn },
                _ => TriggerResult.Fail($"COMPARE_TYPE_MISMATCH:{op}"),
            };
        }
        if (IsString(left, out var ls) && IsString(right, out var rs))
        {
            var cmp = string.CompareOrdinal(ls, rs);
            return op switch
            {
                "lt" => new TriggerResult { Ok = true, Value = cmp < 0 },
                "lte" => new TriggerResult { Ok = true, Value = cmp <= 0 },
                "gt" => new TriggerResult { Ok = true, Value = cmp > 0 },
                "gte" => new TriggerResult { Ok = true, Value = cmp >= 0 },
                _ => TriggerResult.Fail($"COMPARE_TYPE_MISMATCH:{op}"),
            };
        }
        return TriggerResult.Fail($"COMPARE_TYPE_MISMATCH:{op}");
    }

    private static TriggerResult EvaluateLeaf(JsonObject leaf, EffectEvaluationContext ctx)
    {
        var kind = ctx.Event is null ? null : J.StrOrNull(ctx.Event, "kind");
        if (!LeafEventMatches(leaf, kind)) return TriggerResult.False();
        if (leaf.ContainsKey("probe") && leaf["probe"] is not null)
        {
            var resolved = ResolveProbeRef(leaf["probe"], ctx);
            if (!resolved.Ok) return TriggerResult.Fail(resolved.Reason);
            if (!IsBool(resolved.Value, out var flag)) return TriggerResult.Fail("TRIGGER_PROBE_REQUIRES_BOOLEAN");
            return new TriggerResult { Ok = true, Value = flag };
        }
        if (leaf.ContainsKey("cmp") && leaf["cmp"] is not null)
        {
            if (!leaf.ContainsKey("left") || !leaf.ContainsKey("right")) return TriggerResult.Fail("TRIGGER_COMPARISON_INCOMPLETE");
            var left = ResolveValueExpr(leaf["left"], ctx);
            if (!left.Ok) return TriggerResult.Fail(left.Reason);
            var right = ResolveValueExpr(leaf["right"], ctx);
            if (!right.Ok) return TriggerResult.Fail(right.Reason);
            return CompareValues(left.Value, J.Str(leaf, "cmp"), right.Value);
        }
        return TriggerResult.True();
    }

    public static TriggerResult EvaluateTrigger(JsonNode? node, EffectEvaluationContext ctx)
    {
        if (node is not JsonObject obj) return TriggerResult.Fail("UNSUPPORTED_TRIGGER");
        if (obj.ContainsKey("event")) return EvaluateLeaf(obj, ctx);
        var op = J.Str(obj, "op");
        switch (op)
        {
            case "not":
                {
                    var child = EvaluateTrigger(obj["arg"], ctx);
                    return child.Ok ? new TriggerResult { Ok = true, Value = !child.Value } : child;
                }
            case "all":
                foreach (var childNode in J.ArrAt(obj, "args"))
                {
                    var result = EvaluateTrigger(childNode, ctx);
                    if (!result.Ok) return result;
                    if (!result.Value) return TriggerResult.False();
                }
                return TriggerResult.True();
            case "any":
                foreach (var childNode in J.ArrAt(obj, "args"))
                {
                    var result = EvaluateTrigger(childNode, ctx);
                    if (!result.Ok) return result;
                    if (result.Value) return TriggerResult.True();
                }
                return TriggerResult.False();
            default:
                return TriggerResult.Fail("UNSUPPORTED_TRIGGER");
        }
    }

    public static List<string> CollectTriggerEvents(JsonNode? node)
    {
        var events = new SortedSet<string>(StringComparer.Ordinal);
        void Visit(JsonNode? current)
        {
            if (current is not JsonObject obj) return;
            if (obj.ContainsKey("event"))
            {
                var ev = obj["event"];
                if (IsString(ev, out var single)) events.Add(single);
                else if (ev is JsonArray arr)
                {
                    foreach (var item in arr)
                    {
                        if (IsString(item, out var name)) events.Add(name);
                    }
                }
                return;
            }
            var op = J.Str(obj, "op");
            if (op == "not")
            {
                Visit(obj["arg"]);
                return;
            }
            foreach (var child in J.ArrAt(obj, "args")) Visit(child);
        }
        Visit(node);
        return events.ToList();
    }
}
