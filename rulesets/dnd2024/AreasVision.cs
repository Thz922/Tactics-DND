using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

public static class AreasVision
{
    private static readonly Dictionary<string, int> Severity = new() { ["bright"] = 0, ["dim"] = 1, ["dark"] = 2 };

    public static string EffectiveLightingAt(JsonObject state, CompiledMap map, CompiledLayer layer, int x, int y, DefinitionRegistry? registry)
    {
        var baseline = MapContract.LightingAt(layer, x, y);
        var mapState = J.GetObj(state, "map");
        var areas = J.ArrAt(mapState, "areas").OfType<JsonObject>().ToList();
        if (registry is null || areas.Count == 0) return baseline;
        var overrides = new List<(string Lighting, int Priority, string AreaId, int Severity)>();
        foreach (var area in areas)
        {
            var definition = registry.Get(J.Str(area, "areaId"));
            var vision = definition is null ? null : J.GetObj(definition, "vision");
            var lighting = vision is null ? null : J.StrOrNull(vision, "lighting");
            if (lighting is null || !AreasMembers.AreaContainsCell(area, new JsonObject { ["x"] = x, ["y"] = y, ["z"] = layer.Z })) continue;
            var priority = vision is not null && vision.ContainsKey("priority") && vision["priority"] is not null ? J.Int(vision, "priority") : 0;
            overrides.Add((lighting, priority, J.Str(area, "id"), Severity[lighting]));
        }
        if (overrides.Count == 0) return baseline;
        overrides.Sort((a, b) =>
        {
            var c = b.Priority.CompareTo(a.Priority);
            if (c != 0) return c;
            c = b.Severity.CompareTo(a.Severity);
            if (c != 0) return c;
            return string.CompareOrdinal(a.AreaId, b.AreaId);
        });
        return overrides[0].Lighting;
    }

    public static bool AreaBlocksSightCell(JsonObject state, DefinitionRegistry? registry, int x, int y, int z)
    {
        if (registry is null) return false;
        var mapState = J.GetObj(state, "map");
        foreach (var area in J.ArrAt(mapState, "areas").OfType<JsonObject>())
        {
            if (!AreasMembers.AreaContainsCell(area, new JsonObject { ["x"] = x, ["y"] = y, ["z"] = z })) continue;
            var definition = registry.Get(J.Str(area, "areaId"));
            var vision = definition is null ? null : J.GetObj(definition, "vision");
            if (vision is not null && J.Bool(vision, "blocksSight")) return true;
        }
        return false;
    }

    public static bool AreaBlocksSightSegment(JsonObject state, CompiledMap map, DefinitionRegistry? registry, JsonNode from, JsonNode to)
    {
        var mapState = J.GetObj(state, "map");
        var areas = J.ArrAt(mapState, "areas").OfType<JsonObject>().ToList();
        if (registry is null || areas.Count == 0) return false;
        var blocking = areas.Where(area =>
        {
            var definition = registry.Get(J.Str(area, "areaId"));
            var vision = definition is null ? null : J.GetObj(definition, "vision");
            return vision is not null && J.Bool(vision, "blocksSight");
        }).ToList();
        if (blocking.Count == 0) return false;
        var layers = map.Layers.OrderBy(layer => layer.Z).ToList();
        var fx = J.Num(from, "x");
        var fy = J.Num(from, "y");
        var fa = J.Num(from, "altFt");
        var tx = J.Num(to, "x");
        var ty = J.Num(to, "y");
        var ta = J.Num(to, "altFt");
        var horizontal = JsMath.Hypot(tx - fx, ty - fy);
        var altSpan = Math.Abs(ta - fa);
        var samples = Math.Min(4096, Math.Max(16, (int)Math.Ceiling(horizontal * 20) + (int)Math.Ceiling(altSpan / Math.Max(1, map.TileFt) * 16)));
        for (var i = 0; i <= samples; i++)
        {
            var t = (double)i / samples;
            var sx = fx + (tx - fx) * t;
            var sy = fy + (ty - fy) * t;
            var alt = fa + (ta - fa) * t;
            var cx = JsMath.RoundInt(sx);
            var cy = JsMath.RoundInt(sy);
            foreach (var layer in layers)
            {
                if (alt < layer.ElevationFt - 1e-7 || alt > layer.ElevationFt + layer.HeightFt + 1e-7) continue;
                foreach (var area in blocking)
                {
                    if (AreasMembers.AreaContainsCell(area, new JsonObject { ["x"] = cx, ["y"] = cy, ["z"] = layer.Z })) return true;
                }
            }
        }
        return false;
    }

    public static string EffectiveLightingAtCell(JsonObject state, CompiledMap map, int x, int y, int z, DefinitionRegistry? registry)
    {
        var layer = MapContract.LayerOf(map, z);
        return layer is null ? "bright" : EffectiveLightingAt(state, map, layer, x, y, registry);
    }
}
