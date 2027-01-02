using System;
using System.Collections.Generic;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;

namespace TacticsDnd.Models;

public static class JsonModel
{
    public static readonly JsonSerializerOptions Options = new()
    {
        PropertyNameCaseInsensitive = true,
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        NumberHandling = JsonNumberHandling.AllowReadingFromString,
    };

    public static T? FromNode<T>(JsonNode? node)
    {
        if (node is null)
        {
            return default;
        }
        try
        {
            return node.Deserialize<T>(Options);
        }
        catch (JsonException)
        {
            return default;
        }
    }

    public static List<JsonObject> EventList(JsonArray? array)
    {
        var list = new List<JsonObject>();
        if (array is null)
        {
            return list;
        }
        foreach (var node in array)
        {
            if (node is JsonObject obj)
            {
                list.Add(obj);
            }
        }
        return list;
    }
}

public sealed class CellPos
{
    public int X { get; set; }
    public int Y { get; set; }
    public int Z { get; set; } = 1;

    public CellPos() { }

    public CellPos(int x, int y, int z = 1)
    {
        X = x;
        Y = y;
        Z = z;
    }

    public string Key => $"{Z},{Y},{X}";

    public bool Same(CellPos? other) =>
        other != null && X == other.X && Y == other.Y && (Z == 0 ? 1 : Z) == (other.Z == 0 ? 1 : other.Z);

    public CellPos Normalized() => new(X, Y, Z == 0 ? 1 : Z);
}

public sealed class AimPoint
{
    public double X { get; set; }
    public double Y { get; set; }
    public double Z { get; set; } = 1;

    public CellPos ToCell() => new(
        (int)Math.Floor(X + 0.5 + 1e-12),
        (int)Math.Floor(Y + 0.5 + 1e-12),
        (int)Math.Floor(Z + 1e-9));

    public CellPos FloorCell() => new(
        (int)Math.Floor(X + 1e-12),
        (int)Math.Floor(Y + 1e-12),
        (int)Math.Floor(Z + 1e-9));
}

public sealed class AimEdge
{
    public string Axis { get; set; } = "";
    public int X { get; set; }
    public int Y { get; set; }
}

public sealed class AimBlocker
{
    public string Kind { get; set; } = "";
    public CellPos? Cell { get; set; }
    public AimEdge? Edge { get; set; }
    public string? UnitId { get; set; }
    public AimPoint? Point { get; set; }
}

public sealed class AimOption
{
    public string Method { get; set; } = "";
    public AimPoint Requested { get; set; } = new();
    public AimPoint Impact { get; set; } = new();
    public AimEdge? ImpactEdge { get; set; }
    public AimBlocker? BlockedBy { get; set; }
    public List<AimPoint> Trajectory { get; set; } = new();
    public List<string> TargetIds { get; set; } = new();
}

public sealed class RuntimeDuration
{
    public string Kind { get; set; } = "permanent";
    public int? Remaining { get; set; }
}

public sealed class Modifier
{
    public string Target { get; set; } = "";
    public string Op { get; set; } = "add";
    public int Value { get; set; }
    public string? BonusType { get; set; }
    public string? AppliesTo { get; set; }
}
