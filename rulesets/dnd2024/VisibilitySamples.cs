using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

public static class VisibilitySamples
{
    public const double EyeHeightFt = 5;
    public const double CellSampleHeightFt = 1;
    public static readonly double[] BodyHeightsFt = { 1, 3, 5 };
    public const double SampleInset = 0.25;

    private static readonly (double Dx, double Dy)[] EyeOffsets =
    {
        (0, 0), (-SampleInset, -SampleInset), (SampleInset, -SampleInset), (-SampleInset, SampleInset), (SampleInset, SampleInset),
    };

    private static readonly (double Dx, double Dy)[] BodyOffsets =
    {
        (-SampleInset, -SampleInset), (0, -SampleInset), (SampleInset, -SampleInset),
        (-SampleInset, 0), (0, 0), (SampleInset, 0),
        (-SampleInset, SampleInset), (0, SampleInset), (SampleInset, SampleInset),
    };

    private static JsonObject CellOf(JsonNode? position)
    {
        return new JsonObject { ["x"] = J.Num(position, "x"), ["y"] = J.Num(position, "y"), ["z"] = GridRules.ZOf(position) };
    }

    public static List<JsonObject> ObserverEyePoints(JsonNode? position, CompiledMap map, bool all = true)
    {
        var cell = CellOf(position);
        var layer = MapContract.LayerOf(map, J.Int(cell, "z"));
        var points = new List<JsonObject>();
        if (layer is null) return points;
        var offsets = all ? EyeOffsets : new[] { EyeOffsets[0] };
        foreach (var (dx, dy) in offsets)
        {
            points.Add(new JsonObject
            {
                ["x"] = J.Num(cell, "x") + dx,
                ["y"] = J.Num(cell, "y") + dy,
                ["altFt"] = layer.ElevationFt + EyeHeightFt,
                ["cell"] = cell.DeepClone(),
            });
        }
        return points;
    }

    public static List<JsonObject> CellFloorPoints(JsonNode? position, CompiledLayer layer)
    {
        var points = new List<JsonObject>();
        foreach (var (dx, dy) in EyeOffsets)
        {
            points.Add(new JsonObject
            {
                ["x"] = J.Num(position, "x") + dx,
                ["y"] = J.Num(position, "y") + dy,
                ["altFt"] = layer.ElevationFt + CellSampleHeightFt,
                ["cell"] = new JsonObject { ["x"] = J.Num(position, "x"), ["y"] = J.Num(position, "y"), ["z"] = layer.Z },
            });
        }
        return points;
    }

    public static List<JsonObject> BodySamplePoints(JsonNode? position, CompiledMap map)
    {
        var cell = CellOf(position);
        var layer = MapContract.LayerOf(map, J.Int(cell, "z"));
        var points = new List<JsonObject>();
        if (layer is null) return points;
        foreach (var heightFt in BodyHeightsFt)
        {
            foreach (var (dx, dy) in BodyOffsets)
            {
                points.Add(new JsonObject
                {
                    ["x"] = J.Num(cell, "x") + dx,
                    ["y"] = J.Num(cell, "y") + dy,
                    ["altFt"] = layer.ElevationFt + heightFt,
                    ["cell"] = cell.DeepClone(),
                });
            }
        }
        return points;
    }

    public static double PointDistanceFt(JsonNode? a, JsonNode? b, double tileFt)
    {
        var dx = (J.Num(a, "x") - J.Num(b, "x")) * tileFt;
        var dy = (J.Num(a, "y") - J.Num(b, "y")) * tileFt;
        var dz = J.Num(a, "altFt") - J.Num(b, "altFt");
        return JsMath.Hypot(dx, dy, dz);
    }

    public static double DarkSightRangeFt(JsonObject unit)
    {
        if (!Derive.IsCreature(unit)) return 0;
        double range = 0;
        foreach (var sense in J.ArrAt(unit, "senses"))
        {
            range = Math.Max(range, J.Num(sense, "rangeFt"));
        }
        return range;
    }
}
