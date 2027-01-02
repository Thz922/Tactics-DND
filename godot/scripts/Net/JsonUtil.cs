using System;
using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace TacticsDnd.Net;

/// <summary>对 JsonNode 的轻量安全读取；兼容解析 JSON（JsonElement）与 C# 进程内原语（int/long/double/bool）。</summary>
public static class JsonUtil
{
    public static JsonObject? AsObject(JsonNode? node) => node as JsonObject;

    public static JsonArray? AsArray(JsonNode? node) => node as JsonArray;

    public static string? GetString(JsonNode? node, string key)
    {
        if (node is JsonObject obj && obj.TryGetPropertyValue(key, out var value) &&
            value is JsonValue jsonValue && jsonValue.GetValueKind() == JsonValueKind.String &&
            jsonValue.TryGetValue<string>(out var text))
        {
            return text;
        }
        return null;
    }

    /// <summary>读取任意数字（int/long/double/float/decimal 原语或 JsonElement 数字）。</summary>
    public static double? GetNumber(JsonNode? node, string key)
    {
        if (node is not JsonObject obj || !obj.TryGetPropertyValue(key, out var value) || value is not JsonValue jsonValue)
        {
            return null;
        }
        if (jsonValue.GetValueKind() != JsonValueKind.Number)
        {
            return null;
        }
        if (jsonValue.TryGetValue<double>(out var asDouble)) return asDouble;
        if (jsonValue.TryGetValue<float>(out var asFloat)) return asFloat;
        if (jsonValue.TryGetValue<long>(out var asLong)) return asLong;
        if (jsonValue.TryGetValue<int>(out var asInt)) return asInt;
        if (jsonValue.TryGetValue<decimal>(out var asDecimal)) return (double)asDecimal;
        if (jsonValue.TryGetValue<uint>(out var asUInt)) return asUInt;
        if (jsonValue.TryGetValue<ulong>(out var asULong)) return asULong;
        if (jsonValue.TryGetValue<short>(out var asShort)) return asShort;
        if (jsonValue.TryGetValue<byte>(out var asByte)) return asByte;
        var raw = jsonValue.ToJsonString();
        return double.TryParse(raw, NumberStyles.Float, CultureInfo.InvariantCulture, out var parsed)
            ? parsed
            : null;
    }

    public static long? GetLong(JsonNode? node, string key)
    {
        if (node is not JsonObject obj || !obj.TryGetPropertyValue(key, out var value) || value is not JsonValue jsonValue)
        {
            return null;
        }
        if (jsonValue.GetValueKind() != JsonValueKind.Number)
        {
            return null;
        }
        if (jsonValue.TryGetValue<long>(out var asLong)) return asLong;
        if (jsonValue.TryGetValue<int>(out var asInt)) return asInt;
        if (jsonValue.TryGetValue<short>(out var asShort)) return asShort;
        if (jsonValue.TryGetValue<byte>(out var asByte)) return asByte;
        if (jsonValue.TryGetValue<uint>(out var asUInt)) return asUInt;
        var number = GetNumber(node, key);
        if (number == null || !double.IsFinite(number.Value)) return null;
        if (number.Value < long.MinValue || number.Value > long.MaxValue) return null;
        return (long)number.Value;
    }

    public static int? GetInt(JsonNode? node, string key)
    {
        if (node is not JsonObject obj || !obj.TryGetPropertyValue(key, out var value) || value is not JsonValue jsonValue)
        {
            return null;
        }
        if (jsonValue.GetValueKind() != JsonValueKind.Number)
        {
            return null;
        }
        if (jsonValue.TryGetValue<int>(out var asInt)) return asInt;
        if (jsonValue.TryGetValue<long>(out var asLong) &&
            asLong is >= int.MinValue and <= int.MaxValue)
        {
            return (int)asLong;
        }
        var number = GetNumber(node, key);
        if (number == null || !double.IsFinite(number.Value)) return null;
        if (number.Value < int.MinValue || number.Value > int.MaxValue) return null;
        return (int)number.Value;
    }

    public static bool? GetBool(JsonNode? node, string key)
    {
        if (node is JsonObject obj && obj.TryGetPropertyValue(key, out var value) &&
            value is JsonValue jsonValue)
        {
            var kind = jsonValue.GetValueKind();
            if (kind == JsonValueKind.True) return true;
            if (kind == JsonValueKind.False) return false;
        }
        return null;
    }

    public static bool GetBool(JsonNode? node, string key, bool fallback)
    {
        return GetBool(node, key) ?? fallback;
    }

    public static JsonObject? GetObject(JsonNode? node, string key)
    {
        if (node is JsonObject obj && obj.TryGetPropertyValue(key, out var value))
        {
            return value as JsonObject;
        }
        return null;
    }

    public static JsonArray? GetArray(JsonNode? node, string key)
    {
        if (node is JsonObject obj && obj.TryGetPropertyValue(key, out var value))
        {
            return value as JsonArray;
        }
        return null;
    }

    public static string Pretty(JsonNode? node)
    {
        return node is null
            ? "null"
            : node.ToJsonString(new System.Text.Json.JsonSerializerOptions { WriteIndented = true });
    }
}
