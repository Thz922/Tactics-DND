using System.Text.Json.Nodes;

namespace TacticsDND.Core;

public sealed class AreaTargetResult
{
    public bool Ok { get; init; }
    public List<string> Units { get; init; } = new();
    public string Reason { get; init; } = "";
}

public static class AreaTargets
{
    private const int MaxAreaUnits = 64;

    public static AreaTargetResult SelectAreaTargets(JsonNode? cells, IEnumerable<(string Id, IEnumerable<JsonNode?> Cells)> units, string affects, string? sourceId, Func<string, string, bool> isAlly)
    {
        if (affects != "all" && sourceId is null) return new AreaTargetResult { Ok = false, Reason = "AREA_SOURCE_REQUIRED" };
        var areaKeys = new HashSet<string>((cells as JsonArray ?? new JsonArray()).Select(cell => $"{J.Num(cell, "x")},{J.Num(cell, "y")}"));
        var byId = new Dictionary<string, List<string>>();
        foreach (var (id, unitCells) in units)
        {
            if (!byId.TryGetValue(id, out var keys))
            {
                keys = new List<string>();
                byId[id] = keys;
            }
            foreach (var cell in unitCells) keys.Add($"{J.Num(cell, "x")},{J.Num(cell, "y")}");
        }
        var matched = new List<string>();
        foreach (var (id, keys) in byId)
        {
            if (!keys.Any(areaKeys.Contains)) continue;
            if (affects == "allies" && !isAlly(sourceId ?? "", id)) continue;
            if (affects == "enemies" && isAlly(sourceId ?? "", id)) continue;
            matched.Add(id);
        }
        matched.Sort(StringComparer.Ordinal);
        if (matched.Count > MaxAreaUnits) return new AreaTargetResult { Ok = false, Reason = "AREA_UNIT_LIMIT" };
        return new AreaTargetResult { Ok = true, Units = matched };
    }
}
