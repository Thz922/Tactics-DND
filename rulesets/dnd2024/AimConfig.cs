using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

/// <summary>aim/config.ts：攻击轨迹/碰撞可调参数与解析后参数构造。</summary>
public static class AimConfig
{
    public const double ThrownArcHeightRatio = 0.4;
    public const string PathStyle = "line";
    public const double PathCurveTension = 0.5;
    public const double PathSampleStepFtRatio = 0.25;
    public const int CollisionSamplesPerCell = 32;
    public const int CollisionBisectionSteps = 28;
    public const double CollisionEpsilon = 1e-7;
    public const int MaxTrajectorySamples = 4096;

    /// <summary>AIM_CONFIG 常量的 JSON 形状（每次返回新对象，避免节点父子关系冲突）。</summary>
    public static JsonObject Config => new()
    {
        ["thrownArcHeightRatio"] = ThrownArcHeightRatio,
        ["pathStyle"] = PathStyle,
        ["pathCurveTension"] = PathCurveTension,
        ["pathSampleStepFtRatio"] = PathSampleStepFtRatio,
        ["collisionSamplesPerCell"] = CollisionSamplesPerCell,
        ["collisionBisectionSteps"] = CollisionBisectionSteps,
        ["collisionEpsilon"] = CollisionEpsilon,
        ["maxTrajectorySamples"] = MaxTrajectorySamples,
    };

    public static JsonObject ResolveAimParameters(CompiledMap map, string method, JsonNode? parameters = null)
    {
        _ = method;
        var tileFt = Math.Max(1.0, map.TileFt);
        var path = J.GetObj(parameters, "path");
        var style = path is not null ? J.StrOrNull(path, "style") ?? PathStyle : PathStyle;
        var curveTension = AimJson.NumberOrNull(path, "curveTension") ?? PathCurveTension;
        var arcHeightRatio = AimJson.NumberOrNull(parameters, "arcHeightRatio") ?? ThrownArcHeightRatio;
        var sampleStepFt = AimJson.NumberOrNull(path, "sampleStepFt") ?? Math.Max(0.5, tileFt * PathSampleStepFtRatio);
        return new JsonObject
        {
            ["arcHeightRatio"] = arcHeightRatio,
            ["path"] = new JsonObject
            {
                ["style"] = style,
                ["curveTension"] = curveTension,
                ["sampleStepFt"] = sampleStepFt,
            },
        };
    }
}
