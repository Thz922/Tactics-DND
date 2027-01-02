using System;
using System.Collections.Generic;
using System.Text.Json;

namespace TacticsDnd.Content;

/// <summary>解析引擎 `--catalog` 输出的 JSON（schemaVersion 4），只做结构与必需字段校验。</summary>
public static class CatalogService
{
    public static EngineCatalog Parse(string json)
    {
        JsonDocument document;
        try
        {
            document = JsonDocument.Parse(json);
        }
        catch (JsonException error)
        {
            throw new FormatException($"战役目录 JSON 解析失败：{error.Message}");
        }

        using (document)
        {
            var root = document.RootElement;
            if (root.ValueKind != JsonValueKind.Object)
            {
                throw new FormatException("战役目录格式无效：根节点必须是对象");
            }
            var schemaVersion = RequireInt(root, "schemaVersion");
            if (schemaVersion != 4)
            {
                throw new FormatException($"战役目录格式无效：schemaVersion={schemaVersion}（需要 4）");
            }

            var catalog = new EngineCatalog
            {
                SchemaVersion = schemaVersion,
                DefaultCampaignId = RequireString(root, "defaultCampaignId"),
            };

            if (!root.TryGetProperty("rulesets", out var rulesets) || rulesets.ValueKind != JsonValueKind.Array)
            {
                throw new FormatException("战役目录格式无效：缺少 rulesets");
            }
            foreach (var item in rulesets.EnumerateArray())
            {
                catalog.Rulesets.Add(new CatalogRuleset
                {
                    Id = RequireString(item, "id"),
                    Label = RequireString(item, "label"),
                    RulesVersion = RequireInt(item, "rulesVersion"),
                    ScenarioVersion = RequireInt(item, "scenarioVersion"),
                });
            }

            if (!root.TryGetProperty("campaigns", out var campaigns) || campaigns.ValueKind != JsonValueKind.Array)
            {
                throw new FormatException("战役目录格式无效：缺少 campaigns");
            }
            foreach (var item in campaigns.EnumerateArray())
            {
                catalog.Campaigns.Add(ParseCampaign(item));
            }
            return catalog;
        }
    }

    private static CampaignSummary ParseCampaign(JsonElement element)
    {
        if (element.ValueKind != JsonValueKind.Object)
        {
            throw new FormatException("战役目录格式无效：campaign 必须是对象");
        }

        var mapElement = RequireObject(element, "map");
        var objectiveElement = RequireObject(element, "victoryObjective");
        var resourcesElement = RequireObject(element, "resources");

        var campaign = new CampaignSummary
        {
            Id = RequireString(element, "id"),
            Name = RequireString(element, "name"),
            Description = RequireString(element, "description"),
            Author = RequireString(element, "author"),
            Ruleset = RequireString(element, "ruleset"),
            Map = new CatalogMap
            {
                Id = RequireString(mapElement, "id"),
                Name = RequireString(mapElement, "name"),
                Width = RequireInt(mapElement, "width"),
                Height = RequireInt(mapElement, "height"),
                TileFt = RequireInt(mapElement, "tileFt"),
            },
            PlayerCount = RequireInt(element, "playerCount"),
            EnemyCount = RequireInt(element, "enemyCount"),
            HideEnemyCount = RequireBool(element, "hideEnemyCount"),
            VictoryObjective = new VictoryObjective
            {
                Kind = RequireString(objectiveElement, "kind"),
                Text = OptionalString(objectiveElement, "text"),
            },
            Resources = new CampaignResources
            {
                AllLoaded = RequireBool(resourcesElement, "allLoaded"),
            },
        };

        if (element.TryGetProperty("tags", out var tags) && tags.ValueKind == JsonValueKind.Array)
        {
            foreach (var tag in tags.EnumerateArray())
            {
                if (tag.ValueKind == JsonValueKind.String)
                {
                    campaign.Tags.Add(tag.GetString() ?? "");
                }
            }
        }

        if (!resourcesElement.TryGetProperty("packs", out var packs) || packs.ValueKind != JsonValueKind.Array)
        {
            throw new FormatException($"战役目录格式无效：{campaign.Id} 缺少 resources.packs");
        }
        foreach (var pack in packs.EnumerateArray())
        {
            campaign.Resources.Packs.Add(new CatalogResourcePack
            {
                Id = RequireString(pack, "id"),
                Name = OptionalString(pack, "name"),
                Version = RequireString(pack, "version"),
                RequiredVersion = OptionalString(pack, "requiredVersion"),
                Status = RequireString(pack, "status"),
                Source = RequireString(pack, "source"),
            });
        }
        return campaign;
    }

    private static JsonElement RequireObject(JsonElement parent, string name)
    {
        if (!parent.TryGetProperty(name, out var value) || value.ValueKind != JsonValueKind.Object)
        {
            throw new FormatException($"战役目录格式无效：缺少对象字段 {name}");
        }
        return value;
    }

    private static string RequireString(JsonElement parent, string name)
    {
        if (!parent.TryGetProperty(name, out var value) || value.ValueKind != JsonValueKind.String)
        {
            throw new FormatException($"战役目录格式无效：缺少字符串字段 {name}");
        }
        return value.GetString() ?? "";
    }

    private static string? OptionalString(JsonElement parent, string name)
    {
        if (parent.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String)
        {
            return value.GetString();
        }
        return null;
    }

    private static int RequireInt(JsonElement parent, string name)
    {
        if (!parent.TryGetProperty(name, out var value) || value.ValueKind != JsonValueKind.Number || !value.TryGetInt32(out var number))
        {
            throw new FormatException($"战役目录格式无效：缺少整数字段 {name}");
        }
        return number;
    }

    private static bool RequireBool(JsonElement parent, string name)
    {
        if (!parent.TryGetProperty(name, out var value) || value.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
        {
            throw new FormatException($"战役目录格式无效：缺少布尔字段 {name}");
        }
        return value.GetBoolean();
    }
}
