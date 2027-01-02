using System.Text.Json.Nodes;
using TacticsDND.Ai;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

public static partial class GridRules
{
    /// <summary>
    /// Whole-map movement topology for AI. It uses the same walk, diagonal and portal rules as
    /// FindPath, but ignores the current movement budget and keeps occupied cells as field targets.
    /// Units (except the mover's own cell) are marked occupied; the AI may not enter them.
    /// </summary>
    public static AiMovementGraph BuildMoveGraph(JsonObject state, JsonObject mover, MapRegistry maps)
    {
        var map = LocateGrid(state, maps);
        var cells = new List<AiCell>();
        var occupied = new List<bool>();
        var index = new Dictionary<AiCell, int>();
        if (map is null) return new AiMovementGraph(cells, occupied, Array.Empty<IReadOnlyList<AiEdge>>(), Array.Empty<IReadOnlyList<AiEdge>>());
        var moverId = J.Str(mover, "id");
        bool Structural(CompiledLayer layer, int x, int y)
        {
            if (x < 0 || y < 0 || x >= layer.Width || y >= layer.Height) return false;
            var position = new JsonObject { ["x"] = x, ["y"] = y, ["z"] = layer.Z };
            var tile = GroundTileAt(map, layer, position);
            return tile is not null && J.Bool(tile, "walkable") && !CellObjectBlocks(state, layer, position);
        }
        foreach (var layer in map.Layers.OrderBy(layer => layer.Z))
        {
            for (var y = 0; y < layer.Height; y++)
            {
                for (var x = 0; x < layer.Width; x++)
                {
                    if (!Structural(layer, x, y)) continue;
                    var cell = new AiCell(x, y, layer.Z);
                    index[cell] = cells.Count;
                    cells.Add(cell);
                    var position = new JsonObject { ["x"] = x, ["y"] = y, ["z"] = layer.Z };
                    occupied.Add(UnitOccupies(state, position, moverId));
                }
            }
        }
        var forward = Enumerable.Range(0, cells.Count).Select(_ => new List<AiEdge>()).ToArray();
        var seen = new HashSet<(int, int)>();
        void AddEdge(int from, int to, int cost)
        {
            if (from == to || cost < 0 || !seen.Add((from, to))) return;
            forward[from].Add(new AiEdge(to, cost));
        }
        foreach (var layer in map.Layers.OrderBy(layer => layer.Z))
        {
            foreach (var (dx, dy) in Directions)
            {
                for (var y = 0; y < layer.Height; y++)
                {
                    for (var x = 0; x < layer.Width; x++)
                    {
                        if (!index.TryGetValue(new AiCell(x, y, layer.Z), out var from)) continue;
                        var nx = x + dx;
                        var ny = y + dy;
                        if (!index.TryGetValue(new AiCell(nx, ny, layer.Z), out var to)) continue;
                        if (!Structural(layer, nx, ny)) continue;
                        if (dx != 0 && dy != 0 && map.DiagonalCorners != "allowed")
                        {
                            if (!Structural(layer, x + dx, y) || !Structural(layer, x, y + dy)) continue;
                            var verticalX = dx > 0 ? x + 1 : x;
                            var horizontalY = dy > 0 ? y + 1 : y;
                            if (EdgeBlocked(state, map, layer, "vertical", verticalX, y) ||
                                EdgeBlocked(state, map, layer, "vertical", verticalX, ny) ||
                                EdgeBlocked(state, map, layer, "horizontal", x, horizontalY) ||
                                EdgeBlocked(state, map, layer, "horizontal", nx, horizontalY)) continue;
                        }
                        else if (dx != 0 && dy == 0)
                        {
                            var verticalX = dx > 0 ? x + 1 : x;
                            if (EdgeBlocked(state, map, layer, "vertical", verticalX, y)) continue;
                        }
                        else if (dy != 0 && dx == 0)
                        {
                            var horizontalY = dy > 0 ? y + 1 : y;
                            if (EdgeBlocked(state, map, layer, "horizontal", x, horizontalY)) continue;
                        }
                        var tile = GroundTileAt(map, layer, new JsonObject { ["x"] = nx, ["y"] = ny, ["z"] = layer.Z });
                        var stepCost = tile is not null && tile.ContainsKey("costFt") && tile["costFt"] is not null ? J.Num(tile, "costFt") : map.TileFt;
                        AddEdge(from, to, (int)Math.Round(stepCost));
                    }
                }
            }
            foreach (var portal in layer.Portals)
            {
                if (!index.TryGetValue(new AiCell(portal.FromX, portal.FromY, portal.FromZ), out var from)) continue;
                if (!index.TryGetValue(new AiCell(portal.ToX, portal.ToY, portal.ToZ), out var to)) continue;
                AddEdge(from, to, portal.CostFt);
            }
        }
        var reverse = Enumerable.Range(0, cells.Count).Select(_ => new List<AiEdge>()).ToArray();
        for (var from = 0; from < forward.Length; from++)
        {
            foreach (var edge in forward[from]) reverse[edge.To].Add(new AiEdge(from, edge.CostFt));
        }
        return new AiMovementGraph(
            cells,
            occupied,
            forward.Select(edges => (IReadOnlyList<AiEdge>)edges).ToArray(),
            reverse.Select(edges => (IReadOnlyList<AiEdge>)edges).ToArray());
    }
}
