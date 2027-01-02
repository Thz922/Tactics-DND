using System.Text.Json.Nodes;

namespace TacticsDND.Core;

public readonly record struct AreaLayerInfo(double Z, double ElevationFt, double HeightFt);

public sealed class AreaGrid
{
    public int Width { get; init; }
    public int Height { get; init; }
    public double TileFt { get; init; }
    public List<AreaLayerInfo> Layers { get; init; } = new();

    public static AreaGrid FromJson(JsonNode? node)
    {
        var layers = new List<AreaLayerInfo>();
        foreach (var layer in J.ArrAt(node, "layers"))
        {
            layers.Add(new AreaLayerInfo(J.Num(layer, "z"), J.Num(layer, "elevationFt"), J.Num(layer, "heightFt")));
        }
        return new AreaGrid
        {
            Width = J.Int(node, "width"),
            Height = J.Int(node, "height"),
            TileFt = J.Num(node, "tileFt"),
            Layers = layers,
        };
    }
}

public static class AreaGeometry
{
    private const int MaxAreaCells = 4096;
    private const double Eps = 1e-7;

    private static bool InGrid(double x, double y, AreaGrid grid) => x >= 0 && y >= 0 && x < grid.Width && y < grid.Height;

    private static List<AreaLayerInfo> SortedLayers(AreaGrid grid)
    {
        return grid.Layers.OrderBy(layer => layer.Z).ToList();
    }

    private static double AltitudeAtZ(AreaGrid grid, double z)
    {
        var layers = SortedLayers(grid);
        for (var i = 0; i < layers.Count - 1; i += 1)
        {
            var a = layers[i];
            var b = layers[i + 1];
            if (z <= b.Z)
            {
                var span = b.Z - a.Z;
                if (span == 0) span = 1;
                return a.ElevationFt + ((z - a.Z) / span) * (b.ElevationFt - a.ElevationFt);
            }
        }
        var top = layers[^1];
        return top.ElevationFt + (z - top.Z) * top.HeightFt;
    }

    private static AreaLayerInfo LogicalLayer(AreaGrid grid, double z)
    {
        var layers = SortedLayers(grid);
        var picked = layers[0];
        foreach (var layer in layers)
        {
            if (layer.Z <= z + 1e-9) picked = layer;
        }
        return picked;
    }

    private static JsonObject Fail(string reason) => new() { ["ok"] = false, ["reason"] = reason };

    private static JsonObject Finalize(
        string shape,
        (double X, double Y, double Z)? origin,
        List<(int X, int Y, double Z)> cells,
        AreaGrid grid,
        JsonObject? meta = null)
    {
        var layerZ = new HashSet<double>(grid.Layers.Select(layer => layer.Z));
        var seen = new HashSet<string>();
        var unique = new List<(int X, int Y, double Z)>();
        foreach (var cell in cells)
        {
            if (!layerZ.Contains(cell.Z)) continue;
            var key = $"{cell.X},{cell.Y},{cell.Z}";
            if (seen.Add(key)) unique.Add(cell);
        }
        if (unique.Count == 0) return Fail("AREA_EMPTY");
        if (unique.Count > MaxAreaCells) return Fail("AREA_TOO_LARGE");
        unique.Sort((a, b) =>
        {
            var c = a.Z.CompareTo(b.Z);
            if (c != 0) return c;
            c = a.Y.CompareTo(b.Y);
            if (c != 0) return c;
            return a.X.CompareTo(b.X);
        });
        var cellArr = new JsonArray();
        foreach (var cell in unique)
        {
            cellArr.Add(new JsonObject { ["x"] = cell.X, ["y"] = cell.Y, ["z"] = cell.Z });
        }
        var geometry = new JsonObject
        {
            ["origin"] = origin is null ? null : new JsonObject { ["x"] = origin.Value.X, ["y"] = origin.Value.Y, ["z"] = origin.Value.Z },
            ["cells"] = cellArr,
            ["shape"] = shape,
            ["direction"] = meta?["direction"]?.DeepClone(),
            ["axisDeg"] = meta?["axisDeg"]?.DeepClone(),
            ["elevationDeg"] = meta?["elevationDeg"]?.DeepClone(),
            ["spreadDeg"] = meta?["spreadDeg"]?.DeepClone(),
            ["widthFt"] = meta?["widthFt"]?.DeepClone(),
            ["heightFt"] = meta?["heightFt"]?.DeepClone(),
        };
        return new JsonObject { ["ok"] = true, ["geometry"] = geometry };
    }

    private static List<(int X, int Y, double Z, AreaLayerInfo Layer)> AllCells(AreaGrid grid)
    {
        var output = new List<(int, int, double, AreaLayerInfo)>();
        foreach (var layer in SortedLayers(grid))
        {
            for (var y = 0; y < grid.Height; y += 1)
            {
                for (var x = 0; x < grid.Width; x += 1)
                {
                    output.Add((x, y, layer.Z, layer));
                }
            }
        }
        return output;
    }

    private static bool InRadius(double dxFt, double dyFt, double verticalFt, double radiusFt, string metric)
    {
        if (metric == "chebyshev")
        {
            return Math.Max(Math.Abs(dxFt), Math.Max(Math.Abs(dyFt), Math.Abs(verticalFt))) <= radiusFt + Eps;
        }
        return dxFt * dxFt + dyFt * dyFt + verticalFt * verticalFt <= radiusFt * radiusFt + Eps;
    }

    private static (int X, int Y, double Z) AreaOriginCell((double X, double Y, double Z) origin, AreaGrid grid)
    {
        return (
            (int)Math.Floor(origin.X + 0.5 + 1e-12),
            (int)Math.Floor(origin.Y + 0.5 + 1e-12),
            LogicalLayer(grid, origin.Z).Z);
    }

    private static bool IsInteger(double value) => !double.IsNaN(value) && !double.IsInfinity(value) && Math.Truncate(value) == value;
    private static bool MultipleOf(double value, double step) => step != 0 && Math.Abs(value / step - Math.Round(value / step)) < 1e-9;

    public static JsonObject ResolveAreaCells(JsonNode? shape, JsonNode? gridNode, JsonNode? originPoint)
    {
        var grid = AreaGrid.FromJson(gridNode);
        if (grid.Width < 1 || grid.Height < 1 || grid.TileFt < 1 || grid.Layers.Count < 1) return Fail("AREA_GRID_INVALID");
        var sorted = SortedLayers(grid);
        var baseLayer = sorted[0];
        var step = grid.TileFt;
        var shapeKind = J.Str(shape, "shape");

        if (shapeKind == "rect")
        {
            var rx = J.Num(shape, "x");
            var ry = J.Num(shape, "y");
            var rw = J.Num(shape, "width");
            var rh = J.Num(shape, "height");
            if (rw < 1 || rh < 1 || rx < 0 || ry < 0) return Fail("AREA_INVALID");
            var rectCells = new List<(int X, int Y, double Z)>();
            for (var row = ry; row < ry + rh; row += 1)
            {
                for (var col = rx; col < rx + rw; col += 1)
                {
                    if (InGrid(col, row, grid)) rectCells.Add(((int)col, (int)row, baseLayer.Z));
                }
            }
            return Finalize("rect", null, rectCells, grid);
        }

        if (shapeKind == "circle")
        {
            var radiusFt = J.Num(shape, "radiusFt");
            var metric = J.Str(shape, "metric");
            if (radiusFt < step || radiusFt % step != 0) return Fail("AREA_INVALID");
            var cx = J.Num(shape, "x");
            var cy = J.Num(shape, "y");
            var circleOrigin = (cx, cy, baseLayer.Z);
            var circleCells = new List<(int X, int Y, double Z)>();
            var radiusCells = (int)Math.Ceiling(radiusFt / step);
            for (var dy = -radiusCells; dy <= radiusCells; dy += 1)
            {
                for (var dx = -radiusCells; dx <= radiusCells; dx += 1)
                {
                    var x = cx + dx;
                    var y = cy + dy;
                    if (!InGrid(x, y, grid)) continue;
                    var horizontal = (metric == "chebyshev" ? Math.Max(Math.Abs(dx), Math.Abs(dy)) : JsMath.Hypot(dx, dy)) * step;
                    if (horizontal <= radiusFt + Eps) circleCells.Add(((int)x, (int)y, baseLayer.Z));
                }
            }
            return Finalize("circle", circleOrigin, circleCells, grid);
        }

        if (originPoint is null) return Fail("AREA_ORIGIN_INVALID");
        var origin = (X: J.Num(originPoint, "x"), Y: J.Num(originPoint, "y"), Z: J.Num(originPoint, "z"));
        if (
            origin.X < -0.5 - Eps || origin.X > grid.Width - 0.5 + Eps ||
            origin.Y < -0.5 - Eps || origin.Y > grid.Height - 0.5 + Eps ||
            origin.Z < sorted[0].Z - Eps || origin.Z > sorted[^1].Z + 1 + Eps)
        {
            return Fail("AREA_OUT_OF_BOUNDS");
        }
        var originAlt = AltitudeAtZ(grid, origin.Z);
        var originCell = AreaOriginCell(origin, grid);
        if (!InGrid(originCell.X, originCell.Y, grid)) return Fail("AREA_OUT_OF_BOUNDS");
        var cells = AllCells(grid);

        if (shapeKind == "point")
        {
            return Finalize("point", origin, new List<(int, int, double)> { (originCell.X, originCell.Y, originCell.Z) }, grid);
        }

        var resultCells = new List<(int X, int Y, double Z)>();
        if (shapeKind == "sphere" || shapeKind == "emanation")
        {
            var radiusFt = J.Num(shape, "radiusFt");
            var metric = J.Str(shape, "metric");
            if (radiusFt < step || radiusFt % step != 0) return Fail("AREA_INVALID");
            foreach (var cell in cells)
            {
                var dx = (cell.X - origin.X) * step;
                var dy = (cell.Y - origin.Y) * step;
                var dz = cell.Layer.ElevationFt - originAlt;
                if (InRadius(dx, dy, dz, radiusFt, metric)) resultCells.Add((cell.X, cell.Y, cell.Z));
            }
            return Finalize(shapeKind, origin, resultCells, grid);
        }

        if (shapeKind == "cylinder")
        {
            var radiusFt = J.Num(shape, "radiusFt");
            var heightFt = J.Num(shape, "heightFt");
            var metric = J.Str(shape, "metric");
            if (radiusFt < step || radiusFt % step != 0 || heightFt < step || heightFt % step != 0) return Fail("AREA_INVALID");
            foreach (var cell in cells)
            {
                var layer = cell.Layer;
                var verticalOverlap =
                    layer.ElevationFt <= originAlt + heightFt + Eps &&
                    layer.ElevationFt + layer.HeightFt >= originAlt - Eps;
                if (!verticalOverlap) continue;
                var dx = (cell.X - origin.X) * step;
                var dy = (cell.Y - origin.Y) * step;
                var horizontal = metric == "chebyshev" ? Math.Max(Math.Abs(dx), Math.Abs(dy)) : JsMath.Hypot(dx, dy);
                if (horizontal <= radiusFt + Eps) resultCells.Add((cell.X, cell.Y, cell.Z));
            }
            return Finalize("cylinder", origin, resultCells, grid, new JsonObject { ["heightFt"] = heightFt });
        }

        if (shapeKind == "cube")
        {
            var sizeFt = J.Num(shape, "sizeFt");
            var direction = J.Str(shape, "direction");
            if (sizeFt < step || sizeFt % step != 0) return Fail("AREA_INVALID");
            if (!IsInteger(sizeFt / step)) return Fail("AREA_INVALID");
            var n = sizeFt / step;
            (double fx, double fy, double rx, double ry) vectors = direction switch
            {
                "N" => (0, -1, 1, 0),
                "E" => (1, 0, 0, 1),
                "S" => (0, 1, -1, 0),
                "W" => (-1, 0, 0, -1),
                _ => (0, 0, 0, 0),
            };
            var jMin = -Math.Floor((n - 1) / 2);
            var jMax = Math.Floor(n / 2);
            foreach (var cell in cells)
            {
                var layer = cell.Layer;
                if (layer.ElevationFt < originAlt - Eps || layer.ElevationFt >= originAlt + sizeFt - Eps) continue;
                var dxFt = (cell.X - origin.X) * step;
                var dyFt = (cell.Y - origin.Y) * step;
                var forward = dxFt * vectors.fx + dyFt * vectors.fy;
                var lateral = dxFt * vectors.rx + dyFt * vectors.ry;
                if (
                    forward > step / 2 - Eps &&
                    forward <= sizeFt + step / 2 + Eps &&
                    lateral >= jMin * step - step / 2 - Eps &&
                    lateral <= jMax * step + step / 2 + Eps)
                {
                    resultCells.Add((cell.X, cell.Y, cell.Z));
                }
            }
            return Finalize("cube", origin, resultCells, grid, new JsonObject { ["direction"] = direction });
        }

        var axisDeg = J.Num(shape, "axisDeg", double.NaN);
        var elevationDeg = J.Has(shape, "elevationDeg") && shape!["elevationDeg"] is not null ? J.Num(shape, "elevationDeg") : 0;
        if (!IsInteger(axisDeg) || axisDeg < 0 || axisDeg > 359 || !IsInteger(elevationDeg) || elevationDeg < -89 || elevationDeg > 89)
        {
            return Fail("AREA_INVALID");
        }
        var theta = axisDeg * Math.PI / 180;
        var elevation = elevationDeg * Math.PI / 180;
        var axisX = Math.Sin(theta) * Math.Cos(elevation);
        var axisY = -Math.Cos(theta) * Math.Cos(elevation);
        var axisZ = Math.Sin(elevation);

        if (shapeKind == "cone")
        {
            var lengthFt = J.Num(shape, "lengthFt");
            var spreadDeg = J.Num(shape, "spreadDeg", double.NaN);
            if (lengthFt < step || lengthFt % step != 0 || !IsInteger(spreadDeg) || spreadDeg < 1 || spreadDeg > 180) return Fail("AREA_INVALID");
            var includeOrigin = J.Bool(shape, "includeOrigin");
            var cosSq = Math.Pow(Math.Cos(spreadDeg / 2 * (Math.PI / 180)), 2);
            foreach (var cell in cells)
            {
                var dx = (cell.X - origin.X) * step;
                var dy = (cell.Y - origin.Y) * step;
                var dz = cell.Layer.ElevationFt - originAlt;
                var distSq = dx * dx + dy * dy + dz * dz;
                if (distSq <= Eps)
                {
                    if (includeOrigin) resultCells.Add((cell.X, cell.Y, cell.Z));
                    continue;
                }
                if (distSq > lengthFt * lengthFt + Eps) continue;
                var dot = dx * axisX + dy * axisY + dz * axisZ;
                if (dot < 0) continue;
                if (dot * dot >= distSq * cosSq - Eps) resultCells.Add((cell.X, cell.Y, cell.Z));
            }
            return Finalize("cone", origin, resultCells, grid, new JsonObject
            {
                ["axisDeg"] = axisDeg,
                ["elevationDeg"] = elevationDeg,
                ["spreadDeg"] = spreadDeg,
            });
        }

        // line
        var lLength = J.Num(shape, "lengthFt");
        var lWidth = J.Num(shape, "widthFt");
        if (lLength < step || lLength % step != 0 || lWidth < step || lWidth % step != 0) return Fail("AREA_INVALID");
        var halfWidth = lWidth / 2;
        var lInclude = J.Bool(shape, "includeOrigin");
        foreach (var cell in cells)
        {
            var dx = (cell.X - origin.X) * step;
            var dy = (cell.Y - origin.Y) * step;
            var dz = cell.Layer.ElevationFt - originAlt;
            var distSq = dx * dx + dy * dy + dz * dz;
            if (distSq <= Eps)
            {
                if (lInclude) resultCells.Add((cell.X, cell.Y, cell.Z));
                continue;
            }
            var dot = dx * axisX + dy * axisY + dz * axisZ;
            if (dot <= 0 || dot > lLength + Eps) continue;
            var perpendicular = Math.Sqrt(Math.Max(0, distSq - dot * dot));
            if (perpendicular <= halfWidth + Eps) resultCells.Add((cell.X, cell.Y, cell.Z));
        }
        return Finalize("line", origin, resultCells, grid, new JsonObject
        {
            ["axisDeg"] = axisDeg,
            ["elevationDeg"] = elevationDeg,
            ["widthFt"] = lWidth,
        });
    }
}
