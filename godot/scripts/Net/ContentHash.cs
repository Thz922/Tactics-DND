using System;
using System.Collections.Generic;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace TacticsDnd.Net;

/// <summary>
/// 跨端握手契约常量与 canonical JSON + FNV-1a 32 哈希，对应 shared/hash.ts 与 shared/ruleset.ts。
/// </summary>
public static class ContentHash
{
    public const int ProtocolVersion = 26;
    public const string ClientVersion = "0.0.1";
    public const string Ruleset = "2024";
    public const int RulesVersion = 0;
    public const int ScenarioVersion = 4;
    public const string ScenarioId = "demo.duel";
    public const string DefaultCampaignId = "dnd_5e.campaign.goblin_warren";

    private static readonly JsonSerializerOptions RelaxedOptions = new()
    {
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    public static string ForRuleset(string ruleset = Ruleset)
    {
        var payload = new JsonObject
        {
            ["ruleset"] = ruleset,
            ["rulesVersion"] = RulesVersion,
            ["scenarioId"] = ScenarioId,
            ["scenarioVersion"] = ScenarioVersion,
        };
        return HashState(payload);
    }

    public static string HashState(JsonNode? value)
    {
        return Fnv1a32(CanonicalJson(value));
    }

    public static string CanonicalJson(JsonNode? value)
    {
        if (value is null)
        {
            return "null";
        }
        if (value is JsonObject obj)
        {
            var keys = new List<string>();
            foreach (var pair in obj)
            {
                keys.Add(pair.Key);
            }
            keys.Sort(StringComparer.Ordinal);
            var builder = new StringBuilder();
            builder.Append('{');
            for (var i = 0; i < keys.Count; i++)
            {
                if (i > 0)
                {
                    builder.Append(',');
                }
                var key = keys[i];
                builder.Append(JsonSerializer.Serialize(key, RelaxedOptions));
                builder.Append(':');
                obj.TryGetPropertyValue(key, out var child);
                builder.Append(CanonicalJson(child));
            }
            builder.Append('}');
            return builder.ToString();
        }
        if (value is JsonArray array)
        {
            var builder = new StringBuilder();
            builder.Append('[');
            for (var i = 0; i < array.Count; i++)
            {
                if (i > 0)
                {
                    builder.Append(',');
                }
                builder.Append(CanonicalJson(array[i]));
            }
            builder.Append(']');
            return builder.ToString();
        }
        return value.ToJsonString(RelaxedOptions);
    }

    public static string Fnv1a32(string text)
    {
        const uint offsetBasis = 0x811c9dc5;
        const uint prime = 0x01000193;
        var hash = offsetBasis;
        foreach (var value in Encoding.UTF8.GetBytes(text))
        {
            hash ^= value;
            hash = unchecked(hash * prime);
        }
        return hash.ToString("x8");
    }
}
