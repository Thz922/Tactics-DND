using System.Collections.Generic;

namespace TacticsDnd.Content;

public sealed class CatalogRuleset
{
    public string Id { get; set; } = "";
    public string Label { get; set; } = "";
    public int RulesVersion { get; set; }
    public int ScenarioVersion { get; set; }
}

public sealed class CatalogMap
{
    public string Id { get; set; } = "";
    public string Name { get; set; } = "";
    public int Width { get; set; }
    public int Height { get; set; }
    public int TileFt { get; set; }
}

public sealed class CatalogResourcePack
{
    public string Id { get; set; } = "";
    public string? Name { get; set; }
    public string Version { get; set; } = "";
    public string? RequiredVersion { get; set; }
    public string Status { get; set; } = "";
    public string Source { get; set; } = "";
}

public sealed class CampaignResources
{
    public bool AllLoaded { get; set; }
    public List<CatalogResourcePack> Packs { get; set; } = new();
}

public sealed class VictoryObjective
{
    public string Kind { get; set; } = "";
    public string? Text { get; set; }
}

public sealed class CampaignSummary
{
    public string Id { get; set; } = "";
    public string Name { get; set; } = "";
    public string Description { get; set; } = "";
    public string Author { get; set; } = "";
    public string Ruleset { get; set; } = "";
    public List<string> Tags { get; set; } = new();
    public CatalogMap Map { get; set; } = new();
    public int PlayerCount { get; set; }
    public int EnemyCount { get; set; }
    public bool HideEnemyCount { get; set; }
    public VictoryObjective VictoryObjective { get; set; } = new();
    public CampaignResources Resources { get; set; } = new();
}

public sealed class EngineCatalog
{
    public int SchemaVersion { get; set; }
    public string DefaultCampaignId { get; set; } = "";
    public List<CatalogRuleset> Rulesets { get; set; } = new();
    public List<CampaignSummary> Campaigns { get; set; } = new();

    public CampaignSummary? FindCampaign(string? id)
    {
        if (string.IsNullOrEmpty(id))
        {
            return null;
        }
        foreach (var campaign in Campaigns)
        {
            if (campaign.Id == id)
            {
                return campaign;
            }
        }
        return null;
    }
}
