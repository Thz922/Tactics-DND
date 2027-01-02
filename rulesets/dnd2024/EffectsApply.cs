using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

public static class EffectsApply
{
    private const int MaxEffectsPerEvent = 64;
    private const int MaxActionsPerEvent = 256;

    private sealed class EffectCandidate
    {
        public int UnitIndex { get; init; }
        public int EffectIndex { get; init; }
        public string OwnerId { get; init; } = "";
        public JsonObject Definition { get; init; } = new();
    }

    private sealed class ActionRuntime
    {
        public JsonObject State { get; set; } = new();
        public List<JsonObject> Events { get; init; } = new();
        public int ActionCount { get; set; }
        public bool LimitReached { get; set; }
    }

    private static void PushEffectSkipped(List<JsonObject> events, string effectId, string? ownerId, string reason)
    {
        events.Add(new JsonObject { ["kind"] = "EffectSkipped", ["effectId"] = effectId, ["ownerId"] = ownerId, ["reason"] = reason });
    }

    private static EffectEvaluationContext ContextFor(ActionRuntime runtime, JsonObject? ev, string? self, string? source, string? target, Dictionary<string, JsonNode?> variables)
    {
        return new EffectEvaluationContext
        {
            State = runtime.State,
            Event = ev,
            Self = self,
            Source = source,
            Target = target,
            Args = new JsonObject(),
            Variables = variables,
            Probes = DndProbes.Registry,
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

    private static (bool Ok, int Value, string Reason) EvaluateAmount(JsonNode? amount, EffectEvaluationContext ctx, ActionRuntime runtime)
    {
        if (TryString(amount, out var diceText))
        {
            var rolled = Dice.EvaluateExpression(diceText, RngState.FromJson(runtime.State["rng"]));
            if (!rolled.Ok) return (false, 0, string.IsNullOrEmpty(rolled.Reason) ? "DICE_ROLL_FAILED" : rolled.Reason);
            var next = (JsonObject)runtime.State.DeepClone();
            next["rng"] = rolled.Rng.ToJson();
            runtime.State = next;
            return (true, rolled.Total, "");
        }
        var resolved = EffectEval.ResolveValueExpr(amount, ctx);
        if (!resolved.Ok) return (false, 0, resolved.Reason);
        if (!IsInteger(resolved.Value, out var value)) return (false, 0, "EFFECT_AMOUNT_NOT_INTEGER");
        return (true, (int)value, "");
    }

    private static (bool Ok, string UnitId, string Reason) ResolveTarget(JsonNode? targetExpr, EffectEvaluationContext ctx)
    {
        var resolved = EffectEval.ResolveValueExpr(targetExpr, ctx);
        if (!resolved.Ok) return (false, "", resolved.Reason);
        if (!TryString(resolved.Value, out var unitId) || unitId.Length == 0) return (false, "", "EFFECT_TARGET_NOT_UNIT_ID");
        return (true, unitId, "");
    }

    private static (bool Ok, string Reason) ExecuteDamage(JsonObject action, EffectEvaluationContext ctx, ActionRuntime runtime)
    {
        var target = ResolveTarget(action["target"], ctx);
        if (!target.Ok) return (false, target.Reason);
        var initial = GridRules.FindUnit(runtime.State, target.UnitId);
        if (initial is null || J.Str(initial, "status") != "active") return (false, $"EFFECT_TARGET_NOT_ACTIVE:{target.UnitId}");
        var sourceId = ctx.Source ?? ctx.Self ?? target.UnitId;
        var critical = ctx.Event is not null && J.Str(ctx.Event, "kind") == "AttackRolled" && J.Bool(ctx.Event, "critical");
        foreach (var part in J.ArrAt(action, "parts").OfType<JsonObject>())
        {
            var current = GridRules.FindUnit(runtime.State, target.UnitId);
            if (current is null || J.Str(current, "status") != "active") break;
            var amountResult = EvaluateAmount(part["amount"], ctx, runtime);
            if (!amountResult.Ok) return (false, amountResult.Reason);
            var beforeHp = J.Int(current, "hp");
            var applied = EffectsMutations.DealDamageToUnit(runtime.State, target.UnitId, amountResult.Value, sourceId, critical, J.Str(part, "damageType"), runtime.Events);
            if (!applied.Ok) return (false, applied.Reason);
            runtime.State = applied.State!;
            if (beforeHp - Math.Max(0, amountResult.Value) <= 0) break;
        }
        return (true, "");
    }

    private static (bool Ok, string Reason) ExecuteHeal(JsonObject action, EffectEvaluationContext ctx, ActionRuntime runtime)
    {
        var target = ResolveTarget(action["target"], ctx);
        if (!target.Ok) return (false, target.Reason);
        var unit = GridRules.FindUnit(runtime.State, target.UnitId);
        if (unit is null || J.Str(unit, "status") != "active") return (false, $"EFFECT_TARGET_NOT_ACTIVE:{target.UnitId}");
        var amountResult = EvaluateAmount(action["amount"], ctx, runtime);
        if (!amountResult.Ok) return (false, amountResult.Reason);
        var sourceId = ctx.Source ?? ctx.Self ?? target.UnitId;
        var applied = EffectsMutations.HealUnit(runtime.State, target.UnitId, amountResult.Value, sourceId, runtime.Events);
        if (!applied.Ok) return (false, applied.Reason);
        runtime.State = applied.State!;
        return (true, "");
    }

    private static (bool Ok, string Reason) ExecuteAction(JsonObject action, EffectEvaluationContext ctx, ActionRuntime runtime, ActionServices services)
    {
        if (runtime.LimitReached) return (false, "EFFECT_ACTION_LIMIT");
        runtime.ActionCount += 1;
        if (runtime.ActionCount > MaxActionsPerEvent)
        {
            runtime.LimitReached = true;
            return (false, "EFFECT_ACTION_LIMIT");
        }
        var op = J.Str(action, "op");
        switch (op)
        {
            case "damage": return ExecuteDamage(action, ctx, runtime);
            case "heal": return ExecuteHeal(action, ctx, runtime);
            case "forEach": return ExecuteForEach(action, ctx, runtime, services);
            default:
                {
                    var shared = new SharedActionRuntime
                    {
                        State = runtime.State,
                        Events = runtime.Events,
                        ActionCount = runtime.ActionCount,
                        LimitReached = runtime.LimitReached,
                    };
                    var sharedCtx = new EffectEvaluationContext
                    {
                        State = runtime.State,
                        Event = ctx.Event,
                        Self = ctx.Self,
                        Source = ctx.Source,
                        Target = ctx.Target,
                        Args = ctx.Args,
                        Variables = ctx.Variables,
                        Probes = ctx.Probes,
                        SpellDuration = ctx.SpellDuration,
                    };
                    var result = Actions.ExecuteSharedAction(action, sharedCtx, shared, services);
                    runtime.State = shared.State;
                    runtime.ActionCount = shared.ActionCount;
                    runtime.LimitReached = shared.LimitReached;
                    return result;
                }
        }
    }

    private static (bool Ok, string Reason) ExecuteForEach(JsonObject action, EffectEvaluationContext ctx, ActionRuntime runtime, ActionServices services)
    {
        var over = EffectEval.ResolveValueExpr(action["over"], ctx);
        if (!over.Ok) return (false, over.Reason);
        if (over.Value is not JsonArray itemsArray) return (false, "FOREACH_OVER_NOT_ARRAY");
        var items = itemsArray.Take(J.Int(action, "max")).ToList();
        string? firstFailure = null;
        var asName = J.Str(action, "as");
        foreach (var item in items)
        {
            if (runtime.LimitReached) return (false, "EFFECT_ACTION_LIMIT");
            if (!TryString(item, out var text) || text.Length == 0)
            {
                firstFailure ??= "FOREACH_ITEM_NOT_UNIT_ID";
                continue;
            }
            var variables = new Dictionary<string, JsonNode?>(ctx.Variables) { [asName] = JsonValue.Create(text) };
            foreach (var child in J.ArrAt(action, "actions").OfType<JsonObject>())
            {
                var childContext = ContextFor(runtime, ctx.Event, ctx.Self, ctx.Source, ctx.Target, variables);
                var result = ExecuteAction(child, childContext, runtime, services);
                if (!result.Ok)
                {
                    firstFailure ??= result.Reason;
                    break;
                }
            }
        }
        return firstFailure is not null ? (false, firstFailure) : (true, "");
    }

    public static (JsonObject State, List<JsonObject> Events) ApplyAttachedEffects(JsonObject state, JsonObject ev, DefinitionRegistry? registry, ActionServices services)
    {
        if (registry is null) return (state, new List<JsonObject>());
        var units = J.ArrAt(state, "units").OfType<JsonObject>().ToList();
        if (units.All(unit => J.ArrAt(unit, "effects").Count == 0)) return (state, new List<JsonObject>());
        var candidates = new List<EffectCandidate>();
        for (var unitIndex = 0; unitIndex < units.Count; unitIndex++)
        {
            var unit = units[unitIndex];
            if (J.Str(unit, "status") != "active") continue;
            var effects = J.ArrAt(unit, "effects").OfType<JsonObject>().ToList();
            for (var effectIndex = 0; effectIndex < effects.Count; effectIndex++)
            {
                var instance = effects[effectIndex];
                var definition = registry.Get(J.Str(instance, "effectId"));
                if (definition is null) continue;
                candidates.Add(new EffectCandidate { UnitIndex = unitIndex, EffectIndex = effectIndex, OwnerId = J.Str(unit, "id"), Definition = definition });
            }
        }
        candidates.Sort((a, b) =>
        {
            var pa = a.Definition.ContainsKey("priority") && a.Definition["priority"] is not null ? J.Int(a.Definition, "priority") : 0;
            var pb = b.Definition.ContainsKey("priority") && b.Definition["priority"] is not null ? J.Int(b.Definition, "priority") : 0;
            var priority = pb.CompareTo(pa);
            if (priority != 0) return priority;
            var c = string.CompareOrdinal(J.Str(a.Definition, "id"), J.Str(b.Definition, "id"));
            if (c != 0) return c;
            c = a.UnitIndex.CompareTo(b.UnitIndex);
            if (c != 0) return c;
            return a.EffectIndex.CompareTo(b.EffectIndex);
        });
        var subscriptionCache = new Dictionary<string, List<string>>();
        var refs = RuleUtil.EventRefs(ev);
        var eventKind = J.Str(ev, "kind");
        var workingState = state;
        var allEvents = new List<JsonObject>();
        var triggeredCount = 0;

        foreach (var candidate in candidates)
        {
            var owner = GridRules.FindUnit(workingState, candidate.OwnerId);
            if (owner is null || J.Str(owner, "status") != "active") continue;
            var definition = candidate.Definition;
            if (!subscriptionCache.TryGetValue(J.Str(definition, "id"), out var subscribed))
            {
                subscribed = EffectEval.CollectTriggerEvents(definition["trigger"]);
                subscriptionCache[J.Str(definition, "id")] = subscribed;
            }
            if (!subscribed.Contains(eventKind)) continue;
            if (triggeredCount >= MaxEffectsPerEvent)
            {
                PushEffectSkipped(allEvents, J.Str(definition, "id"), candidate.OwnerId, "EFFECT_EVENT_LIMIT");
                continue;
            }
            var runtime = new ActionRuntime { State = workingState, Events = new List<JsonObject>() };
            var baseContext = ContextFor(runtime, ev, candidate.OwnerId, refs.Source, refs.Target, new Dictionary<string, JsonNode?>());
            var triggerResult = EffectEval.EvaluateTrigger(definition["trigger"], baseContext);
            if (!triggerResult.Ok)
            {
                PushEffectSkipped(runtime.Events, J.Str(definition, "id"), candidate.OwnerId, triggerResult.Reason);
                workingState = runtime.State;
                allEvents.AddRange(runtime.Events);
                continue;
            }
            if (!triggerResult.Value) continue;
            triggeredCount += 1;
            var triggerEventStart = runtime.Events.Count;
            var anyActionApplied = false;
            foreach (var action in J.ArrAt(definition, "actions").OfType<JsonObject>())
            {
                var actionContext = ContextFor(runtime, ev, candidate.OwnerId, refs.Source, refs.Target, new Dictionary<string, JsonNode?>());
                var actionResult = ExecuteAction(action, actionContext, runtime, services);
                if (!actionResult.Ok) PushEffectSkipped(runtime.Events, J.Str(definition, "id"), candidate.OwnerId, actionResult.Reason);
                else anyActionApplied = true;
            }
            if (anyActionApplied)
            {
                runtime.Events.Insert(triggerEventStart, new JsonObject
                {
                    ["kind"] = "EffectTriggered",
                    ["effectId"] = J.Str(definition, "id"),
                    ["effectName"] = J.Str(definition, "name"),
                    ["ownerId"] = candidate.OwnerId,
                    ["sourceId"] = refs.Source,
                    ["targetId"] = refs.Target,
                });
            }
            workingState = runtime.State;
            allEvents.AddRange(runtime.Events);
        }
        return (workingState, allEvents);
    }
}
