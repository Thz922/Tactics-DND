using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

/// <summary>aim/collision.ts：参数化轨迹连续碰撞、直线/弧线轨迹与线段阻挡。</summary>
public static class AimCollision
{
    private const double LayerBandEps = 1e-6;

    private static bool InBounds(CompiledLayer layer, int x, int y)
    {
        return x >= 0 && y >= 0 && x < layer.Width && y < layer.Height;
    }

    private static List<CompiledLayer> ActiveLayers(JsonObject state, CompiledMap map, double altFt)
    {
        _ = state;
        var layers = new List<CompiledLayer>();
        foreach (var layer in map.Layers)
        {
            if (altFt >= layer.ElevationFt - LayerBandEps && altFt <= layer.ElevationFt + layer.HeightFt + LayerBandEps)
            {
                layers.Add(layer);
            }
        }
        return layers.OrderBy(layer => layer.Z).ToList();
    }

    private static JsonObject BoundaryBlocker()
    {
        return new JsonObject
        {
            ["kind"] = "boundary",
            ["cell"] = null,
            ["edge"] = null,
            ["unitId"] = null,
            ["point"] = null,
        };
    }

    private static JsonObject CellBlockerValue(string kind, JsonObject cell, string? unitId = null)
    {
        return new JsonObject
        {
            ["kind"] = kind,
            ["cell"] = cell.DeepClone(),
            ["edge"] = null,
            ["unitId"] = unitId,
            ["point"] = null,
        };
    }

    private static JsonObject EdgeValue(PlacementEdge edge)
    {
        return new JsonObject
        {
            ["axis"] = edge.Axis,
            ["x"] = edge.X,
            ["y"] = edge.Y,
        };
    }

    private static JsonObject? EdgeBlocker(
        JsonObject state,
        CompiledMap map,
        CompiledLayer layer,
        PlacementEdge edge,
        double altFt,
        PropagationRule rule)
    {
        var relative = altFt - layer.ElevationFt;
        if (relative < -LayerBandEps || relative > layer.HeightFt + LayerBandEps) return null;
        var wall = Propagation.WallAt(map, layer, edge.Axis, edge.X, edge.Y);
        var edgeObj = Propagation.EdgeClosedObjectBlocks(state, layer, edge);
        var blocksWall = rule.Mode == "path"
            ? wall is not null && J.Bool(wall, "blocksMovement")
            : wall is not null && J.Bool(wall, "blocksSight");
        // 关闭的门等边物件与墙一样阻挡；射线按墙高判定，寻路只看边是否可通行。
        if (wall is not null && blocksWall)
        {
            var wallHeight = AimJson.NumberOrNull(wall, "heightFt");
            double height = wallHeight ?? layer.HeightFt;
            if (rule.Mode == "path" || (relative <= height + LayerBandEps && !Propagation.HeightIgnored(wallHeight, rule)))
            {
                return new JsonObject
                {
                    ["kind"] = "wall",
                    ["cell"] = null,
                    ["edge"] = EdgeValue(edge),
                };
            }
        }
        if (edgeObj)
        {
            return new JsonObject
            {
                ["kind"] = "object",
                ["cell"] = null,
                ["edge"] = EdgeValue(edge),
            };
        }
        return null;
    }

    private static JsonObject? CellBlocker(
        JsonObject state,
        CompiledMap map,
        CompiledLayer layer,
        int x,
        int y,
        double altFt,
        CollisionOptions options)
    {
        var relative = altFt - layer.ElevationFt;
        if (relative < -LayerBandEps || relative > layer.HeightFt + LayerBandEps) return null;
        if (!InBounds(layer, x, y)) return BoundaryBlocker();
        var position = new JsonObject { ["x"] = x, ["y"] = y, ["z"] = layer.Z };
        if (Propagation.EdgeClosedObjectBlocks(state, layer, null, position))
        {
            return CellBlockerValue("object", position);
        }
        var tile = Propagation.GroundTileAt(map, layer, position);
        if (tile is null)
        {
            return CellBlockerValue("terrain", position);
        }
        if (options.Rule.Mode == "path")
        {
            if (!J.Bool(tile, "walkable"))
            {
                return CellBlockerValue("terrain", position);
            }
        }
        else if (J.Bool(tile, "blocksSight") && J.BoolOrNull(tile, "opaque") != false)
        {
            var tileHeight = AimJson.NumberOrNull(tile, "heightFt");
            var blockedByHeight = tileHeight is null || relative <= tileHeight.Value + LayerBandEps;
            if (blockedByHeight && !Propagation.HeightIgnored(tileHeight, options.Rule))
            {
                return CellBlockerValue("terrain", position);
            }
        }
        if (!options.IgnoreUnits)
        {
            foreach (var unit in J.ArrAt(state, "units").OfType<JsonObject>())
            {
                if (!Derive.IsCreature(unit) || J.Str(unit, "status") != "active") continue;
                var unitId = J.Str(unit, "id");
                if (options.ExcludeUnitIds is not null && options.ExcludeUnitIds.Contains(unitId)) continue;
                var pos = J.GetObj(unit, "position");
                if (pos is null) continue;
                if (J.Num(pos, "x") != x || J.Num(pos, "y") != y || GridRules.ZOf(pos) != layer.Z) continue;
                return CellBlockerValue("unit", position, unitId);
            }
        }
        return null;
    }

    private static JsonObject? BlockerBetweenPoints(
        JsonObject state,
        CompiledMap map,
        AltitudePoint p0,
        AltitudePoint p1,
        CollisionOptions options)
    {
        var seen = new HashSet<CompiledLayer>();
        var layers = new List<CompiledLayer>();
        foreach (var layer in ActiveLayers(state, map, p0.AltFt))
        {
            if (seen.Add(layer)) layers.Add(layer);
        }
        foreach (var layer in ActiveLayers(state, map, p1.AltFt))
        {
            if (seen.Add(layer)) layers.Add(layer);
        }
        if (!AimSpace.PointInMapBounds(map, new JsonObject { ["x"] = p1.X, ["y"] = p1.Y, ["z"] = 1 }))
        {
            return BoundaryBlocker();
        }
        var c0x = AimSpace.CellXOf(p0.X);
        var c0y = AimSpace.CellYOf(p0.Y);
        var c1x = AimSpace.CellXOf(p1.X);
        var c1y = AimSpace.CellYOf(p1.Y);
        var altMid = (p0.AltFt + p1.AltFt) / 2;
        var crossing = c0x != c1x || c0y != c1y
            ? Propagation.CrossingEdges(
                new JsonObject { ["x"] = c0x, ["y"] = c0y },
                new JsonObject { ["x"] = c1x, ["y"] = c1y })
            : null;
        foreach (var layer in layers.OrderBy(layer => layer.Z))
        {
            if (crossing is not null)
            {
                foreach (var edge in crossing)
                {
                    var blocker = EdgeBlocker(state, map, layer, edge, altMid, options.Rule);
                    if (blocker is not null) return blocker;
                }
            }
            var activeAtEnd =
                p1.AltFt >= layer.ElevationFt - LayerBandEps &&
                p1.AltFt <= layer.ElevationFt + layer.HeightFt + LayerBandEps;
            if (activeAtEnd)
            {
                var blocker = CellBlocker(state, map, layer, c1x, c1y, p1.AltFt, options);
                if (blocker is not null) return blocker;
            }
        }
        return null;
    }

    /// <summary>沿参数化轨迹（直线/弧线）寻找首次连续碰撞点；返回精确交点与阻挡者。</summary>
    public static AimCollisionHit? TraceParametricCollision(
        JsonObject state,
        CompiledMap map,
        JsonNode? from,
        JsonNode? to,
        ParametricTrace trace,
        CollisionOptions options)
    {
        var horizontal = JsMath.Hypot(
            J.Num(to, "x", double.NaN) - J.Num(from, "x", double.NaN),
            J.Num(to, "y", double.NaN) - J.Num(from, "y", double.NaN));
        var altSpan = Math.Abs(trace.AltAt(1) - trace.AltAt(0));
        var tileFt = Math.Max(1, map.TileFt);
        var samples = (int)Math.Min(
            (double)AimConfig.MaxTrajectorySamples,
            Math.Max(
                32.0,
                Math.Ceiling(horizontal * AimConfig.CollisionSamplesPerCell) +
                    Math.Ceiling((altSpan / tileFt) * AimConfig.CollisionSamplesPerCell)));
        var prevT = 0.0;
        var prevPoint = trace.PointAt(0);
        var prevAlt = trace.AltAt(0);
        var prevSample = new AltitudePoint(J.Num(prevPoint, "x"), J.Num(prevPoint, "y"), prevAlt);
        for (var i = 1; i <= samples; i += 1)
        {
            var t = (double)i / samples;
            var point = trace.PointAt(t);
            var alt = trace.AltAt(t);
            var sample = new AltitudePoint(J.Num(point, "x"), J.Num(point, "y"), alt);
            var blocker = BlockerBetweenPoints(state, map, prevSample, sample, options);
            if (blocker is not null)
            {
                var lo = prevT;
                var hi = t;
                var finalBlocker = blocker;
                for (var step = 0; step < AimConfig.CollisionBisectionSteps; step += 1)
                {
                    var mid = (lo + hi) / 2;
                    var midPoint = trace.PointAt(mid);
                    var midAlt = trace.AltAt(mid);
                    var test = BlockerBetweenPoints(
                        state,
                        map,
                        prevSample,
                        new AltitudePoint(J.Num(midPoint, "x"), J.Num(midPoint, "y"), midAlt),
                        options);
                    if (test is not null)
                    {
                        hi = mid;
                        finalBlocker = test;
                    }
                    else
                    {
                        lo = mid;
                    }
                }
                // 取来源侧最后自由参数点作为接触落点，避免越过墙面/进入阻挡格。
                var hitPoint = trace.PointAt(lo);
                var blockerResult = (JsonObject)finalBlocker.DeepClone();
                blockerResult["point"] = hitPoint.DeepClone();
                if (!blockerResult.ContainsKey("unitId")) blockerResult["unitId"] = null;
                if (!blockerResult.ContainsKey("edge")) blockerResult["edge"] = null;
                return new AimCollisionHit
                {
                    Point = hitPoint,
                    T = lo,
                    Blocker = blockerResult,
                };
            }
            prevT = t;
            prevSample = sample;
        }
        return null;
    }

    public static ParametricTrace StraightTrace(CompiledMap map, JsonNode? from, JsonNode? to)
    {
        var fromX = J.Num(from, "x", double.NaN);
        var fromY = J.Num(from, "y", double.NaN);
        var fromZ = J.Num(from, "z", double.NaN);
        var toX = J.Num(to, "x", double.NaN);
        var toY = J.Num(to, "y", double.NaN);
        var toZ = J.Num(to, "z", double.NaN);
        return new ParametricTrace
        {
            PointAt = t => new JsonObject
            {
                ["x"] = fromX + (toX - fromX) * t,
                ["y"] = fromY + (toY - fromY) * t,
                ["z"] = fromZ + (toZ - fromZ) * t,
            },
            AltAt = t => AimSpace.AltitudeAtZ(map, fromZ + (toZ - fromZ) * t),
        };
    }

    public static ParametricTrace ArcTrace(CompiledMap map, JsonNode? from, JsonNode? to, double peakFt)
    {
        var fromX = J.Num(from, "x", double.NaN);
        var fromY = J.Num(from, "y", double.NaN);
        var fromZ = J.Num(from, "z", double.NaN);
        var toX = J.Num(to, "x", double.NaN);
        var toY = J.Num(to, "y", double.NaN);
        var toZ = J.Num(to, "z", double.NaN);
        var startAlt = AimSpace.AltitudeAtZ(map, fromZ);
        var endAlt = AimSpace.AltitudeAtZ(map, toZ);
        double AltAt(double t) => startAlt + (endAlt - startAlt) * t + 4 * peakFt * t * (1 - t);
        return new ParametricTrace
        {
            PointAt = t =>
            {
                var alt = startAlt + (endAlt - startAlt) * t + 4 * peakFt * t * (1 - t);
                var z = t <= 1e-9 ? fromZ : t >= 1 - 1e-9 ? toZ : AimSpace.ZAtAltitude(map, alt);
                return new JsonObject
                {
                    ["x"] = fromX + (toX - fromX) * t,
                    ["y"] = fromY + (toY - fromY) * t,
                    ["z"] = z,
                };
            },
            AltAt = AltAt,
        };
    }

    /// <summary>非 path 轨迹判定单点是否在障碍/单位中（供寻路曲线段碰撞检查）。</summary>
    public static JsonObject? PointBlocked(
        JsonObject state,
        CompiledMap map,
        JsonNode? point,
        CollisionOptions options)
    {
        var alt = AimSpace.AltitudeAtZ(map, J.Num(point, "z", double.NaN));
        var x = AimSpace.CellXOf(J.Num(point, "x", double.NaN));
        var y = AimSpace.CellYOf(J.Num(point, "y", double.NaN));
        foreach (var layer in ActiveLayers(state, map, alt))
        {
            var blocker = CellBlocker(state, map, layer, x, y, alt, options);
            if (blocker is not null)
            {
                return blocker;
            }
        }
        return null;
    }

    /// <summary>连续线段（任意高度函数）是否无碰撞；用于寻路 shortcut / 曲线校验。</summary>
    public static JsonObject? SegmentBlocked(
        JsonObject state,
        CompiledMap map,
        JsonNode? from,
        JsonNode? to,
        CollisionOptions options,
        Func<double, double>? altitudeOverride = null)
    {
        ParametricTrace trace;
        if (altitudeOverride is not null)
        {
            var fromX = J.Num(from, "x", double.NaN);
            var fromY = J.Num(from, "y", double.NaN);
            var fromZ = J.Num(from, "z", double.NaN);
            var toX = J.Num(to, "x", double.NaN);
            var toY = J.Num(to, "y", double.NaN);
            var toZ = J.Num(to, "z", double.NaN);
            trace = new ParametricTrace
            {
                PointAt = t => new JsonObject
                {
                    ["x"] = fromX + (toX - fromX) * t,
                    ["y"] = fromY + (toY - fromY) * t,
                    ["z"] = fromZ + (toZ - fromZ) * t,
                },
                AltAt = altitudeOverride,
            };
        }
        else
        {
            trace = StraightTrace(map, from, to);
        }
        return TraceParametricCollision(state, map, from, to, trace, options)?.Blocker;
    }

    /// <summary>点从某方向进入格空间的精确边界交点（用于路径终点投影/最近落点）。</summary>
    public static double SegmentDistanceFt(CompiledMap map, JsonNode? a, JsonNode? b)
    {
        var ax = J.Num(a, "x", double.NaN);
        var ay = J.Num(a, "y", double.NaN);
        var az = J.Num(a, "z", double.NaN);
        var bx = J.Num(b, "x", double.NaN);
        var by = J.Num(b, "y", double.NaN);
        var bz = J.Num(b, "z", double.NaN);
        return JsMath.Hypot(
            (ax - bx) * map.TileFt,
            (ay - by) * map.TileFt,
            AimSpace.AltitudeAtZ(map, az) - AimSpace.AltitudeAtZ(map, bz));
    }

    public static CompiledLayer? LayerAtUnitZ(CompiledMap map, double z)
    {
        return AimContract.LayerOf(map, z);
    }
}
