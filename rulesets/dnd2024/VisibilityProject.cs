using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

public static class VisibilityProject
{
    public static JsonObject BuildFogView(JsonObject state, CompiledMap map, DeriveContent? content = null)
    {
        var memory = J.GetObj(state, "fog") ?? VisibilityMemory.EmptyFogMemory();
        var coverageByKey = new Dictionary<string, double>();
        foreach (var cell in J.ArrAt(memory, "visibleCells").OfType<JsonObject>())
        {
            coverageByKey[VisibilitySight.VisibilityCellKey(J.Int(cell, "x"), J.Int(cell, "y"), J.Int(cell, "z"))] = J.Num(cell, "coverage");
        }
        var exploredKeys = new HashSet<string>(J.ArrAt(memory, "explored").OfType<JsonObject>()
            .Select(cell => VisibilitySight.VisibilityCellKey((int)J.Num(cell, "x"), (int)J.Num(cell, "y"), (int)GridRules.ZOf(cell))));
        var cells = new JsonArray();
        foreach (var layer in map.Layers.OrderBy(layer => layer.Z))
        {
            for (var y = 0; y < layer.Height; y++)
            {
                for (var x = 0; x < layer.Width; x++)
                {
                    var key = VisibilitySight.VisibilityCellKey(x, y, layer.Z);
                    var coverage = coverageByKey.TryGetValue(key, out var value) ? value : 0;
                    var stateName = coverage > 0 ? "visible" : exploredKeys.Contains(key) ? "remembered" : "unseen";
                    cells.Add(new JsonObject
                    {
                        ["x"] = x,
                        ["y"] = y,
                        ["z"] = layer.Z,
                        ["state"] = stateName,
                        ["coverage"] = stateName == "visible" ? Math.Max(0, Math.Min(1, coverage)) : 0,
                    });
                }
            }
        }
        var visibleUnitIds = new HashSet<string>(J.ArrAt(memory, "visibleUnitIds").Select(id => J.NodeStr(id)));
        var unitsById = new Dictionary<string, JsonObject>();
        foreach (var unit in J.ArrAt(state, "units").OfType<JsonObject>()) unitsById[J.Str(unit, "id")] = unit;
        var units = new JsonArray();
        foreach (var unit in J.ArrAt(state, "units").OfType<JsonObject>())
        {
            if (!visibleUnitIds.Contains(J.Str(unit, "id"))) continue;
            units.Add(new JsonObject { ["unitId"] = J.Str(unit, "id"), ["knowledge"] = "visible", ["profile"] = VisibilityMemory.FogUnitProfile(unit) });
        }
        foreach (var profile in J.ArrAt(memory, "lastSeenUnits").OfType<JsonObject>())
        {
            var id = J.Str(profile, "unitId");
            if (visibleUnitIds.Contains(id)) continue;
            if (!unitsById.ContainsKey(id)) continue;
            var copy = (JsonObject)profile.DeepClone();
            copy["position"] = J.GetObj(profile, "position")?.DeepClone();
            units.Add(new JsonObject { ["unitId"] = id, ["knowledge"] = "remembered", ["profile"] = copy });
        }
        var sortedUnits = units.OfType<JsonObject>().OrderBy(u => J.Str(u, "unitId"), StringComparer.Ordinal).Select(u => (JsonNode?)u.DeepClone()).ToArray();

        var mapState = J.GetObj(state, "map")!;
        var objectsById = new Dictionary<string, JsonObject>();
        foreach (var obj in J.ArrAt(mapState, "objects").OfType<JsonObject>()) objectsById[J.Str(obj, "id")] = obj;
        var objects = new List<JsonObject>();
        var visibleObjectIds = new HashSet<string>(J.ArrAt(memory, "visibleObjectIds").Select(id => J.NodeStr(id)));
        foreach (var idNode in J.ArrAt(memory, "visibleObjectIds"))
        {
            var id = J.NodeStr(idNode);
            if (objectsById.TryGetValue(id, out var obj)) objects.Add(VisibilityMemory.FogObjectSnapshot(obj));
        }
        foreach (var snapshot in J.ArrAt(memory, "lastSeenObjects").OfType<JsonObject>())
        {
            if (visibleObjectIds.Contains(J.Str(snapshot, "id"))) continue;
            objects.Add((JsonObject)snapshot.DeepClone());
        }
        var sortedObjects = objects.OrderBy(o => J.Str(o, "id"), StringComparer.Ordinal).Select(o => (JsonNode?)o.DeepClone()).ToArray();

        var revealed = new HashSet<string>(J.ArrAt(memory, "revealedInitiative").Select(id => J.NodeStr(id)));
        var knownInitiative = new JsonArray();
        foreach (var idNode in J.ArrAt(state, "order"))
        {
            var unitId = J.NodeStr(idNode);
            if (unitsById.TryGetValue(unitId, out var unit) && (J.Str(unit, "faction") == "party" || revealed.Contains(unitId))) knownInitiative.Add(unitId);
        }

        var areas = new JsonArray();
        foreach (var area in J.ArrAt(mapState, "areas").OfType<JsonObject>())
        {
            var visibleCells = new JsonArray();
            foreach (var cell in J.ArrAt(area, "cells").OfType<JsonObject>())
            {
                var key = VisibilitySight.VisibilityCellKey(J.Int(cell, "x"), J.Int(cell, "y"), (int)GridRules.ZOf(cell));
                if ((coverageByKey.TryGetValue(key, out var cov) ? cov : 0) > 0)
                {
                    visibleCells.Add(new JsonObject { ["x"] = J.Num(cell, "x"), ["y"] = J.Num(cell, "y"), ["z"] = GridRules.ZOf(cell) });
                }
            }
            if (visibleCells.Count > 0)
            {
                areas.Add(new JsonObject { ["areaInstanceId"] = J.Str(area, "id"), ["areaId"] = J.Str(area, "areaId"), ["cells"] = visibleCells });
            }
        }
        var objectBackpacks = new JsonArray();
        foreach (var obj in J.ArrAt(mapState, "objects").OfType<JsonObject>().OrderBy(obj => J.Str(obj, "id"), StringComparer.Ordinal))
        {
            if (J.GetObj(obj, "backpack") is not JsonObject objectBackpack) continue;
            objectBackpacks.Add(new JsonObject
            {
                ["objectId"] = J.Str(obj, "id"),
                ["entries"] = Derive.BackpackEntries(objectBackpack, content),
            });
        }
        return new JsonObject
        {
            ["cells"] = cells,
            ["units"] = new JsonArray(sortedUnits),
            ["objects"] = new JsonArray(sortedObjects),
            ["areas"] = areas,
            ["knownInitiative"] = knownInitiative,
            ["revealedInitiative"] = J.CloneArr(memory["revealedInitiative"]),
            ["objectBackpacks"] = objectBackpacks,
        };
    }

    private static bool ArrayContains(JsonNode? array, string? unitId)
    {
        if (unitId is null) return false;
        return (array as JsonArray ?? new JsonArray()).Any(item => J.NodeStrOrNull(item) == unitId);
    }

    private static JsonObject EmptyMemory()
    {
        return new JsonObject { ["visibleUnitIds"] = new JsonArray(), ["visibleCells"] = new JsonArray() };
    }

    private static bool CellFullyObservedIn(JsonObject memory, JsonNode? position)
    {
        var x = (int)Math.Floor(J.Num(position, "x") + 0.5 + 1e-12);
        var y = (int)Math.Floor(J.Num(position, "y") + 0.5 + 1e-12);
        var pz = GridRules.ZOf(position);
        var zs = J.ArrAt(memory, "visibleCells").OfType<JsonObject>().Select(cell => J.Int(cell, "z")).Distinct().OrderBy(z => z).ToList();
        var z = zs.Count > 0 ? zs[0] : 1;
        foreach (var candidate in zs) if (candidate <= pz + 1e-9) z = candidate;
        return J.ArrAt(memory, "visibleCells").OfType<JsonObject>().Any(cell =>
            J.Num(cell, "coverage") >= 1 - 1e-9 && J.Int(cell, "x") == x && J.Int(cell, "y") == y && J.Int(cell, "z") == z);
    }

    private static bool CellObservedIn(JsonObject memory, JsonNode? position)
    {
        var x = (int)Math.Floor(J.Num(position, "x") + 0.5 + 1e-12);
        var y = (int)Math.Floor(J.Num(position, "y") + 0.5 + 1e-12);
        var pz = GridRules.ZOf(position);
        var zs = J.ArrAt(memory, "visibleCells").OfType<JsonObject>().Select(cell => J.Int(cell, "z")).Distinct().OrderBy(z => z).ToList();
        var z = zs.Count > 0 ? zs[0] : 1;
        foreach (var candidate in zs) if (candidate <= pz + 1e-9) z = candidate;
        return J.ArrAt(memory, "visibleCells").OfType<JsonObject>().Any(cell =>
            J.Num(cell, "coverage") > 0 && J.Int(cell, "x") == x && J.Int(cell, "y") == y && J.Int(cell, "z") == z);
    }

    private static JsonObject RedactedAim(JsonObject aim)
    {
        var requested = (JsonObject)J.GetObj(aim, "requested")!.DeepClone();
        return new JsonObject
        {
            ["method"] = J.Str(aim, "method"),
            ["requested"] = requested.DeepClone(),
            ["impact"] = requested.DeepClone(),
            ["impactEdge"] = null,
            ["blockedBy"] = null,
            ["trajectory"] = new JsonArray(),
        };
    }

    private static bool IsCellVisible(JsonObject prev, JsonObject next, JsonNode? cell)
    {
        return CellObservedIn(prev, cell) || CellObservedIn(next, cell);
    }

    public static List<JsonObject> ProjectFogEvents(JsonObject previousState, JsonObject nextState, List<JsonObject> events)
    {
        var prev = J.GetObj(previousState, "fog") ?? EmptyMemory();
        var next = J.GetObj(nextState, "fog") ?? EmptyMemory();
        var observed = new HashSet<string>(J.ArrAt(prev, "visibleUnitIds").Select(id => J.NodeStr(id)));
        foreach (var id in J.ArrAt(next, "visibleUnitIds")) observed.Add(J.NodeStr(id));
        var partyIds = new HashSet<string>(J.ArrAt(nextState, "units").OfType<JsonObject>().Where(u => J.Str(u, "faction") == "party").Select(u => J.Str(u, "id")));
        bool IsObserved(string? unitId) => !string.IsNullOrEmpty(unitId) && (partyIds.Contains(unitId!) || observed.Contains(unitId!));
        var output = new List<JsonObject>();

        foreach (var raw in events)
        {
            var kind = J.Str(raw, "kind");
            switch (kind)
            {
                case "Moved":
                    {
                        var unitId = J.StrOrNull(raw, "unitId") ?? "";
                        var was = ArrayContains(prev["visibleUnitIds"], unitId) || partyIds.Contains(unitId);
                        var now = ArrayContains(next["visibleUnitIds"], unitId) || partyIds.Contains(unitId);
                        if (was && now) output.Add((JsonObject)raw.DeepClone());
                        break;
                    }
                case "TurnStarted":
                case "TurnEnded":
                case "RoundStarted":
                case "RoundEnded":
                case "EncounterStarted":
                case "EncounterEnded":
                case "InitiativeRolled":
                    {
                        var unitId = J.StrOrNull(raw, "unitId");
                        if (unitId is null || IsObserved(unitId)) output.Add((JsonObject)raw.DeepClone());
                        break;
                    }
                case "AttackAimed":
                    {
                        var attackerId = J.StrOrNull(raw, "attackerId") ?? "";
                        if (!IsObserved(attackerId)) break;
                        var targetId = J.StrOrNull(raw, "targetId");
                        var aim = J.GetObj(raw, "aim")!;
                        var requested = J.GetObj(aim, "requested");
                        var impact = J.GetObj(aim, "impact");
                        var requestKnown = CellFullyObservedIn(prev, requested) || CellFullyObservedIn(next, requested);
                        var impactKnown = CellObservedIn(prev, impact) || CellObservedIn(next, impact);
                        var hiddenTarget = targetId is not null && !IsObserved(targetId);
                        if (hiddenTarget || !requestKnown || !impactKnown)
                        {
                            var clone = (JsonObject)raw.DeepClone();
                            clone["targetId"] = null;
                            clone["aim"] = RedactedAim(aim);
                            clone["resultHidden"] = true;
                            output.Add(clone);
                        }
                        else output.Add((JsonObject)raw.DeepClone());
                        break;
                    }
                case "AttackRolled":
                    if (IsObserved(J.StrOrNull(raw, "attackerId")) && IsObserved(J.StrOrNull(raw, "targetId"))) output.Add((JsonObject)raw.DeepClone());
                    break;
                case "SpellCast":
                    {
                        var casterId = J.StrOrNull(raw, "casterId") ?? "";
                        if (!IsObserved(casterId)) break;
                        var targets = new JsonArray(J.ArrAt(raw, "targets").Where(id => IsObserved(J.NodeStrOrNull(id))).Select(id => id?.DeepClone()).ToArray());
                        var clone = (JsonObject)raw.DeepClone();
                        clone["targets"] = targets;
                        output.Add(clone);
                        break;
                    }
                case "ItemUsed":
                    {
                        var userId = J.StrOrNull(raw, "unitId") ?? "";
                        if (!IsObserved(userId)) break;
                        var targets = new JsonArray(J.ArrAt(raw, "targets").Where(id => IsObserved(J.NodeStrOrNull(id))).Select(id => id?.DeepClone()).ToArray());
                        var clone = (JsonObject)raw.DeepClone();
                        clone["targets"] = targets;
                        output.Add(clone);
                        break;
                    }
                case "SpellAttackRolled":
                case "SavingThrowRolled":
                    if (IsObserved(J.StrOrNull(raw, "casterId")) && IsObserved(J.StrOrNull(raw, "targetId"))) output.Add((JsonObject)raw.DeepClone());
                    break;
                case "DamageDealt":
                case "HealingDone":
                    if (IsObserved(J.StrOrNull(raw, "sourceId")) && IsObserved(J.StrOrNull(raw, "targetId"))) output.Add((JsonObject)raw.DeepClone());
                    break;
                case "UnitDied":
                    if (IsObserved(J.StrOrNull(raw, "unitId"))) output.Add((JsonObject)raw.DeepClone());
                    break;
                case "EffectTriggered":
                    if (IsObserved(J.StrOrNull(raw, "sourceId")) || IsObserved(J.StrOrNull(raw, "targetId")) || IsObserved(J.StrOrNull(raw, "ownerId"))) output.Add((JsonObject)raw.DeepClone());
                    break;
                case "ConditionApplied":
                case "ConditionLevelChanged":
                case "ConditionRemoved":
                    if (IsObserved(J.StrOrNull(raw, "unitId"))) output.Add((JsonObject)raw.DeepClone());
                    break;
                case "AreaEffectCreated":
                case "AreaEffectMoved":
                case "AreaEffectRemoved":
                    {
                        var cells = new JsonArray(J.ArrAt(raw, "cells").Where(cell => IsCellVisible(prev, next, cell)).Select(cell => cell?.DeepClone()).ToArray());
                        if (cells.Count > 0)
                        {
                            var clone = (JsonObject)raw.DeepClone();
                            clone["cells"] = cells;
                            output.Add(clone);
                        }
                        break;
                    }
                case "AreaEntered":
                case "AreaLeft":
                    {
                        var cell = raw["cell"];
                        var cellVisible = cell is not null && IsCellVisible(prev, next, cell);
                        bool occupantVisible;
                        var unitIdNode = raw["unitId"];
                        var objectIdNode = raw["objectId"];
                        if (unitIdNode is not null) occupantVisible = IsObserved(J.NodeStrOrNull(unitIdNode));
                        else if (objectIdNode is not null) occupantVisible = cellVisible;
                        else occupantVisible = false;
                        if (cellVisible && occupantVisible) output.Add((JsonObject)raw.DeepClone());
                        break;
                    }
                case "AreaOverlapped":
                    {
                        bool ObservedArea(string? instanceId)
                        {
                            if (string.IsNullOrEmpty(instanceId)) return false;
                            foreach (var source in new[] { previousState, nextState })
                            {
                                var areas = J.ArrAt(J.GetObj(source, "map"), "areas");
                                var area = areas.OfType<JsonObject>().FirstOrDefault(entry => J.Str(entry, "id") == instanceId);
                                if (area is not null && J.ArrAt(area, "cells").Any(cell => IsCellVisible(prev, next, cell))) return true;
                            }
                            return false;
                        }
                        if (ObservedArea(J.StrOrNull(raw, "areaInstanceId")) || ObservedArea(J.StrOrNull(raw, "otherAreaInstanceId"))) output.Add((JsonObject)raw.DeepClone());
                        break;
                    }
                case "ObjectDamaged":
                case "ObjectDestroyed":
                    {
                        var objectId = J.StrOrNull(raw, "objectId");
                        if (string.IsNullOrEmpty(objectId)) break;
                        JsonObject? FindObjectCell(JsonObject stateSource)
                        {
                            var objects = J.ArrAt(J.GetObj(stateSource, "map"), "objects");
                            var obj = objects.OfType<JsonObject>().FirstOrDefault(entry => J.Str(entry, "id") == objectId);
                            return obj is null ? null : new JsonObject { ["x"] = J.Num(obj, "x"), ["y"] = J.Num(obj, "y"), ["z"] = J.Num(obj, "z") };
                        }
                        var cell = FindObjectCell(previousState) ?? FindObjectCell(nextState);
                        if (cell is not null && (CellObservedIn(prev, cell) || CellObservedIn(next, cell))) output.Add((JsonObject)raw.DeepClone());
                        break;
                    }
                default:
                    output.Add((JsonObject)raw.DeepClone());
                    break;
            }
        }
        return output;
    }

    public static bool CellFullyVisible(JsonObject state, JsonNode? position)
    {
        var z = GridRules.ZOf(position);
        var fog = J.GetObj(state, "fog");
        return J.ArrAt(fog, "visibleCells").OfType<JsonObject>().Any(cell => J.Num(cell, "x") == J.Num(position, "x") && J.Num(cell, "y") == J.Num(position, "y") && J.Num(cell, "z") == z && J.Num(cell, "coverage") >= 1);
    }

    public static double CellCoverage(JsonObject state, JsonNode? position)
    {
        var z = GridRules.ZOf(position);
        var cell = J.ArrAt(J.GetObj(state, "fog"), "visibleCells").OfType<JsonObject>().FirstOrDefault(entry => J.Num(entry, "x") == J.Num(position, "x") && J.Num(entry, "y") == J.Num(position, "y") && J.Num(entry, "z") == z);
        return cell is null ? 0 : J.Num(cell, "coverage");
    }

    public static string MapLightingAt(CompiledMap map, JsonNode? position)
    {
        var layer = map.Layers.FirstOrDefault(entry => entry.Z == (int)GridRules.ZOf(position));
        return layer is null ? "bright" : MapContract.LightingAt(layer, (int)J.Num(position, "x"), (int)J.Num(position, "y"));
    }
}
