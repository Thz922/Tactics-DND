using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

public static class VisibilityMemory
{
    public static JsonObject EmptyFogMemory()
    {
        return new JsonObject
        {
            ["visibleCells"] = new JsonArray(),
            ["visibleUnitIds"] = new JsonArray(),
            ["visibleObjectIds"] = new JsonArray(),
            ["explored"] = new JsonArray(),
            ["lastSeenUnits"] = new JsonArray(),
            ["lastSeenObjects"] = new JsonArray(),
            ["revealedInitiative"] = new JsonArray(),
        };
    }

    private static int SortPositionKey(JsonNode? a, JsonNode? b)
    {
        var c = GridRules.ZOf(a).CompareTo(GridRules.ZOf(b));
        if (c != 0) return c;
        c = J.Num(a, "y").CompareTo(J.Num(b, "y"));
        if (c != 0) return c;
        return J.Num(a, "x").CompareTo(J.Num(b, "x"));
    }

    public static bool SamePosition(JsonNode? a, JsonNode? b)
    {
        return J.Num(a, "x") == J.Num(b, "x") && J.Num(a, "y") == J.Num(b, "y") && GridRules.ZOf(a) == GridRules.ZOf(b);
    }

    public static JsonObject FogUnitProfile(JsonObject unit)
    {
        var equipment = new JsonArray();
        if (Derive.IsCreature(unit))
        {
            foreach (var equipped in J.ArrAt(unit, "equipment").OfType<JsonObject>())
            {
                equipment.Add(new JsonObject { ["slot"] = J.Str(equipped, "slot"), ["name"] = J.Str(equipped, "name") });
            }
        }
        return new JsonObject
        {
            ["unitId"] = J.Str(unit, "id"),
            ["name"] = J.Str(unit, "name"),
            ["faction"] = J.Str(unit, "faction"),
            ["tier"] = J.Str(unit, "tier"),
            ["size"] = J.Str(unit, "size"),
            ["contentId"] = J.Str(unit, "contentId"),
            ["status"] = J.Str(unit, "status"),
            ["position"] = RuleUtil.PositionOf(J.GetObj(unit, "position")),
            ["equipment"] = equipment,
        };
    }

    public static JsonObject FogObjectSnapshot(JsonObject obj)
    {
        return new JsonObject
        {
            ["id"] = J.Str(obj, "id"),
            ["objectId"] = J.Str(obj, "objectId"),
            ["contentVersion"] = J.Int(obj, "contentVersion"),
            ["x"] = J.Int(obj, "x"),
            ["y"] = J.Int(obj, "y"),
            ["z"] = J.Int(obj, "z"),
            ["edge"] = J.StrOrNull(obj, "edge"),
            ["status"] = J.Str(obj, "status"),
            ["open"] = obj["open"]?.DeepClone(),
            ["locked"] = obj["locked"]?.DeepClone(),
        };
    }

    public static JsonObject UpdateFogMemory(JsonObject previousState, JsonObject nextState, List<JsonObject> events, CompiledMap map, DefinitionRegistry? conditions = null, DefinitionRegistry? areaEffects = null)
    {
        var previous = J.GetObj(previousState, "fog") ?? J.GetObj(nextState, "fog") ?? EmptyFogMemory();
        var visibility = VisibilitySight.ComputePartyVisibility(nextState, map, conditions, areaEffects);
        var explored = new Dictionary<string, JsonObject>();
        foreach (var cell in J.ArrAt(previous, "explored").OfType<JsonObject>())
        {
            var normalized = RuleUtil.PositionOf(cell);
            explored[VisibilitySight.VisibilityCellKey(J.Int(cell, "x"), J.Int(cell, "y"), (int)GridRules.ZOf(cell))] = normalized;
        }
        foreach (var cell in visibility.Cells)
        {
            explored[VisibilitySight.VisibilityCellKey(J.Int(cell, "x"), J.Int(cell, "y"), J.Int(cell, "z"))] = new JsonObject
            {
                ["x"] = J.Int(cell, "x"),
                ["y"] = J.Int(cell, "y"),
                ["z"] = J.Int(cell, "z"),
            };
        }

        var visibleUnitIds = new HashSet<string>(visibility.VisibleUnitIds);
        var lastSeenUnitMap = new Dictionary<string, JsonObject>();
        foreach (var profile in J.ArrAt(previous, "lastSeenUnits").OfType<JsonObject>()) lastSeenUnitMap[J.Str(profile, "unitId")] = profile;
        foreach (var unit in J.ArrAt(nextState, "units").OfType<JsonObject>())
        {
            if (visibleUnitIds.Contains(J.Str(unit, "id"))) lastSeenUnitMap[J.Str(unit, "id")] = FogUnitProfile(unit);
        }

        var visibleObjectIds = new HashSet<string>(visibility.VisibleObjectIds);
        var lastSeenObjectMap = new Dictionary<string, JsonObject>();
        foreach (var snapshot in J.ArrAt(previous, "lastSeenObjects").OfType<JsonObject>()) lastSeenObjectMap[J.Str(snapshot, "id")] = snapshot;
        var nextMap = J.GetObj(nextState, "map")!;
        foreach (var obj in J.ArrAt(nextMap, "objects").OfType<JsonObject>())
        {
            if (visibleObjectIds.Contains(J.Str(obj, "id"))) lastSeenObjectMap[J.Str(obj, "id")] = FogObjectSnapshot(obj);
        }

        var previousVisibleUnits = new HashSet<string>(J.ArrAt(previous, "visibleUnitIds").Select(id => J.NodeStr(id)));
        var previousVisibleCells = new HashSet<string>(J.ArrAt(previous, "visibleCells").OfType<JsonObject>()
            .Where(cell => J.Num(cell, "coverage") > 0)
            .Select(cell => VisibilitySight.VisibilityCellKey(J.Int(cell, "x"), J.Int(cell, "y"), J.Int(cell, "z"))));
        var nextVisibleCells = new HashSet<string>(visibility.Cells.Select(cell => VisibilitySight.VisibilityCellKey(J.Int(cell, "x"), J.Int(cell, "y"), J.Int(cell, "z"))));
        var revealed = new HashSet<string>(J.ArrAt(previous, "revealedInitiative").Select(id => J.NodeStr(id)));
        var unitFaction = new Dictionary<string, string>();
        foreach (var unit in J.ArrAt(nextState, "units").OfType<JsonObject>()) unitFaction[J.Str(unit, "id")] = J.Str(unit, "faction");
        bool CellObserved(JsonNode? cell)
        {
            var key = VisibilitySight.VisibilityCellKey((int)J.Num(cell, "x"), (int)J.Num(cell, "y"), (int)GridRules.ZOf(cell));
            return previousVisibleCells.Contains(key) || nextVisibleCells.Contains(key);
        }
        void Reveal(string? unitId, List<JsonObject>? extraPositions = null)
        {
            if (string.IsNullOrEmpty(unitId) || !unitFaction.TryGetValue(unitId!, out var faction)) return;
            if (faction == "party") return;
            if (previousVisibleUnits.Contains(unitId!) || visibleUnitIds.Contains(unitId!) || (extraPositions is not null && extraPositions.Any(CellObserved))) revealed.Add(unitId!);
        }

        foreach (var ev in events)
        {
            var kind = J.Str(ev, "kind");
            switch (kind)
            {
                case "Moved":
                    {
                        var positions = J.ArrAt(ev, "path").OfType<JsonObject>().Select(p => (JsonObject)p.DeepClone()).ToList();
                        var unitId = J.Str(ev, "unitId");
                        var prevUnit = GridRules.FindUnit(previousState, unitId);
                        if (prevUnit is not null) positions.Insert(0, (JsonObject)J.GetObj(prevUnit, "position")!.DeepClone());
                        Reveal(unitId, positions);
                        break;
                    }
                case "AttackAimed":
                case "AttackRolled":
                    Reveal(J.StrOrNull(ev, "attackerId"));
                    break;
                case "SpellCast":
                    Reveal(J.StrOrNull(ev, "casterId"));
                    break;
                case "ItemUsed":
                    Reveal(J.StrOrNull(ev, "unitId"));
                    break;
                case "TurnEnded":
                    Reveal(J.StrOrNull(ev, "unitId"));
                    break;
            }
        }

        var lastSeenUnits = new JsonArray(lastSeenUnitMap.Values.OrderBy(p => J.Str(p, "unitId"), StringComparer.Ordinal).Select(p => (JsonNode?)p.DeepClone()).ToArray());
        var lastSeenObjects = new JsonArray(lastSeenObjectMap.Values.OrderBy(p => J.Str(p, "id"), StringComparer.Ordinal).Select(p => (JsonNode?)p.DeepClone()).ToArray());
        var exploredSorted = new JsonArray(explored.Values.OrderBy(p => p, Comparer<JsonObject>.Create(SortPositionKey)).Select(p => (JsonNode?)p.DeepClone()).ToArray());
        var fog = new JsonObject
        {
            ["visibleCells"] = new JsonArray(visibility.Cells.Select(c => (JsonNode?)c.DeepClone()).ToArray()),
            ["visibleUnitIds"] = new JsonArray(visibility.VisibleUnitIds.Select(id => (JsonNode?)JsonValue.Create(id)).ToArray()),
            ["visibleObjectIds"] = new JsonArray(visibility.VisibleObjectIds.Select(id => (JsonNode?)JsonValue.Create(id)).ToArray()),
            ["explored"] = exploredSorted,
            ["lastSeenUnits"] = lastSeenUnits,
            ["lastSeenObjects"] = lastSeenObjects,
            ["revealedInitiative"] = new JsonArray(revealed.OrderBy(id => id, StringComparer.Ordinal).Select(id => (JsonNode?)JsonValue.Create(id)).ToArray()),
        };
        var unchanged = JsJson.Canonical(previous) == JsJson.Canonical(fog);
        if (unchanged) return nextState;
        var next = (JsonObject)nextState.DeepClone();
        next["fog"] = fog;
        return next;
    }

    public static bool FogCellVisible(JsonObject? memory, int x, int y, int z)
    {
        return J.ArrAt(memory, "visibleCells").OfType<JsonObject>().Any(cell => J.Int(cell, "x") == x && J.Int(cell, "y") == y && J.Int(cell, "z") == z && J.Num(cell, "coverage") > 0);
    }

    public static bool FogCellExplored(JsonObject? memory, JsonNode? position)
    {
        return J.ArrAt(memory, "explored").Any(cell => SamePosition(cell, position));
    }
}
