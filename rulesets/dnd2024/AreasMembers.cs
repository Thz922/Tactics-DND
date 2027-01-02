using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

public static class AreasMembers
{
    public static string AreaCellKey(JsonNode? cell) => $"{J.Num(cell, "z", 1)},{J.Num(cell, "y")},{J.Num(cell, "x")}";

    public static JsonArray SortCells(IEnumerable<JsonObject> cells)
    {
        return new JsonArray(cells
            .OrderBy(cell => J.Num(cell, "z", 1))
            .ThenBy(cell => J.Num(cell, "y"))
            .ThenBy(cell => J.Num(cell, "x"))
            .Select(cell => (JsonNode?)cell.DeepClone()).ToArray());
    }

    public static JsonArray? NormalizeAreaCells(JsonNode? raw, int maxCells = 4096)
    {
        if (raw is not JsonArray arr || arr.Count == 0 || arr.Count > maxCells * 4) return null;
        var seen = new HashSet<string>();
        var cells = new List<JsonObject>();
        foreach (var item in arr)
        {
            if (item is not JsonObject record) return null;
            if (!record.ContainsKey("x") || !record.ContainsKey("y")) return null;
            var x = J.Num(record, "x", double.NaN);
            var y = J.Num(record, "y", double.NaN);
            var z = record.ContainsKey("z") && record["z"] is not null ? J.Num(record, "z", double.NaN) : 1;
            bool IsInt(double v) => !double.IsNaN(v) && !double.IsInfinity(v) && Math.Truncate(v) == v;
            if (!IsInt(x) || !IsInt(y) || !IsInt(z) || x < 0 || y < 0 || z < 1) return null;
            var key = $"{z},{y},{x}";
            if (!seen.Add(key)) continue;
            cells.Add(new JsonObject { ["x"] = x, ["y"] = y, ["z"] = z });
        }
        if (cells.Count == 0 || cells.Count > maxCells) return null;
        return SortCells(cells);
    }

    public static bool AreaContainsCell(JsonNode? area, JsonNode? cell)
    {
        var z = cell is JsonObject c && c.ContainsKey("z") && c["z"] is not null ? J.Num(cell, "z") : 1;
        foreach (var entry in J.ArrAt(area, "cells").OfType<JsonObject>())
        {
            if (J.Num(entry, "x") == J.Num(cell, "x") && J.Num(entry, "y") == J.Num(cell, "y") && (entry.ContainsKey("z") && entry["z"] is not null ? J.Num(entry, "z") : 1) == z) return true;
        }
        return false;
    }

    public static bool UnitInArea(JsonNode? area, JsonObject unit)
    {
        var pos = J.GetObj(unit, "position");
        return AreaContainsCell(area, new JsonObject { ["x"] = J.Num(pos, "x"), ["y"] = J.Num(pos, "y"), ["z"] = GridRules.ZOf(pos) });
    }

    public static JsonObject ObjectCell(JsonNode? obj) => new() { ["x"] = J.Num(obj, "x"), ["y"] = J.Num(obj, "y"), ["z"] = J.Num(obj, "z") };

    public static bool ObjectInArea(JsonNode? area, JsonNode? obj) => AreaContainsCell(area, ObjectCell(obj));

    public static List<JsonObject> ActiveUnitsInArea(JsonObject state, JsonNode? area)
    {
        return J.ArrAt(state, "units").OfType<JsonObject>()
            .Where(unit => Derive.IsCreature(unit) && J.Str(unit, "status") == "active" && UnitInArea(area, unit)).ToList();
    }

    public static List<JsonObject> ActiveObjectsInArea(JsonObject state, JsonNode? area)
    {
        var mapState = J.GetObj(state, "map");
        return J.ArrAt(mapState, "objects").OfType<JsonObject>()
            .Where(obj => J.Str(obj, "status") == "active" && ObjectInArea(area, obj))
            .OrderBy(obj => J.Str(obj, "id"), StringComparer.Ordinal).ToList();
    }

    public static CompiledPlacement? PlacementForObject(CompiledMap? map, string objectId)
    {
        if (map is null) return null;
        foreach (var layer in map.Layers)
        {
            var found = layer.Placements.FirstOrDefault(placement => placement.Id == objectId);
            if (found is not null) return found;
        }
        return null;
    }
}
