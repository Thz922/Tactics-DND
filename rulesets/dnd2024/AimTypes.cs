using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

/// <summary>连续三维瞄准坐标（x/y 格中心单位、z 连续层号）仍以 JsonObject 表示，见 AimSpace.AimPoint。</summary>
public delegate JsonObject AimResolver(JsonNode? requested);

public sealed class AimResolverOptions
{
    public JsonObject State { get; init; } = new();
    public CompiledMap Map { get; init; } = null!;
    public JsonNode? From { get; init; }
    public string Method { get; init; } = "";
    public double RangeFt { get; init; }
    public double IgnoreWallsBelowFt { get; init; }
    public JsonNode? Parameters { get; init; }
}

/// <summary>aim/trace.ts 的轨迹追踪结果（与 TS TraceResult 字段一一对应）。</summary>
public sealed class TraceResult
{
    public JsonObject Impact { get; init; } = new();
    public JsonObject? ImpactEdge { get; init; }
    public JsonObject? BlockedBy { get; init; }
    public List<JsonObject> Trajectory { get; init; } = new();
}

/// <summary>三维视线采样点：x/y 为连续格坐标，altFt 为绝对高度(ft)。</summary>
public readonly record struct VolumePoint(double X, double Y, double AltFt);

public sealed class VolumeTraceResult
{
    public bool Blocked { get; init; }
    public JsonObject? BlockerCell { get; init; }
    public JsonObject? BlockerEdge { get; init; }
}

/// <summary>aim/collision.ts 的内部高度采样点。</summary>
public readonly record struct AltitudePoint(double X, double Y, double AltFt);

/// <summary>spellAimOptions 返回：{ aims: AimOption[], method }；同时可按 IEnumerable&lt;JsonObject&gt; 枚举 aims。</summary>
public sealed class SpellAimOptionsResult : IEnumerable<JsonObject>
{
    public List<JsonObject> Aims { get; init; } = new();
    public string Method { get; init; } = "simultaneous";

    public JsonObject ToJson()
    {
        return new JsonObject
        {
            ["aims"] = J.Arr(Aims.Select(aim => (JsonNode?)aim.DeepClone())),
            ["method"] = Method,
        };
    }

    public IEnumerator<JsonObject> GetEnumerator() => Aims.GetEnumerator();

    System.Collections.IEnumerator System.Collections.IEnumerable.GetEnumerator() => GetEnumerator();
}

public sealed class AimCollisionHit
{
    public JsonObject Point { get; init; } = new();
    public JsonObject Blocker { get; init; } = new();
    public double T { get; init; }
}

/// <summary>参数化轨迹：pointAt(t) 返回 {x,y,z}，altAt(t) 返回绝对高度(ft)。</summary>
public sealed class ParametricTrace
{
    public Func<double, JsonObject> PointAt { get; init; } = _ => new JsonObject();
    public Func<double, double> AltAt { get; init; } = _ => 0;
}

/// <summary>aim/collision.ts 的碰撞选项（rule 必填；等价 TS CollisionOptions）。</summary>
public sealed class CollisionOptions
{
    public PropagationRule Rule { get; init; }
    public HashSet<string>? ExcludeUnitIds { get; init; }
    public bool IgnoreUnits { get; init; }

    public CollisionOptions(PropagationRule rule, HashSet<string>? excludeUnitIds = null, bool ignoreUnits = false)
    {
        Rule = rule;
        ExcludeUnitIds = excludeUnitIds;
        IgnoreUnits = ignoreUnits;
    }
}

/// <summary>瞄准模块共用的 JSON 可选值读取（对应 TS 的 `??` 链左值）。</summary>
public static class AimJson
{
    /// <summary>缺失或 JSON null 返回 null；存在数值时返回其 double 值。</summary>
    public static double? NumberOrNull(JsonNode? node, string key)
    {
        if (node is JsonObject obj && obj.TryGetPropertyValue(key, out var value) && value is not null)
        {
            return J.ToDouble(value, double.NaN);
        }
        return null;
    }

    public static string? StringOrNull(JsonNode? node, string key) => J.StrOrNull(node, key);
}

/// <summary>aim/contract.ts：传播规则构造、瞄准坐标键与辅助函数。</summary>
public static class AimContract
{
    public static PropagationRule RayRule(double ignoreWallsBelowFt = 0) => new("ray", ignoreWallsBelowFt);

    public static PropagationRule PathRule(double ignoreWallsBelowFt = 0) => new("path", ignoreWallsBelowFt);

    public static double ZOfPosition(JsonNode? position) => J.Num(position, "z", 1);

    public static string AimGridKey(JsonNode? position)
    {
        return $"{JsJson.FormatNumber(ZOfPosition(position))},{JsJson.FormatNumber(J.Num(position, "x", double.NaN))},{JsJson.FormatNumber(J.Num(position, "y", double.NaN))}";
    }

    public static bool SameAimPosition(JsonNode? a, JsonNode? b)
    {
        return Math.Abs(J.Num(a, "x", double.NaN) - J.Num(b, "x", double.NaN)) < 1e-9 &&
               Math.Abs(J.Num(a, "y", double.NaN) - J.Num(b, "y", double.NaN)) < 1e-9 &&
               Math.Abs(ZOfPosition(a) - ZOfPosition(b)) < 1e-9;
    }

    public static string RayCellKey(double x, double y, double z)
    {
        return $"{JsJson.FormatNumber(z)},{JsJson.FormatNumber(x)},{JsJson.FormatNumber(y)}";
    }

    /// <summary>TS layerOf：层号必须与层的 z 精确相等（非整数 z 或无匹配返回 null）。</summary>
    public static CompiledLayer? LayerOf(CompiledMap map, double z)
    {
        if (double.IsNaN(z) || double.IsInfinity(z) || z != Math.Truncate(z)) return null;
        if (z < int.MinValue || z > int.MaxValue) return null;
        return MapContract.LayerOf(map, (int)z);
    }

    /// <summary>构建 ResolveAim 请求对象（TS AimRequest 形状）。</summary>
    public static JsonObject BuildAimRequest(
        string method,
        JsonNode? from,
        JsonNode? requested,
        double rangeFt,
        bool? includeOrigin = null,
        double? ignoreWallsBelowFt = null,
        JsonNode? parameters = null)
    {
        var request = new JsonObject
        {
            ["method"] = method,
            ["from"] = from?.DeepClone(),
            ["requested"] = requested?.DeepClone(),
            ["rangeFt"] = rangeFt,
        };
        if (includeOrigin is not null) request["includeOrigin"] = includeOrigin.Value;
        if (ignoreWallsBelowFt is not null) request["ignoreWallsBelowFt"] = ignoreWallsBelowFt.Value;
        if (parameters is not null) request["parameters"] = parameters.DeepClone();
        return request;
    }
}
