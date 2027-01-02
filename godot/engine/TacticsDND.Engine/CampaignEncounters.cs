using System.Text.Json.Nodes;
using TacticsDND.Core;
using TacticsDND.Rulesets.Dnd2024;

namespace TacticsDND.Engine;

public sealed class StartedEncounter
{
    public JsonObject State { get; init; } = new();
    public List<JsonObject> Events { get; init; } = new();
    public string CampaignId { get; init; } = "";
}

public static class CampaignEncounters
{
    public static JsonObject EmptyFogMemory()
    {
        return new JsonObject
        {
            ["visibleCells"] = new JsonArray(),
            ["visibleUnitIds"] = new JsonArray(),
            ["visibleObjectIds"] = new JsonArray(),
            ["explored"] = new JsonArray(),
            ["lastSeenUnits"] = new JsonArray(),
            ["lastSeenObjects"] = new JsonArray(),
            ["revealedInitiative"] = new JsonArray(),
        };
    }

    public static StartedEncounter CreateStart(int seed, string ruleset, PackContent content, string campaignId)
    {
        if (ruleset != "2024") throw new InvalidOperationException($"RULESET_NOT_IMPLEMENTED:{ruleset}");
        var campaign = content.Campaigns.Get(campaignId) ?? throw new InvalidOperationException($"CAMPAIGN_NOT_FOUND:{campaignId}");
        var campaignRuleset = J.StrOrNull(campaign, "ruleset");
        if (campaignRuleset is not null && campaignRuleset != ruleset) throw new InvalidOperationException($"CAMPAIGN_RULESET_MISMATCH:{campaignId}");
        var mapRef = J.GetObj(campaign, "map") ?? new JsonObject();
        var mapId = J.Str(mapRef, "mapId");
        var map = content.Maps.Get(mapId) ?? throw new InvalidOperationException($"MAP_NOT_FOUND:{mapId}");
        var layerZ = J.Int(mapRef, "layerZ", 1);
        var layer = MapContract.LayerOf(map, layerZ) ?? throw new InvalidOperationException($"MAP_LAYER_NOT_FOUND:{mapId}@{layerZ}");

        var units = new JsonArray();
        var index = 0;
        foreach (var actor in J.ArrAt(campaign, "players").OfType<JsonObject>())
        {
            var characterId = J.Str(actor, "characterId");
            var character = content.Characters.Get(characterId) ?? throw new InvalidOperationException($"CHARACTER_NOT_FOUND:{characterId}");
            var spawn = CampaignSpawn.Resolve(actor["spawn"], map, layer);
            if (!spawn.Ok) throw new InvalidOperationException($"INVALID_SPAWN:{J.Str(actor, "id")}:{spawn.Reason}");
            var control = new JsonObject { ["seatId"] = $"seat-{index + 1}", ["controller"] = "player" };
            var placement = new JsonObject
            {
                ["id"] = J.Str(actor, "id"),
                ["faction"] = J.StrOrNull(actor, "faction") ?? "party",
                ["control"] = control,
                ["position"] = new JsonObject { ["x"] = spawn.X, ["y"] = spawn.Y, ["z"] = spawn.Z },
            };
            var characterUnit = Actors.InstantiateCharacter(character, placement, content);
            var characterBackpack = Inventory.InitializeBackpack(J.GetObj(character, "backpack"), content.Items);
            if (characterBackpack is not null) characterUnit["backpack"] = characterBackpack;
            units.Add(characterUnit);
            index += 1;
        }
        foreach (var actor in J.ArrAt(campaign, "enemies").OfType<JsonObject>())
        {
            var unitId = J.Str(actor, "unitId");
            var unitDef = content.Units.Get(unitId) ?? throw new InvalidOperationException($"UNIT_NOT_FOUND:{unitId}");
            var spawn = CampaignSpawn.Resolve(actor["spawn"], map, layer);
            if (!spawn.Ok) throw new InvalidOperationException($"INVALID_SPAWN:{J.Str(actor, "id")}:{spawn.Reason}");
            var control = new JsonObject { ["seatId"] = null, ["controller"] = "ai" };
            var placement = new JsonObject
            {
                ["id"] = J.Str(actor, "id"),
                ["faction"] = J.StrOrNull(actor, "faction") ?? "enemy",
                ["control"] = control,
                ["position"] = new JsonObject { ["x"] = spawn.X, ["y"] = spawn.Y, ["z"] = spawn.Z },
            };
            var unitInstance = Actors.InstantiateUnit(unitDef, placement, content);
            var unitBackpack = Inventory.InitializeBackpack(J.GetObj(unitDef, "backpack"), content.Items);
            if (unitBackpack is not null) unitInstance["backpack"] = unitBackpack;
            units.Add(unitInstance);
        }

        var objects = new JsonArray();
        var objectStates = new List<JsonObject>();
        foreach (var rawLayer in J.ArrAt(map.Definition, "layers").OfType<JsonObject>())
        {
            foreach (var placement in J.ArrAt(rawLayer, "objects").OfType<JsonObject>())
            {
                var compiledLayer = MapContract.LayerOf(map, J.Int(rawLayer, "z"));
                if (compiledLayer is null) continue;
                var compiledPlacement = MapContract.PlacementOf(compiledLayer, J.Str(placement, "id"));
                if (compiledPlacement is null) continue;
                var objectState = MapContract.InstantiateObject(compiledPlacement);
                var objectDefinition = content.Objects.Get(compiledPlacement.ObjectId);
                var objectBackpack = objectDefinition is null ? null : Inventory.InitializeBackpack(J.GetObj(objectDefinition, "backpack"), content.Items);
                if (objectBackpack is not null) objectState["backpack"] = objectBackpack;
                objectStates.Add(objectState);
            }
        }
        objectStates.Sort((a, b) => string.CompareOrdinal(J.Str(a, "id"), J.Str(b, "id")));
        foreach (var obj in objectStates) objects.Add(obj);

        var state = new JsonObject
        {
            ["schemaVersion"] = Constants.StateSchemaVersion,
            ["ruleset"] = ruleset,
            ["seed"] = seed,
            ["rng"] = new JsonObject { ["seed"] = seed, ["counter"] = 0 },
            ["effectSeq"] = 0,
            ["conditionSeq"] = 0,
            ["areaSeq"] = 0,
            ["phase"] = "initiative",
            ["outcome"] = null,
            ["round"] = 1,
            ["order"] = new JsonArray(),
            ["activeIndex"] = 0,
            ["promptSeq"] = 0,
            ["probeSeq"] = 0,
            ["probes"] = new JsonArray(),
            ["map"] = new JsonObject
            {
                ["id"] = map.Id,
                ["version"] = map.Version,
                ["objects"] = objects,
                ["areas"] = new JsonArray(),
            },
            ["units"] = units,
            ["pending"] = new JsonArray(),
            ["fog"] = EmptyFogMemory(),
        };

        foreach (var unit in units.OfType<JsonObject>().ToList())
        {
            if (!Derive.IsCreature(unit)) continue;
            foreach (var equipped in J.ArrAt(unit, "equipment").OfType<JsonObject>())
            {
                var item = content.Items.Get(J.Str(equipped, "itemId"));
                if (item is null) continue;
                foreach (var entry in J.ArrAt(item, "effects").OfType<JsonObject>())
                {
                    var effectId = J.StrOrNull(entry, "effectId");
                    if (effectId is null) continue;
                    var attached = EffectAttach.AttachEffect(state, content.Effects, effectId, J.Str(unit, "id"), J.Str(item, "id"));
                    if (!attached.Ok) throw new InvalidOperationException($"ITEM_EFFECT_ATTACH_FAILED:{J.Str(unit, "id")}:{attached.Reason}");
                    state = attached.State!;
                }
            }
        }

        var rulesetInstance = new Dnd2024Ruleset(content);
        var engine = new BattleEngine(rulesetInstance, new EffectRuntimeContext { Effects = content.Effects });
        var started = engine.Start(state);
        return new StartedEncounter { State = started.State, Events = started.Events, CampaignId = campaignId };
    }
}
