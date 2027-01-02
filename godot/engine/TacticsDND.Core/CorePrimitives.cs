using System.Text.Json.Nodes;

namespace TacticsDND.Core;

public static class JsMath
{
    public static double Round(double x)
    {
        if (double.IsNaN(x) || double.IsInfinity(x)) return x;
        if (x == 0) return x;
        if (x > 0 && x < 0.5) return 0;
        if (x < 0 && x >= -0.5) return -0.0;
        return Math.Floor(x + 0.5);
    }

    public static int RoundInt(double x) => (int)Round(x);
    public static int FloorInt(double x) => (int)Math.Floor(x);
    public static int CeilInt(double x) => (int)Math.Ceiling(x);

    public static double Hypot(double x, double y)
    {
        var ax = Math.Abs(x);
        var ay = Math.Abs(y);
        if (double.IsInfinity(ax) || double.IsInfinity(ay)) return double.PositiveInfinity;
        if (double.IsNaN(ax) || double.IsNaN(ay)) return double.NaN;
        var max = Math.Max(ax, ay);
        if (max == 0) return 0;
        var min = Math.Min(ax, ay);
        var r = min / max;
        return max * Math.Sqrt(1 + r * r);
    }

    public static double Hypot(double x, double y, double z)
    {
        var ax = Math.Abs(x);
        var ay = Math.Abs(y);
        var az = Math.Abs(z);
        if (double.IsInfinity(ax) || double.IsInfinity(ay) || double.IsInfinity(az)) return double.PositiveInfinity;
        if (double.IsNaN(ax) || double.IsNaN(ay) || double.IsNaN(az)) return double.NaN;
        var max = Math.Max(ax, Math.Max(ay, az));
        if (max == 0) return 0;
        var a = ax / max;
        var b = ay / max;
        var c = az / max;
        return max * Math.Sqrt(a * a + b * b + c * c);
    }
}

public readonly record struct RngState(int Seed, uint Counter)
{
    public static RngState FromJson(JsonNode? node)
    {
        return new RngState(J.Int(node, "seed"), J.UInt(node, "counter"));
    }

    public JsonObject ToJson()
    {
        return new JsonObject { ["seed"] = Seed, ["counter"] = (double)Counter };
    }

    public (uint Value, RngState Next) RandomUint32()
    {
        var counter = unchecked(Counter + 1);
        var seedXor = unchecked(Seed ^ (int)unchecked(counter * 0x9e3779b9u));
        var value = Mix32(seedXor);
        return (value, new RngState(Seed, counter));
    }

    public (int Value, RngState Next) RollD20()
    {
        var (value, next) = RandomUint32();
        return ((int)(1 + value % 20), next);
    }

    public (int Value, RngState Next) RollBetween(int min, int max)
    {
        if (max < min) throw new ArgumentOutOfRangeException(nameof(max), "max must be >= min");
        var (value, next) = RandomUint32();
        var span = (uint)(max - min + 1);
        return (min + (int)(value % span), next);
    }

    private static uint Mix32(int input)
    {
        unchecked
        {
            var z = input + (int)0x9e3779b9;
            z = (int)((uint)(z ^ (int)((uint)z >> 16)) * 0x85ebca6bu);
            z = (int)((uint)(z ^ (int)((uint)z >> 13)) * 0xc2b2ae35u);
            return (uint)(z ^ (int)((uint)z >> 16));
        }
    }
}

public static class Rng
{
    public static (uint Value, RngState Next) RandomUint32(RngState rng) => rng.RandomUint32();
    public static (int Value, RngState Next) RollD20(RngState rng) => rng.RollD20();
    public static (int Value, RngState Next) RollBetween(RngState rng, int min, int max) => rng.RollBetween(min, max);
}

public static class PortalCost
{
    public static JsonObject Evaluate(JsonNode? expr, double layerHeight, double l2Distance)
    {
        var result = Eval(expr, layerHeight, l2Distance);
        if (!result.Ok) return Fail(result.Reason);
        var value = result.Value;
        if (double.IsNaN(value) || double.IsInfinity(value) || Math.Truncate(value) != value)
            return Fail("PORTAL_COST_NOT_INTEGER");
        if (value < 0) return Fail("PORTAL_COST_NEGATIVE");
        return new JsonObject { ["ok"] = true, ["value"] = value };
    }

    private static JsonObject Fail(string reason) => new() { ["ok"] = false, ["reason"] = reason };

    private static (bool Ok, double Value, string Reason) Eval(JsonNode? node, double layerHeight, double l2Distance)
    {
        if (node is JsonValue jv && TryNumber(node, out var literal))
        {
            if (double.IsNaN(literal) || double.IsInfinity(literal)) return (false, 0, "PORTAL_COST_INVALID_NUMBER");
            return (true, literal, "");
        }
        if (node is JsonObject obj && obj.ContainsKey("ref"))
        {
            var reference = J.Str(obj, "ref");
            return (true, reference == "$layerHeight" ? layerHeight : l2Distance, "");
        }
        if (node is not JsonObject expr) return (true, 0, "");
        var op = J.Str(expr, "op");
        var args = J.ArrAt(expr, "args");
        var values = new List<double>(args.Count);
        foreach (var arg in args)
        {
            var resolved = Eval(arg, layerHeight, l2Distance);
            if (!resolved.Ok) return resolved;
            values.Add(resolved.Value);
        }
        switch (op)
        {
            case "floor": return (true, Math.Floor(values.Count > 0 ? values[0] : 0), "");
            case "ceil": return (true, Math.Ceiling(values.Count > 0 ? values[0] : 0), "");
            case "round": return (true, JsMath.Round(values.Count > 0 ? values[0] : 0), "");
            case "min": return (true, values.Count == 0 ? double.PositiveInfinity : values.Min(), "");
            case "max": return (true, values.Count == 0 ? double.NegativeInfinity : values.Max(), "");
        }
        var acc = values.Count > 0 ? values[0] : 0;
        for (var i = 1; i < values.Count; i++)
        {
            var value = values[i];
            switch (op)
            {
                case "add": acc += value; break;
                case "sub": acc -= value; break;
                case "mul": acc *= value; break;
                case "div":
                    if (value == 0) return (false, 0, "PORTAL_COST_DIVISION_BY_ZERO");
                    acc = Math.Floor(acc / value);
                    break;
            }
        }
        return (true, acc, "");
    }

    public static string? Validate(JsonNode? expr)
    {
        if (expr is JsonValue)
        {
            if (!TryNumber(expr, out var n) || double.IsNaN(n) || double.IsInfinity(n) || n < 0) return "PORTAL_COST_INVALID_NUMBER";
            return null;
        }
        if (expr is JsonObject obj && obj.ContainsKey("ref"))
        {
            var reference = J.Str(obj, "ref");
            return reference == "$layerHeight" || reference == "$l2Distance" ? null : $"PORTAL_COST_UNKNOWN_REF:{reference}";
        }
        if (expr is not JsonObject exprObj) return "PORTAL_COST_INVALID_NUMBER";
        var op = J.Str(exprObj, "op");
        var args = J.ArrAt(exprObj, "args");
        if ((op == "floor" || op == "ceil" || op == "round") && args.Count != 1) return $"PORTAL_COST_ARITY:{op}";
        foreach (var arg in args)
        {
            var problem = Validate(arg);
            if (problem != null) return problem;
        }
        return null;
    }

    private static bool TryNumber(JsonNode? node, out double value)
    {
        value = 0;
        if (node is not JsonValue jv) return false;
        if (jv.TryGetValue<System.Text.Json.JsonElement>(out var el))
        {
            if (el.ValueKind != System.Text.Json.JsonValueKind.Number) return false;
            value = el.GetDouble();
            return true;
        }
        return jv.TryGetValue<double>(out value);
    }
}
