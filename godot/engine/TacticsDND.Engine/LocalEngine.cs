using System.Text.Json.Nodes;
using TacticsDND.Content;
using TacticsDND.Core;
using TacticsDND.Rulesets.Dnd2024;

namespace TacticsDND.Engine;

public sealed class LocalEngine
{
    public PackContent Content { get; }
    public JsonObject Catalog { get; }
    public GameHub Hub { get; }
    public string CampaignId { get; }
    public Dnd2024Ruleset Ruleset { get; }

    private LocalEngine(PackContent content, JsonObject catalog, GameHub hub, string campaignId, Dnd2024Ruleset ruleset)
    {
        Content = content;
        Catalog = catalog;
        Hub = hub;
        CampaignId = campaignId;
        Ruleset = ruleset;
    }

    public static LocalEngine Create(string packDir, int seed, string roomCode, string mode, string? campaignId = null, bool autoBattle = false, bool playerControlsEnemies = false, bool aiEnabled = true, bool aiInspectMode = false)
    {
        var content = PackLoader.LoadPack(packDir);
        var catalog = CatalogBuilder.BuildCatalog(content);
        return Create(content, catalog, seed, roomCode, mode, campaignId, autoBattle, playerControlsEnemies, aiEnabled, aiInspectMode);
    }

    /// <summary>
    /// 使用已预加载的资源包内容创建引擎；不读磁盘、不重建目录，可从后台线程调用。
    /// </summary>
    public static LocalEngine Create(PackContent content, JsonObject? catalog, int seed, string roomCode, string mode, string? campaignId = null, bool autoBattle = false, bool playerControlsEnemies = false, bool aiEnabled = true, bool aiInspectMode = false)
    {
        var resolvedCampaignId = campaignId ?? Constants.DefaultCampaignId;
        var effectiveCatalog = catalog ?? CatalogBuilder.BuildCatalog(content);
        var campaign = J.ArrAt(effectiveCatalog, "campaigns").OfType<JsonObject>()
            .FirstOrDefault(entry => J.Str(entry, "id") == resolvedCampaignId)
            ?? throw new InvalidOperationException($"UNKNOWN_CAMPAIGN: {resolvedCampaignId}");
        var ruleset = new Dnd2024Ruleset(content);
        var engine = new BattleEngine(ruleset, new EffectRuntimeContext { Effects = content.Effects });
        var conditionViews = content.Conditions.Ids().Select(id => CatalogBuilder.ConditionView(content.Conditions.Get(id)!)).ToList();
        var areaViews = content.AreaEffects.Ids().Select(id => CatalogBuilder.AreaEffectView(content.AreaEffects.Get(id)!)).ToList();
        var hub = new GameHub(new HubOptions
        {
            Seed = seed,
            Ruleset = Constants.Ruleset,
            RoomCode = roomCode,
            Mode = mode,
            Campaign = (JsonObject)campaign.DeepClone(),
            Engine = engine,
            CreateEncounter = (seedArg, rulesetArg) => CampaignEncounters.CreateStart(seedArg, rulesetArg, content, resolvedCampaignId),
            MapView = state =>
            {
                var mapState = J.GetObj(state, "map");
                var map = mapState is null ? null : content.Maps.Get(J.Str(mapState, "id"));
                return map is null ? null : MapContract.BuildMapView(map);
            },
            Animations = content.Animations,
            ConditionViews = conditionViews,
            AreaEffectViews = areaViews,
            AutoBattle = autoBattle,
            PlayerControlsEnemies = playerControlsEnemies,
            AiEnabled = aiEnabled,
            AiInspectMode = aiInspectMode,
        });
        return new LocalEngine(content, effectiveCatalog, hub, resolvedCampaignId, ruleset);
    }
}
