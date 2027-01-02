using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

public static partial class GridRules
{
    public const double FeetPerSquare = 5;

    private static readonly (int Dx, int Dy)[] Directions =
    {
        (0, -1), (1, -1), (1, 0), (1, 1), (0, 1), (-1, 1), (-1, 0), (-1, -1),
    };

    public static double ZOf(JsonNode? position)
    {
        if (position is JsonObject obj && obj.ContainsKey("z") && obj["z"] is not null) return J.Num(obj, "z");
        return 1;
    }

    public static double DistanceFt(JsonNode? a, JsonNode? b, double tileFt = FeetPerSquare)
    {
        var step = tileFt > 0 ? tileFt : FeetPerSquare;
        return Math.Max(Math.Abs(J.Num(a, "x") - J.Num(b, "x")), Math.Abs(J.Num(a, "y") - J.Num(b, "y"))) * step;
    }

    public static int RangeCellsForFt(double rangeFt, double tileFt = FeetPerSquare)
    {
        if (rangeFt <= 0) return 0;
        var step = tileFt > 0 ? tileFt : FeetPerSquare;
        return (int)Math.Ceiling(rangeFt / step);
    }

    public static CompiledLayer? LayerForZ(CompiledMap map, double z) => MapContract.LayerOf(map, (int)z);
    public static double LayerElevationFt(CompiledMap map, double z) => LayerForZ(map, z)?.ElevationFt ?? 0;

    public static double Chebyshev3DFt(JsonNode? a, JsonNode? b, double tileFt, CompiledMap? map = null)
    {
        var step = tileFt > 0 ? tileFt : FeetPerSquare;
        var horizontal = Math.Max(Math.Abs(J.Num(a, "x") - J.Num(b, "x")), Math.Abs(J.Num(a, "y") - J.Num(b, "y"))) * step;
        var vertical = map is not null ? Math.Abs(LayerElevationFt(map, ZOf(a)) - LayerElevationFt(map, ZOf(b))) : 0;
        return Math.Max(horizontal, vertical);
    }

    public static double Euclidean3DFt(JsonNode? a, JsonNode? b, double tileFt, CompiledMap? map = null)
    {
        var step = tileFt > 0 ? tileFt : FeetPerSquare;
        var dx = (J.Num(a, "x") - J.Num(b, "x")) * step;
        var dy = (J.Num(a, "y") - J.Num(b, "y")) * step;
        var dz = map is not null ? LayerElevationFt(map, ZOf(b)) - LayerElevationFt(map, ZOf(a)) : 0;
        return JsMath.Hypot(dx, dy, dz);
    }

    public static bool WithinRangeFt(JsonNode? a, JsonNode? b, double rangeFt, double tileFt = FeetPerSquare, CompiledMap? map = null)
    {
        var step = tileFt > 0 ? tileFt : FeetPerSquare;
        var allowedSteps = RangeCellsForFt(rangeFt, step);
        var horizontalSteps = Math.Max(Math.Abs(J.Num(a, "x") - J.Num(b, "x")), Math.Abs(J.Num(a, "y") - J.Num(b, "y")));
        var verticalSteps = map is not null ? Math.Abs(LayerElevationFt(map, ZOf(a)) - LayerElevationFt(map, ZOf(b))) / step : 0;
        return Math.Max(horizontalSteps, verticalSteps) <= allowedSteps + 1e-9;
    }

    public static double MapTileFt(JsonObject state, MapRegistry maps)
    {
        var location = LocateGrid(state, maps);
        return location?.TileFt ?? FeetPerSquare;
    }

    public static JsonObject? FindUnit(JsonNode? state, string unitId)
    {
        return J.ArrAt(state, "units").OfType<JsonObject>().FirstOrDefault(unit => J.Str(unit, "id") == unitId);
    }

    public static CompiledMap? LocateGrid(JsonObject state, MapRegistry maps)
    {
        var mapState = J.GetObj(state, "map");
        if (mapState is null) return null;
        var map = maps.Get(J.Str(mapState, "id"));
        if (map is null || map.Version != J.Int(mapState, "version")) return null;
        return map;
    }

    private static bool LayerInBounds(CompiledLayer layer, JsonNode? position)
    {
        return J.Num(position, "x") >= 0 && J.Num(position, "y") >= 0 && J.Num(position, "x") < layer.Width && J.Num(position, "y") < layer.Height;
    }

    private static bool InBounds(CompiledMap map, JsonNode? position)
    {
        var layer = LayerForZ(map, ZOf(position));
        return layer is not null && LayerInBounds(layer, position);
    }

    private static JsonObject? GroundTileAt(CompiledMap map, CompiledLayer layer, JsonNode? position)
    {
        var x = (int)J.Num(position, "x");
        var y = (int)J.Num(position, "y");
        var index = layer.Ground[y * layer.Width + x];
        return index < map.GroundTiles.Count ? map.GroundTiles[index] : null;
    }

    private static bool WallBlocksMovement(CompiledMap map, CompiledLayer layer, string axis, int x, int y)
    {
        if (axis == "horizontal")
        {
            if (x < 0 || x >= layer.Width || y < 0 || y > layer.Height) return true;
            var type = layer.HorizontalWalls[y * layer.Width + x];
            return type < map.WallTiles.Count && J.Bool(map.WallTiles[type], "blocksMovement");
        }
        if (x < 0 || x > layer.Width || y < 0 || y >= layer.Height) return true;
        var vtype = layer.VerticalWalls[y * (layer.Width + 1) + x];
        return vtype < map.WallTiles.Count && J.Bool(map.WallTiles[vtype], "blocksMovement");
    }

    private static bool ClosedEdgeObjectBlocks(JsonObject state, CompiledLayer layer, string axis, int x, int y)
    {
        var mapState = J.GetObj(state, "map");
        foreach (var obj in J.ArrAt(mapState, "objects").OfType<JsonObject>())
        {
            if (J.Str(obj, "status") != "active" || J.StrOrNull(obj, "edge") is null || J.Int(obj, "z") != layer.Z) continue;
            if (obj.ContainsKey("open") && obj["open"] is not null && J.Bool(obj, "open")) continue;
            var placement = MapContract.PlacementOf(layer, J.Str(obj, "id"));
            if (placement is null || !placement.BlocksEdge || placement.Boundary is null) continue;
            var boundary = placement.Boundary;
            if (boundary.Axis == axis && boundary.X == x && boundary.Y == y) return true;
        }
        return false;
    }

    private static bool EdgeBlocked(JsonObject state, CompiledMap map, CompiledLayer layer, string axis, int x, int y)
    {
        if (WallBlocksMovement(map, layer, axis, x, y)) return true;
        return ClosedEdgeObjectBlocks(state, layer, axis, x, y);
    }

    private static bool CellObjectBlocks(JsonObject state, CompiledLayer layer, JsonNode? position)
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

    private static bool UnitOccupies(JsonObject state, JsonNode? position, string? exceptUnitId = null)
    {
        var z = ZOf(position);
        foreach (var unit in J.ArrAt(state, "units").OfType<JsonObject>())
        {
            if (J.Str(unit, "status") != "active") continue;
            if (exceptUnitId is not null && J.Str(unit, "id") == exceptUnitId) continue;
            var pos = J.GetObj(unit, "position");
            if (pos is null) continue;
            if (J.Num(pos, "x") == J.Num(position, "x") && J.Num(pos, "y") == J.Num(position, "y") && ZOf(pos) == z) return true;
        }
        return false;
    }

    private static bool CellPassable(JsonObject state, CompiledMap map, CompiledLayer layer, JsonNode? position, string? exceptUnitId = null)
    {
        if (ZOf(position) != layer.Z || !LayerInBounds(layer, position)) return false;
        var tile = GroundTileAt(map, layer, position);
        if (tile is null || !J.Bool(tile, "walkable")) return false;
        if (CellObjectBlocks(state, layer, position)) return false;
        if (UnitOccupies(state, position, exceptUnitId)) return false;
        return true;
    }

    public static bool IsInside(JsonObject state, JsonNode? position, MapRegistry maps)
    {
        var map = LocateGrid(state, maps);
        return map is not null && InBounds(map, position);
    }

    public static bool IsOccupied(JsonObject state, JsonNode? position, string? exceptUnitId, MapRegistry maps)
    {
        var map = LocateGrid(state, maps);
        if (map is null) return true;
        var layer = LayerForZ(map, ZOf(position));
        if (layer is null) return true;
        return UnitOccupies(state, position, exceptUnitId) || CellObjectBlocks(state, layer, position);
    }

    private static bool CanStep(JsonObject state, CompiledMap map, CompiledLayer layer, int fromX, int fromY, int toX, int toY, string moverId)
    {
        var dx = toX - fromX;
        var dy = toY - fromY;
        if (Math.Abs(dx) > 1 || Math.Abs(dy) > 1 || (dx == 0 && dy == 0)) return false;
        var to = new JsonObject { ["x"] = toX, ["y"] = toY, ["z"] = layer.Z };
        if (!CellPassable(state, map, layer, to, moverId)) return false;
        if (dx != 0 && dy != 0)
        {
            if (map.DiagonalCorners == "allowed") return true;
            var sideX = new JsonObject { ["x"] = fromX + dx, ["y"] = fromY, ["z"] = layer.Z };
            var sideY = new JsonObject { ["x"] = fromX, ["y"] = fromY + dy, ["z"] = layer.Z };
            if (!CellPassable(state, map, layer, sideX, moverId) || !CellPassable(state, map, layer, sideY, moverId)) return false;
            var verticalX = dx > 0 ? fromX + 1 : fromX;
            var horizontalY = dy > 0 ? fromY + 1 : fromY;
            if (EdgeBlocked(state, map, layer, "vertical", verticalX, fromY) ||
                EdgeBlocked(state, map, layer, "vertical", verticalX, toY) ||
                EdgeBlocked(state, map, layer, "horizontal", fromX, horizontalY) ||
                EdgeBlocked(state, map, layer, "horizontal", toX, horizontalY)) return false;
            return true;
        }
        if (dx != 0)
        {
            var verticalX = dx > 0 ? fromX + 1 : fromX;
            return !EdgeBlocked(state, map, layer, "vertical", verticalX, fromY);
        }
        var horizontalY2 = dy > 0 ? fromY + 1 : fromY;
        return !EdgeBlocked(state, map, layer, "horizontal", fromX, horizontalY2);
    }

    private sealed class NodeSpace
    {
        public List<CompiledLayer> Layers = new();
        public Dictionary<int, int> LayerIndex = new();
        public List<(int Z, int X, int Y)> Nodes = new();
        public Dictionary<string, int> IndexOf = new();
        public Dictionary<int, List<CompiledPortal>> PortalsByNode = new();
    }

    private static NodeSpace BuildNodeSpace(CompiledMap map)
    {
        var space = new NodeSpace();
        space.Layers = map.Layers.OrderBy(layer => layer.Z).ToList();
        for (var li = 0; li < space.Layers.Count; li++)
        {
            var layer = space.Layers[li];
            space.LayerIndex[layer.Z] = li;
            for (var y = 0; y < layer.Height; y++)
            {
                for (var x = 0; x < layer.Width; x++)
                {
                    var index = space.Nodes.Count;
                    space.Nodes.Add((layer.Z, x, y));
                    space.IndexOf[$"{layer.Z},{x},{y}"] = index;
                }
            }
        }
        foreach (var portal in map.Portals)
        {
            var key = $"{portal.FromZ},{portal.FromX},{portal.FromY}";
            if (!space.IndexOf.TryGetValue(key, out var fromIndex)) continue;
            if (!space.PortalsByNode.TryGetValue(fromIndex, out var list))
            {
                list = new List<CompiledPortal>();
                space.PortalsByNode[fromIndex] = list;
            }
            list.Add(portal);
        }
        return space;
    }

    private sealed class DijkstraResult
    {
        public NodeSpace Space = new();
        public double[] Dist = Array.Empty<double>();
        public double[] Turns = Array.Empty<double>();
        public int[] Previous = Array.Empty<int>();
        public string?[] PreviousPortal = Array.Empty<string?>();
        public int StartIndex = -1;
    }

    private static DijkstraResult RunDijkstra(JsonObject state, CompiledMap map, JsonNode from, double maxCostFt, string moverId)
    {
        var space = BuildNodeSpace(map);
        var count = space.Nodes.Count;
        var dist = Enumerable.Repeat(double.PositiveInfinity, count).ToArray();
        var turns = Enumerable.Repeat(double.PositiveInfinity, count).ToArray();
        var previous = Enumerable.Repeat(-1, count).ToArray();
        var previousPortal = new string?[count];
        var lastDir = Enumerable.Repeat("", count).ToArray();
        var startKey = $"{ZOf(from)},{J.Num(from, "x")},{J.Num(from, "y")}";
        var startIndex = space.IndexOf.TryGetValue(startKey, out var si) ? si : -1;
        if (startIndex < 0)
        {
            return new DijkstraResult { Space = space, Dist = dist, Turns = turns, Previous = previous, PreviousPortal = previousPortal, StartIndex = startIndex };
        }
        dist[startIndex] = 0;
        turns[startIndex] = 0;
        var heap = new PriorityQueue<(int Index, double Cost, double Turns), (double Cost, double Turns, int Index)>(
            Comparer<(double Cost, double Turns, int Index)>.Create((a, b) =>
            {
                var c = a.Cost.CompareTo(b.Cost);
                if (c != 0) return c;
                c = a.Turns.CompareTo(b.Turns);
                if (c != 0) return c;
                return a.Index.CompareTo(b.Index);
            }));
        heap.Enqueue((startIndex, 0, 0), (0, 0, startIndex));
        var settled = new bool[count];

        while (heap.Count > 0)
        {
            var top = heap.Dequeue();
            var currentCost = dist[top.Index];
            var currentTurns = turns[top.Index];
            if (top.Cost > currentCost || (top.Cost == currentCost && top.Turns > currentTurns)) continue;
            if (settled[top.Index]) continue;
            settled[top.Index] = true;
            var node = space.Nodes[top.Index];
            if (!space.LayerIndex.TryGetValue(node.Z, out var layerIndex)) continue;
            var layer = space.Layers[layerIndex];

            void Relax(int nextIndex, double nextCost, double nextTurns, string stepKey, string? portalId)
            {
                if (nextCost > maxCostFt || double.IsNaN(nextCost) || double.IsInfinity(nextCost)) return;
                var oldCost = dist[nextIndex];
                var oldTurns = turns[nextIndex];
                if (nextCost < oldCost || (nextCost == oldCost && nextTurns < oldTurns))
                {
                    dist[nextIndex] = nextCost;
                    turns[nextIndex] = nextTurns;
                    lastDir[nextIndex] = stepKey;
                    previous[nextIndex] = top.Index;
                    previousPortal[nextIndex] = portalId;
                    heap.Enqueue((nextIndex, nextCost, nextTurns), (nextCost, nextTurns, nextIndex));
                }
            }

            foreach (var (dx, dy) in Directions)
            {
                var nx = node.X + dx;
                var ny = node.Y + dy;
                if (!CanStep(state, map, layer, node.X, node.Y, nx, ny, moverId)) continue;
                var next = new JsonObject { ["x"] = nx, ["y"] = ny, ["z"] = node.Z };
                var tile = GroundTileAt(map, layer, next);
                var stepCost = tile is not null && tile.ContainsKey("costFt") && tile["costFt"] is not null ? J.Num(tile, "costFt") : map.TileFt;
                if (!space.IndexOf.TryGetValue($"{node.Z},{nx},{ny}", out var nextIndex)) continue;
                var stepKey = $"{dx},{dy}";
                var currentDir = lastDir[top.Index];
                var nextTurns = currentTurns + (currentDir.Length > 0 && currentDir != stepKey ? 1 : 0);
                Relax(nextIndex, top.Cost + stepCost, nextTurns, stepKey, null);
            }

            if (space.PortalsByNode.TryGetValue(top.Index, out var portals))
            {
                foreach (var portal in portals)
                {
                    var targetLayer = LayerForZ(map, portal.ToZ);
                    if (targetLayer is null) continue;
                    var targetPos = new JsonObject { ["x"] = portal.ToX, ["y"] = portal.ToY, ["z"] = portal.ToZ };
                    if (!CellPassable(state, map, targetLayer, targetPos, moverId)) continue;
                    if (!space.IndexOf.TryGetValue($"{portal.ToZ},{portal.ToX},{portal.ToY}", out var nextIndex) || nextIndex == top.Index) continue;
                    var stepKey = $"portal:{portal.Id}";
                    var currentDir = lastDir[top.Index];
                    var nextTurns = currentTurns + (currentDir.Length > 0 && currentDir != stepKey ? 1 : 0);
                    Relax(nextIndex, top.Cost + portal.CostFt, nextTurns, stepKey, portal.Id);
                }
            }
        }
        return new DijkstraResult { Space = space, Dist = dist, Turns = turns, Previous = previous, PreviousPortal = previousPortal, StartIndex = startIndex };
    }

    public static JsonObject? FindPath(JsonObject state, JsonNode from, JsonNode to, double maxCostFt, string moverId, MapRegistry maps)
    {
        var map = LocateGrid(state, maps);
        if (map is null) return null;
        var fromZ = ZOf(from);
        var toZ = ZOf(to);
        var fromLayer = LayerForZ(map, fromZ);
        var toLayer = LayerForZ(map, toZ);
        if (fromLayer is null || toLayer is null || !LayerInBounds(fromLayer, from) || !LayerInBounds(toLayer, to)) return null;
        if (J.Num(from, "x") == J.Num(to, "x") && J.Num(from, "y") == J.Num(to, "y") && fromZ == toZ) return null;
        if (!CellPassable(state, map, toLayer, to, moverId)) return null;
        var result = RunDijkstra(state, map, from, maxCostFt, moverId);
        var goalKey = $"{toZ},{J.Num(to, "x")},{J.Num(to, "y")}";
        if (!result.Space.IndexOf.TryGetValue(goalKey, out var goal) || result.StartIndex < 0) return null;
        var total = result.Dist[goal];
        if (double.IsInfinity(total) || double.IsNaN(total) || total > maxCostFt) return null;
        var reversed = new List<int>();
        var cursor = goal;
        while (cursor != result.StartIndex)
        {
            reversed.Add(cursor);
            cursor = result.Previous[cursor];
            if (cursor < 0) return null;
        }
        reversed.Reverse();
        var path = new JsonArray();
        var portals = new JsonArray();
        var prevPos = new JsonObject { ["x"] = J.Num(from, "x"), ["y"] = J.Num(from, "y"), ["z"] = fromZ };
        foreach (var index in reversed)
        {
            var node = result.Space.Nodes[index];
            var position = new JsonObject { ["x"] = node.X, ["y"] = node.Y, ["z"] = node.Z };
            var portalId = result.PreviousPortal[index];
            if (!string.IsNullOrEmpty(portalId))
            {
                portals.Add(new JsonObject { ["portalId"] = portalId, ["from"] = prevPos.DeepClone(), ["to"] = position.DeepClone() });
            }
            path.Add(position);
            prevPos = position;
        }
        return new JsonObject { ["path"] = path, ["costFt"] = total, ["portals"] = portals };
    }

    public static double PathDistanceFt(JsonNode? from, JsonNode? path, CompiledMap? map, double tileFt)
    {
        double total = 0;
        var previous = from;
        foreach (var step in (path as JsonArray ?? new JsonArray()))
        {
            total += DistanceFt(previous, step, tileFt);
            if (map is not null && ZOf(previous) != ZOf(step))
            {
                total += Math.Abs(LayerElevationFt(map, ZOf(step)) - LayerElevationFt(map, ZOf(previous)));
            }
            previous = step;
        }
        return total;
    }

    public static JsonArray RangeCells(JsonObject state, JsonNode? actor, double rangeFt, MapRegistry maps, bool includeOrigin = false)
    {
        var map = LocateGrid(state, maps);
        var cells = new JsonArray();
        if (map is null) return cells;
        var actorPos = J.GetObj(actor, "position");
        foreach (var layer in map.Layers.OrderBy(layer => layer.Z))
        {
            for (var y = 0; y < layer.Height; y++)
            {
                for (var x = 0; x < layer.Width; x++)
                {
                    var position = new JsonObject { ["x"] = x, ["y"] = y, ["z"] = layer.Z };
                    var sameCell = J.Num(actorPos, "x") == x && J.Num(actorPos, "y") == y && ZOf(actorPos) == layer.Z;
                    if (sameCell && !includeOrigin) continue;
                    if (WithinRangeFt(actorPos, position, rangeFt, map.TileFt, map)) cells.Add(position);
                }
            }
        }
        return cells;
    }

    public static JsonArray ReachableCells(JsonObject state, JsonObject unit, MapRegistry maps)
    {
        var map = LocateGrid(state, maps);
        var cells = new JsonArray();
        if (map is null) return cells;
        var economy = J.GetObj(unit, "economy");
        var movementFt = J.Num(economy, "movementFt");
        var position = J.GetObj(unit, "position");
        if (position is null) return cells;
        var result = RunDijkstra(state, map, position, movementFt, J.Str(unit, "id"));
        for (var i = 0; i < result.Space.Nodes.Count; i++)
        {
            if (i == result.StartIndex) continue;
            var cost = result.Dist[i];
            if (!double.IsInfinity(cost) && !double.IsNaN(cost) && cost <= movementFt)
            {
                var node = result.Space.Nodes[i];
                cells.Add(new JsonObject { ["x"] = node.X, ["y"] = node.Y, ["z"] = node.Z });
            }
        }
        return cells;
    }
}
