using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

public sealed class DndAreaContext
{
    public MapRegistry Maps { get; init; } = new();
    public string? SelfId { get; init; }
    public Func<string, (string? UnitId, JsonObject? Cell)?> ResolveRef { get; init; } = _ => null;
    public string? AimedDirection { get; init; }
    public int? AimedAxisDeg { get; init; }
    public int? AimedElevationDeg { get; init; }
    public string? TargetId { get; init; }
    public Func<JsonObject, double, string?>? OriginRangeCheck { get; init; }
    public JsonObject? ResolvedOrigin { get; init; }
}

public sealed class AreaResolveResult
{
    public bool Ok { get; init; }
    public string Reason { get; init; } = "";
    public JsonObject? Context { get; init; }
    public JsonObject? Snapshot { get; init; }
    public JsonObject? Geometry { get; init; }
}

public static class AreaAdapter
{
    private static int? DirectionToward(JsonNode? origin, JsonNode? target)
    {
        var dx = J.Num(target, "x") - J.Num(origin, "x");
        var dy = J.Num(target, "y") - J.Num(origin, "y");
        if (dx == 0 && dy == 0) return null;
        var deg = JsMath.RoundInt(Math.Atan2(dx, -dy) * 180 / Math.PI);
        deg = ((deg % 360) + 360) % 360;
        return deg;
    }

    private static AreaResolveResult Fail(string reason) => new() { Ok = false, Reason = reason };

    private static int? NullableInt(JsonNode? node, string key)
    {
        if (node is not JsonObject obj || !obj.ContainsKey(key) || obj[key] is null) return null;
        return J.Int(obj, key);
    }

    public static AreaResolveResult Resolve(JsonObject state, JsonObject spec, DndAreaContext areaCtx)
    {
        var map = GridRules.LocateGrid(state, areaCtx.Maps);
        if (map is null) return Fail("MAP_UNAVAILABLE");
        var grid = new JsonObject
        {
            ["width"] = map.Width,
            ["height"] = map.Height,
            ["tileFt"] = map.TileFt,
            ["layers"] = new JsonArray(map.Layers.OrderBy(l => l.Z).Select(layer => (JsonNode?)new JsonObject { ["z"] = layer.Z, ["elevationFt"] = layer.ElevationFt, ["heightFt"] = layer.HeightFt }).ToArray()),
        };
        var baseZ = map.Layers.OrderBy(layer => layer.Z).Select(layer => (int?)layer.Z).FirstOrDefault() ?? 1;
        var selfUnit = areaCtx.SelfId is not null ? GridRules.FindUnit(state, areaCtx.SelfId) : null;
        var defaultZ = selfUnit is not null ? GridRules.ZOf(J.GetObj(selfUnit, "position")) : baseZ;

        JsonObject? origin;
        var specOrigin = J.GetObj(spec, "origin") ?? new JsonObject();
        if (areaCtx.ResolvedOrigin is not null)
        {
            origin = AimSpace.AimPoint(new JsonObject
            {
                ["x"] = J.Num(areaCtx.ResolvedOrigin, "x"),
                ["y"] = J.Num(areaCtx.ResolvedOrigin, "y"),
                ["z"] = areaCtx.ResolvedOrigin.ContainsKey("z") && areaCtx.ResolvedOrigin["z"] is not null ? J.Num(areaCtx.ResolvedOrigin, "z") : defaultZ,
            });
        }
        else if (J.Str(specOrigin, "kind") == "self")
        {
            if (selfUnit is null) return Fail("AREA_ORIGIN_INVALID");
            origin = AimSpace.AimPoint(J.GetObj(selfUnit, "position"));
        }
        else if (J.Str(specOrigin, "kind") == "unit")
        {
            var unitRef = J.GetObj(J.GetObj(specOrigin, "unit"), "ref");
            var resolved = areaCtx.ResolveRef(J.NodeStr(unitRef));
            if (resolved is null || resolved.Value.UnitId is null) return Fail("AREA_ORIGIN_INVALID");
            var unit = GridRules.FindUnit(state, resolved.Value.UnitId);
            if (unit is null) return Fail("AREA_ORIGIN_INVALID");
            origin = AimSpace.AimPoint(J.GetObj(unit, "position"));
        }
        else if (J.Str(specOrigin, "kind") == "cell")
        {
            var cell = J.GetObj(specOrigin, "cell") ?? new JsonObject();
            var z = cell.ContainsKey("z") && cell["z"] is not null ? J.Num(cell, "z") : baseZ;
            origin = new JsonObject { ["x"] = J.Num(cell, "x"), ["y"] = J.Num(cell, "y"), ["z"] = z };
        }
        else
        {
            var selectedRef = J.GetObj(J.GetObj(specOrigin, "selected"), "ref");
            var resolved = areaCtx.ResolveRef(J.NodeStr(selectedRef));
            if (resolved is null || resolved.Value.Cell is null) return Fail("AREA_ORIGIN_INVALID");
            var cell = resolved.Value.Cell;
            var z = cell.ContainsKey("z") && cell["z"] is not null ? J.Num(cell, "z") : defaultZ;
            if (areaCtx.SelfId is null) return Fail("AREA_SOURCE_REQUIRED");
            if (selfUnit is null) return Fail("AREA_ORIGIN_INVALID");
            var targetOrigin = new JsonObject { ["x"] = J.Num(cell, "x"), ["y"] = J.Num(cell, "y"), ["z"] = z };
            var rangeFt = spec.ContainsKey("rangeFt") && spec["rangeFt"] is not null ? J.Num(spec, "rangeFt") : 0;
            string? rangeFailure;
            if (areaCtx.OriginRangeCheck is not null) rangeFailure = areaCtx.OriginRangeCheck(targetOrigin, rangeFt);
            else rangeFailure = AimSpace.WithinContinuousRangeFt(map, AimSpace.AimPoint(J.GetObj(selfUnit, "position")), targetOrigin, rangeFt) ? null : "OUT_OF_RANGE";
            if (rangeFailure is not null) return Fail(rangeFailure);
            origin = targetOrigin;
        }

        var shapeKind = J.Str(spec, "shape");
        var shape = new JsonObject { ["shape"] = shapeKind };
        if (shapeKind == "sphere" || shapeKind == "emanation")
        {
            shape["radiusFt"] = J.Num(spec, "radiusFt");
            shape["metric"] = J.StrOrNull(spec, "metric") ?? "euclidean";
        }
        else if (shapeKind == "cylinder")
        {
            shape["radiusFt"] = J.Num(spec, "radiusFt");
            shape["heightFt"] = J.Num(spec, "heightFt");
            shape["metric"] = J.StrOrNull(spec, "metric") ?? "euclidean";
        }
        else if (shapeKind == "cube")
        {
            var directionRaw = J.Str(spec, "direction");
            string direction;
            if (directionRaw == "aimed")
            {
                if (string.IsNullOrEmpty(areaCtx.AimedDirection)) return Fail("AREA_AIM_REQUIRED");
                direction = areaCtx.AimedDirection!;
            }
            else direction = directionRaw;
            shape["sizeFt"] = J.Num(spec, "sizeFt");
            shape["direction"] = direction;
        }
        else if (shapeKind == "cone" || shapeKind == "line")
        {
            int axisDeg;
            var axisRaw = spec["axisDeg"];
            if (axisRaw is JsonValue && J.NodeStrOrNull(axisRaw) == "aimed")
            {
                if (areaCtx.AimedAxisDeg is null || areaCtx.AimedAxisDeg < 0 || areaCtx.AimedAxisDeg > 359) return Fail("AREA_AIM_REQUIRED");
                axisDeg = areaCtx.AimedAxisDeg.Value;
            }
            else if (axisRaw is JsonValue && J.NodeStrOrNull(axisRaw) == "towardTarget")
            {
                if (areaCtx.TargetId is null) return Fail("AREA_TARGET_REQUIRED");
                var targetUnit = GridRules.FindUnit(state, areaCtx.TargetId);
                if (targetUnit is null || origin is null) return Fail("AREA_TARGET_REQUIRED");
                var computed = DirectionToward(origin, J.GetObj(targetUnit, "position"));
                if (computed is null) return Fail("AREA_TARGET_REQUIRED");
                axisDeg = computed.Value;
            }
            else
            {
                axisDeg = J.Int(spec, "axisDeg");
            }
            shape["lengthFt"] = J.Num(spec, "lengthFt");
            shape["axisDeg"] = axisDeg;
            shape["elevationDeg"] = areaCtx.AimedElevationDeg ?? (spec.ContainsKey("elevationDeg") && spec["elevationDeg"] is not null ? J.Num(spec, "elevationDeg") : 0);
            shape["includeOrigin"] = spec.ContainsKey("includeOrigin") && spec["includeOrigin"] is not null && J.Bool(spec, "includeOrigin");
            if (shapeKind == "line") shape["widthFt"] = spec.ContainsKey("widthFt") && spec["widthFt"] is not null ? J.Num(spec, "widthFt") : 5;
            else shape["spreadDeg"] = J.Num(spec, "spreadDeg");
        }

        var geometryOrigin = origin is null ? null : new JsonObject { ["x"] = J.Num(origin, "x"), ["y"] = J.Num(origin, "y"), ["z"] = origin.ContainsKey("z") && origin["z"] is not null ? J.Num(origin, "z") : defaultZ };
        var geometryResult = AreaGeometry.ResolveAreaCells(shape, grid, geometryOrigin);
        if (!J.Bool(geometryResult, "ok")) return Fail(J.Str(geometryResult, "reason"));
        var geometry = J.GetObj(geometryResult, "geometry")!;
        var geometryOriginNode = J.GetObj(geometry, "origin");
        if (geometryOriginNode is null) return Fail("AREA_ORIGIN_INVALID");

        var candidates = new List<(string Id, IEnumerable<JsonNode?> Cells)>();
        foreach (var unit in J.ArrAt(state, "units").OfType<JsonObject>())
        {
            if (!Derive.IsCreature(unit) || J.Str(unit, "status") != "active") continue;
            var pos = J.GetObj(unit, "position");
            candidates.Add((J.Str(unit, "id"), new JsonNode?[] { new JsonObject { ["x"] = J.Num(pos, "x"), ["y"] = J.Num(pos, "y"), ["z"] = GridRules.ZOf(pos) } }));
        }
        var sourceUnit = selfUnit;
        var affects = J.Str(spec, "affects", "all");
        bool IsAlly(string sourceId, string targetId)
        {
            var source = sourceUnit ?? GridRules.FindUnit(state, sourceId);
            var target = GridRules.FindUnit(state, targetId);
            return source is not null && target is not null && J.Str(source, "faction") == J.Str(target, "faction");
        }
        var targetResult = AreaTargets.SelectAreaTargets(geometry["cells"], candidates, affects, areaCtx.SelfId, IsAlly);
        if (!targetResult.Ok) return Fail(targetResult.Reason);

        var context = new JsonObject
        {
            ["origin"] = geometryOriginNode.DeepClone(),
            ["cells"] = J.CloneArr(geometry["cells"]),
            ["units"] = new JsonArray(targetResult.Units.Select(id => (JsonNode?)JsonValue.Create(id)).ToArray()),
            ["shape"] = shapeKind,
            ["count"] = targetResult.Units.Count,
            ["effectInstanceId"] = null,
            ["direction"] = geometry["direction"]?.DeepClone(),
            ["axisDeg"] = geometry["axisDeg"]?.DeepClone(),
            ["elevationDeg"] = geometry["elevationDeg"]?.DeepClone(),
            ["spreadDeg"] = geometry["spreadDeg"]?.DeepClone(),
        };
        bool IsRadiusShape = shapeKind is "sphere" or "cylinder" or "emanation";
        bool IsLengthShape = shapeKind is "cone" or "line";
        var snapshot = new JsonObject
        {
            ["shape"] = shapeKind,
            ["direction"] = geometry["direction"]?.DeepClone(),
            ["axisDeg"] = geometry["axisDeg"]?.DeepClone(),
            ["elevationDeg"] = geometry["elevationDeg"]?.DeepClone(),
            ["spreadDeg"] = geometry["spreadDeg"]?.DeepClone(),
            ["radiusFt"] = IsRadiusShape ? spec["radiusFt"]?.DeepClone() : null,
            ["sizeFt"] = shapeKind == "cube" ? spec["sizeFt"]?.DeepClone() : null,
            ["lengthFt"] = IsLengthShape ? spec["lengthFt"]?.DeepClone() : null,
            ["widthFt"] = shapeKind == "line" ? (spec.ContainsKey("widthFt") && spec["widthFt"] is not null ? spec["widthFt"]!.DeepClone() : 5) : null,
            ["heightFt"] = shapeKind == "cylinder" ? spec["heightFt"]?.DeepClone() : null,
            ["metric"] = IsRadiusShape ? (spec["metric"]?.DeepClone() ?? "euclidean") : null,
            ["includeOrigin"] = IsLengthShape ? (spec.ContainsKey("includeOrigin") && spec["includeOrigin"] is not null && J.Bool(spec, "includeOrigin")) : false,
            ["affects"] = affects,
        };
        return new AreaResolveResult { Ok = true, Context = context, Snapshot = snapshot, Geometry = geometry };
    }
}
