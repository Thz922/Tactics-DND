using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

public sealed class VisibilityFrame
{
    public List<JsonObject> Cells { get; init; } = new();
    public List<string> VisibleUnitIds { get; init; } = new();
    public List<string> VisibleObjectIds { get; init; } = new();
}

public static class VisibilitySight
{
    public static string VisibilityCellKey(int x, int y, int z) => $"{z},{y},{x}";

    private static List<JsonObject> SortCells(IEnumerable<JsonObject> cells)
    {
        return cells.OrderBy(c => J.Num(c, "z")).ThenBy(c => J.Num(c, "y")).ThenBy(c => J.Num(c, "x")).ToList();
    }

    private sealed class Observer
    {
        public JsonObject Unit { get; init; } = new();
        public CompiledLayer Layer { get; init; } = new();
        public JsonObject Position { get; init; } = new();
        public List<JsonObject> Eyes { get; init; } = new();
        public JsonObject CenterEye { get; init; } = new();
        public double DarkRangeFt { get; init; }
    }

    private static List<Observer> BuildObservers(JsonObject state, CompiledMap map, DefinitionRegistry? conditions, string faction)
    {
        var observers = new List<Observer>();
        foreach (var unit in J.ArrAt(state, "units").OfType<JsonObject>())
        {
            if (!Derive.IsCreature(unit) || J.Str(unit, "status") != "active" || J.Str(unit, "faction") != faction || ConditionsMutations.ConditionHasVisionBlind(unit, conditions)) continue;
            var pos = J.GetObj(unit, "position")!;
            var layer = MapContract.LayerOf(map, (int)GridRules.ZOf(pos));
            var eyes = VisibilitySamples.ObserverEyePoints(pos, map, true);
            if (layer is null || eyes.Count == 0) continue;
            observers.Add(new Observer
            {
                Unit = unit,
                Layer = layer,
                Position = RuleUtil.PositionOf(pos),
                Eyes = eyes,
                CenterEye = eyes[0],
                DarkRangeFt = VisibilitySamples.DarkSightRangeFt(unit),
            });
        }
        return observers;
    }

    private static bool WithinSightRange(JsonObject eye, JsonObject target, CompiledLayer targetLayer, double tileFt, double darkRangeFt, JsonObject state, CompiledMap map, DefinitionRegistry? areaEffects)
    {
        var targetCell = J.GetObj(target, "cell")!;
        var lighting = AreasVision.EffectiveLightingAt(state, map, targetLayer, J.Int(targetCell, "x"), J.Int(targetCell, "y"), areaEffects);
        if (lighting != "dark") return true;
        return VisibilitySamples.PointDistanceFt(eye, target, tileFt) <= darkRangeFt + 1e-9;
    }

    private static bool SameCell(JsonObject a, JsonObject b)
    {
        return J.Num(a, "x") == J.Num(b, "x") && J.Num(a, "y") == J.Num(b, "y") && GridRules.ZOf(a) == GridRules.ZOf(b);
    }

    private static (bool Blocked, JsonObject? BlockerCell) TraceOrAreaBlocked(JsonObject state, CompiledMap map, DefinitionRegistry? areaEffects, JsonObject from, JsonObject to, PropagationRule rule, int layerZ)
    {
        if (AreasVision.AreaBlocksSightSegment(state, map, areaEffects,
            new JsonObject { ["x"] = J.Num(from, "x"), ["y"] = J.Num(from, "y"), ["altFt"] = J.Num(from, "altFt") },
            new JsonObject { ["x"] = J.Num(to, "x"), ["y"] = J.Num(to, "y"), ["altFt"] = J.Num(to, "altFt") }))
        {
            return (true, null);
        }
        var traced = AimTrace.TraceVolumeBlocked(state, map, from, to, rule, layerZ);
        return (traced.Blocked, traced.BlockerCell);
    }

    public static VisibilityFrame ComputePartyVisibility(JsonObject state, CompiledMap map, DefinitionRegistry? conditions = null, DefinitionRegistry? areaEffects = null) =>
        ComputeFactionVisibility(state, map, "party", conditions, areaEffects);

    /// <summary>仅返回该阵营当前可见的单位 id（与 ComputeFactionVisibility 的单位曝光判定一致，不计算格点覆盖率）。</summary>
    public static List<string> ComputeFactionVisibleUnitIds(JsonObject state, CompiledMap map, string faction, DefinitionRegistry? conditions = null, DefinitionRegistry? areaEffects = null)
    {
        var observers = BuildObservers(state, map, conditions, faction);
        var visible = VisibleUnitIdsFor(state, map, faction, observers, areaEffects);
        visible.Sort(StringComparer.Ordinal);
        return visible;
    }

    private static List<string> VisibleUnitIdsFor(JsonObject state, CompiledMap map, string faction, List<Observer> observers, DefinitionRegistry? areaEffects)
    {
        var rule = new PropagationRule("ray", 0);
        var visibleUnitIds = new List<string>();
        foreach (var unit in J.ArrAt(state, "units").OfType<JsonObject>())
        {
            if (J.Str(unit, "faction") == faction)
            {
                visibleUnitIds.Add(J.Str(unit, "id"));
                continue;
            }
            if (!Derive.IsCreature(unit)) continue;
            var pos = J.GetObj(unit, "position")!;
            var targetPosition = RuleUtil.PositionOf(pos);
            var targetLayer = MapContract.LayerOf(map, (int)GridRules.ZOf(targetPosition));
            if (targetLayer is null) continue;
            var targetPoints = VisibilitySamples.BodySamplePoints(targetPosition, map);
            var exposed = false;
            foreach (var observer in observers)
            {
                if (SameCell(observer.Position, targetPosition))
                {
                    exposed = true;
                    break;
                }
                foreach (var eye in observer.Eyes)
                {
                    foreach (var targetPoint in targetPoints)
                    {
                        if (!WithinSightRange(eye, targetPoint, targetLayer, map.TileFt, observer.DarkRangeFt, state, map, areaEffects)) continue;
                        var traced = TraceOrAreaBlocked(state, map, areaEffects, eye, targetPoint, rule, observer.Layer.Z);
                        if (!traced.Blocked)
                        {
                            exposed = true;
                            break;
                        }
                    }
                    if (exposed) break;
                }
                if (exposed) break;
            }
            if (exposed) visibleUnitIds.Add(J.Str(unit, "id"));
        }

        return visibleUnitIds;
    }

    public static VisibilityFrame ComputeFactionVisibility(JsonObject state, CompiledMap map, string faction, DefinitionRegistry? conditions = null, DefinitionRegistry? areaEffects = null)
    {
        var observers = BuildObservers(state, map, conditions, faction);
        var coverageByKey = new Dictionary<string, JsonObject>();
        var rule = new PropagationRule("ray", 0);

        void SetCoverage(int x, int y, int z, double coverage)
        {
            if (coverage <= 0) return;
            var key = VisibilityCellKey(x, y, z);
            if (!coverageByKey.TryGetValue(key, out var existing) || coverage > J.Num(existing, "coverage"))
            {
                coverageByKey[key] = new JsonObject { ["x"] = x, ["y"] = y, ["z"] = z, ["coverage"] = coverage };
            }
        }

        foreach (var unit in J.ArrAt(state, "units").OfType<JsonObject>())
        {
            if (Derive.IsCreature(unit) && J.Str(unit, "faction") == faction)
            {
                var pos = J.GetObj(unit, "position")!;
                SetCoverage((int)J.Num(pos, "x"), (int)J.Num(pos, "y"), (int)GridRules.ZOf(pos), 1);
            }
        }

        var layers = map.Layers.OrderBy(layer => layer.Z).ToList();
        foreach (var observer in observers)
        {
            foreach (var layer in layers)
            {
                for (var y = 0; y < layer.Height; y++)
                {
                    for (var x = 0; x < layer.Width; x++)
                    {
                        var targetCell = new JsonObject { ["x"] = x, ["y"] = y, ["z"] = layer.Z };
                        if (SameCell(targetCell, observer.Position))
                        {
                            SetCoverage(x, y, layer.Z, 1);
                            continue;
                        }
                        var floorPoints = VisibilitySamples.CellFloorPoints(targetCell, layer);
                        var visibleCount = 0;
                        foreach (var point in floorPoints)
                        {
                            if (!WithinSightRange(observer.CenterEye, point, layer, map.TileFt, observer.DarkRangeFt, state, map, areaEffects)) continue;
                            var traced = TraceOrAreaBlocked(state, map, areaEffects, observer.CenterEye, point, rule, observer.Layer.Z);
                            if (!traced.Blocked)
                            {
                                visibleCount += 1;
                            }
                            else if (traced.BlockerCell is not null &&
                                J.Int(traced.BlockerCell, "x") == x && J.Int(traced.BlockerCell, "y") == y && J.Int(traced.BlockerCell, "z") == layer.Z)
                            {
                                visibleCount += 1;
                            }
                        }
                        if (visibleCount > 0) SetCoverage(x, y, layer.Z, (double)visibleCount / floorPoints.Count);
                    }
                }
            }
        }

        var visibleUnitIds = VisibleUnitIdsFor(state, map, faction, observers, areaEffects);
        visibleUnitIds.Sort(StringComparer.Ordinal);

        var visibleObjectIds = new List<string>();
        var mapState = J.GetObj(state, "map")!;
        foreach (var obj in J.ArrAt(mapState, "objects").OfType<JsonObject>())
        {
            var z = J.Int(obj, "z");
            var ox = J.Int(obj, "x");
            var oy = J.Int(obj, "y");
            var visible = coverageByKey.TryGetValue(VisibilityCellKey(ox, oy, z), out var cell) && J.Num(cell, "coverage") > 0;
            var edge = J.StrOrNull(obj, "edge");
            if (!visible && edge is not null)
            {
                var nx = edge == "W" ? ox - 1 : edge == "E" ? ox + 1 : ox;
                var ny = edge == "N" ? oy - 1 : edge == "S" ? oy + 1 : oy;
                visible = coverageByKey.TryGetValue(VisibilityCellKey(nx, ny, z), out var neighbor) && J.Num(neighbor, "coverage") > 0;
            }
            if (visible) visibleObjectIds.Add(J.Str(obj, "id"));
        }
        visibleObjectIds.Sort(StringComparer.Ordinal);
        return new VisibilityFrame
        {
            Cells = SortCells(coverageByKey.Values),
            VisibleUnitIds = visibleUnitIds,
            VisibleObjectIds = visibleObjectIds,
        };
    }
}
