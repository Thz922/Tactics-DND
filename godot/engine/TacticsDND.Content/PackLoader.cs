using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Content;

public static class PackLoader
{
    public static List<(string File, JsonObject Json)> ReadJsonDirectory(string directory)
    {
        var output = new List<(string, JsonObject)>();
        if (!Directory.Exists(directory)) return output;
        var files = Directory.GetFiles(directory)
            .Where(path => path.EndsWith(".json", StringComparison.OrdinalIgnoreCase))
            .OrderBy(path => Path.GetFileName(path), StringComparer.Ordinal)
            .ToList();
        foreach (var file in files)
        {
            var text = File.ReadAllText(file);
            var node = JsJson.Parse(text) as JsonObject
                ?? throw new InvalidOperationException($"{Path.GetFileName(file)}: expected JSON object");
            output.Add((Path.GetFileName(file), node));
        }
        return output;
    }

    private static DefinitionRegistry LoadRegistry(string directory, Action<JsonObject>? normalize = null)
    {
        var registry = new DefinitionRegistry();
        foreach (var (file, json) in ReadJsonDirectory(directory))
        {
            normalize?.Invoke(json);
            var id = J.Str(json, "id");
            if (string.IsNullOrEmpty(id)) throw new InvalidOperationException($"{file}: missing id");
            if (registry.Contains(id)) throw new InvalidOperationException($"{file}: duplicate id {id}");
            registry.Put(id, json);
        }
        return registry;
    }

    private static void EnsureArray(JsonObject obj, string key)
    {
        if (!obj.ContainsKey(key) || obj[key] is null) obj[key] = new JsonArray();
    }

    private static JsonObject EnsureObject(JsonObject obj, string key)
    {
        if (obj[key] is JsonObject existing) return existing;
        var created = new JsonObject();
        obj[key] = created;
        return created;
    }

    private static void NormalizeCondition(JsonObject definition)
    {
        if (!definition.ContainsKey("stacking") || definition["stacking"] is null)
            definition["stacking"] = new JsonObject { ["mode"] = "replace" };
        else if (definition["stacking"] is JsonObject stacking && !stacking.ContainsKey("mode"))
            stacking["mode"] = "replace";
        if (!definition.ContainsKey("defaultLevel") || definition["defaultLevel"] is null) definition["defaultLevel"] = 1;
        if (!definition.ContainsKey("defaultDuration") || definition["defaultDuration"] is null)
            definition["defaultDuration"] = new JsonObject { ["kind"] = "permanent" };
        foreach (var level in J.ArrAt(definition, "levels").OfType<JsonObject>())
        {
            EnsureArray(level, "modifiers");
            EnsureArray(level, "rules");
        }
    }

    private static void NormalizeAreaEffect(JsonObject definition)
    {
        EnsureArray(definition, "tags");
        EnsureArray(definition, "rules");
        if (!definition.ContainsKey("defaultDuration") || definition["defaultDuration"] is null)
            definition["defaultDuration"] = new JsonObject { ["kind"] = "permanent" };
    }

    private static void NormalizeCampaign(JsonObject definition)
    {
        var map = EnsureObject(definition, "map");
        if (!map.ContainsKey("layerZ") || map["layerZ"] is null) map["layerZ"] = 1;
        var requirements = EnsureObject(definition, "requirements");
        if (!requirements.ContainsKey("packs") || requirements["packs"] is null) requirements["packs"] = new JsonArray();
        if (!requirements.ContainsKey("downloads") || requirements["downloads"] is null) requirements["downloads"] = new JsonArray();
        foreach (var download in J.ArrAt(requirements, "downloads").OfType<JsonObject>())
        {
            if (!download.ContainsKey("required") || download["required"] is null) download["required"] = true;
        }
    }

    private static void NormalizeAnimation(JsonObject definition)
    {
        if (!definition.ContainsKey("resultAt") || definition["resultAt"] is null) definition["resultAt"] = 0.65;
        if (definition["layers"] is not JsonArray layers) return;
        foreach (var layerNode in layers)
        {
            if (layerNode is not JsonObject layer) continue;
            var type = J.Str(layer, "type");
            if (type == "projectile")
            {
                if (!layer.ContainsKey("curvePx") || layer["curvePx"] is null) layer["curvePx"] = 0;
                if (!layer.ContainsKey("easing") || layer["easing"] is null) layer["easing"] = "easeIn";
            }
            else if (type == "burst")
            {
                if (!layer.ContainsKey("shape") || layer["shape"] is null) layer["shape"] = "triangle";
                if (!layer.ContainsKey("spreadDeg") || layer["spreadDeg"] is null) layer["spreadDeg"] = 360;
            }
        }
    }

    public static PackContent LoadPack(string packDirectory)
    {
        var packJsonPath = Path.Combine(packDirectory, "pack.json");
        if (!File.Exists(packJsonPath))
        {
            throw new FileNotFoundException($"PACK_NOT_FOUND: {packDirectory}");
        }
        var identity = JsJson.Parse(File.ReadAllText(packJsonPath)) as JsonObject ?? new JsonObject();
        var authors = J.ArrAt(identity, "authors").Select(node => J.NodeStrOrNull(node)).Where(text => text is not null).Select(text => text!).ToList();
        var pack = new PackMetadata
        {
            Id = J.StrOrNull(identity, "id") ?? "unknown",
            Version = J.StrOrNull(identity, "version") ?? "0.0.0",
            Name = J.StrOrNull(identity, "name") ?? J.StrOrNull(identity, "id") ?? "Unknown Pack",
            Authors = authors.Count > 0 ? authors : new List<string> { "Unknown" },
        };

        var objects = LoadRegistry(Path.Combine(packDirectory, "objects"));
        var maps = new MapRegistry();
        var mapsDirectory = Path.Combine(packDirectory, "maps");
        foreach (var (_, json) in ReadJsonDirectory(mapsDirectory))
        {
            maps.Add(MapLoader.Compile(json, objects, mapsDirectory));
        }
        var campaigns = LoadRegistry(Path.Combine(packDirectory, "campaigns"), NormalizeCampaign);
        var animations = new List<JsonObject>();
        foreach (var (_, json) in ReadJsonDirectory(Path.Combine(packDirectory, "assets", "animations")))
        {
            NormalizeAnimation(json);
            animations.Add(json);
        }
        animations = animations.OrderBy(entry => J.Str(entry, "id"), StringComparer.Ordinal).ToList();

        return new PackContent
        {
            Pack = pack,
            Effects = LoadRegistry(Path.Combine(packDirectory, "effects")),
            Conditions = LoadRegistry(Path.Combine(packDirectory, "conditions"), NormalizeCondition),
            AreaEffects = LoadRegistry(Path.Combine(packDirectory, "area_effects"), NormalizeAreaEffect),
            Items = LoadRegistry(Path.Combine(packDirectory, "items")),
            Units = LoadRegistry(Path.Combine(packDirectory, "units")),
            Characters = LoadRegistry(Path.Combine(packDirectory, "characters")),
            Spells = LoadRegistry(Path.Combine(packDirectory, "spells")),
            Objects = objects,
            Maps = maps,
            Campaigns = campaigns,
            Animations = animations,
        };
    }
}

public static class CatalogBuilder
{
    public static JsonObject ConditionView(JsonObject definition)
    {
        var levels = J.ArrAt(definition, "levels");
        var levelNames = new JsonArray();
        foreach (var level in levels) levelNames.Add(level is JsonObject obj ? J.StrOrNull(obj, "name") : null);
        var presentation = J.GetObj(definition, "presentation");
        return new JsonObject
        {
            ["id"] = J.Str(definition, "id"),
            ["name"] = J.Str(definition, "name"),
            ["description"] = J.StrOrNull(definition, "description"),
            ["color"] = presentation is null ? null : J.StrOrNull(presentation, "color"),
            ["icon"] = presentation is null ? null : J.StrOrNull(presentation, "icon"),
            ["maxLevel"] = levels.Count,
            ["levelNames"] = levelNames,
        };
    }

    public static JsonObject AreaEffectView(JsonObject definition)
    {
        return new JsonObject
        {
            ["id"] = J.Str(definition, "id"),
            ["name"] = J.Str(definition, "name"),
            ["description"] = J.StrOrNull(definition, "description"),
            ["tags"] = new JsonArray(J.ArrAt(definition, "tags").Select(tag => (JsonNode?)JsonValue.Create(J.NodeStr(tag))).ToArray()),
            ["vision"] = J.GetObj(definition, "vision")?.DeepClone(),
            ["presentation"] = J.GetObj(definition, "presentation")?.DeepClone(),
        };
    }

    private static string AuthorOf(JsonObject campaign, PackContent content)
    {
        var explicitAuthor = J.StrOrNull(campaign, "author")?.Trim();
        if (!string.IsNullOrEmpty(explicitAuthor)) return explicitAuthor!;
        var presentation = J.GetObj(campaign, "presentation");
        var legacy = presentation is null ? null : J.StrOrNull(presentation, "author")?.Trim();
        if (!string.IsNullOrEmpty(legacy)) return legacy!;
        return string.Join(", ", content.Pack.Authors);
    }

    private static JsonObject VictoryObjectiveOf(JsonObject? presentation)
    {
        if (presentation is not null && presentation["objective"] is JsonObject raw)
        {
            var kind = J.StrOrNull(raw, "kind")?.Trim();
            var text = J.StrOrNull(raw, "text")?.Trim();
            return new JsonObject
            {
                ["kind"] = string.IsNullOrEmpty(kind) ? "defeat_all" : kind,
                ["text"] = string.IsNullOrEmpty(text) ? null : text,
            };
        }
        return new JsonObject { ["kind"] = "defeat_all", ["text"] = null };
    }

    private static JsonObject ResourcesOf(JsonArray requirements, PackContent content)
    {
        var packs = new JsonArray
        {
            new JsonObject
            {
                ["id"] = content.Pack.Id,
                ["name"] = content.Pack.Name,
                ["version"] = content.Pack.Version,
                ["status"] = "loaded",
                ["source"] = "builtin",
            },
        };
        foreach (var requirement in requirements.OfType<JsonObject>())
        {
            var id = J.Str(requirement, "id");
            if (id == content.Pack.Id) continue;
            var version = J.Str(requirement, "version");
            packs.Add(new JsonObject
            {
                ["id"] = id,
                ["version"] = version,
                ["requiredVersion"] = version,
                ["status"] = "loaded",
                ["source"] = "required",
            });
        }
        return new JsonObject { ["allLoaded"] = true, ["packs"] = packs };
    }

    public static JsonObject BuildCatalog(PackContent content)
    {
        var campaigns = new JsonArray();
        foreach (var id in content.Campaigns.Ids())
        {
            var campaign = content.Campaigns.Get(id);
            if (campaign is null) continue;
            var mapRef = J.GetObj(campaign, "map");
            if (mapRef is null) continue;
            var map = content.Maps.Get(J.Str(mapRef, "mapId"));
            if (map is null) continue;
            var presentation = J.GetObj(campaign, "presentation");
            var requirements = J.GetObj(campaign, "requirements");
            var tags = new JsonArray(J.ArrAt(campaign, "tags").Select(tag => (JsonNode?)JsonValue.Create(J.NodeStr(tag))).ToArray());
            campaigns.Add(new JsonObject
            {
                ["id"] = J.Str(campaign, "id"),
                ["name"] = J.Str(campaign, "name"),
                ["description"] = J.StrOrNull(campaign, "description") ?? "",
                ["author"] = AuthorOf(campaign, content),
                ["ruleset"] = J.StrOrNull(campaign, "ruleset") ?? Constants.Ruleset,
                ["tags"] = tags,
                ["map"] = new JsonObject
                {
                    ["id"] = map.Id,
                    ["name"] = J.Str(map.Definition, "name"),
                    ["width"] = map.Width,
                    ["height"] = map.Height,
                    ["tileFt"] = map.TileFt,
                },
                ["playerCount"] = J.ArrAt(campaign, "players").Count,
                ["enemyCount"] = J.ArrAt(campaign, "enemies").Count,
                ["hideEnemyCount"] = presentation is not null && J.Bool(presentation, "hideEnemyCount"),
                ["victoryObjective"] = VictoryObjectiveOf(presentation),
                ["resources"] = ResourcesOf(requirements is null ? new JsonArray() : J.ArrAt(requirements, "packs"), content),
            });
        }
        return new JsonObject
        {
            ["schemaVersion"] = Constants.CatalogSchemaVersion,
            ["defaultCampaignId"] = Constants.DefaultCampaignId,
            ["rulesets"] = new JsonArray
            {
                new JsonObject
                {
                    ["id"] = Constants.Ruleset,
                    ["label"] = "2024 规则（SRD 5.2.1 子集）",
                    ["rulesVersion"] = Constants.RulesVersion,
                    ["scenarioVersion"] = Constants.ScenarioVersion,
                },
            },
            ["campaigns"] = campaigns,
        };
    }
}
