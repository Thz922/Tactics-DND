using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

public static class AimSpace
{
    public const double AimEps = 1e-7;

    public static List<CompiledLayer> SortedLayers(CompiledMap map) => map.Layers.OrderBy(layer => layer.Z).ToList();

    public static double ZOfPoint(JsonNode? point)
    {
        if (point is JsonObject obj && obj.ContainsKey("z") && obj["z"] is not null) return J.Num(obj, "z");
        return 1;
    }

    public static JsonObject AimPoint(JsonNode? point)
    {
        return new JsonObject { ["x"] = J.Num(point, "x"), ["y"] = J.Num(point, "y"), ["z"] = ZOfPoint(point) };
    }

    public static bool SamePoint(JsonNode? a, JsonNode? b)
    {
        return Math.Abs(J.Num(a, "x") - J.Num(b, "x")) <= AimEps &&
               Math.Abs(J.Num(a, "y") - J.Num(b, "y")) <= AimEps &&
               Math.Abs(J.Num(a, "z", 1) - J.Num(b, "z", 1)) <= AimEps;
    }

    public static double AltitudeAtZ(CompiledMap map, double z)
    {
        var layers = SortedLayers(map);
        var first = layers[0];
        if (layers.Count == 1 || z <= first.Z)
        {
            if (z < first.Z) return first.ElevationFt + (z - first.Z) * first.HeightFt;
            if (layers.Count == 1) return first.ElevationFt + (z - first.Z) * first.HeightFt;
        }
        if (z <= first.Z) return first.ElevationFt;
        for (var i = 0; i < layers.Count - 1; i++)
        {
            var a = layers[i];
            var b = layers[i + 1];
            if (z <= b.Z)
            {
                var span = b.Z - a.Z;
                if (span == 0) span = 1;
                return a.ElevationFt + (z - a.Z) / span * (b.ElevationFt - a.ElevationFt);
            }
        }
        var top = layers[^1];
        return top.ElevationFt + (z - top.Z) * top.HeightFt;
    }

    public static double ZAtAltitude(CompiledMap map, double altFt)
    {
        var layers = SortedLayers(map);
        var first = layers[0];
        if (altFt <= first.ElevationFt) return first.Z + (altFt - first.ElevationFt) / Math.Max(1, first.HeightFt);
        for (var i = 0; i < layers.Count - 1; i++)
        {
            var a = layers[i];
            var b = layers[i + 1];
            if (altFt <= b.ElevationFt)
            {
                var span = b.ElevationFt - a.ElevationFt;
                if (span <= 0) return b.Z;
                return a.Z + (altFt - a.ElevationFt) / span * (b.Z - a.Z);
            }
        }
        var top = layers[^1];
        return top.Z + (altFt - top.ElevationFt) / Math.Max(1, top.HeightFt);
    }

    public static CompiledLayer? LogicalLayerForZ(CompiledMap map, double z)
    {
        var layers = SortedLayers(map);
        CompiledLayer? picked = layers.Count > 0 ? layers[0] : null;
        foreach (var layer in layers)
        {
            if (layer.Z <= z + 1e-9) picked = layer;
        }
        return picked;
    }

    public static bool PointInMapBounds(CompiledMap map, JsonNode? point)
    {
        var x = J.Num(point, "x");
        var y = J.Num(point, "y");
        return x >= -0.5 - AimEps && x <= map.Width - 0.5 + AimEps && y >= -0.5 - AimEps && y <= map.Height - 0.5 + AimEps;
    }

    public static bool ValidAimPoint(CompiledMap map, JsonNode? point)
    {
        var layers = SortedLayers(map);
        var x = J.Num(point, "x", double.NaN);
        var y = J.Num(point, "y", double.NaN);
        var z = J.Num(point, "z", double.NaN);
        if (layers.Count == 0 || double.IsNaN(x) || double.IsNaN(y) || double.IsNaN(z) || double.IsInfinity(x) || double.IsInfinity(y) || double.IsInfinity(z)) return false;
        var minZ = layers[0].Z;
        var maxZ = layers[^1].Z + 1;
        return PointInMapBounds(map, point) && z >= minZ - AimEps && z <= maxZ + AimEps;
    }

    public static int CellXOf(double x) => (int)Math.Floor(x + 0.5 + 1e-12);
    public static int CellYOf(double y) => (int)Math.Floor(y + 0.5 + 1e-12);

    public static JsonObject? ContainingCell(CompiledMap map, JsonNode? point)
    {
        var layer = LogicalLayerForZ(map, ZOfPoint(point));
        if (layer is null) return null;
        var x = CellXOf(J.Num(point, "x"));
        var y = CellYOf(J.Num(point, "y"));
        if (x < 0 || y < 0 || x >= map.Width || y >= map.Height) return null;
        return new JsonObject { ["x"] = x, ["y"] = y, ["z"] = layer.Z };
    }

    public static string PointCellKey(JsonNode? point, CompiledMap map)
    {
        var layer = LogicalLayerForZ(map, ZOfPoint(point));
        return $"{layer?.Z ?? 1},{CellYOf(J.Num(point, "y"))},{CellXOf(J.Num(point, "x"))}";
    }

    public static JsonObject? TargetCellForPoint(CompiledMap map, JsonNode? point)
    {
        var layer = LogicalLayerForZ(map, ZOfPoint(point));
        if (layer is null || !PointInMapBounds(map, point)) return null;
        var x = Math.Min(layer.Width - 1, Math.Max(0, CellXOf(J.Num(point, "x"))));
        var y = Math.Min(layer.Height - 1, Math.Max(0, CellYOf(J.Num(point, "y"))));
        if (x < 0 || y < 0 || x >= layer.Width || y >= layer.Height) return null;
        return new JsonObject { ["x"] = x, ["y"] = y, ["z"] = layer.Z };
    }

    public static bool LayerCellHasTile(CompiledMap map, CompiledLayer layer, int x, int y)
    {
        if (x < 0 || y < 0 || x >= layer.Width || y >= layer.Height) return false;
        var index = layer.Ground[y * layer.Width + x];
        if (index >= map.GroundTiles.Count) return false;
        var tile = map.GroundTiles[index];
        return !(tile.ContainsKey("opaque") && tile["opaque"] is not null && !J.Bool(tile, "opaque"));
    }

    public static bool CellHasUnit(JsonObject state, JsonObject cell)
    {
        var cx = J.Num(cell, "x");
        var cy = J.Num(cell, "y");
        var cz = J.Num(cell, "z", 1);
        foreach (var unit in J.ArrAt(state, "units").OfType<JsonObject>())
        {
            var pos = J.GetObj(unit, "position");
            if (pos is not null && J.Num(pos, "x") == cx && J.Num(pos, "y") == cy && GridRules.ZOf(pos) == cz) return true;
        }
        return false;
    }

    public static bool IsTargetableGroundCell(JsonObject? state, CompiledMap map, JsonObject cell)
    {
        var layer = MapContract.LayerOf(map, J.Int(cell, "z"));
        if (layer is null) return false;
        var x = J.Int(cell, "x");
        var y = J.Int(cell, "y");
        if (LayerCellHasTile(map, layer, x, y)) return true;
        if (x < 0 || y < 0 || x >= layer.Width || y >= layer.Height) return false;
        return state is not null && CellHasUnit(state, cell);
    }

    public static bool PointInUnitSpace(JsonObject unit, CompiledMap map, JsonNode? point, double epsilon = 1e-6)
    {
        if (J.Str(unit, "status") != "active") return false;
        var pos = J.GetObj(unit, "position");
        var layer = MapContract.LayerOf(map, (int)GridRules.ZOf(pos));
        if (layer is null) return false;
        var alt = AltitudeAtZ(map, ZOfPoint(point));
        if (alt < layer.ElevationFt - epsilon || alt > layer.ElevationFt + layer.HeightFt + epsilon) return false;
        var px = J.Num(pos, "x");
        var py = J.Num(pos, "y");
        var x = J.Num(point, "x");
        var y = J.Num(point, "y");
        return x >= px - 0.5 - epsilon && x <= px + 0.5 + epsilon && y >= py - 0.5 - epsilon && y <= py + 0.5 + epsilon;
    }

    public static List<JsonObject> ActiveCreaturesAtPoint(JsonObject state, CompiledMap map, JsonNode? point, string? excludeId = null, string? preferredUnitId = null)
    {
        var result = new List<JsonObject>();
        var seen = new HashSet<string>();
        var pointZ = ZOfPoint(point);
        var alt = AltitudeAtZ(map, pointZ);
        JsonObject? preferred = null;
        if (!string.IsNullOrEmpty(preferredUnitId))
        {
            var match = GridRules.FindUnit(state, preferredUnitId);
            if (match is not null && Derive.IsCreature(match) && J.Str(match, "status") == "active") preferred = match;
        }
        void Push(JsonObject? unit, bool preferredUnit)
        {
            if (unit is null || J.Str(unit, "id") == excludeId || J.Str(unit, "status") != "active" || seen.Contains(J.Str(unit, "id"))) return;
            bool inside;
            if (preferredUnit)
            {
                inside = PointInUnitSpace(unit, map, point, 1e-5);
            }
            else
            {
                var pos = J.GetObj(unit, "position");
                var layer = MapContract.LayerOf(map, (int)GridRules.ZOf(pos));
                var layerMatches = layer is not null && alt >= layer.ElevationFt - 1e-6 && alt <= layer.ElevationFt + layer.HeightFt + 1e-6;
                inside = layerMatches && CellXOf(J.Num(point, "x")) == J.Num(pos, "x") && CellYOf(J.Num(point, "y")) == J.Num(pos, "y");
            }
            if (!inside) return;
            seen.Add(J.Str(unit, "id"));
            result.Add(unit);
        }
        Push(preferred, true);
        foreach (var unit in J.ArrAt(state, "units").OfType<JsonObject>())
        {
            if (Derive.IsCreature(unit)) Push(unit, false);
        }
        return result;
    }

    public static bool UnitSpaceContainsCell(JsonObject unit, JsonObject cell)
    {
        if (!Derive.IsCreature(unit) || J.Str(unit, "status") != "active") return false;
        var pos = J.GetObj(unit, "position");
        return J.Num(pos, "x") == J.Num(cell, "x") && J.Num(pos, "y") == J.Num(cell, "y") && GridRules.ZOf(pos) == J.Num(cell, "z", 1);
    }

    public static string UnitCellKey(JsonNode? position) => $"{GridRules.ZOf(position)},{J.Num(position, "y")},{J.Num(position, "x")}";

    public static double Distance3DFt(CompiledMap map, JsonNode? a, JsonNode? b)
    {
        var dx = (J.Num(a, "x") - J.Num(b, "x")) * map.TileFt;
        var dy = (J.Num(a, "y") - J.Num(b, "y")) * map.TileFt;
        var dz = AltitudeAtZ(map, ZOfPoint(a)) - AltitudeAtZ(map, ZOfPoint(b));
        return JsMath.Hypot(dx, dy, dz);
    }

    public static double HorizontalDistanceFt(JsonNode? a, JsonNode? b, double tileFt)
    {
        return JsMath.Hypot(J.Num(a, "x") - J.Num(b, "x"), J.Num(a, "y") - J.Num(b, "y")) * tileFt;
    }

    public static bool WithinContinuousRangeFt(CompiledMap map, JsonNode? from, JsonNode? to, double rangeFt)
    {
        var allowedSteps = rangeFt <= 0 ? 0 : (int)Math.Ceiling(rangeFt / Math.Max(1, map.TileFt));
        var tileFt = Math.Max(1, map.TileFt);
        var horizontalSteps = Math.Max(Math.Abs(J.Num(to, "x") - J.Num(from, "x")), Math.Abs(J.Num(to, "y") - J.Num(from, "y")));
        var verticalSteps = Math.Abs(AltitudeAtZ(map, ZOfPoint(to)) - AltitudeAtZ(map, ZOfPoint(from))) / tileFt;
        return Math.Max(horizontalSteps, verticalSteps) <= allowedSteps + 1e-9;
    }

    public static bool WithinContinuousEuclideanFt(CompiledMap map, JsonNode? from, JsonNode? to, double rangeFt)
    {
        return Distance3DFt(map, from, to) <= rangeFt + 1e-9;
    }

    public static JsonObject CellFootprintClamp(JsonNode? point, JsonObject cell, double inset = 1e-6)
    {
        var cx = J.Num(cell, "x");
        var cy = J.Num(cell, "y");
        var x = Math.Min(cx + 0.5 - inset, Math.Max(cx - 0.5 + inset, J.Num(point, "x")));
        var y = Math.Min(cy + 0.5 - inset, Math.Max(cy - 0.5 + inset, J.Num(point, "y")));
        return new JsonObject { ["x"] = x, ["y"] = y };
    }
}
