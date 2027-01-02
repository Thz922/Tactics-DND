using System;
using System.Collections.Generic;
using System.IO;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace TacticsDnd.Content;

public sealed class CompletedCampaign
{
    public string CompletedAt { get; set; } = "";
}

/// <summary>与 shared/player-state.ts / Tauri 后端同格式的 player-state.json 读写。</summary>
public sealed class PlayerStateStore
{
    public const int SchemaVersion = 1;
    private readonly string _path;

    public SortedDictionary<string, CompletedCampaign> CompletedCampaigns { get; private set; } =
        new(StringComparer.Ordinal);

    public SortedDictionary<string, SortedDictionary<string, JsonNode?>> RuleOptions { get; private set; } =
        new(StringComparer.Ordinal);

    private PlayerStateStore(string path)
    {
        _path = path;
    }

    public static PlayerStateStore Load(string dataDir)
    {
        Directory.CreateDirectory(dataDir);
        var store = new PlayerStateStore(Path.Combine(dataDir, "player-state.json"));
        var existed = File.Exists(store._path);
        if (!existed || !store.LoadFile())
        {
            store.SetDefaultState();
            store.Save();
        }
        return store;
    }

    private void SetDefaultState()
    {
        CompletedCampaigns = new SortedDictionary<string, CompletedCampaign>(StringComparer.Ordinal);
        RuleOptions = CreateDefaultRuleOptions();
    }

    private static SortedDictionary<string, SortedDictionary<string, JsonNode?>> CreateDefaultRuleOptions()
    {
        var options = new SortedDictionary<string, SortedDictionary<string, JsonNode?>>(StringComparer.Ordinal);
        options["2024"] = new SortedDictionary<string, JsonNode?>(StringComparer.Ordinal);
        options["2014"] = new SortedDictionary<string, JsonNode?>(StringComparer.Ordinal);
        return options;
    }

    private bool LoadFile()
    {
        try
        {
            var raw = File.ReadAllText(_path);
            using var document = JsonDocument.Parse(raw);
            var root = document.RootElement;
            if (root.ValueKind != JsonValueKind.Object ||
                !root.TryGetProperty("schemaVersion", out var schema) ||
                schema.ValueKind != JsonValueKind.Number ||
                !schema.TryGetInt32(out var version) ||
                version != SchemaVersion)
            {
                return false;
            }

            var completed = new SortedDictionary<string, CompletedCampaign>(StringComparer.Ordinal);
            if (!root.TryGetProperty("completedCampaigns", out var completedEl) || completedEl.ValueKind != JsonValueKind.Object)
            {
                return false;
            }
            foreach (var entry in completedEl.EnumerateObject())
            {
                if (entry.Value.ValueKind != JsonValueKind.Object ||
                    !entry.Value.TryGetProperty("completedAt", out var at) ||
                    at.ValueKind != JsonValueKind.String)
                {
                    return false;
                }
                var text = at.GetString();
                if (string.IsNullOrEmpty(text))
                {
                    return false;
                }
                completed[entry.Name] = new CompletedCampaign { CompletedAt = text };
            }

            var ruleOptions = CreateDefaultRuleOptions();
            if (root.TryGetProperty("ruleOptions", out var ruleEl))
            {
                if (ruleEl.ValueKind != JsonValueKind.Object)
                {
                    return false;
                }
                foreach (var ruleset in ruleEl.EnumerateObject())
                {
                    if (ruleset.Value.ValueKind != JsonValueKind.Object)
                    {
                        return false;
                    }
                    var bucket = new SortedDictionary<string, JsonNode?>(StringComparer.Ordinal);
                    foreach (var option in ruleset.Value.EnumerateObject())
                    {
                        var value = option.Value;
                        if (value.ValueKind == JsonValueKind.True || value.ValueKind == JsonValueKind.False)
                        {
                            bucket[option.Name] = JsonValue.Create(value.GetBoolean());
                        }
                        else if (value.ValueKind == JsonValueKind.Number && value.TryGetDouble(out var number) && double.IsFinite(number))
                        {
                            bucket[option.Name] = JsonNode.Parse(value.GetRawText());
                        }
                        else if (value.ValueKind == JsonValueKind.String)
                        {
                            var text = value.GetString() ?? "";
                            if (text.Length > 256)
                            {
                                return false;
                            }
                            bucket[option.Name] = JsonValue.Create(text);
                        }
                        else
                        {
                            return false;
                        }
                    }
                    ruleOptions[ruleset.Name] = bucket;
                }
            }

            CompletedCampaigns = completed;
            RuleOptions = ruleOptions;
            return true;
        }
        catch
        {
            return false;
        }
    }

    public void Save()
    {
        Directory.CreateDirectory(Path.GetDirectoryName(_path)!);
        var completed = new JsonObject();
        foreach (var pair in CompletedCampaigns)
        {
            completed[pair.Key] = new JsonObject { ["completedAt"] = pair.Value.CompletedAt };
        }
        var ruleOptions = new JsonObject();
        foreach (var ruleset in RuleOptions)
        {
            var bucket = new JsonObject();
            foreach (var option in ruleset.Value)
            {
                bucket[option.Key] = option.Value?.DeepClone();
            }
            ruleOptions[ruleset.Key] = bucket;
        }
        var root = new JsonObject
        {
            ["schemaVersion"] = SchemaVersion,
            ["completedCampaigns"] = completed,
            ["ruleOptions"] = ruleOptions,
        };
        var contents = root.ToJsonString(new JsonSerializerOptions { WriteIndented = true });
        var temp = _path + ".tmp";
        File.WriteAllText(temp, contents);
        File.Move(temp, _path, overwrite: true);
    }

    public bool GetRuleBool(string ruleset, string optionId, bool fallback)
    {
        if (RuleOptions.TryGetValue(ruleset, out var bucket) &&
            bucket.TryGetValue(optionId, out var node) &&
            node is JsonValue value &&
            value.TryGetValue<bool>(out var flag))
        {
            return flag;
        }
        return fallback;
    }

    public void SetRuleOption(string ruleset, string optionId, JsonNode? value)
    {
        var rulesetKey = ruleset.Trim();
        var optionKey = optionId.Trim();
        if (rulesetKey.Length == 0 || rulesetKey.Length > 32)
        {
            throw new ArgumentException("规则集 id 无效");
        }
        if (optionKey.Length == 0 || optionKey.Length > 128)
        {
            throw new ArgumentException("规则选项 id 无效");
        }
        if (value is not JsonValue jsonValue)
        {
            throw new ArgumentException("规则选项值必须为布尔、数字或短字符串");
        }
        var valid = false;
        if (jsonValue.TryGetValue<bool>(out _))
        {
            valid = true;
        }
        else if (jsonValue.TryGetValue<double>(out var number))
        {
            valid = double.IsFinite(number);
        }
        else if (jsonValue.TryGetValue<string>(out var text))
        {
            valid = text.Length <= 256;
        }
        if (!valid)
        {
            throw new ArgumentException("规则选项值必须为布尔、数字或短字符串");
        }
        if (!RuleOptions.TryGetValue(rulesetKey, out var bucket))
        {
            bucket = new SortedDictionary<string, JsonNode?>(StringComparer.Ordinal);
            RuleOptions[rulesetKey] = bucket;
        }
        bucket[optionKey] = jsonValue.DeepClone();
        Save();
    }

    public void MarkCampaignCompleted(string campaignId)
    {
        var id = campaignId.Trim();
        if (id.Length == 0 || id.Length > 256)
        {
            throw new ArgumentException("战役 id 无效");
        }
        CompletedCampaigns[id] = new CompletedCampaign
        {
            CompletedAt = $"unix:{DateTimeOffset.UtcNow.ToUnixTimeSeconds()}",
        };
        Save();
    }

    public void ResetCampaignCompletion(string campaignId)
    {
        var id = campaignId.Trim();
        if (id.Length == 0 || id.Length > 256)
        {
            throw new ArgumentException("战役 id 无效");
        }
        CompletedCampaigns.Remove(id);
        Save();
    }
}
