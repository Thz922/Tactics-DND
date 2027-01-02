using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

public static class ConditionsMutations
{
    public const int MaxConditionsPerUnit = 32;

    public static JsonObject? ConditionLevelEntry(JsonObject? definition, int level)
    {
        foreach (var entry in J.ArrAt(definition, "levels").OfType<JsonObject>())
        {
            if (J.Int(entry, "level") == level) return entry;
        }
        return null;
    }

    public static int ConditionMaxLevel(JsonObject definition) => J.ArrAt(definition, "levels").Count;

    public static int ConditionLevelOf(JsonObject unit, string conditionId)
    {
        if (!Derive.IsCreature(unit)) return 0;
        var match = J.ArrAt(unit, "conditions").OfType<JsonObject>().FirstOrDefault(entry => J.Str(entry, "conditionId") == conditionId);
        return match is null ? 0 : J.Int(match, "level");
    }

    public static bool ConditionHasVisionBlind(JsonObject unit, DefinitionRegistry? registry)
    {
        if (!Derive.IsCreature(unit) || J.Str(unit, "status") != "active") return false;
        foreach (var instance in J.ArrAt(unit, "conditions").OfType<JsonObject>())
        {
            var definition = registry?.Get(J.Str(instance, "conditionId"));
            if (definition is null) continue;
            var level = ConditionLevelEntry(definition, J.Int(instance, "level"));
            if (level is not null && J.GetObj(level, "vision") is { } vision && J.Bool(vision, "blind")) return true;
        }
        return false;
    }

    private static JsonArray CloneModifiers(JsonNode? modifiers)
    {
        return new JsonArray(J.ArrAt(modifiers, "x").Count == 0 && modifiers is JsonArray arr ? arr.Select(m => m?.DeepClone()).ToArray() : Array.Empty<JsonNode?>());
    }

    private static JsonArray CloneArray(JsonNode? node)
    {
        return node is JsonArray arr ? new JsonArray(arr.Select(item => item?.DeepClone()).ToArray()) : new JsonArray();
    }

    private static string? LevelNameOf(JsonObject definition, int level)
    {
        return ConditionLevelEntry(definition, level) is { } entry ? J.StrOrNull(entry, "name") : null;
    }

    private static JsonObject AppliedEvent(JsonObject unit, JsonObject instance, JsonObject definition)
    {
        return new JsonObject
        {
            ["kind"] = "ConditionApplied",
            ["unitId"] = J.Str(unit, "id"),
            ["instanceId"] = J.Str(instance, "id"),
            ["conditionId"] = J.Str(instance, "conditionId"),
            ["conditionName"] = J.Str(definition, "name"),
            ["level"] = J.Int(instance, "level"),
            ["maxLevel"] = ConditionMaxLevel(definition),
            ["levelName"] = LevelNameOf(definition, J.Int(instance, "level")),
            ["sourceId"] = instance["sourceId"]?.DeepClone(),
            ["duration"] = J.GetObj(instance, "duration")?.DeepClone() ?? new JsonObject(),
        };
    }

    private static JsonObject LevelChangedEvent(JsonObject unit, JsonObject instance, JsonObject definition, int fromLevel)
    {
        return new JsonObject
        {
            ["kind"] = "ConditionLevelChanged",
            ["unitId"] = J.Str(unit, "id"),
            ["instanceId"] = J.Str(instance, "id"),
            ["conditionId"] = J.Str(instance, "conditionId"),
            ["conditionName"] = J.Str(definition, "name"),
            ["fromLevel"] = fromLevel,
            ["toLevel"] = J.Int(instance, "level"),
            ["maxLevel"] = ConditionMaxLevel(definition),
            ["levelName"] = LevelNameOf(definition, J.Int(instance, "level")),
            ["sourceId"] = instance["sourceId"]?.DeepClone(),
        };
    }

    private static JsonObject RemovedEvent(string unitId, JsonObject instance, JsonObject? definition, string reason)
    {
        return new JsonObject
        {
            ["kind"] = "ConditionRemoved",
            ["unitId"] = unitId,
            ["instanceId"] = J.Str(instance, "id"),
            ["conditionId"] = J.Str(instance, "conditionId"),
            ["conditionName"] = definition is null ? J.Str(instance, "conditionId") : J.Str(definition, "name"),
            ["reason"] = reason,
        };
    }

    public static MutationResult ApplyCondition(JsonObject state, DefinitionRegistry? registry, string targetId, string conditionId, string? sourceId, int? level, JsonObject duration)
    {
        var definition = registry?.Get(conditionId);
        if (definition is null) return MutationResult.Fail($"UNKNOWN_CONDITION:{conditionId}");
        var unit = GridRules.FindUnit(state, targetId);
        if (unit is null || !Derive.IsCreature(unit) || J.Str(unit, "status") != "active") return MutationResult.Fail($"CONDITION_TARGET_NOT_ACTIVE:{targetId}");
        var maxLevel = ConditionMaxLevel(definition);
        var defaultLevel = definition.ContainsKey("defaultLevel") && definition["defaultLevel"] is not null ? J.Int(definition, "defaultLevel") : 1;
        var incomingLevel = Math.Min(maxLevel, Math.Max(1, (int)Math.Truncate((double)(level ?? defaultLevel))));
        var existing = J.ArrAt(unit, "conditions").OfType<JsonObject>().FirstOrDefault(entry => J.Str(entry, "conditionId") == conditionId);
        if (existing is not null)
        {
            var stacking = J.GetObj(definition, "stacking");
            var mode = stacking is null ? "replace" : J.Str(stacking, "mode", "replace");
            if (mode == "ignore") return MutationResult.Success(state);
            var nextLevel = incomingLevel;
            var nextSource = sourceId;
            if (mode == "replace")
            {
                nextLevel = incomingLevel;
            }
            else if (mode == "max")
            {
                nextLevel = Math.Max(J.Int(existing, "level"), incomingLevel);
                nextSource = J.Int(existing, "level") > incomingLevel ? J.StrOrNull(existing, "sourceId") : sourceId;
            }
            else if (mode == "add")
            {
                nextLevel = Math.Min(maxLevel, J.Int(existing, "level") + incomingLevel);
                nextSource = J.StrOrNull(existing, "sourceId") ?? sourceId;
            }
            var nextEntry = ConditionLevelEntry(definition, nextLevel) ?? (JsonObject)J.ArrAt(definition, "levels")[0]!;
            var updated = (JsonObject)existing.DeepClone();
            updated["level"] = nextLevel;
            updated["sourceId"] = nextSource;
            updated["modifiers"] = CloneArray(nextEntry["modifiers"]);
            updated["duration"] = duration.DeepClone();
            var nextConditions = new JsonArray();
            foreach (var entry in J.ArrAt(unit, "conditions").OfType<JsonObject>())
            {
                nextConditions.Add(J.Str(entry, "id") == J.Str(existing, "id") ? updated.DeepClone() : entry.DeepClone());
            }
            var nextUnit = (JsonObject)unit.DeepClone();
            nextUnit["conditions"] = nextConditions;
            var nextState = RuleUtil.ReplaceUnit(state, nextUnit);
            var events = nextLevel != J.Int(existing, "level")
                ? new List<JsonObject> { LevelChangedEvent(nextUnit, updated, definition, J.Int(existing, "level")) }
                : new List<JsonObject> { AppliedEvent(nextUnit, updated, definition) };
            return MutationResult.Success(nextState, events);
        }
        if (J.ArrAt(unit, "conditions").Count >= MaxConditionsPerUnit) return MutationResult.Fail("CONDITION_LIMIT");
        var seq = (state.ContainsKey("conditionSeq") && state["conditionSeq"] is not null ? J.Int(state, "conditionSeq") : 0) + 1;
        var entryDef = ConditionLevelEntry(definition, incomingLevel) ?? (JsonObject)J.ArrAt(definition, "levels")[0]!;
        var instance = new JsonObject
        {
            ["id"] = $"condition:{seq}",
            ["conditionId"] = conditionId,
            ["sourceId"] = sourceId,
            ["level"] = incomingLevel,
            ["modifiers"] = CloneArray(entryDef["modifiers"]),
            ["duration"] = duration.DeepClone(),
        };
        var nextUnit2 = (JsonObject)unit.DeepClone();
        var conditions = CloneArray(unit["conditions"]);
        conditions.Add(instance.DeepClone());
        nextUnit2["conditions"] = conditions;
        var nextState2 = RuleUtil.ReplaceUnit(state, nextUnit2);
        nextState2["conditionSeq"] = seq;
        return MutationResult.Success(nextState2, new List<JsonObject> { AppliedEvent(nextUnit2, instance, definition) });
    }

    public static MutationResult ChangeConditionLevel(JsonObject state, DefinitionRegistry? registry, string targetId, string conditionId, string mode, double value)
    {
        var definition = registry?.Get(conditionId);
        if (definition is null) return MutationResult.Fail($"UNKNOWN_CONDITION:{conditionId}");
        var unit = GridRules.FindUnit(state, targetId);
        if (unit is null || !Derive.IsCreature(unit) || J.Str(unit, "status") != "active") return MutationResult.Fail($"CONDITION_TARGET_NOT_ACTIVE:{targetId}");
        var existing = J.ArrAt(unit, "conditions").OfType<JsonObject>().FirstOrDefault(entry => J.Str(entry, "conditionId") == conditionId);
        if (existing is null) return MutationResult.Fail($"CONDITION_NOT_FOUND:{conditionId}");
        var maxLevel = ConditionMaxLevel(definition);
        var rawLevel = mode == "add" ? J.Int(existing, "level") + Math.Truncate(value) : Math.Truncate(value);
        var nextLevel = Math.Min(maxLevel, Math.Max(0, rawLevel));
        if (nextLevel <= 0)
        {
            var nextUnit = (JsonObject)unit.DeepClone();
            nextUnit["conditions"] = new JsonArray(J.ArrAt(unit, "conditions").OfType<JsonObject>()
                .Where(entry => J.Str(entry, "id") != J.Str(existing, "id")).Select(entry => (JsonNode?)entry.DeepClone()).ToArray());
            return MutationResult.Success(RuleUtil.ReplaceUnit(state, nextUnit), new List<JsonObject> { RemovedEvent(J.Str(unit, "id"), existing, definition, "level_zero") });
        }
        if (nextLevel == J.Int(existing, "level")) return MutationResult.Success(state);
        var entry = ConditionLevelEntry(definition, (int)nextLevel) ?? (JsonObject)J.ArrAt(definition, "levels")[0]!;
        var updated = (JsonObject)existing.DeepClone();
        updated["level"] = nextLevel;
        updated["modifiers"] = CloneArray(entry["modifiers"]);
        var nextConditions = new JsonArray();
        foreach (var item in J.ArrAt(unit, "conditions").OfType<JsonObject>())
        {
            nextConditions.Add(J.Str(item, "id") == J.Str(existing, "id") ? updated.DeepClone() : item.DeepClone());
        }
        var nextUnit2 = (JsonObject)unit.DeepClone();
        nextUnit2["conditions"] = nextConditions;
        return MutationResult.Success(RuleUtil.ReplaceUnit(state, nextUnit2), new List<JsonObject> { LevelChangedEvent(nextUnit2, updated, definition, J.Int(existing, "level")) });
    }

    public static MutationResult RemoveCondition(JsonObject state, DefinitionRegistry? registry, string targetId, string conditionId, string reason = "removed")
    {
        var unit = GridRules.FindUnit(state, targetId);
        if (unit is null || !Derive.IsCreature(unit)) return MutationResult.Success(state);
        var existing = J.ArrAt(unit, "conditions").OfType<JsonObject>().FirstOrDefault(entry => J.Str(entry, "conditionId") == conditionId);
        if (existing is null) return MutationResult.Success(state);
        var nextUnit = (JsonObject)unit.DeepClone();
        nextUnit["conditions"] = new JsonArray(J.ArrAt(unit, "conditions").OfType<JsonObject>()
            .Where(entry => J.Str(entry, "id") != J.Str(existing, "id")).Select(entry => (JsonNode?)entry.DeepClone()).ToArray());
        return MutationResult.Success(RuleUtil.ReplaceUnit(state, nextUnit), new List<JsonObject>
        {
            RemovedEvent(J.Str(unit, "id"), existing, registry?.Get(conditionId), reason),
        });
    }

    public static (JsonObject State, List<JsonObject> Events) TickConditionDurations(JsonObject state, DefinitionRegistry? registry, string boundaryKind)
    {
        var events = new List<JsonObject>();
        var changed = false;
        var units = new JsonArray();
        foreach (var unit in J.ArrAt(state, "units").OfType<JsonObject>())
        {
            if (!Derive.IsCreature(unit) || J.ArrAt(unit, "conditions").Count == 0)
            {
                units.Add(unit.DeepClone());
                continue;
            }
            var unitChanged = false;
            var kept = new JsonArray();
            foreach (var instance in J.ArrAt(unit, "conditions").OfType<JsonObject>())
            {
                var duration = J.GetObj(instance, "duration") ?? new JsonObject();
                var remainingNode = duration["remaining"];
                var hasRemaining = duration.ContainsKey("remaining") && remainingNode is not null;
                var kind = J.Str(duration, "kind");
                var matches = hasRemaining && ((boundaryKind == "turn" && kind == "turns") || (boundaryKind == "round" && kind == "rounds"));
                if (!matches)
                {
                    kept.Add(instance.DeepClone());
                    continue;
                }
                var remaining = Math.Max(0, J.Num(duration, "remaining") - 1);
                if (remaining <= 0)
                {
                    unitChanged = true;
                    events.Add(RemovedEvent(J.Str(unit, "id"), instance, registry?.Get(J.Str(instance, "conditionId")), "expired"));
                }
                else
                {
                    unitChanged = true;
                    var updated = (JsonObject)instance.DeepClone();
                    updated["duration"] = new JsonObject { ["kind"] = kind, ["remaining"] = remaining };
                    kept.Add(updated);
                }
            }
            if (!unitChanged)
            {
                units.Add(unit.DeepClone());
                continue;
            }
            changed = true;
            var nextUnit = (JsonObject)unit.DeepClone();
            nextUnit["conditions"] = kept;
            units.Add(nextUnit);
        }
        if (!changed) return (state, events);
        var next = (JsonObject)state.DeepClone();
        next["units"] = units;
        return (next, events);
    }
}
