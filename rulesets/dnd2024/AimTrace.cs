using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

/// <summary>aim/trace.ts：3D 直线/抛物线轨迹追踪与三维视线体积阻挡采样。</summary>
public static class AimTrace
{
    private const double Eps = 1e-9;
    private const int MaxTraceSamples = 4096;

    private static bool InBounds(CompiledLayer layer, int x, int y)
    {
        return x >= 0 && y >= 0 && x < layer.Width && y < layer.Height;
    }

    private static bool EdgeOutOfBounds(CompiledLayer layer, string axis, int x, int y)
    {
        if (axis == "horizontal")
        {
            return x < 0 || x >= layer.Width || y < 0 || y > layer.Height;
        }
        return x < 0 || x > layer.Width || y < 0 || y >= layer.Height;
    }

    private static string? EdgeBlockerKind(
        JsonObject state,
        CompiledMap map,
        CompiledLayer layer,
        string axis,
        int x,
        int y,
        PropagationRule rule,
        double altitudeFt)
    {
        if (EdgeOutOfBounds(layer, axis, x, y)) return "boundary";
        var relativeAltitude = altitudeFt - layer.ElevationFt;
        if (relativeAltitude < -Eps || relativeAltitude > layer.HeightFt + Eps) return null;
        var wall = Propagation.WallAt(map, layer, axis, x, y);
        if (wall is not null)
        {
            var wallHeight = AimJson.NumberOrNull(wall, "heightFt");
            if (J.Bool(wall, "blocksSight") && !Propagation.HeightIgnored(wallHeight, rule))
            {
                var heightFt = wallHeight ?? layer.HeightFt;
                if (relativeAltitude <= heightFt + Eps) return "wall";
            }
        }
        if (Propagation.EdgeClosedObjectBlocks(state, layer, new PlacementEdge { Axis = axis, X = x, Y = y }))
        {
            return "object";
        }
        return null;
    }

    private static string? CellBlockerKind(
        JsonObject state,
        CompiledMap map,
        CompiledLayer layer,
        int x,
        int y,
        PropagationRule rule,
        double altitudeFt)
    {
        if (!InBounds(layer, x, y)) return "boundary";
        var relativeAltitude = altitudeFt - layer.ElevationFt;
        if (relativeAltitude < -Eps || relativeAltitude > layer.HeightFt + Eps) return null;
        var position = new JsonObject { ["x"] = x, ["y"] = y, ["z"] = layer.Z };
        if (Propagation.EdgeClosedObjectBlocks(state, layer, null, position)) return "object";
        var tile = Propagation.GroundTileAt(map, layer, position);
        if (tile is null) return "terrain";
        if (!J.Bool(tile, "blocksSight") || J.BoolOrNull(tile, "opaque") == false) return null;
        var tileHeight = AimJson.NumberOrNull(tile, "heightFt");
        if (Propagation.HeightIgnored(tileHeight, rule)) return null;
        if (tileHeight is not null && relativeAltitude > tileHeight.Value + Eps) return null;
        return "terrain";
    }

    private static CompiledLayer? LayerForAltitude(List<CompiledLayer> layers, double altitudeFt, double preferredZ)
    {
        var active = layers
            .Where(layer => altitudeFt >= layer.ElevationFt - Eps && altitudeFt <= layer.ElevationFt + layer.HeightFt + Eps)
            .ToList();
        if (active.Count > 0)
        {
            var preferred = active.FirstOrDefault(layer => layer.Z == preferredZ);
            return preferred ?? active[0];
        }
        CompiledLayer? best = null;
        var bestDistance = double.PositiveInfinity;
        foreach (var layer in layers)
        {
            var dx = Math.Max(Math.Max(layer.ElevationFt - altitudeFt, altitudeFt - (layer.ElevationFt + layer.HeightFt)), 0);
            if (dx < bestDistance)
            {
                bestDistance = dx;
                best = layer;
            }
        }
        return best;
    }

    private static bool SameCell(JsonNode? a, JsonNode? b)
    {
        return J.Num(a, "x") == J.Num(b, "x") &&
               J.Num(a, "y") == J.Num(b, "y") &&
               J.Num(a, "z") == J.Num(b, "z");
    }

    private static void PushUnique(List<JsonObject> trajectory, JsonObject cell)
    {
        var last = trajectory.Count > 0 ? trajectory[^1] : null;
        if (last is null || !SameCell(last, cell))
        {
            trajectory.Add((JsonObject)cell.DeepClone());
        }
    }

    private static void EnsureEndsAt(List<JsonObject> trajectory, JsonObject cell, JsonObject source)
    {
        if (SameCell(cell, source)) return;
        var last = trajectory.Count > 0 ? trajectory[^1] : null;
        if (last is null || !SameCell(last, cell))
        {
            trajectory.Add((JsonObject)cell.DeepClone());
        }
    }

    private static JsonObject ClonePoint(JsonNode? node)
    {
        return node is JsonObject obj ? (JsonObject)obj.DeepClone() : new JsonObject();
    }

    /// <summary>
    /// 3D 直线/抛物线轨迹追踪：
    /// - 沿来源→请求点采样，检查所有垂直区间覆盖样本高度的层；
    /// - 边界墙/关闭边门按边阻挡，阻挡地形/占格物件按格阻挡；
    /// - 抛物线通过 peakFt 给直线高度叠加 4*peak*t*(1-t)；
    /// - 返回首次阻挡的落点/边与经过格（来源不含，包含最终落点）。
    /// </summary>
    public static TraceResult TraceLineAim(
        JsonObject state,
        CompiledMap map,
        JsonNode? from,
        JsonNode? requested,
        PropagationRule rule,
        double peakFt = 0)
    {
        var fromX = J.Num(from, "x");
        var fromY = J.Num(from, "y");
        var reqX = J.Num(requested, "x");
        var reqY = J.Num(requested, "y");
        var fromZ = GridRules.ZOf(from);
        var toZ = GridRules.ZOf(requested);
        var fromLayer = AimContract.LayerOf(map, fromZ);
        var toLayer = AimContract.LayerOf(map, toZ);
        if (fromLayer is null || toLayer is null)
        {
            return new TraceResult
            {
                Impact = ClonePoint(requested),
                ImpactEdge = null,
                BlockedBy = null,
                Trajectory = new List<JsonObject> { ClonePoint(requested) },
            };
        }
        var sourceCell = new JsonObject { ["x"] = fromX, ["y"] = fromY, ["z"] = fromZ };
        var requestedCell = new JsonObject { ["x"] = reqX, ["y"] = reqY, ["z"] = toZ };
        if (SameCell(sourceCell, requestedCell))
        {
            var impactSelf = ClonePoint(requested);
            impactSelf["z"] = toZ;
            return new TraceResult
            {
                Impact = impactSelf,
                ImpactEdge = null,
                BlockedBy = null,
                Trajectory = new List<JsonObject>(),
            };
        }

        var layers = AimSpace.SortedLayers(map);
        var startAlt = (double)fromLayer.ElevationFt;
        var endAlt = (double)toLayer.ElevationFt;
        var horizontalDistance = JsMath.Hypot(reqX - fromX, reqY - fromY);
        var altSpan = Math.Abs(endAlt - startAlt) + 4 * Math.Max(0.0, peakFt);
        var samples = (int)Math.Min(
            (double)MaxTraceSamples,
            Math.Max(
                16.0,
                Math.Ceiling(horizontalDistance * 10) +
                    Math.Ceiling((altSpan / Math.Max(1, map.TileFt)) * 8)));
        var previousCell = new Dictionary<int, (int X, int Y)>();
        var trajectory = new List<JsonObject>();
        double AltitudeAt(double t) => startAlt + (endAlt - startAlt) * t + 4 * peakFt * t * (1 - t);

        for (var i = 0; i <= samples; i += 1)
        {
            var t = (double)i / samples;
            var sx = fromX + (reqX - fromX) * t;
            var sy = fromY + (reqY - fromY) * t;
            var alt = AltitudeAt(t);
            var cx = JsMath.RoundInt(sx);
            var cy = JsMath.RoundInt(sy);

            // 该样本落入的层（用于主要轨迹记录，并检查所有影响样本高度的层）。
            var mainLayer = LayerForAltitude(layers, alt, toZ);
            var sampleCells = new List<(CompiledLayer Layer, JsonObject Cell, (int X, int Y)? Prev)>();
            foreach (var layer in layers)
            {
                if (alt < layer.ElevationFt - Eps || alt > layer.ElevationFt + layer.HeightFt + Eps)
                {
                    continue;
                }
                (int X, int Y)? prev = null;
                if (previousCell.TryGetValue(layer.Z, out var found)) prev = found;
                sampleCells.Add((layer, new JsonObject { ["x"] = cx, ["y"] = cy, ["z"] = layer.Z }, prev));
            }

            if (i > 0)
            {
                // 先检查跨边（对角跨越时 crossingEdges 会同时检查保守侧边）。
                foreach (var entry in sampleCells)
                {
                    if (entry.Prev is null) continue;
                    var prevObj = new JsonObject { ["x"] = entry.Prev.Value.X, ["y"] = entry.Prev.Value.Y };
                    var currObj = new JsonObject { ["x"] = cx, ["y"] = cy };
                    foreach (var edge in Propagation.CrossingEdges(prevObj, currObj))
                    {
                        var kind = EdgeBlockerKind(state, map, entry.Layer, edge.Axis, edge.X, edge.Y, rule, alt);
                        if (kind is not null)
                        {
                            var impact = new JsonObject
                            {
                                ["x"] = entry.Prev.Value.X,
                                ["y"] = entry.Prev.Value.Y,
                                ["z"] = entry.Layer.Z,
                            };
                            EnsureEndsAt(trajectory, impact, sourceCell);
                            var aimEdge = new JsonObject { ["axis"] = edge.Axis, ["x"] = edge.X, ["y"] = edge.Y };
                            var blockedBy = new JsonObject
                            {
                                ["kind"] = kind,
                                ["cell"] = null,
                                ["edge"] = aimEdge.DeepClone(),
                            };
                            return new TraceResult
                            {
                                Impact = impact,
                                ImpactEdge = aimEdge,
                                BlockedBy = blockedBy,
                                Trajectory = trajectory,
                            };
                        }
                    }
                }
                // 再检查进入的格（含目标格上的障碍）。
                foreach (var entry in sampleCells)
                {
                    if (i == 0) continue;
                    var kind = CellBlockerKind(state, map, entry.Layer, cx, cy, rule, alt);
                    if (kind is not null)
                    {
                        var impact = (JsonObject)entry.Cell.DeepClone();
                        EnsureEndsAt(trajectory, impact, sourceCell);
                        var blockedBy = new JsonObject
                        {
                            ["kind"] = kind,
                            ["cell"] = impact.DeepClone(),
                            ["edge"] = null,
                        };
                        return new TraceResult
                        {
                            Impact = impact,
                            ImpactEdge = null,
                            BlockedBy = blockedBy,
                            Trajectory = trajectory,
                        };
                    }
                }
            }

            foreach (var entry in sampleCells)
            {
                previousCell[entry.Layer.Z] = (cx, cy);
            }
            if (mainLayer is not null)
            {
                var mainCell = new JsonObject { ["x"] = cx, ["y"] = cy, ["z"] = mainLayer.Z };
                if (!SameCell(mainCell, sourceCell))
                {
                    PushUnique(trajectory, mainCell);
                }
            }
        }

        var finalImpact = new JsonObject { ["x"] = reqX, ["y"] = reqY, ["z"] = toZ };
        EnsureEndsAt(trajectory, finalImpact, sourceCell);
        return new TraceResult
        {
            Impact = finalImpact,
            ImpactEdge = null,
            BlockedBy = null,
            Trajectory = trajectory,
        };
    }

    /// <summary>
    /// 通用三维视线采样追踪：用于战争迷雾的任意眼高/身体采样点连线。
    /// 与 traceLineAim 共用同一套墙体/地形/物件阻挡判定；只回答是否被遮挡及首次阻挡格/边。
    /// </summary>
    public static VolumeTraceResult TraceVolumeBlocked(
        JsonObject state,
        CompiledMap map,
        JsonNode? from,
        JsonNode? to,
        PropagationRule rule,
        int startLayerZ = 1)
    {
        return TraceVolumeBlockedCore(
            state,
            map,
            J.Num(from, "x", double.NaN),
            J.Num(from, "y", double.NaN),
            J.Num(from, "altFt", double.NaN),
            J.Num(to, "x", double.NaN),
            J.Num(to, "y", double.NaN),
            J.Num(to, "altFt", double.NaN),
            rule,
            startLayerZ);
    }

    public static VolumeTraceResult TraceVolumeBlocked(
        JsonObject state,
        CompiledMap map,
        VolumePoint from,
        VolumePoint to,
        PropagationRule rule,
        int startLayerZ = 1)
    {
        return TraceVolumeBlockedCore(
            state,
            map,
            from.X,
            from.Y,
            from.AltFt,
            to.X,
            to.Y,
            to.AltFt,
            rule,
            startLayerZ);
    }

    private static VolumeTraceResult TraceVolumeBlockedCore(
        JsonObject state,
        CompiledMap map,
        double fromX,
        double fromY,
        double fromAltFt,
        double toX,
        double toY,
        double toAltFt,
        PropagationRule rule,
        int startLayerZ)
    {
        var layers = AimSpace.SortedLayers(map);
        var startCellX = JsMath.RoundInt(fromX);
        var startCellY = JsMath.RoundInt(fromY);
        var horizontalDistance = JsMath.Hypot(toX - fromX, toY - fromY);
        var altSpan = Math.Abs(toAltFt - fromAltFt);
        var samples = (int)Math.Min(
            8192.0,
            Math.Max(
                16.0,
                Math.Ceiling(horizontalDistance * 20) +
                    Math.Ceiling((altSpan / Math.Max(1, map.TileFt)) * 16)));
        var previousCell = new Dictionary<int, (int X, int Y)>();
        for (var i = 0; i <= samples; i += 1)
        {
            var t = (double)i / samples;
            var sx = fromX + (toX - fromX) * t;
            var sy = fromY + (toY - fromY) * t;
            var alt = fromAltFt + (toAltFt - fromAltFt) * t;
            var cx = JsMath.RoundInt(sx);
            var cy = JsMath.RoundInt(sy);
            var sampleCells = new List<(CompiledLayer Layer, (int X, int Y)? Prev)>();
            foreach (var layer in layers)
            {
                if (alt < layer.ElevationFt - Eps || alt > layer.ElevationFt + layer.HeightFt + Eps)
                {
                    continue;
                }
                (int X, int Y)? prev = null;
                if (previousCell.TryGetValue(layer.Z, out var found)) prev = found;
                sampleCells.Add((layer, prev));
            }
            if (i > 0)
            {
                foreach (var entry in sampleCells)
                {
                    if (entry.Prev is null) continue;
                    if (entry.Prev.Value.X == cx && entry.Prev.Value.Y == cy) continue;
                    var prevObj = new JsonObject { ["x"] = entry.Prev.Value.X, ["y"] = entry.Prev.Value.Y };
                    var currObj = new JsonObject { ["x"] = cx, ["y"] = cy };
                    foreach (var edge in Propagation.CrossingEdges(prevObj, currObj))
                    {
                        var kind = EdgeBlockerKind(state, map, entry.Layer, edge.Axis, edge.X, edge.Y, rule, alt);
                        if (kind is not null)
                        {
                            return new VolumeTraceResult
                            {
                                Blocked = true,
                                BlockerCell = new JsonObject
                                {
                                    ["x"] = entry.Prev.Value.X,
                                    ["y"] = entry.Prev.Value.Y,
                                    ["z"] = entry.Layer.Z,
                                },
                                BlockerEdge = new JsonObject
                                {
                                    ["axis"] = edge.Axis,
                                    ["x"] = edge.X,
                                    ["y"] = edge.Y,
                                },
                            };
                        }
                    }
                }
                foreach (var entry in sampleCells)
                {
                    if (entry.Layer.Z == startLayerZ && cx == startCellX && cy == startCellY)
                    {
                        continue;
                    }
                    var kind = CellBlockerKind(state, map, entry.Layer, cx, cy, rule, alt);
                    if (kind is not null)
                    {
                        return new VolumeTraceResult
                        {
                            Blocked = true,
                            BlockerCell = new JsonObject { ["x"] = cx, ["y"] = cy, ["z"] = entry.Layer.Z },
                            BlockerEdge = null,
                        };
                    }
                }
            }
            foreach (var entry in sampleCells)
            {
                previousCell[entry.Layer.Z] = (cx, cy);
            }
        }
        return new VolumeTraceResult { Blocked = false, BlockerCell = null, BlockerEdge = null };
    }
}
