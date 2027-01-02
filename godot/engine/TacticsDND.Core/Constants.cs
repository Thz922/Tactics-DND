using System.Text.Json.Nodes;

namespace TacticsDND.Core;

public static class Constants
{
    public const int ProtocolVersion = 26;
    public const string Ruleset = "2024";
    public const int RulesVersion = 0;
    public const string ScenarioId = "demo.duel";
    public const int ScenarioVersion = 4;
    public const string DefaultCampaignId = "dnd_5e.campaign.goblin_warren";
    public const string ClientVersion = "0.0.1";
    public const int ReplayFormatVersion = 5;
    public const int StateSchemaVersion = 13;
    public const int ContentSchemaVersion = 10;
    public const int AstVersion = 5;
    public const int CatalogSchemaVersion = 4;
    public const int RoomDiscoveryPort = 47891;
    public const int RoomDiscoveryVersion = 1;
}

public static class ContentHash
{
    public static string Compute(string ruleset = Constants.Ruleset)
    {
        return JsJson.HashState(new JsonObject
        {
            ["ruleset"] = ruleset,
            ["rulesVersion"] = Constants.RulesVersion,
            ["scenarioId"] = Constants.ScenarioId,
            ["scenarioVersion"] = Constants.ScenarioVersion,
        });
    }
}
