using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

public readonly record struct PropagationRule(string Mode, double IgnoreWallsBelowFt);

public sealed class PathSearchResult
{
    public List<(int Z, int X, int Y)> Nodes { get; init; } = new();
    public Dictionary<string, int> IndexOf { get; init; } = new();
    public double[] Dist { get; init; } = Array.Empty<double>();
    public int[] Previous { get; init; } = Array.Empty<int>();
    public int StartIndex { get; init; } = -1;
}

public static class Propagation
{
    private const double Eps = 1e-9;
    private const int MaxLosSamples = 4096;

    private static readonly (int Dx, int Dy)[] Directions =
    {
        (0, -1), (1, -1), (1, 0), (1, 1), (0, 1), (-1, 1), (-1, 0), (-1, -1),
    };

    public static PropagationRule PropagationOf(JsonNode? spell)
    {
        var prop = J.GetObj(spell, "propagation");
        var mode = prop is not null ? J.StrOrNull(prop, "mode") ?? "simultaneous" : "simultaneous";
        var ignore = prop is not null && prop.ContainsKey("ignoreWallsBelowFt") && prop["ignoreWallsBelowFt"] is not null ? J.Num(prop, "ignoreWallsBelowFt") : 0;
        return new PropagationRule(mode, ignore);
    }

    public static bool InBounds(CompiledLayer layer, JsonNode? position)
    {
        return J.Num(position, "x") >= 0 && J.Num(position, "y") >= 0 && J.Num(position, "x") < layer.Width && J.Num(position, "y") < layer.Height;
    }

    public static bool HeightIgnored(double? heightFt, PropagationRule rule) => heightFt is not null && heightFt.Value < rule.IgnoreWallsBelowFt;

    private static double? HeightOf(JsonNode? tile)
    {
        if (tile is JsonObject obj && obj.ContainsKey("heightFt") && obj["heightFt"] is not null) return J.Num(obj, "heightFt");
        return null;
    }

    private static bool? BlocksSight(JsonNode? tile) => tile is JsonObject obj && obj.ContainsKey("blocksSight") && obj["blocksSight"] is not null ? J.Bool(obj, "blocksSight") : null;
    private static bool? BlocksMovement(JsonNode? tile) => tile is JsonObject obj && obj.ContainsKey("blocksMovement") && obj["blocksMovement"] is not null ? J.Bool(obj, "blocksMovement") : null;

    public static JsonObject? WallAt(CompiledMap map, CompiledLayer layer, string axis, int x, int y)
    {
        if (axis == "horizontal")
        {
            if (x < 0 || x >= layer.Width || y < 0 || y > layer.Height) return null;
            var type = layer.HorizontalWalls[y * layer.Width + x];
            return type < map.WallTiles.Count ? map.WallTiles[type] : null;
        }
        if (x < 0 || x > layer.Width || y < 0 || y >= layer.Height) return null;
        var vtype = layer.VerticalWalls[y * (layer.Width + 1) + x];
        return vtype < map.WallTiles.Count ? map.WallTiles[vtype] : null;
    }

    private static bool EdgeWallBlocks(CompiledMap map, CompiledLayer layer, string axis, int x, int y, PropagationRule rule, string purpose, double? altitudeFt)
    {
        var wall = WallAt(map, layer, axis, x, y);
        if (wall is null) return true;
        var blocks = purpose == "ray" ? BlocksSight(wall) == true : BlocksMovement(wall) == true;
        if (!blocks) return false;
        if (purpose == "ray" && altitudeFt is not null)
        {
            var heightFt = HeightOf(wall) ?? layer.HeightFt;
            if (altitudeFt.Value - layer.ElevationFt > heightFt + Eps) return false;
        }
        return !HeightIgnored(HeightOf(wall), rule);
    }

    public static JsonObject? GroundTileAt(CompiledMap map, CompiledLayer layer, JsonNode? position)
    {
        var x = (int)J.Num(position, "x");
        var y = (int)J.Num(position, "y");
        var index = layer.Ground[y * layer.Width + x];
        return index < map.GroundTiles.Count ? map.GroundTiles[index] : null;
    }

    private static bool SameEdge(PlacementEdge a, PlacementEdge b) => a.Axis == b.Axis && a.X == b.X && a.Y == b.Y;

    public static bool EdgeClosedObjectBlocks(JsonObject state, CompiledLayer layer, PlacementEdge? edge, JsonNode? cell = null)
    {
        var mapState = J.GetObj(state, "map");
        foreach (var obj in J.ArrAt(mapState, "objects").OfType<JsonObject>())
        {
            if (J.Str(obj, "status") != "active" || J.Int(obj, "z") != layer.Z) continue;
            if (obj["open"] is not null && J.Bool(obj, "open")) continue;
            var objectEdge = J.StrOrNull(obj, "edge");
            if (edge is not null)
            {
                if (objectEdge is null) continue;
                var placement = MapContract.PlacementOf(layer, J.Str(obj, "id"));
                if (placement is null || !placement.BlocksEdge || placement.Boundary is null) continue;
                if (SameEdge(placement.Boundary, edge)) return true;
            }
            else if (cell is not null)
            {
                if (objectEdge is not null) continue;
                if (J.Num(obj, "x") != J.Num(cell, "x") || J.Num(obj, "y") != J.Num(cell, "y")) continue;
                var placement = MapContract.PlacementOf(layer, J.Str(obj, "id"));
                if (placement is not null && placement.OccupiesCell) return true;
            }
        }
        return false;
    }

    public static bool CellObjectBlocks(JsonObject state, CompiledLayer layer, JsonNode? position)
    {
        var mapState = J.GetObj(state, "map");
        foreach (var obj in J.ArrAt(mapState, "objects").OfType<JsonObject>())
        {
            if (J.Str(obj, "status") != "active" || J.StrOrNull(obj, "edge") is not null || J.Int(obj, "z") != layer.Z) continue;
            if (J.Num(obj, "x") != J.Num(position, "x") || J.Num(obj, "y") != J.Num(position, "y")) continue;
            var placement = MapContract.PlacementOf(layer, J.Str(obj, "id"));
            if (placement is not null && placement.OccupiesCell) return true;
        }
        return false;
    }

    private static bool CellBlocksRayAt(JsonObject state, CompiledMap map, CompiledLayer layer, JsonNode? position, PropagationRule rule, double? altitudeFt)
    {
        if (!InBounds(layer, position)) return true;
        var relativeAltitude = altitudeFt is null ? 0 : altitudeFt.Value - layer.ElevationFt;
        if (relativeAltitude < -Eps || relativeAltitude > layer.HeightFt + Eps) return false;
        if (EdgeClosedObjectBlocks(state, layer, null, position))
        {
            if (relativeAltitude <= layer.HeightFt + Eps) return true;
        }
        var tile = GroundTileAt(map, layer, position);
        if (tile is null) return true;
        var opaque = tile.ContainsKey("opaque") && tile["opaque"] is not null ? J.Bool(tile, "opaque") : (bool?)null;
        if (BlocksSight(tile) != true || opaque == false) return false;
        if (HeightIgnored(HeightOf(tile), rule)) return false;
        var tileHeight = HeightOf(tile);
        if (tileHeight is not null && relativeAltitude > tileHeight.Value + Eps) return false;
        return true;
    }

    private static bool CellBlocksPath(JsonObject state, CompiledMap map, CompiledLayer layer, JsonNode? position)
    {
        if (!InBounds(layer, position)) return true;
        var tile = GroundTileAt(map, layer, position);
        if (tile is null || !J.Bool(tile, "walkable")) return true;
        return CellObjectBlocks(state, layer, position);
    }

    private static bool EdgeBlockedForRay(JsonObject state, CompiledMap map, CompiledLayer layer, string axis, int x, int y, PropagationRule rule, double? altitudeFt)
    {
        if (EdgeWallBlocks(map, layer, axis, x, y, rule, "ray", altitudeFt)) return true;
        if (EdgeClosedObjectBlocks(state, layer, new PlacementEdge { Axis = axis, X = x, Y = y }))
        {
            var relativeAltitude = altitudeFt is null ? 0 : altitudeFt.Value - layer.ElevationFt;
            return relativeAltitude >= -Eps && relativeAltitude <= layer.HeightFt + Eps;
        }
        return false;
    }

    private static bool EdgeBlockedForPath(JsonObject state, CompiledMap map, CompiledLayer layer, string axis, int x, int y, PropagationRule rule)
    {
        if (EdgeWallBlocks(map, layer, axis, x, y, rule, "path", null)) return true;
        return EdgeClosedObjectBlocks(state, layer, new PlacementEdge { Axis = axis, X = x, Y = y });
    }

    public static List<PlacementEdge> CrossingEdges(JsonNode? previous, JsonNode? current)
    {
        var dx = J.Num(current, "x") - J.Num(previous, "x");
        var dy = J.Num(current, "y") - J.Num(previous, "y");
        var edges = new List<PlacementEdge>();
        if (dx == 0 && dy == 0) return edges;
        var px = J.Int(previous, "x");
        var py = J.Int(previous, "y");
        var cx = J.Int(current, "x");
        var cy = J.Int(current, "y");
        if (dx != 0) edges.Add(new PlacementEdge { Axis = "vertical", X = dx > 0 ? px + 1 : px, Y = py });
        if (dy != 0) edges.Add(new PlacementEdge { Axis = "horizontal", X = px, Y = dy > 0 ? py + 1 : py });
        if (dx != 0 && dy != 0)
        {
            edges.Add(new PlacementEdge { Axis = "vertical", X = dx > 0 ? px + 1 : px, Y = cy });
            edges.Add(new PlacementEdge { Axis = "horizontal", X = cx, Y = dy > 0 ? py + 1 : py });
        }
        return edges;
    }

    public static bool HasLineOfEffect(JsonObject state, CompiledMap map, JsonNode? from, JsonNode? to, PropagationRule rule)
    {
        var fromZ = GridRules.ZOf(from);
        var toZ = GridRules.ZOf(to);
        if (J.Num(from, "x") == J.Num(to, "x") && J.Num(from, "y") == J.Num(to, "y") && fromZ == toZ) return true;
        var fromLayer = MapContract.LayerOf(map, (int)fromZ);
        var toLayer = MapContract.LayerOf(map, (int)toZ);
        if (fromLayer is null || toLayer is null || !InBounds(fromLayer, from) || !InBounds(toLayer, to)) return false;
        var fromAlt = (double)fromLayer.ElevationFt;
        var toAlt = (double)toLayer.ElevationFt;
        var layers = map.Layers.OrderBy(layer => layer.Z).ToList();
        var horizontalDistance = JsMath.Hypot(J.Num(to, "x") - J.Num(from, "x"), J.Num(to, "y") - J.Num(from, "y"));
        var samples = Math.Min(MaxLosSamples, Math.Max(8,
            (int)Math.Ceiling(horizontalDistance * 6) +
            (int)Math.Ceiling(Math.Abs(toAlt - fromAlt) / Math.Max(1, map.TileFt) * 6)));
        var previousCell = new Dictionary<int, (int X, int Y)>();

        for (var i = 0; i <= samples; i++)
        {
            var t = (double)i / samples;
            var sx = J.Num(from, "x") + (J.Num(to, "x") - J.Num(from, "x")) * t;
            var sy = J.Num(from, "y") + (J.Num(to, "y") - J.Num(from, "y")) * t;
            var alt = fromAlt + (toAlt - fromAlt) * t;
            var cx = JsMath.RoundInt(sx);
            var cy = JsMath.RoundInt(sy);
            foreach (var layer in layers)
            {
                if (alt < layer.ElevationFt - Eps || alt > layer.ElevationFt + layer.HeightFt + Eps) continue;
                var cell = new JsonObject { ["x"] = cx, ["y"] = cy, ["z"] = layer.Z };
                if (previousCell.TryGetValue(layer.Z, out var prev))
                {
                    var prevCell = new JsonObject { ["x"] = prev.X, ["y"] = prev.Y };
                    foreach (var edge in CrossingEdges(prevCell, cell))
                    {
                        if (EdgeBlockedForRay(state, map, layer, edge.Axis, edge.X, edge.Y, rule, alt)) return false;
                    }
                }
                if (CellBlocksRayAt(state, map, layer, cell, rule, alt)) return false;
                previousCell[layer.Z] = (cx, cy);
            }
        }
        return true;
    }

    private static bool CanPathStep(JsonObject state, CompiledMap map, CompiledLayer layer, int fromX, int fromY, int toX, int toY, PropagationRule rule)
    {
        var dx = toX - fromX;
        var dy = toY - fromY;
        if (Math.Abs(dx) > 1 || Math.Abs(dy) > 1 || (dx == 0 && dy == 0)) return false;
        var to = new JsonObject { ["x"] = toX, ["y"] = toY, ["z"] = layer.Z };
        if (CellBlocksPath(state, map, layer, to)) return false;
        if (dx != 0 && dy != 0)
        {
            if (map.DiagonalCorners == "allowed") return true;
            var sideX = new JsonObject { ["x"] = fromX + dx, ["y"] = fromY, ["z"] = layer.Z };
            var sideY = new JsonObject { ["x"] = fromX, ["y"] = fromY + dy, ["z"] = layer.Z };
            if (CellBlocksPath(state, map, layer, sideX) || CellBlocksPath(state, map, layer, sideY)) return false;
            var verticalX = dx > 0 ? fromX + 1 : fromX;
            var horizontalY = dy > 0 ? fromY + 1 : fromY;
            if (EdgeBlockedForPath(state, map, layer, "vertical", verticalX, fromY, rule) ||
                EdgeBlockedForPath(state, map, layer, "vertical", verticalX, toY, rule) ||
                EdgeBlockedForPath(state, map, layer, "horizontal", fromX, horizontalY, rule) ||
                EdgeBlockedForPath(state, map, layer, "horizontal", toX, horizontalY, rule)) return false;
            return true;
        }
        if (dx != 0)
        {
            var verticalX = dx > 0 ? fromX + 1 : fromX;
            return !EdgeBlockedForPath(state, map, layer, "vertical", verticalX, fromY, rule);
        }
        var horizontalY2 = dy > 0 ? fromY + 1 : fromY;
        return !EdgeBlockedForPath(state, map, layer, "horizontal", fromX, horizontalY2, rule);
    }

    private sealed class PathSpace
    {
        public List<CompiledLayer> Layers = new();
        public List<(int Z, int X, int Y)> Nodes = new();
        public Dictionary<string, int> IndexOf = new();
        public Dictionary<int, List<(int X, int Y, int Z, double CostFt)>> PortalsByNode = new();
    }

    private static PathSpace BuildPathSpace(CompiledMap map)
    {
        var space = new PathSpace();
        space.Layers = map.Layers.OrderBy(layer => layer.Z).ToList();
        foreach (var layer in space.Layers)
        {
            for (var y = 0; y < layer.Height; y++)
            {
                for (var x = 0; x < layer.Width; x++)
                {
                    space.IndexOf[$"{layer.Z},{x},{y}"] = space.Nodes.Count;
                    space.Nodes.Add((layer.Z, x, y));
                }
            }
        }
        foreach (var portal in map.Portals)
        {
            if (!space.IndexOf.TryGetValue($"{portal.FromZ},{portal.FromX},{portal.FromY}", out var index)) continue;
            var fromLayer = MapContract.LayerOf(map, portal.FromZ);
            var toLayer = MapContract.LayerOf(map, portal.ToZ);
            if (fromLayer is null || toLayer is null) continue;
            var vertical = Math.Abs(toLayer.ElevationFt - fromLayer.ElevationFt);
            if (!space.PortalsByNode.TryGetValue(index, out var list))
            {
                list = new List<(int, int, int, double)>();
                space.PortalsByNode[index] = list;
            }
            list.Add((portal.ToX, portal.ToY, portal.ToZ, vertical));
        }
        return space;
    }

    public static PathSearchResult PathSearch(JsonObject state, CompiledMap map, JsonNode? from, PropagationRule rule, double maxCostFt, HashSet<string>? blockedCells = null)
    {
        var space = BuildPathSpace(map);
        var dist = Enumerable.Repeat(double.PositiveInfinity, space.Nodes.Count).ToArray();
        var previous = Enumerable.Repeat(-1, space.Nodes.Count).ToArray();
        var startKey = $"{GridRules.ZOf(from)},{J.Num(from, "x")},{J.Num(from, "y")}";
        var start = space.IndexOf.TryGetValue(startKey, out var si) ? si : -1;
        if (start < 0)
        {
            return new PathSearchResult { Nodes = space.Nodes, IndexOf = space.IndexOf, Dist = dist, Previous = previous, StartIndex = start };
        }
        dist[start] = 0;
        var queue = new List<(int Index, double Cost)> { (start, 0) };
        var stepCost = (double)map.TileFt;
        while (queue.Count > 0)
        {
            queue.Sort((a, b) =>
            {
                var c = a.Cost.CompareTo(b.Cost);
                return c != 0 ? c : a.Index.CompareTo(b.Index);
            });
            var current = queue[0];
            queue.RemoveAt(0);
            if (current.Cost > dist[current.Index] + Eps) continue;
            var node = space.Nodes[current.Index];
            var layer = MapContract.LayerOf(map, node.Z);
            if (layer is null) continue;
            void Relax(int nextIndex, double nextCost)
            {
                if (nextCost > maxCostFt + Eps) return;
                if (nextCost + Eps < dist[nextIndex])
                {
                    dist[nextIndex] = nextCost;
                    previous[nextIndex] = current.Index;
                    queue.Add((nextIndex, nextCost));
                }
            }
            foreach (var (dx, dy) in Directions)
            {
                var nx = node.X + dx;
                var ny = node.Y + dy;
                if (!CanPathStep(state, map, layer, node.X, node.Y, nx, ny, rule)) continue;
                if (blockedCells is not null && blockedCells.Contains($"{node.Z},{ny},{nx}")) continue;
                if (space.IndexOf.TryGetValue($"{node.Z},{nx},{ny}", out var nextIndex)) Relax(nextIndex, current.Cost + stepCost);
            }
            if (space.PortalsByNode.TryGetValue(current.Index, out var portals))
            {
                foreach (var portal in portals)
                {
                    var targetLayer = MapContract.LayerOf(map, portal.Z);
                    var portalPos = new JsonObject { ["x"] = portal.X, ["y"] = portal.Y, ["z"] = portal.Z };
                    if (targetLayer is null || CellBlocksPath(state, map, targetLayer, portalPos)) continue;
                    if (blockedCells is not null && blockedCells.Contains($"{portal.Z},{portal.Y},{portal.X}")) continue;
                    if (space.IndexOf.TryGetValue($"{portal.Z},{portal.X},{portal.Y}", out var nextIndex)) Relax(nextIndex, current.Cost + portal.CostFt);
                }
            }
        }
        return new PathSearchResult { Nodes = space.Nodes, IndexOf = space.IndexOf, Dist = dist, Previous = previous, StartIndex = start };
    }

    public static string? PropagationRangeFailure(JsonObject state, JsonNode? casterPosition, JsonNode? target, double rangeFt, PropagationRule rule, MapRegistry maps)
    {
        var mapState = J.GetObj(state, "map");
        var map = maps.Get(J.Str(mapState, "id"));
        if (map is null || map.Version != J.Int(mapState, "version")) return "MAP_UNAVAILABLE";
        var tileFt = (double)map.TileFt;
        if (rule.Mode == "path")
        {
            if (MapContract.LayerOf(map, (int)GridRules.ZOf(target)) is null) return "OUT_OF_RANGE";
            var budgetFt = GridRules.RangeCellsForFt(rangeFt, tileFt) * tileFt;
            var search = PathSearch(state, map, casterPosition, rule, budgetFt);
            var targetLayer = MapContract.LayerOf(map, (int)GridRules.ZOf(target));
            if (targetLayer is null || !InBounds(targetLayer, target)) return "OUT_OF_RANGE";
            var targetIndexMap = BuildPathSpace(map).IndexOf;
            var targetKey = $"{GridRules.ZOf(target)},{J.Num(target, "x")},{J.Num(target, "y")}";
            var cost = targetIndexMap.TryGetValue(targetKey, out var targetIndex) ? search.Dist[targetIndex] : double.PositiveInfinity;
            return cost <= budgetFt + Eps ? null : "OUT_OF_RANGE";
        }
        if (rule.Mode == "simultaneous")
        {
            return GridRules.Euclidean3DFt(casterPosition, target, tileFt, map) <= rangeFt + Eps ? null : "OUT_OF_RANGE";
        }
        if (!GridRules.WithinRangeFt(casterPosition, target, rangeFt, tileFt, map)) return "OUT_OF_RANGE";
        if (rule.Mode == "ray")
        {
            return HasLineOfEffect(state, map, casterPosition, target, rule) ? null : "LINE_OF_EFFECT_BLOCKED";
        }
        return null;
    }

    public static JsonArray SpellRangeCells(JsonObject state, JsonNode? casterPosition, double rangeFt, PropagationRule rule, MapRegistry maps, bool includeOrigin = false)
    {
        var cells = new JsonArray();
        var mapState = J.GetObj(state, "map");
        var map = maps.Get(J.Str(mapState, "id"));
        if (map is null || map.Version != J.Int(mapState, "version")) return cells;
        var tileFt = (double)map.TileFt;
        var layers = map.Layers.OrderBy(layer => layer.Z).ToList();
        bool IsOrigin(int x, int y, double z) => J.Num(casterPosition, "x") == x && J.Num(casterPosition, "y") == y && GridRules.ZOf(casterPosition) == z;

        if (rule.Mode == "path")
        {
            var budgetFt = GridRules.RangeCellsForFt(rangeFt, tileFt) * tileFt;
            var search = PathSearch(state, map, casterPosition, rule, budgetFt);
            var space = BuildPathSpace(map);
            for (var i = 0; i < space.Nodes.Count; i++)
            {
                var node = space.Nodes[i];
                var cost = search.Dist[i];
                if (double.IsInfinity(cost) || double.IsNaN(cost) || cost > budgetFt + Eps) continue;
                if (!includeOrigin && IsOrigin(node.X, node.Y, node.Z)) continue;
                var position = new JsonObject { ["x"] = node.X, ["y"] = node.Y, ["z"] = node.Z };
                if (!AimSpace.IsTargetableGroundCell(state, map, position)) continue;
                cells.Add(position);
            }
            return cells;
        }

        foreach (var layer in layers)
        {
            for (var y = 0; y < layer.Height; y++)
            {
                for (var x = 0; x < layer.Width; x++)
                {
                    var position = new JsonObject { ["x"] = x, ["y"] = y, ["z"] = layer.Z };
                    if (!includeOrigin && IsOrigin(x, y, layer.Z)) continue;
                    if (!AimSpace.IsTargetableGroundCell(state, map, position)) continue;
                    if (rule.Mode == "simultaneous")
                    {
                        if (GridRules.Euclidean3DFt(casterPosition, position, tileFt, map) <= rangeFt + Eps) cells.Add(position);
                        continue;
                    }
                    if (!GridRules.WithinRangeFt(casterPosition, position, rangeFt, tileFt, map)) continue;
                    if (HasLineOfEffect(state, map, casterPosition, position, rule)) cells.Add(position);
                }
            }
        }
        return cells;
    }
}
