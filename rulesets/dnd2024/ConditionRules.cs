using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

public static class ConditionRules
{
    private const int MaxConditionRulesPerEvent = 64;

    private static JsonObject ConditionVariable(JsonObject definition, JsonObject instance)
    {
        var entry = ConditionsMutations.ConditionLevelEntry(definition, J.Int(instance, "level"));
        return new JsonObject
        {
            ["instanceId"] = J.Str(instance, "id"),
            ["conditionId"] = J.Str(instance, "conditionId"),
            ["level"] = J.Int(instance, "level"),
            ["maxLevel"] = J.ArrAt(definition, "levels").Count,
            ["name"] = J.Str(definition, "name"),
            ["levelName"] = entry is null ? null : J.StrOrNull(entry, "name"),
            ["sourceId"] = instance["sourceId"]?.DeepClone(),
            ["duration"] = J.GetObj(instance, "duration")?.DeepClone() ?? new JsonObject(),
        };
    }

    public static (JsonObject State, List<JsonObject> Events) ApplyConditionRules(JsonObject state, JsonObject ev, DefinitionRegistry? registry, ActionServices services)
    {
        if (registry is null) return (state, new List<JsonObject>());
        var targets = new List<(string UnitId, string InstanceId)>();
        foreach (var unit in J.ArrAt(state, "units").OfType<JsonObject>())
        {
            if (!Derive.IsCreature(unit) || J.Str(unit, "status") != "active") continue;
            foreach (var instance in J.ArrAt(unit, "conditions").OfType<JsonObject>())
            {
                targets.Add((J.Str(unit, "id"), J.Str(instance, "id")));
            }
        }
        if (targets.Count == 0) return (state, new List<JsonObject>());
        var refs = RuleUtil.EventRefs(ev);
        var workingState = state;
        var allEvents = new List<JsonObject>();
        var triggered = 0;

        foreach (var target in targets)
        {
            var unit = GridRules.FindUnit(workingState, target.UnitId);
            if (unit is null || !Derive.IsCreature(unit) || J.Str(unit, "status") != "active") continue;
            var instance = J.ArrAt(unit, "conditions").OfType<JsonObject>().FirstOrDefault(entry => J.Str(entry, "id") == target.InstanceId);
            if (instance is null) continue;
            var definition = registry.Get(J.Str(instance, "conditionId"));
            if (definition is null) continue;
            var levelEntry = ConditionsMutations.ConditionLevelEntry(definition, J.Int(instance, "level"));
            if (levelEntry is null) continue;
            foreach (var rule in J.ArrAt(levelEntry, "rules").OfType<JsonObject>())
            {
                var runtime = Actions.NewSharedActionRuntime(workingState, new List<JsonObject>());
                var variables = new Dictionary<string, JsonNode?> { ["condition"] = ConditionVariable(definition, instance) };
                var ctx = new EffectEvaluationContext
                {
                    State = runtime.State,
                    Event = ev,
                    Self = target.UnitId,
                    Source = J.StrOrNull(instance, "sourceId") ?? refs.Source,
                    Target = refs.Target,
                    Args = new JsonObject(),
                    Variables = variables,
                    Probes = DndProbes.Registry,
                    SpellDuration = null,
                };
                var triggerResult = EffectEval.EvaluateTrigger(rule["trigger"], ctx);
                var ruleKey = $"{J.Str(definition, "id")}#{J.Str(rule, "id")}";
                if (!triggerResult.Ok)
                {
                    runtime.Events.Add(new JsonObject { ["kind"] = "EffectSkipped", ["effectId"] = ruleKey, ["ownerId"] = target.UnitId, ["reason"] = triggerResult.Reason });
                    workingState = runtime.State;
                    allEvents.AddRange(runtime.Events);
                    continue;
                }
                if (!triggerResult.Value) continue;
                if (triggered >= MaxConditionRulesPerEvent)
                {
                    runtime.Events.Add(new JsonObject { ["kind"] = "EffectSkipped", ["effectId"] = ruleKey, ["ownerId"] = target.UnitId, ["reason"] = "CONDITION_RULE_EVENT_LIMIT" });
                    allEvents.AddRange(runtime.Events);
                    continue;
                }
                triggered += 1;
                foreach (var action in J.ArrAt(rule, "actions").OfType<JsonObject>())
                {
                    var currentCtx = new EffectEvaluationContext
                    {
                        State = runtime.State,
                        Event = ev,
                        Self = target.UnitId,
                        Source = J.StrOrNull(instance, "sourceId") ?? refs.Source,
                        Target = refs.Target,
                        Args = new JsonObject(),
                        Variables = variables,
                        Probes = DndProbes.Registry,
                        SpellDuration = null,
                    };
                    var result = Actions.ExecuteSharedAction(action, currentCtx, runtime, services);
                    if (!result.Ok)
                    {
                        runtime.Events.Add(new JsonObject { ["kind"] = "EffectSkipped", ["effectId"] = ruleKey, ["ownerId"] = target.UnitId, ["reason"] = result.Reason });
                    }
                }
                workingState = runtime.State;
                allEvents.AddRange(runtime.Events);
            }
        }
        return (workingState, allEvents);
    }
}
