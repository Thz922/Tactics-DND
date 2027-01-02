using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

public static class AreaRules
{
    private const int MaxAreaRulesPerEvent = 64;

    private static string? ScopedAreaInstanceId(JsonObject ev)
    {
        var kind = J.Str(ev, "kind");
        return kind switch
        {
            "AreaEffectCreated" or "AreaEffectMoved" or "AreaEffectRemoved" => J.StrOrNull(ev, "instanceId"),
            "AreaEntered" or "AreaLeft" or "AreaOverlapped" => J.StrOrNull(ev, "areaInstanceId"),
            _ => null,
        };
    }

    private static JsonObject AreaContextValue(JsonObject state, JsonObject area, JsonObject? definition)
    {
        var units = new JsonArray(AreasMembers.ActiveUnitsInArea(state, area).Select(unit => (JsonNode?)JsonValue.Create(J.Str(unit, "id"))).ToArray());
        var objects = new JsonArray(AreasMembers.ActiveObjectsInArea(state, area).Select(obj => (JsonNode?)JsonValue.Create(J.Str(obj, "id"))).ToArray());
        var duration = J.GetObj(area, "duration") ?? new JsonObject();
        return new JsonObject
        {
            ["id"] = J.Str(area, "id"),
            ["areaId"] = J.Str(area, "areaId"),
            ["name"] = definition is null ? J.Str(area, "areaId") : J.Str(definition, "name"),
            ["sourceId"] = area["sourceId"]?.DeepClone(),
            ["origin"] = J.GetObj(area, "origin")?.DeepClone() ?? new JsonObject(),
            ["cells"] = J.CloneArr(area["cells"]),
            ["units"] = units,
            ["objects"] = objects,
            ["tags"] = J.CloneArr(area["tags"]),
            ["remaining"] = duration["remaining"]?.DeepClone(),
            ["duration"] = duration.DeepClone(),
        };
    }

    public static (JsonObject State, List<JsonObject> Events) ApplyAreaRules(JsonObject state, JsonObject ev, DefinitionRegistry? registry, ActionServices services)
    {
        if (registry is null) return (state, new List<JsonObject>());
        var map = J.GetObj(state, "map");
        var initialAreas = J.ArrAt(map, "areas").OfType<JsonObject>().ToList();
        if (initialAreas.Count == 0) return (state, new List<JsonObject>());
        var kind = J.Str(ev, "kind");
        string? scopeId = kind switch
        {
            "AreaEffectCreated" or "AreaEffectMoved" or "AreaEffectRemoved" => J.StrOrNull(ev, "instanceId"),
            "AreaEntered" or "AreaLeft" or "AreaOverlapped" => J.StrOrNull(ev, "areaInstanceId"),
            _ => null,
        };
        var isScoped = kind is "AreaEffectCreated" or "AreaEffectMoved" or "AreaEffectRemoved" or "AreaEntered" or "AreaLeft" or "AreaOverlapped";
        var candidateIds = initialAreas.Where(area => !isScoped || J.Str(area, "id") == scopeId).Select(area => J.Str(area, "id")).ToList();
        if (candidateIds.Count == 0) return (state, new List<JsonObject>());
        var refs = RuleUtil.EventRefs(ev);
        var workingState = state;
        var allEvents = new List<JsonObject>();
        var triggered = 0;

        foreach (var areaId in candidateIds)
        {
            var workingMap = J.GetObj(workingState, "map");
            var area = J.ArrAt(workingMap, "areas").OfType<JsonObject>().FirstOrDefault(entry => J.Str(entry, "id") == areaId);
            if (area is null) continue;
            var definition = registry.Get(J.Str(area, "areaId"));
            if (definition is null) continue;
            foreach (var rule in J.ArrAt(definition, "rules").OfType<JsonObject>())
            {
                var runtime = Actions.NewSharedActionRuntime(workingState, new List<JsonObject>());
                var variables = new Dictionary<string, JsonNode?> { ["area"] = AreaContextValue(runtime.State, area, definition) };
                var ctx = new EffectEvaluationContext
                {
                    State = runtime.State,
                    Event = ev,
                    Self = J.Str(area, "id"),
                    Source = J.StrOrNull(area, "sourceId") ?? refs.Source,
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
                    runtime.Events.Add(new JsonObject { ["kind"] = "EffectSkipped", ["effectId"] = ruleKey, ["ownerId"] = J.Str(area, "id"), ["reason"] = triggerResult.Reason });
                    workingState = runtime.State;
                    allEvents.AddRange(runtime.Events);
                    continue;
                }
                if (!triggerResult.Value) continue;
                if (triggered >= MaxAreaRulesPerEvent)
                {
                    runtime.Events.Add(new JsonObject { ["kind"] = "EffectSkipped", ["effectId"] = ruleKey, ["ownerId"] = J.Str(area, "id"), ["reason"] = "AREA_RULE_EVENT_LIMIT" });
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
                        Self = J.Str(area, "id"),
                        Source = J.StrOrNull(area, "sourceId") ?? refs.Source,
                        Target = refs.Target,
                        Args = new JsonObject(),
                        Variables = variables,
                        Probes = DndProbes.Registry,
                        SpellDuration = null,
                    };
                    var result = Actions.ExecuteSharedAction(action, currentCtx, runtime, services);
                    if (!result.Ok)
                    {
                        runtime.Events.Add(new JsonObject { ["kind"] = "EffectSkipped", ["effectId"] = ruleKey, ["ownerId"] = J.Str(area, "id"), ["reason"] = result.Reason });
                    }
                }
                workingState = runtime.State;
                allEvents.AddRange(runtime.Events);
            }
        }
        return (workingState, allEvents);
    }
}
