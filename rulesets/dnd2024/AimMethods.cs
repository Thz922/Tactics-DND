using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

/// <summary>aim/methods.ts：理想瞄准范围判定、格心枚举、射线/弧线/寻路瞄准解析。</summary>
public static class AimMethods
{
    private sealed class PathCandidate
    {
        public JsonObject Point { get; init; } = new();
        public int CellIndex { get; init; }
        public double Cost { get; init; }
        public double Distance { get; init; }
        public JsonObject Cell { get; init; } = new();
    }

    private static string CellKeyZYX(double z, double y, double x)
    {
        return $"{JsJson.FormatNumber(z)},{JsJson.FormatNumber(y)},{JsJson.FormatNumber(x)}";
    }

    /// <summary>
    /// 理想瞄准范围（格心枚举，供 UI 预览）：沿用原格距规则。
    /// 空洞（无 tile 且无单位）的层格不可选；传入 state 时该格有单位则允许。
    /// </summary>
    public static List<JsonObject> IdealAimCells(
        CompiledMap map,
        JsonNode? from,
        string method,
        double rangeFt,
        bool includeOrigin = false,
        JsonObject? state = null)
    {
        var cells = new List<JsonObject>();
        var fromZ = AimSpace.ZOfPoint(from);
        var fromX = J.Num(from, "x");
        var fromY = J.Num(from, "y");
        foreach (var layer in AimSpace.SortedLayers(map))
        {
            for (var y = 0; y < layer.Height; y += 1)
            {
                for (var x = 0; x < layer.Width; x += 1)
                {
                    var same = x == fromX && y == fromY && layer.Z == fromZ;
                    if (same && !includeOrigin) continue;
                    var position = new JsonObject { ["x"] = x, ["y"] = y, ["z"] = layer.Z };
                    if (!AimSpace.IsTargetableGroundCell(state, map, position)) continue;
                    var inside = method == "simultaneous"
                        ? GridRules.Euclidean3DFt(from, position, map.TileFt, map) <= rangeFt + AimSpace.AimEps
                        : GridRules.WithinRangeFt(from, position, rangeFt, map.TileFt, map);
                    if (inside)
                    {
                        cells.Add(position);
                    }
                }
            }
        }
        return cells;
    }

    /// <summary>判断连续请求点是否属于方法理想范围（不检查障碍）；支持小数 x/y/z。</summary>
    public static bool IsIdealAimPoint(
        CompiledMap map,
        JsonNode? from,
        JsonNode? requested,
        string method,
        double rangeFt,
        bool includeOrigin = false,
        JsonObject? state = null)
    {
        var target = AimSpace.AimPoint(requested);
        if (!AimSpace.ValidAimPoint(map, target)) return false;
        var targetCell = AimSpace.TargetCellForPoint(map, target);
        if (targetCell is null || !AimSpace.IsTargetableGroundCell(state, map, targetCell)) return false;
        var source = AimSpace.AimPoint(from);
        var fromCell = AimSpace.ContainingCell(map, source);
        var toCell = AimSpace.ContainingCell(map, target);
        if (
            !includeOrigin &&
            fromCell is not null &&
            toCell is not null &&
            J.Num(fromCell, "x") == J.Num(toCell, "x") &&
            J.Num(fromCell, "y") == J.Num(toCell, "y") &&
            J.Num(fromCell, "z") == J.Num(toCell, "z"))
        {
            return false;
        }
        if (fromCell is null || toCell is null)
        {
            // 边界上的点仍允许，只要在地图范围内且层高存在；按格心比较不可行时用连续射程。
            if (method != "simultaneous" && !AimSpace.PointInMapBounds(map, target))
            {
                return false;
            }
        }
        if (method == "simultaneous")
        {
            return AimSpace.WithinContinuousEuclideanFt(map, source, target, rangeFt);
        }
        return AimSpace.WithinContinuousRangeFt(map, source, target, rangeFt);
    }

    private static List<(int Z, int X, int Y)> ReconstructCellPath(
        List<(int Z, int X, int Y)> nodes,
        int[] previous,
        int startIndex,
        int goalIndex)
    {
        if (goalIndex == startIndex)
        {
            return new List<(int Z, int X, int Y)>();
        }
        var reversed = new List<(int Z, int X, int Y)>();
        var cursor = goalIndex;
        var guard = 0;
        while (cursor != startIndex && cursor >= 0 && guard < nodes.Count + 1)
        {
            if (cursor >= nodes.Count) break;
            reversed.Add(nodes[cursor]);
            cursor = cursor < previous.Length ? previous[cursor] : -1;
            guard += 1;
        }
        reversed.Reverse();
        return reversed;
    }

    private static double DistanceCellsFt(JsonNode? a, JsonNode? b, double tileFt)
    {
        return JsMath.Hypot(
            J.Num(a, "x", double.NaN) - J.Num(b, "x", double.NaN),
            J.Num(a, "y", double.NaN) - J.Num(b, "y", double.NaN)) * tileFt;
    }

    private static void SubdivideSegment(
        JsonNode? a,
        JsonNode? b,
        double stepFt,
        CompiledMap map,
        List<JsonObject> output)
    {
        var horizFt = DistanceCellsFt(a, b, map.TileFt);
        var altA = AimSpace.AltitudeAtZ(map, J.Num(a, "z", double.NaN));
        var altB = AimSpace.AltitudeAtZ(map, J.Num(b, "z", double.NaN));
        var steps = (int)Math.Max(
            1.0,
            Math.Min(
                256.0,
                Math.Ceiling(Math.Max(horizFt, Math.Abs(altB - altA)) / Math.Max(0.25, stepFt))));
        for (var i = 1; i <= steps; i += 1)
        {
            var t = (double)i / steps;
            var p = new JsonObject
            {
                ["x"] = J.Num(a, "x", double.NaN) + (J.Num(b, "x", double.NaN) - J.Num(a, "x", double.NaN)) * t,
                ["y"] = J.Num(a, "y", double.NaN) + (J.Num(b, "y", double.NaN) - J.Num(a, "y", double.NaN)) * t,
                ["z"] = J.Num(a, "z", double.NaN) + (J.Num(b, "z", double.NaN) - J.Num(a, "z", double.NaN)) * t,
            };
            var last = output.Count > 0 ? output[^1] : null;
            if (last is null || !AimSpace.SamePoint(last, p))
            {
                output.Add(p);
            }
        }
    }

    private static List<JsonObject> SamplePolyline(List<JsonObject> points, double stepFt, CompiledMap map)
    {
        if (points.Count == 0)
        {
            return new List<JsonObject>();
        }
        var result = new List<JsonObject> { (JsonObject)points[0].DeepClone() };
        for (var i = 1; i < points.Count; i += 1)
        {
            SubdivideSegment(points[i - 1], points[i], stepFt, map, result);
        }
        return result;
    }

    private static List<JsonObject> SmoothPathWithTension(
        List<JsonObject> points,
        double tension,
        double stepFt,
        CompiledMap map)
    {
        if (points.Count <= 2 || tension <= 0)
        {
            return SamplePolyline(points, stepFt, map);
        }
        var result = new List<JsonObject> { (JsonObject)points[0].DeepClone() };
        for (var i = 0; i < points.Count - 1; i += 1)
        {
            var p0 = points[Math.Max(0, i - 1)];
            var p1 = points[i];
            var p2 = points[i + 1];
            var p3 = points[Math.Min(points.Count - 1, i + 2)];
            var segLenFt = DistanceCellsFt(p1, p2, map.TileFt);
            var steps = (int)Math.Max(2.0, Math.Min(128.0, Math.Ceiling(segLenFt / Math.Max(0.25, stepFt))));
            var p0x = J.Num(p0, "x", double.NaN);
            var p0y = J.Num(p0, "y", double.NaN);
            var p1x = J.Num(p1, "x", double.NaN);
            var p1y = J.Num(p1, "y", double.NaN);
            var p1z = J.Num(p1, "z", double.NaN);
            var p2x = J.Num(p2, "x", double.NaN);
            var p2y = J.Num(p2, "y", double.NaN);
            var p2z = J.Num(p2, "z", double.NaN);
            var p3x = J.Num(p3, "x", double.NaN);
            var p3y = J.Num(p3, "y", double.NaN);
            for (var s = 1; s <= steps; s += 1)
            {
                var t = (double)s / steps;
                var t2 = t * t;
                var t3 = t2 * t;
                var crx = 0.5 * (2 * p1x + (-p0x + p2x) * t + (2 * p0x - 5 * p1x + 4 * p2x - p3x) * t2 + (-p0x + 3 * p1x - 3 * p2x + p3x) * t3);
                var cry = 0.5 * (2 * p1y + (-p0y + p2y) * t + (2 * p0y - 5 * p1y + 4 * p2y - p3y) * t2 + (-p0y + 3 * p1y - 3 * p2y + p3y) * t3);
                var crz = p1z + (p2z - p1z) * t;
                var linx = p1x + (p2x - p1x) * t;
                var liny = p1y + (p2y - p1y) * t;
                var linz = p1z + (p2z - p1z) * t;
                var blended = new JsonObject
                {
                    ["x"] = linx + (crx - linx) * tension,
                    ["y"] = liny + (cry - liny) * tension,
                    ["z"] = linz + (crz - linz) * tension,
                };
                var last = result.Count > 0 ? result[^1] : null;
                if (last is null || !AimSpace.SamePoint(last, blended))
                {
                    result.Add(blended);
                }
            }
        }
        var lastControl = points[^1];
        result[^1] = (JsonObject)lastControl.DeepClone();
        return result;
    }

    private static bool PolylineClear(JsonObject state, CompiledMap map, List<JsonObject> points, CollisionOptions options)
    {
        for (var i = 1; i < points.Count; i += 1)
        {
            var a = points[i - 1];
            var b = points[i];
            if (AimSpace.SamePoint(a, b)) continue;
            var layerA = AimSpace.LogicalLayerForZ(map, J.Num(a, "z", double.NaN));
            var layerB = AimSpace.LogicalLayerForZ(map, J.Num(b, "z", double.NaN));
            if (layerA is not null && layerB is not null && layerA.Z != layerB.Z)
            {
                // 跨层 portal 段由拓扑寻路保证；不对垂直段做连续障碍采样。
                continue;
            }
            if (AimCollision.SegmentBlocked(state, map, a, b, options) is not null)
            {
                return false;
            }
        }
        return true;
    }

    private static List<JsonObject> SimplifyWaypoints(
        JsonObject state,
        CompiledMap map,
        List<JsonObject> points,
        CollisionOptions options)
    {
        if (points.Count <= 2)
        {
            return points.Select(p => (JsonObject)p.DeepClone()).ToList();
        }
        var output = new List<JsonObject> { (JsonObject)points[0].DeepClone() };
        var i = 0;
        while (i < points.Count - 1)
        {
            var next = i + 1;
            for (var j = points.Count - 1; j > i + 1; j -= 1)
            {
                var a = points[i];
                var b = points[j];
                var layerA = AimSpace.LogicalLayerForZ(map, J.Num(a, "z", double.NaN));
                var layerB = AimSpace.LogicalLayerForZ(map, J.Num(b, "z", double.NaN));
                var clear =
                    (layerA is not null && layerB is not null && layerA.Z != layerB.Z) ||
                    AimCollision.SegmentBlocked(state, map, a, b, options) is null;
                if (clear)
                {
                    next = j;
                    break;
                }
            }
            output.Add((JsonObject)points[next].DeepClone());
            i = next;
        }
        return output;
    }

    private static List<JsonObject>? BuildPathTrajectory(
        JsonObject state,
        CompiledMap map,
        List<JsonObject> waypoints,
        JsonObject parameters,
        CollisionOptions options)
    {
        var simplified = SimplifyWaypoints(state, map, waypoints, options);
        var simplifiedClear = PolylineClear(state, map, simplified, options);
        var pathParams = J.GetObj(parameters, "path");
        var style = J.Str(pathParams, "style");
        var stepFt = J.Num(pathParams, "sampleStepFt");
        if (style == "line")
        {
            return simplifiedClear
                ? SamplePolyline(simplified, stepFt, map)
                : null;
        }
        var baseTension = J.Num(pathParams, "curveTension");
        if (simplifiedClear)
        {
            for (var attempt = 0; attempt < 4; attempt += 1)
            {
                var tension = baseTension / Math.Pow(2, attempt);
                var curve = SmoothPathWithTension(simplified, tension, stepFt, map);
                if (PolylineClear(state, map, curve, options))
                {
                    return curve;
                }
            }
            return SamplePolyline(simplified, stepFt, map);
        }
        return null;
    }

    private static HashSet<string> PathUnitExclusions(
        JsonObject state,
        CompiledMap map,
        JsonObject source,
        JsonObject? targetCell,
        bool includeTargetCell)
    {
        var sourceCell = AimSpace.ContainingCell(map, source);
        var excluded = new HashSet<string>();
        foreach (var unit in J.ArrAt(state, "units").OfType<JsonObject>())
        {
            if (!Derive.IsCreature(unit) || J.Str(unit, "status") != "active") continue;
            var pos = J.GetObj(unit, "position");
            if (pos is null) continue;
            var cx = J.Num(pos, "x");
            var cy = J.Num(pos, "y");
            var cz = GridRules.ZOf(pos);
            var matchesSource =
                sourceCell is not null &&
                cx == J.Num(sourceCell, "x") &&
                cy == J.Num(sourceCell, "y") &&
                cz == J.Num(sourceCell, "z");
            var matchesTarget =
                includeTargetCell &&
                targetCell is not null &&
                cx == J.Num(targetCell, "x") &&
                cy == J.Num(targetCell, "y") &&
                cz == J.Num(targetCell, "z");
            if (matchesSource || matchesTarget)
            {
                excluded.Add(J.Str(unit, "id"));
            }
        }
        return excluded;
    }

    private static JsonObject PathReturn(
        JsonObject requested,
        JsonObject impact,
        List<JsonObject> trajectory,
        JsonObject parameters,
        JsonObject? blockedBy)
    {
        return J.Obj(
            ("method", "path"),
            ("requested", requested.DeepClone()),
            ("impact", impact.DeepClone()),
            ("impactEdge", null),
            ("blockedBy", blockedBy),
            ("trajectory", J.Arr(trajectory)),
            ("parameters", parameters));
    }

    private static JsonObject PathBlocker(JsonObject? cell, JsonObject source, JsonObject? point = null)
    {
        return new JsonObject
        {
            ["kind"] = "path",
            ["cell"] = cell?.DeepClone(),
            ["edge"] = null,
            ["unitId"] = null,
            ["point"] = (point ?? source).DeepClone(),
        };
    }

    private static JsonObject ResolvePathAim(
        JsonObject state,
        CompiledMap map,
        JsonObject source,
        JsonObject requested,
        double rangeFt,
        double ignoreWallsBelowFt,
        JsonObject parameters)
    {
        var rule = AimContract.PathRule(ignoreWallsBelowFt);
        var budgetFt = Math.Max(0.0, Math.Ceiling(rangeFt / Math.Max(1, map.TileFt))) * Math.Max(1, map.TileFt);
        var sourceCell = AimSpace.ContainingCell(map, source);
        var targetCell = AimSpace.ContainingCell(map, requested);
        if (sourceCell is null)
        {
            return PathReturn(requested, source, new List<JsonObject> { (JsonObject)source.DeepClone() }, parameters, PathBlocker(null, source));
        }
        var blockedCells = new HashSet<string>();
        foreach (var unit in J.ArrAt(state, "units").OfType<JsonObject>())
        {
            if (!Derive.IsCreature(unit) || J.Str(unit, "status") != "active") continue;
            var pos = J.GetObj(unit, "position");
            if (pos is null) continue;
            var cx = J.Num(pos, "x");
            var cy = J.Num(pos, "y");
            var cz = GridRules.ZOf(pos);
            var isSource =
                cx == J.Num(sourceCell, "x") &&
                cy == J.Num(sourceCell, "y") &&
                cz == J.Num(sourceCell, "z");
            var isTarget =
                targetCell is not null &&
                cx == J.Num(targetCell, "x") &&
                cy == J.Num(targetCell, "y") &&
                cz == J.Num(targetCell, "z");
            if (!isSource && !isTarget)
            {
                blockedCells.Add(CellKeyZYX(cz, cy, cx));
            }
        }
        var search = Propagation.PathSearch(state, map, sourceCell, rule, budgetFt, blockedCells);
        if (search.StartIndex < 0)
        {
            return PathReturn(
                requested,
                source,
                new List<JsonObject> { (JsonObject)source.DeepClone() },
                parameters,
                PathBlocker(sourceCell, source));
        }

        List<JsonObject> MakePoints(List<(int Z, int X, int Y)> route, JsonObject end)
        {
            var points = new List<JsonObject> { (JsonObject)source.DeepClone() };
            foreach (var cell in route)
            {
                var p = new JsonObject { ["x"] = cell.X, ["y"] = cell.Y, ["z"] = cell.Z };
                var last = points.Count > 0 ? points[^1] : null;
                if (last is null || !AimSpace.SamePoint(last, p))
                {
                    points.Add(p);
                }
            }
            var tail = points.Count > 0 ? points[^1] : null;
            if (tail is null || !AimSpace.SamePoint(tail, end))
            {
                points.Add((JsonObject)end.DeepClone());
            }
            return points;
        }

        // 1) 目标格可达：尝试精确到达请求点（允许目标单位所在格作为终点）。
        if (targetCell is not null)
        {
            var goalKey = $"{J.Int(targetCell, "z")},{J.Int(targetCell, "x")},{J.Int(targetCell, "y")}";
            if (search.IndexOf.TryGetValue(goalKey, out var goalIndex))
            {
                var cost = goalIndex < search.Dist.Length ? search.Dist[goalIndex] : double.PositiveInfinity;
                if (cost <= budgetFt + 1e-6)
                {
                    var route = ReconstructCellPath(search.Nodes, search.Previous, search.StartIndex, goalIndex);
                    var points = MakePoints(route, requested);
                    var excluded = PathUnitExclusions(state, map, source, targetCell, true);
                    var options = new CollisionOptions(rule, excluded);
                    var trajectory = BuildPathTrajectory(state, map, points, parameters, options);
                    if (trajectory is not null)
                    {
                        return PathReturn(requested, requested, trajectory, parameters, null);
                    }
                }
            }
        }

        // 2) 不可达：在预算内可达格/连续边界上取离目标最近的合法落点。
        var candidates = new List<PathCandidate>();
        var targetLayer = targetCell is not null ? AimContract.LayerOf(map, J.Num(targetCell, "z")) : null;
        for (var index = 0; index < search.Nodes.Count; index += 1)
        {
            var node = search.Nodes[index];
            var cost = index < search.Dist.Length ? search.Dist[index] : double.PositiveInfinity;
            if (double.IsNaN(cost) || double.IsInfinity(cost) || cost > budgetFt + 1e-6) continue;
            if (index != search.StartIndex && index < search.Previous.Length && search.Previous[index] == -1) continue;
            var cell = new JsonObject { ["x"] = node.X, ["y"] = node.Y, ["z"] = node.Z };
            if (blockedCells.Contains(CellKeyZYX(node.Z, node.Y, node.X))) continue;
            var cellLayer = AimContract.LayerOf(map, node.Z);
            if (cellLayer is null) continue;
            var clamped = AimSpace.CellFootprintClamp(requested, cell);
            double z;
            var requestedZ = J.Num(requested, "z", double.NaN);
            if (targetLayer is not null && targetLayer.Z == node.Z)
            {
                z = Math.Min(node.Z + 1 - 1e-6, Math.Max(node.Z, requestedZ));
            }
            else if (
                targetCell is not null &&
                J.Num(targetCell, "x") == node.X &&
                J.Num(targetCell, "y") == node.Y &&
                J.Num(targetCell, "z") == node.Z)
            {
                z = requestedZ;
            }
            else
            {
                z = node.Z;
            }
            var point = new JsonObject
            {
                ["x"] = J.Num(clamped, "x"),
                ["y"] = J.Num(clamped, "y"),
                ["z"] = z,
            };
            var extraCost = Math.Max(Math.Abs(J.Num(point, "x") - node.X), Math.Abs(J.Num(point, "y") - node.Y)) * map.TileFt;
            var totalCost = cost + extraCost;
            if (totalCost > budgetFt + 1e-6) continue;
            candidates.Add(new PathCandidate
            {
                Point = point,
                CellIndex = index,
                Cost = totalCost,
                Distance = AimSpace.Distance3DFt(map, point, requested),
                Cell = cell,
            });
        }
        candidates.Sort(ComparePathCandidate);
        foreach (var candidate in candidates)
        {
            var route = ReconstructCellPath(search.Nodes, search.Previous, search.StartIndex, candidate.CellIndex);
            var points = MakePoints(route, candidate.Point);
            var excluded = PathUnitExclusions(state, map, source, null, false);
            var options = new CollisionOptions(rule, excluded);
            var trajectory = BuildPathTrajectory(state, map, points, parameters, options);
            if (trajectory is not null)
            {
                return PathReturn(
                    requested,
                    candidate.Point,
                    trajectory,
                    parameters,
                    PathBlocker(candidate.Cell, source, candidate.Point));
            }
        }
        return PathReturn(
            requested,
            source,
            new List<JsonObject> { (JsonObject)source.DeepClone() },
            parameters,
            PathBlocker(sourceCell, source));
    }

    private static int ComparePathCandidate(PathCandidate a, PathCandidate b)
    {
        var diff = a.Distance - b.Distance;
        if (diff != 0 && !double.IsNaN(diff)) return diff < 0 ? -1 : 1;
        diff = a.Cost - b.Cost;
        if (diff != 0 && !double.IsNaN(diff)) return diff < 0 ? -1 : 1;
        diff = J.Num(a.Point, "z", double.NaN) - J.Num(b.Point, "z", double.NaN);
        if (diff != 0 && !double.IsNaN(diff)) return diff < 0 ? -1 : 1;
        diff = J.Num(a.Point, "y", double.NaN) - J.Num(b.Point, "y", double.NaN);
        if (diff != 0 && !double.IsNaN(diff)) return diff < 0 ? -1 : 1;
        diff = J.Num(a.Point, "x", double.NaN) - J.Num(b.Point, "x", double.NaN);
        if (diff != 0 && !double.IsNaN(diff)) return diff < 0 ? -1 : 1;
        return 0;
    }

    private static JsonObject CollisionBlockerForResult(AimCollisionHit hit)
    {
        var blocker = (JsonObject)hit.Blocker.DeepClone();
        if (!blocker.ContainsKey("unitId")) blocker["unitId"] = null;
        blocker["point"] = hit.Point.DeepClone();
        return blocker;
    }

    private static AimResolver RayResolverFor(
        JsonObject state,
        CompiledMap map,
        JsonNode? from,
        string method,
        double rangeFt,
        double ignoreWallsBelowFt,
        JsonNode? parameters)
    {
        var source = AimSpace.AimPoint(from);
        var resolvedParams = AimConfig.ResolveAimParameters(map, method, parameters);
        return requestedInput =>
        {
            var requested = AimSpace.AimPoint(requestedInput);
            if (method == "simultaneous")
            {
                return J.Obj(
                    ("method", method),
                    ("requested", requested.DeepClone()),
                    ("impact", requested.DeepClone()),
                    ("impactEdge", null),
                    ("blockedBy", null),
                    ("trajectory", new JsonArray()),
                    ("parameters", resolvedParams),
                    ("collision", null));
            }
            if (method == "path")
            {
                return ResolvePathAim(state, map, source, requested, rangeFt, ignoreWallsBelowFt, resolvedParams);
            }
            var rule = AimContract.RayRule(ignoreWallsBelowFt);
            var excluded = new HashSet<string>();
            // 射手自身格/单位不作为阻挡；仅排除来源点所在单位格中的活动单位（射手）。
            var sourceCell = AimSpace.ContainingCell(map, source);
            foreach (var unit in J.ArrAt(state, "units").OfType<JsonObject>())
            {
                if (!Derive.IsCreature(unit) || J.Str(unit, "status") != "active") continue;
                var unitPos = J.GetObj(unit, "position");
                if (unitPos is null) continue;
                var layer = AimContract.LayerOf(map, GridRules.ZOf(unitPos));
                if (layer is null) continue;
                if (
                    sourceCell is not null &&
                    J.Num(sourceCell, "x") == J.Num(unitPos, "x") &&
                    J.Num(sourceCell, "y") == J.Num(unitPos, "y") &&
                    J.Num(sourceCell, "z") == layer.Z)
                {
                    excluded.Add(J.Str(unit, "id"));
                }
            }
            var collisionOptions = new CollisionOptions(rule, excluded);
            var isArc = method == "thrown";
            var arcHeightRatio = J.Num(resolvedParams, "arcHeightRatio");
            var pathParams = J.GetObj(resolvedParams, "path");
            var sampleStepFt = J.Num(pathParams, "sampleStepFt");
            var peakFt = isArc
                ? AimSpace.HorizontalDistanceFt(source, requested, map.TileFt) * arcHeightRatio
                : 0;
            var trace = isArc
                ? AimCollision.ArcTrace(map, source, requested, peakFt)
                : AimCollision.StraightTrace(map, source, requested);
            var hit = AimCollision.TraceParametricCollision(state, map, source, requested, trace, collisionOptions);
            var impact = hit is not null ? (JsonObject)hit.Point.DeepClone() : (JsonObject)requested.DeepClone();
            var trajectory = new List<JsonObject>();
            if (isArc)
            {
                var endT = hit is not null ? hit.T : 1.0;
                var steps = (int)Math.Max(
                    2.0,
                    Math.Min(
                        256.0,
                        Math.Ceiling(AimSpace.HorizontalDistanceFt(source, impact, map.TileFt) / Math.Max(0.5, sampleStepFt))));
                for (var i = 0; i <= steps; i += 1)
                {
                    var p = trace.PointAt(((double)i / steps) * endT);
                    var last = trajectory.Count > 0 ? trajectory[^1] : null;
                    if (last is null || !AimSpace.SamePoint(last, p))
                    {
                        trajectory.Add(p);
                    }
                }
                var lastP = trajectory.Count > 0 ? trajectory[^1] : null;
                if (lastP is null || !AimSpace.SamePoint(lastP, impact))
                {
                    trajectory.Add((JsonObject)impact.DeepClone());
                }
            }
            else
            {
                trajectory.Add((JsonObject)source.DeepClone());
                trajectory.Add((JsonObject)impact.DeepClone());
            }
            JsonObject? impactEdge = null;
            JsonObject? blockedBy = null;
            JsonObject? collision = null;
            if (hit is not null)
            {
                blockedBy = hit.Blocker;
                impactEdge = J.GetObj(hit.Blocker, "edge");
                collision = J.Obj(
                    ("point", hit.Point.DeepClone()),
                    ("blocker", CollisionBlockerForResult(hit)));
            }
            return J.Obj(
                ("method", method),
                ("requested", requested.DeepClone()),
                ("impact", impact),
                ("impactEdge", impactEdge),
                ("blockedBy", blockedBy),
                ("trajectory", J.Arr(trajectory)),
                ("parameters", resolvedParams),
                ("collision", collision));
        };
    }

    public static AimResolver CreateAimResolver(AimResolverOptions options)
    {
        return RayResolverFor(
            options.State,
            options.Map,
            options.From,
            options.Method,
            options.RangeFt,
            options.IgnoreWallsBelowFt,
            options.Parameters);
    }

    public static JsonObject ResolveAim(JsonObject state, CompiledMap map, JsonObject request)
    {
        return CreateAimResolver(new AimResolverOptions
        {
            State = state,
            Map = map,
            From = request["from"],
            Method = J.Str(request, "method"),
            RangeFt = J.Num(request, "rangeFt"),
            IgnoreWallsBelowFt = AimJson.NumberOrNull(request, "ignoreWallsBelowFt") ?? 0,
            Parameters = request["parameters"],
        })(request["requested"]);
    }

    public static List<JsonObject> ResolveAimBatch(
        JsonObject state,
        CompiledMap map,
        JsonObject request,
        IEnumerable<JsonNode?> requestedCells)
    {
        var resolver = CreateAimResolver(new AimResolverOptions
        {
            State = state,
            Map = map,
            From = request["from"],
            Method = J.Str(request, "method"),
            RangeFt = J.Num(request, "rangeFt"),
            IgnoreWallsBelowFt = AimJson.NumberOrNull(request, "ignoreWallsBelowFt") ?? 0,
            Parameters = request["parameters"],
        });
        var results = new List<JsonObject>();
        foreach (var cell in requestedCells)
        {
            results.Add(resolver(AimSpace.AimPoint(cell)));
        }
        return results;
    }

    /// <summary>精确计算合法范围（格心枚举）；供 legal/options 直接复用。</summary>
    public static List<JsonObject> IdealAimCellsForRequest(
        CompiledMap map,
        JsonObject request,
        JsonObject? state = null)
    {
        return IdealAimCells(
            map,
            AimSpace.AimPoint(request["from"]),
            J.Str(request, "method"),
            J.Num(request, "rangeFt"),
            J.Bool(request, "includeOrigin"),
            state);
    }

    /// <summary>给定连续落点，返回其空间内可命中的活动生物（供影响范围阶段）。</summary>
    public static List<string> TargetIdsAtImpact(
        JsonObject state,
        CompiledMap map,
        JsonNode? impact,
        JsonObject aim,
        IReadOnlyList<string>? excludeAttackerIds = null)
    {
        var blockedBy = J.GetObj(aim, "blockedBy");
        var preferred = blockedBy is not null && J.Str(blockedBy, "kind") == "unit"
            ? J.StrOrNull(blockedBy, "unitId")
            : null;
        var excluded = new HashSet<string>(excludeAttackerIds ?? Array.Empty<string>());
        var firstExcluded = excludeAttackerIds is not null && excludeAttackerIds.Count > 0
            ? excludeAttackerIds[0]
            : null;
        var units = AimSpace.ActiveCreaturesAtPoint(state, map, impact, firstExcluded, preferred);
        return units
            .Where(unit => !excluded.Contains(J.Str(unit, "id")))
            .Select(unit => J.Str(unit, "id"))
            .ToList();
    }
}
