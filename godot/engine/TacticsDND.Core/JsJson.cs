using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace TacticsDND.Core;

/// <summary>
/// JS 兼容 JSON：canonical 序列化（键按 UTF-16 Ordinal 排序）、字符串转义与数字格式
/// 与 ECMAScript JSON.stringify 一致，并在此之上提供 FNV-1a 32 状态哈希。
/// </summary>
public static class JsJson
{
    public static string Canonical(JsonNode? node)
    {
        var sb = new StringBuilder();
        WriteCanonical(sb, node);
        return sb.ToString();
    }

    public static string Stringify(JsonNode? node) => Canonical(node);

    public static string Fnv1a32(string text)
    {
        var bytes = Encoding.UTF8.GetBytes(text);
        return Fnv1a32(bytes);
    }

    public static string Fnv1a32(ReadOnlySpan<byte> bytes)
    {
        uint hash = 0x811c9dc5;
        foreach (var b in bytes)
        {
            hash ^= b;
            hash = unchecked(hash * 0x01000193);
        }
        return hash.ToString("x8", CultureInfo.InvariantCulture);
    }

    public static string HashState(JsonNode? node) => Fnv1a32(Canonical(node));

    public static JsonNode? Parse(string json) => JsonNode.Parse(json);

    private static void WriteCanonical(StringBuilder sb, JsonNode? node)
    {
        switch (node)
        {
            case null:
                sb.Append("null");
                break;
            case JsonObject obj:
                WriteObject(sb, obj);
                break;
            case JsonArray arr:
                WriteArray(sb, arr);
                break;
            case JsonValue value:
                WriteValue(sb, value);
                break;
            default:
                sb.Append("null");
                break;
        }
    }

    private static void WriteObject(StringBuilder sb, JsonObject obj)
    {
        var keys = new List<string>(obj.Count);
        foreach (var pair in obj)
        {
            keys.Add(pair.Key);
        }
        keys.Sort(StringComparer.Ordinal);
        sb.Append('{');
        for (var i = 0; i < keys.Count; i++)
        {
            if (i > 0) sb.Append(',');
            WriteString(sb, keys[i]);
            sb.Append(':');
            WriteCanonical(sb, obj[keys[i]]);
        }
        sb.Append('}');
    }

    private static void WriteArray(StringBuilder sb, JsonArray arr)
    {
        sb.Append('[');
        for (var i = 0; i < arr.Count; i++)
        {
            if (i > 0) sb.Append(',');
            WriteCanonical(sb, arr[i]);
        }
        sb.Append(']');
    }

    private static void WriteValue(StringBuilder sb, JsonValue value)
    {
        if (value.TryGetValue<bool>(out var flag))
        {
            sb.Append(flag ? "true" : "false");
            return;
        }

        double number;
        if (value.TryGetValue<JsonElement>(out var element))
        {
            switch (element.ValueKind)
            {
                case JsonValueKind.Null:
                case JsonValueKind.Undefined:
                    sb.Append("null");
                    return;
                case JsonValueKind.True:
                    sb.Append("true");
                    return;
                case JsonValueKind.False:
                    sb.Append("false");
                    return;
                case JsonValueKind.String:
                    WriteString(sb, element.GetString() ?? "");
                    return;
                case JsonValueKind.Number:
                    number = element.GetDouble();
                    sb.Append(FormatNumber(number));
                    return;
            }
        }

        if (value.TryGetValue<string>(out var text))
        {
            WriteString(sb, text);
            return;
        }
        if (value.TryGetValue<double>(out number))
        {
            sb.Append(FormatNumber(number));
            return;
        }
        if (value.TryGetValue<float>(out var single))
        {
            sb.Append(FormatNumber(single));
            return;
        }
        if (value.TryGetValue<int>(out var i32))
        {
            sb.Append(FormatNumber(i32));
            return;
        }
        if (value.TryGetValue<long>(out var i64))
        {
            sb.Append(FormatNumber(i64));
            return;
        }
        if (value.TryGetValue<uint>(out var u32))
        {
            sb.Append(FormatNumber(u32));
            return;
        }
        if (value.TryGetValue<ulong>(out var u64))
        {
            sb.Append(FormatNumber(u64));
            return;
        }
        if (value.TryGetValue<decimal>(out var dec))
        {
            sb.Append(FormatNumber((double)dec));
            return;
        }
        var raw = value.ToJsonString();
        sb.Append(raw);
    }

    public static void WriteString(StringBuilder sb, string text)
    {
        sb.Append('"');
        for (var i = 0; i < text.Length; i++)
        {
            var c = text[i];
            switch (c)
            {
                case '"':
                    sb.Append("\\\"");
                    break;
                case '\\':
                    sb.Append("\\\\");
                    break;
                case '\b':
                    sb.Append("\\b");
                    break;
                case '\t':
                    sb.Append("\\t");
                    break;
                case '\n':
                    sb.Append("\\n");
                    break;
                case '\f':
                    sb.Append("\\f");
                    break;
                case '\r':
                    sb.Append("\\r");
                    break;
                default:
                    if (c < 0x20)
                    {
                        sb.Append("\\u");
                        sb.Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
                    }
                    else if (char.IsHighSurrogate(c))
                    {
                        if (i + 1 < text.Length && char.IsLowSurrogate(text[i + 1]))
                        {
                            sb.Append(c);
                            sb.Append(text[i + 1]);
                            i += 1;
                        }
                        else
                        {
                            sb.Append("\\u");
                            sb.Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
                        }
                    }
                    else if (char.IsLowSurrogate(c))
                    {
                        sb.Append("\\u");
                        sb.Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
                    }
                    else
                    {
                        sb.Append(c);
                    }
                    break;
            }
        }
        sb.Append('"');
    }

    /// <summary>ECMAScript Number::toString(10) 的 JSON 数字输出。</summary>
    public static string FormatNumber(double value)
    {
        if (double.IsNaN(value) || double.IsInfinity(value)) return "null";
        if (value == 0) return "0";
        var negative = value < 0;
        if (negative) value = -value;

        var raw = value.ToString("R", CultureInfo.InvariantCulture);
        var exponent = 0;
        var eIndex = raw.IndexOfAny(new[] { 'E', 'e' });
        string mantissa;
        if (eIndex >= 0)
        {
            mantissa = raw[..eIndex];
            exponent = int.Parse(raw[(eIndex + 1)..], NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture);
        }
        else
        {
            mantissa = raw;
        }

        var dot = mantissa.IndexOf('.');
        string intPart;
        string fracPart;
        if (dot >= 0)
        {
            intPart = mantissa[..dot];
            fracPart = mantissa[(dot + 1)..];
        }
        else
        {
            intPart = mantissa;
            fracPart = "";
        }

        var digits = intPart + fracPart;
        var leading = 0;
        while (leading < digits.Length && digits[leading] == '0') leading += 1;
        if (leading >= digits.Length) return "0";
        digits = digits[leading..].TrimEnd('0');
        if (digits.Length == 0) return "0";
        var n = exponent + intPart.Length - leading;
        var k = digits.Length;

        var sb = new StringBuilder();
        if (negative && digits != "0") sb.Append('-');
        if (k <= n && n <= 21)
        {
            sb.Append(digits);
            sb.Append('0', n - k);
        }
        else if (0 < n && n <= 21)
        {
            sb.Append(digits, 0, n);
            sb.Append('.');
            sb.Append(digits, n, k - n);
        }
        else if (-6 < n && n <= 0)
        {
            sb.Append("0.");
            sb.Append('0', -n);
            sb.Append(digits);
        }
        else if (k == 1)
        {
            sb.Append(digits);
            sb.Append('e');
            sb.Append(n - 1 >= 0 ? '+' : '-');
            sb.Append(Math.Abs(n - 1).ToString(CultureInfo.InvariantCulture));
        }
        else
        {
            sb.Append(digits[0]);
            sb.Append('.');
            sb.Append(digits, 1, k - 1);
            sb.Append('e');
            sb.Append(n - 1 >= 0 ? '+' : '-');
            sb.Append(Math.Abs(n - 1).ToString(CultureInfo.InvariantCulture));
        }
        return sb.ToString();
    }
}

/// <summary>JsonNode DOM 的轻量安全读写与构造辅助。</summary>
public static class J
{
    public static JsonObject Obj() => new();

    public static JsonObject Obj(params (string Key, JsonNode? Value)[] entries)
    {
        var obj = new JsonObject();
        foreach (var (key, value) in entries)
        {
            Set(obj, key, value);
        }
        return obj;
    }

    public static JsonArray Arr(params JsonNode?[] items)
    {
        var arr = new JsonArray();
        foreach (var item in items) arr.Add(CloneIfParented(item));
        return arr;
    }

    public static JsonArray Arr(IEnumerable<JsonNode?> items)
    {
        var arr = new JsonArray();
        foreach (var item in items) arr.Add(CloneIfParented(item));
        return arr;
    }

    public static JsonNode? CloneIfParented(JsonNode? node)
    {
        if (node is null) return null;
        return node.Parent != null ? node.DeepClone() : node;
    }

    public static void Set(JsonObject obj, string key, JsonNode? value)
    {
        obj[key] = CloneIfParented(value);
    }

    public static void Add(JsonArray array, JsonNode? value)
    {
        array.Add(CloneIfParented(value));
    }

    public static JsonObject? GetObj(JsonNode? node, string key)
    {
        if (node is JsonObject obj && obj.TryGetPropertyValue(key, out var value)) return value as JsonObject;
        return null;
    }

    public static JsonObject? AsObj(JsonNode? node) => node as JsonObject;

    public static JsonArray? GetArr(JsonNode? node, string key)
    {
        if (node is JsonObject obj && obj.TryGetPropertyValue(key, out var value)) return value as JsonArray;
        return null;
    }

    public static JsonArray AsArr(JsonNode? node) => node as JsonArray ?? new JsonArray();

    public static bool Has(JsonNode? node, string key)
    {
        return node is JsonObject obj && obj.ContainsKey(key);
    }

    public static string? StrOrNull(JsonNode? node, string key)
    {
        if (node is not JsonObject obj || !obj.TryGetPropertyValue(key, out var value) || value is null) return null;
        if (value is JsonValue jv)
        {
            if (jv.TryGetValue<string>(out var s)) return s;
            if (jv.TryGetValue<JsonElement>(out var el) && el.ValueKind == JsonValueKind.String) return el.GetString();
        }
        return null;
    }

    public static string Str(JsonNode? node, string key, string fallback = "")
    {
        return StrOrNull(node, key) ?? fallback;
    }

    public static string? NodeStrOrNull(JsonNode? node)
    {
        if (node is null) return null;
        if (node is JsonValue jv)
        {
            if (jv.TryGetValue<string>(out var s)) return s;
            if (jv.TryGetValue<JsonElement>(out var el))
            {
                return el.ValueKind switch
                {
                    JsonValueKind.String => el.GetString(),
                    JsonValueKind.Number => el.GetRawText(),
                    JsonValueKind.True => "true",
                    JsonValueKind.False => "false",
                    JsonValueKind.Null => null,
                    _ => el.GetRawText(),
                };
            }
        }
        return node.ToJsonString().Trim('"');
    }

    public static string NodeStr(JsonNode? node, string fallback = "") => NodeStrOrNull(node) ?? fallback;

    public static double ToDouble(JsonNode? node, double fallback = 0)
    {
        if (node is null) return fallback;
        if (node is JsonValue jv)
        {
            if (jv.TryGetValue<JsonElement>(out var el))
            {
                if (el.ValueKind == JsonValueKind.Number) return el.GetDouble();
                if (el.ValueKind == JsonValueKind.String && double.TryParse(el.GetString(), NumberStyles.Float, CultureInfo.InvariantCulture, out var parsed)) return parsed;
                return fallback;
            }
            if (jv.TryGetValue<double>(out var d)) return d;
            if (jv.TryGetValue<int>(out var i)) return i;
            if (jv.TryGetValue<long>(out var l)) return l;
            if (jv.TryGetValue<uint>(out var u)) return u;
            if (jv.TryGetValue<float>(out var f)) return f;
            if (jv.TryGetValue<decimal>(out var m)) return (double)m;
        }
        return fallback;
    }

    public static double Num(JsonNode? node, string key, double fallback = 0)
    {
        if (node is JsonObject obj && obj.TryGetPropertyValue(key, out var value)) return ToDouble(value, fallback);
        return fallback;
    }

    public static int Int(JsonNode? node, string key, int fallback = 0)
    {
        return (int)Math.Truncate(Num(node, key, fallback));
    }

    public static int? IntOrNull(JsonNode? node, string key)
    {
        if (node is JsonObject obj && obj.TryGetPropertyValue(key, out var value) && value is not null)
        {
            var d = ToDouble(value, double.NaN);
            if (double.IsNaN(d)) return null;
            return (int)Math.Truncate(d);
        }
        return null;
    }

    public static uint UInt(JsonNode? node, string key, uint fallback = 0)
    {
        var d = Num(node, key, fallback);
        if (d < 0) return unchecked((uint)(long)d);
        return (uint)Math.Truncate(d);
    }

    public static bool Bool(JsonNode? node, string key, bool fallback = false)
    {
        if (node is not JsonObject obj || !obj.TryGetPropertyValue(key, out var value) || value is null) return fallback;
        if (value is JsonValue jv)
        {
            if (jv.TryGetValue<bool>(out var b)) return b;
            if (jv.TryGetValue<JsonElement>(out var el))
            {
                if (el.ValueKind == JsonValueKind.True) return true;
                if (el.ValueKind == JsonValueKind.False) return false;
            }
        }
        return fallback;
    }

    public static bool? BoolOrNull(JsonNode? node, string key)
    {
        if (node is not JsonObject obj || !obj.TryGetPropertyValue(key, out var value) || value is null) return null;
        return Bool(node, key);
    }

    public static JsonArray ArrAt(JsonNode? node, string key)
    {
        return GetArr(node, key) ?? new JsonArray();
    }

    public static JsonObject? ObjAt(JsonNode? node, string key) => GetObj(node, key);

    public static JsonObject CloneObj(JsonNode? node)
    {
        return node is JsonObject obj ? (JsonObject)obj.DeepClone() : new JsonObject();
    }

    public static JsonArray CloneArr(JsonNode? node)
    {
        return node is JsonArray arr ? (JsonArray)arr.DeepClone() : new JsonArray();
    }

    public static JsonObject Point(double x, double y, double z = 1)
    {
        return new JsonObject { ["x"] = x, ["y"] = y, ["z"] = z };
    }

    public static JsonNode NumNode(double value) => JsonValue.Create(value);
    public static JsonNode IntNode(int value) => JsonValue.Create(value);
    public static JsonNode StrNode(string value) => JsonValue.Create(value);
    public static JsonNode BoolNode(bool value) => JsonValue.Create(value);
}
