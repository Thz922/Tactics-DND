using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

public sealed class ActionServices
{
    public DefinitionRegistry? Conditions { get; init; }
    public DefinitionRegistry? AreaEffects { get; init; }
    public MapRegistry? Maps { get; init; }
}

public sealed class SharedActionRuntime
{
    public JsonObject State { get; set; } = new();
    public List<JsonObject> Events { get; init; } = new();
    public int ActionCount { get; set; }
    public bool LimitReached { get; set; }
}

public static class Actions
{
    public const int SharedMaxActions = 256;

    public static SharedActionRuntime NewSharedActionRuntime(JsonObject state, List<JsonObject>? events = null)
    {
        return new SharedActionRuntime { State = state, Events = events ?? new List<JsonObject>() };
    }

    private static EffectEvaluationContext ChildContext(EffectEvaluationContext ctx, SharedActionRuntime runtime, Dictionary<string, JsonNode?>? variables = null)
    {
        Dictionary<string, JsonNode?> merged;
        if (variables is null)
        {
            merged = ctx.Variables;
        }
        else
        {
            merged = new Dictionary<string, JsonNode?>(ctx.Variables);
            foreach (var pair in variables) merged[pair.Key] = pair.Value;
        }
        return new EffectEvaluationContext
        {
            State = runtime.State,
            Event = ctx.Event,
            Self = ctx.Self,
            Source = ctx.Source,
            Target = ctx.Target,
            Args = ctx.Args,
            Variables = merged,
            Probes = ctx.Probes,
            SpellDuration = ctx.SpellDuration,
        };
    }

    private static bool IsInteger(JsonNode? node, out double value)
    {
        value = 0;
        if (node is JsonValue jv)
        {
            if (jv.TryGetValue<System.Text.Json.JsonElement>(out var el))
            {
                if (el.ValueKind != System.Text.Json.JsonValueKind.Number) return false;
                value = el.GetDouble();
            }
            else if (jv.TryGetValue<double>(out value)) { }
            else if (jv.TryGetValue<int>(out var i)) value = i;
            else if (jv.TryGetValue<long>(out var l)) value = l;
            else return false;
            return !double.IsNaN(value) && !double.IsInfinity(value) && Math.Truncate(value) == value;
        }
        return false;
    }

    private static (bool Ok, int Value, string Reason) EvaluateAmount(JsonNode? amount, EffectEvaluationContext ctx, SharedActionRuntime runtime)
    {
        if (amount is JsonValue jv && jv.TryGetValue<string>(out var diceText))
        {
            return EvaluateDiceText(amount, runtime);
        }
        if (amount is JsonValue jv2 && jv2.TryGetValue<System.Text.Json.JsonElement>(out var el) && el.ValueKind == System.Text.Json.JsonValueKind.String)
        {
            return EvaluateDiceText(amount, runtime);
        }
        var resolved = EffectEval.ResolveValueExpr(amount, ChildContext(ctx, runtime));
        if (!resolved.Ok) return (false, 0, resolved.Reason);
        if (!IsInteger(resolved.Value, out var value)) return (false, 0, "ACTION_AMOUNT_NOT_INTEGER");
        return (true, (int)value, "");
    }

    private static (bool Ok, int Value, string Reason) EvaluateDiceText(JsonNode? amount, SharedActionRuntime runtime)
    {
        var text = J.NodeStr(amount);
        var rolled = Dice.EvaluateExpression(text, RngState.FromJson(runtime.State["rng"]));
        if (!rolled.Ok) return (false, 0, string.IsNullOrEmpty(rolled.Reason) ? "DICE_ROLL_FAILED" : rolled.Reason);
        var next = (JsonObject)runtime.State.DeepClone();
        next["rng"] = rolled.Rng.ToJson();
        runtime.State = next;
        return (true, rolled.Total, "");
    }

    private static (bool Ok, int Value, string Reason) ResolveInteger(JsonNode? expr, EffectEvaluationContext ctx)
    {
        var resolved = EffectEval.ResolveValueExpr(expr, ctx);
        if (!resolved.Ok) return (false, 0, resolved.Reason);
        if (!IsInteger(resolved.Value, out var value)) return (false, 0, "ACTION_VALUE_NOT_INTEGER");
        return (true, (int)value, "");
    }

    private static bool TryString(JsonNode? node, out string text)
    {
        text = "";
        if (node is JsonValue jv)
        {
            if (jv.TryGetValue<string>(out var s)) { text = s; return true; }
            if (jv.TryGetValue<System.Text.Json.JsonElement>(out var el) && el.ValueKind == System.Text.Json.JsonValueKind.String) { text = el.GetString() ?? ""; return true; }
        }
        return false;
    }

    private static (bool Ok, string Value, string Reason) ResolveString(JsonNode? expr, EffectEvaluationContext ctx)
    {
        var resolved = EffectEval.ResolveValueExpr(expr, ctx);
        if (!resolved.Ok) return (false, "", resolved.Reason);
        if (!TryString(resolved.Value, out var value) || string.IsNullOrEmpty(value)) return (false, "", "ACTION_VALUE_NOT_ID");
        return (true, value, "");
    }

    private static (bool Ok, JsonObject? Value, string Reason) ResolvePoint(JsonNode? data)
    {
        if (data is not JsonObject record) return (false, null, "ACTION_VALUE_NOT_POINT");
        var x = record.ContainsKey("x") ? J.Num(record, "x", double.NaN) : double.NaN;
        var y = record.ContainsKey("y") ? J.Num(record, "y", double.NaN) : double.NaN;
        var z = record.ContainsKey("z") && record["z"] is not null ? J.Num(record, "z", double.NaN) : 1;
        bool Finite(double v) => !double.IsNaN(v) && !double.IsInfinity(v);
        if (!Finite(x) || !Finite(y) || !Finite(z)) return (false, null, "ACTION_VALUE_NOT_POINT");
        return (true, new JsonObject { ["x"] = x, ["y"] = y, ["z"] = z }, "");
    }

    private static (bool Ok, JsonObject? Value, string Reason) ResolveOriginValue(JsonNode? expr, EffectEvaluationContext ctx)
    {
        var resolved = EffectEval.ResolveValueExpr(expr, ctx);
        if (!resolved.Ok) return (false, null, resolved.Reason);
        if (TryString(resolved.Value, out var text))
        {
            var unit = GridRules.FindUnit(ctx.State, text);
            if (unit is null) return (false, null, $"ACTION_ORIGIN_UNIT_NOT_FOUND:{text}");
            var pos = J.GetObj(unit, "position")!;
            return (true, new JsonObject { ["x"] = J.Num(pos, "x"), ["y"] = J.Num(pos, "y"), ["z"] = GridRules.ZOf(pos) }, "");
        }
        return ResolvePoint(resolved.Value);
    }

    private static (bool Ok, JsonObject? Value, string Reason) ResolvePersistentDuration(JsonNode? actionDuration, EffectEvaluationContext ctx, JsonNode? defaultSpec)
    {
        if (actionDuration is JsonObject durObj && J.StrOrNull(durObj, "kind") == "instant")
        {
            return (false, null, "PERSISTENT_DURATION_CANNOT_BE_INSTANT");
        }
        var spellDuration = ctx.SpellDuration is not null && J.StrOrNull(ctx.SpellDuration, "kind") != "instant" ? ctx.SpellDuration : null;
        JsonNode? spec = actionDuration is not null ? actionDuration : spellDuration ?? defaultSpec ?? new JsonObject { ["kind"] = "permanent" };
        if (actionDuration is null && spellDuration is null && defaultSpec is null) spec = new JsonObject { ["kind"] = "permanent" };
        var runtime = RuleUtil.RuntimeDurationOf(spec);
        if (runtime is null) return (false, null, "PERSISTENT_DURATION_INVALID");
        return (true, runtime, "");
    }

    private static string? DefaultSourceId(EffectEvaluationContext ctx, JsonObject state)
    {
        if (!string.IsNullOrEmpty(ctx.Self) && GridRules.FindUnit(state, ctx.Self) is not null) return ctx.Self;
        return ctx.Source;
    }

    private static CompiledMap? CompiledMapOf(ActionServices services, JsonObject state)
    {
        var map = J.GetObj(state, "map");
        return map is null ? null : services.Maps?.Get(J.Str(map, "id"));
    }

    private static (bool Ok, string Reason) ExecuteSharedDamage(JsonObject action, EffectEvaluationContext ctx, SharedActionRuntime runtime, ActionServices services)
    {
        var target = ResolveString(action["target"], ChildContext(ctx, runtime));
        if (!target.Ok) return (false, target.Reason);
        var initial = GridRules.FindUnit(runtime.State, target.Value);
        if (initial is null || J.Str(initial, "status") != "active") return (false, $"EFFECT_TARGET_NOT_ACTIVE:{target.Value}");
        var sourceId = ctx.Source ?? ctx.Self ?? target.Value;
        var critical = ctx.Event is not null && J.Str(ctx.Event, "kind") == "AttackRolled" && J.Bool(ctx.Event, "critical");
        foreach (var part in J.ArrAt(action, "parts").OfType<JsonObject>())
        {
            var current = GridRules.FindUnit(runtime.State, target.Value);
            if (current is null || J.Str(current, "status") != "active") break;
            var amountResult = EvaluateAmount(part["amount"], ChildContext(ctx, runtime), runtime);
            if (!amountResult.Ok) return (false, amountResult.Reason);
            var applied = EffectsMutations.DealDamageToUnit(runtime.State, target.Value, Math.Max(0, amountResult.Value), sourceId, critical, J.Str(part, "damageType"), runtime.Events);
            if (!applied.Ok) return (false, applied.Reason);
            runtime.State = applied.State!;
            if (J.Int(GridRules.FindUnit(runtime.State, target.Value), "hp") <= 0) break;
        }
        return (true, "");
    }

    private static (bool Ok, string Reason) ExecuteSharedHeal(JsonObject action, EffectEvaluationContext ctx, SharedActionRuntime runtime)
    {
        var target = ResolveString(action["target"], ChildContext(ctx, runtime));
        if (!target.Ok) return (false, target.Reason);
        var unit = GridRules.FindUnit(runtime.State, target.Value);
        if (unit is null || J.Str(unit, "status") != "active") return (false, $"EFFECT_TARGET_NOT_ACTIVE:{target.Value}");
        var amountResult = EvaluateAmount(action["amount"], ChildContext(ctx, runtime), runtime);
        if (!amountResult.Ok) return (false, amountResult.Reason);
        var sourceId = ctx.Source ?? ctx.Self ?? target.Value;
        var applied = EffectsMutations.HealUnit(runtime.State, target.Value, Math.Max(0, amountResult.Value), sourceId, runtime.Events);
        if (!applied.Ok) return (false, applied.Reason);
        runtime.State = applied.State!;
        return (true, "");
    }

    private static (bool Ok, string Reason) ExecuteSharedForEach(JsonObject action, EffectEvaluationContext ctx, SharedActionRuntime runtime, ActionServices services)
    {
        var over = EffectEval.ResolveValueExpr(action["over"], ChildContext(ctx, runtime));
        if (!over.Ok) return (false, over.Reason);
        if (over.Value is not JsonArray itemsArray) return (false, "FOREACH_OVER_NOT_ARRAY");
        var max = J.Int(action, "max");
        var items = itemsArray.Take(max).ToList();
        var asName = J.Str(action, "as");
        foreach (var item in items)
        {
            if (runtime.LimitReached) return (false, "EFFECT_ACTION_LIMIT");
            var text = J.NodeStrOrNull(item);
            if (string.IsNullOrEmpty(text) || item is JsonObject || item is JsonArray) return (false, "FOREACH_ITEM_NOT_ID");
            var vars = new Dictionary<string, JsonNode?>(ctx.Variables) { [asName] = item?.DeepClone() };
            foreach (var child in J.ArrAt(action, "actions").OfType<JsonObject>())
            {
                var childCtx = ChildContext(ctx, runtime, vars);
                var result = ExecuteSharedAction(child, childCtx, runtime, services);
                if (!result.Ok) return result;
            }
        }
        return (true, "");
    }

    public static (bool Ok, string Reason) ExecuteSharedAction(JsonObject action, EffectEvaluationContext ctx, SharedActionRuntime runtime, ActionServices services)
    {
        if (runtime.LimitReached) return (false, "EFFECT_ACTION_LIMIT");
        runtime.ActionCount += 1;
        if (runtime.ActionCount > SharedMaxActions)
        {
            runtime.LimitReached = true;
            return (false, "EFFECT_ACTION_LIMIT");
        }
        var activeCtx = ChildContext(ctx, runtime);
        var op = J.Str(action, "op");
        switch (op)
        {
            case "damage":
                return ExecuteSharedDamage(action, activeCtx, runtime, services);
            case "heal":
                return ExecuteSharedHeal(action, activeCtx, runtime);
            case "forEach":
                return ExecuteSharedForEach(action, activeCtx, runtime, services);
            case "applyCondition":
                {
                    var target = ResolveString(action["target"], activeCtx);
                    if (!target.Ok) return (false, target.Reason);
                    var conditionId = J.Str(action, "conditionId");
                    var definition = services.Conditions?.Get(conditionId);
                    if (definition is null) return (false, $"UNKNOWN_CONDITION:{conditionId}");
                    int? level = null;
                    if (action.ContainsKey("level") && action["level"] is not null)
                    {
                        var resolved = ResolveInteger(action["level"], activeCtx);
                        if (!resolved.Ok) return (false, resolved.Reason);
                        level = resolved.Value;
                    }
                    JsonNode? actionDuration = action.ContainsKey("duration") && action["duration"] is not null ? action["duration"] : null;
                    var duration = ResolvePersistentDuration(actionDuration, activeCtx, definition["defaultDuration"]);
                    if (!duration.Ok) return (false, duration.Reason);
                    var result = ConditionsMutations.ApplyCondition(runtime.State, services.Conditions, target.Value, conditionId, DefaultSourceId(activeCtx, runtime.State), level, duration.Value!);
                    if (!result.Ok) return (false, result.Reason);
                    runtime.State = result.State!;
                    runtime.Events.AddRange(result.Events);
                    return (true, "");
                }
            case "changeConditionLevel":
                {
                    var target = ResolveString(action["target"], activeCtx);
                    if (!target.Ok) return (false, target.Reason);
                    var value = ResolveInteger(action["value"], activeCtx);
                    if (!value.Ok) return (false, value.Reason);
                    var result = ConditionsMutations.ChangeConditionLevel(runtime.State, services.Conditions, target.Value, J.Str(action, "conditionId"), J.Str(action, "mode"), value.Value);
                    if (!result.Ok) return (false, result.Reason);
                    runtime.State = result.State!;
                    runtime.Events.AddRange(result.Events);
                    return (true, "");
                }
            case "removeCondition":
                {
                    var target = ResolveString(action["target"], activeCtx);
                    if (!target.Ok) return (false, target.Reason);
                    var result = ConditionsMutations.RemoveCondition(runtime.State, services.Conditions, target.Value, J.Str(action, "conditionId"), "removed");
                    if (!result.Ok) return (false, result.Reason);
                    runtime.State = result.State!;
                    runtime.Events.AddRange(result.Events);
                    return (true, "");
                }
            case "createAreaEffect":
                {
                    var areaId = J.Str(action, "areaId");
                    var definition = services.AreaEffects?.Get(areaId);
                    if (definition is null) return (false, $"UNKNOWN_AREA_EFFECT:{areaId}");
                    var origin = ResolveOriginValue(action["origin"], activeCtx);
                    if (!origin.Ok) return (false, origin.Reason);
                    var cellsResolved = EffectEval.ResolveValueExpr(action["cells"], activeCtx);
                    if (!cellsResolved.Ok) return (false, cellsResolved.Reason);
                    JsonNode? actionDuration = action.ContainsKey("duration") && action["duration"] is not null ? action["duration"] : null;
                    var duration = ResolvePersistentDuration(actionDuration, activeCtx, definition["defaultDuration"]);
                    if (!duration.Ok) return (false, duration.Reason);
                    var sourceId = DefaultSourceId(activeCtx, runtime.State);
                    if (action.ContainsKey("sourceId") && action["sourceId"] is not null)
                    {
                        var resolvedSource = EffectEval.ResolveValueExpr(action["sourceId"], activeCtx);
                        if (!resolvedSource.Ok) return (false, resolvedSource.Reason);
                        sourceId = TryString(resolvedSource.Value, out var sourceText) && !string.IsNullOrEmpty(sourceText) ? sourceText : null;
                    }
                    var result = AreasMutations.CreateAreaEffect(runtime.State, services.AreaEffects, CompiledMapOf(services, runtime.State), areaId, origin.Value!, cellsResolved.Value, sourceId, duration.Value!);
                    if (!result.Ok) return (false, result.Reason);
                    runtime.State = result.State!;
                    runtime.Events.AddRange(result.Events);
                    return (true, "");
                }
            case "moveAreaEffect":
                {
                    var target = ResolveString(action["target"], activeCtx);
                    if (!target.Ok) return (false, target.Reason);
                    var origin = ResolveOriginValue(action["origin"], activeCtx);
                    if (!origin.Ok) return (false, origin.Reason);
                    var cellsResolved = EffectEval.ResolveValueExpr(action["cells"], activeCtx);
                    if (!cellsResolved.Ok) return (false, cellsResolved.Reason);
                    var result = AreasMutations.MoveAreaEffect(runtime.State, services.AreaEffects, CompiledMapOf(services, runtime.State), target.Value, origin.Value!, cellsResolved.Value);
                    if (!result.Ok) return (false, result.Reason);
                    runtime.State = result.State!;
                    runtime.Events.AddRange(result.Events);
                    return (true, "");
                }
            case "removeAreaEffect":
                {
                    var target = ResolveString(action["target"], activeCtx);
                    if (!target.Ok) return (false, target.Reason);
                    var reason = J.StrOrNull(action, "reason");
                    reason = reason is "expired" or "dispersed" ? reason : "removed";
                    var result = AreasMutations.RemoveAreaEffect(runtime.State, services.AreaEffects, target.Value, reason!);
                    if (!result.Ok) return (false, result.Reason);
                    runtime.State = result.State!;
                    runtime.Events.AddRange(result.Events);
                    return (true, "");
                }
            case "pushUnit":
                {
                    var target = ResolveString(action["target"], activeCtx);
                    if (!target.Ok) return (false, target.Reason);
                    var origin = ResolveOriginValue(action["origin"], activeCtx);
                    if (!origin.Ok) return (false, origin.Reason);
                    var distance = ResolveInteger(action["distanceFt"], activeCtx);
                    if (!distance.Ok) return (false, distance.Reason);
                    var result = AreasMutations.PushUnit(runtime.State, CompiledMapOf(services, runtime.State), target.Value, origin.Value!, distance.Value);
                    if (!result.Ok) return (false, result.Reason);
                    runtime.State = result.State!;
                    runtime.Events.AddRange(result.Events);
                    return (true, "");
                }
            case "damageObject":
                {
                    var target = ResolveString(action["target"], activeCtx);
                    if (!target.Ok) return (false, target.Reason);
                    var amount = EvaluateAmount(action["amount"], activeCtx, runtime);
                    if (!amount.Ok) return (false, amount.Reason);
                    var result = AreasMutations.DamageObject(runtime.State, CompiledMapOf(services, runtime.State), target.Value, DefaultSourceId(activeCtx, runtime.State), Math.Max(0, amount.Value), J.Str(action, "damageType"));
                    if (!result.Ok) return (false, result.Reason);
                    runtime.State = result.State!;
                    runtime.Events.AddRange(result.Events);
                    return (true, "");
                }
            default:
                return (false, "UNKNOWN_ACTION_OP");
        }
    }
}
