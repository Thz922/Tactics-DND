using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using TacticsDND.Core;

namespace TacticsDND.Content;

public sealed class PackValidationIssue
{
    public string Code { get; init; } = "";
    public string Message { get; init; } = "";
    public string? File { get; init; }
    public string? Path { get; init; }

    public JsonObject ToJson()
    {
        var obj = new JsonObject
        {
            ["code"] = Code,
            ["message"] = Message,
        };
        if (!string.IsNullOrEmpty(File)) obj["file"] = File;
        if (!string.IsNullOrEmpty(Path)) obj["path"] = Path;
        return obj;
    }
}

public sealed class PackValidationResult
{
    public bool Ok { get; init; }
    public string? Pack { get; init; }
    public string? Version { get; init; }
    public IReadOnlyList<(string Kind, int Count)> Counts { get; init; } = Array.Empty<(string, int)>();
    public int TotalEntities { get; init; }
    public int Animations { get; init; }
    public int AssetRefs { get; init; }
    public IReadOnlyList<PackValidationIssue> Errors { get; init; } = Array.Empty<PackValidationIssue>();
    public IReadOnlyList<PackValidationIssue> Warnings { get; init; } = Array.Empty<PackValidationIssue>();

    public JsonObject ToJson()
    {
        var counts = new JsonObject();
        foreach (var (kind, count) in Counts) counts[kind] = count;
        var errors = new JsonArray();
        foreach (var issue in Errors) errors.Add(issue.ToJson());
        var warnings = new JsonArray();
        foreach (var issue in Warnings) warnings.Add(issue.ToJson());
        return new JsonObject
        {
            ["ok"] = Ok,
            ["pack"] = Pack,
            ["version"] = Version,
            ["counts"] = counts,
            ["totalEntities"] = TotalEntities,
            ["animations"] = Animations,
            ["assetRefs"] = AssetRefs,
            ["errors"] = errors,
            ["warnings"] = warnings,
        };
    }

    public string ToPrettyJson()
        => ToJson().ToJsonString(new JsonSerializerOptions
        {
            WriteIndented = true,
            Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        });
}

/// <summary>
/// Resource-pack sanity validator, ported from the former Node validate-pack script.
/// Checks manifest/envelopes/IDs/references, map planes/placements/spawns/portals/.tiles,
/// spell/effect/condition/area rules, animations and presentation asset keys.
/// </summary>
public static class PackValidator
{
    public static PackValidationResult Validate(string packRoot) => new Run(packRoot).Execute();

    private sealed class EntityEntry
    {
        public required JsonObject Entity { get; init; }
        public required string FilePath { get; init; }
        public required string FullPath { get; init; }
        public required string Kind { get; init; }
    }

    private sealed class Run
    {
        private static readonly (string Dir, string Kind)[] Kinds =
        {
            ("units", "unit"),
            ("characters", "character"),
            ("items", "item"),
            ("objects", "object"),
            ("spells", "spell"),
            ("conditions", "condition"),
            ("area_effects", "area_effect"),
            ("maps", "map"),
            ("effects", "effect"),
            ("triggers", "trigger"),
            ("campaigns", "campaign"),
        };

        private static readonly HashSet<string> ManifestFields = new(StringComparer.Ordinal)
        {
            "packFormat", "schemaVersion", "astVersion", "id", "version", "name", "ruleset",
            "priority", "dependencies", "overrides", "license", "authors", "description",
        };

        private static readonly Dictionary<string, string> AssetDirs = new(StringComparer.Ordinal)
        {
            ["token"] = "tokens",
            ["tile"] = "tiles",
            ["wall"] = "walls",
            ["bg"] = "backgrounds",
            ["item"] = "items",
            ["object"] = "objects",
            ["map"] = "maps",
            ["ui"] = "ui",
            ["animation"] = "animations",
            ["area"] = "areas",
            ["condition"] = "conditions",
        };

        private static readonly string[] AssetExts = { ".svg", ".png", ".webp" };
        private static readonly string[] AnimationAssetExts = { ".json" };
        private static readonly HashSet<string> SpellRoots = new(StringComparer.Ordinal)
        {
            "self", "source", "target", "targets", "area", "args", "spell",
        };

        private readonly string _packRoot;
        private readonly List<PackValidationIssue> _errors = new();
        private readonly List<PackValidationIssue> _warnings = new();
        private readonly Dictionary<string, int> _counts = new(StringComparer.Ordinal);
        private readonly List<EntityEntry> _entityOrder = new();
        private readonly Dictionary<string, EntityEntry> _entities = new(StringComparer.Ordinal);
        private readonly Dictionary<string, Dictionary<string, EntityEntry>> _byKind = new(StringComparer.Ordinal);
        private readonly List<(string Id, string File)> _animations = new();
        private readonly List<(string Key, string File, string Path)> _assetRefs = new();
        private JsonObject? _manifest;
        private string? _manifestId;
        private string? _manifestVersion;

        public Run(string packRoot)
        {
            _packRoot = packRoot;
            foreach (var (_, kind) in Kinds)
            {
                _counts[kind] = 0;
                _byKind[kind] = new Dictionary<string, EntityEntry>(StringComparer.Ordinal);
            }
        }

        private static string? Str(JsonNode? node)
            => node is JsonValue value && value.GetValueKind() == JsonValueKind.String && value.TryGetValue<string>(out var text)
                ? text
                : null;

        private static double? Num(JsonNode? node)
        {
            if (node is JsonValue value && value.GetValueKind() == JsonValueKind.Number &&
                value.TryGetValue<double>(out var number))
            {
                return number;
            }
            return null;
        }

        private static bool IsInt(JsonNode? node)
        {
            var number = Num(node);
            return number.HasValue && double.IsFinite(number.Value) && Math.Floor(number.Value) == number.Value;
        }

        private static int Int(JsonNode? node, int fallback = 0)
            => IsInt(node) ? (int)Num(node)!.Value : fallback;

        private static bool? Bool(JsonNode? node)
            => node is JsonValue value && value.GetValueKind() is JsonValueKind.True or JsonValueKind.False
                ? value.GetValueKind() == JsonValueKind.True
                : null;

        private static JsonNode? Prop(JsonObject? obj, string key)
            => obj is not null && obj.TryGetPropertyValue(key, out var value) ? value : null;

        private static bool Has(JsonObject? obj, string key) => obj is not null && obj.ContainsKey(key);

        private static JsonObject? Obj(JsonNode? node) => node as JsonObject;
        private static JsonArray? Arr(JsonNode? node) => node as JsonArray;

        private static bool IsNonEmptyString(JsonNode? node) => Str(node) is { Length: > 0 };

        private static string JsString(JsonObject obj, string key)
        {
            if (!obj.TryGetPropertyValue(key, out var node)) return "undefined";
            if (node is null) return "null";
            if (node is JsonValue value)
            {
                if (value.GetValueKind() == JsonValueKind.String && value.TryGetValue<string>(out var text)) return text;
                if (value.GetValueKind() == JsonValueKind.Number && value.TryGetValue<double>(out var number))
                    return JsJson.FormatNumber(number);
                if (value.GetValueKind() == JsonValueKind.True) return "true";
                if (value.GetValueKind() == JsonValueKind.False) return "false";
            }
            return node.ToJsonString();
        }

        private string Rel(string fullPath)
        {
            var root = Directory.GetCurrentDirectory();
            var relative = Path.GetRelativePath(root, Path.GetFullPath(fullPath));
            return relative.Replace('\\', '/');
        }

        private void AddError(string code, string message, string? file = null, string? path = null)
        {
            _errors.Add(new PackValidationIssue
            {
                Code = code,
                Message = message,
                File = string.IsNullOrEmpty(file) ? null : file,
                Path = string.IsNullOrEmpty(path) ? null : path,
            });
        }

        private void AddWarning(string code, string message, string? file = null, string? path = null)
        {
            _warnings.Add(new PackValidationIssue
            {
                Code = code,
                Message = message,
                File = string.IsNullOrEmpty(file) ? null : file,
                Path = string.IsNullOrEmpty(path) ? null : path,
            });
        }

        private JsonNode? ReadJson(string fullPath)
        {
            string text;
            try
            {
                text = File.ReadAllText(fullPath);
            }
            catch (Exception error)
            {
                AddError("INVALID_JSON", $"failed to parse JSON: {error.Message}", Rel(fullPath));
                return null;
            }
            try
            {
                return JsJson.Parse(text);
            }
            catch (Exception error)
            {
                AddError("INVALID_JSON", $"failed to parse JSON: {error.Message}", Rel(fullPath));
                return null;
            }
        }

        private void WalkStrings(JsonNode? value, Action<string, string> visit, string path = "")
        {
            switch (value)
            {
                case JsonValue jsonValue when jsonValue.GetValueKind() == JsonValueKind.String:
                    if (jsonValue.TryGetValue<string>(out var text)) visit(text, path);
                    break;
                case JsonArray array:
                    for (var index = 0; index < array.Count; index++)
                    {
                        WalkStrings(array[index], visit, $"{path}[{index}]");
                    }
                    break;
                case JsonObject obj:
                    foreach (var pair in obj)
                    {
                        WalkStrings(pair.Value, visit, path.Length > 0 ? $"{path}.{pair.Key}" : pair.Key);
                    }
                    break;
            }
        }

        private bool CheckId(string packId, string kind, JsonNode? idNode, string file)
        {
            var id = Str(idNode);
            var prefix = $"{packId}.{kind}.";
            if (id is null || !id.StartsWith(prefix, StringComparison.Ordinal))
            {
                AddError("INVALID_ID", $"id must start with \"{prefix}\"", file, "id");
                return false;
            }
            if (!Regex.IsMatch(id[prefix.Length..], "^[a-z][a-z0-9_]*$"))
            {
                AddError("INVALID_ID", "id suffix must be snake_case", file, "id");
                return false;
            }
            return true;
        }

        private void CheckRef(string kind, JsonNode? idNode, string file, string path)
        {
            var id = Str(idNode);
            if (string.IsNullOrEmpty(id))
            {
                AddError("MISSING_REFERENCE", $"missing {kind} reference", file, path);
                return;
            }
            if (!_byKind[kind].ContainsKey(id))
            {
                AddError("MISSING_REFERENCE", $"unknown {kind} id: {id}", file, path);
            }
        }

        private void CheckRefString(string kind, string? id, string file, string path)
        {
            if (string.IsNullOrEmpty(id))
            {
                AddError("MISSING_REFERENCE", $"missing {kind} reference", file, path);
                return;
            }
            if (!_byKind[kind].ContainsKey(id))
            {
                AddError("MISSING_REFERENCE", $"unknown {kind} id: {id}", file, path);
            }
        }

        private void CheckBackpack(JsonNode? backpackNode, string file, string path)
        {
            if (backpackNode is not JsonObject backpack) return;
            var entries = Prop(backpack, "entries");
            if (entries is not JsonArray entriesArray)
            {
                AddError("INVALID_BACKPACK", "backpack.entries must be an array", file, $"{path}.entries");
                return;
            }
            for (var index = 0; index < entriesArray.Count; index++)
            {
                if (entriesArray[index] is not JsonObject entry)
                {
                    AddError("INVALID_BACKPACK", "backpack entry must be an object", file, $"{path}.entries[{index}]");
                    continue;
                }
                CheckRef("item", Prop(entry, "itemId"), file, $"{path}.entries[{index}].itemId");
                if (Prop(entry, "container") is JsonObject container)
                {
                    CheckBackpack(container, file, $"{path}.entries[{index}].container");
                }
            }
        }

        private static bool IsCoord(JsonNode? value)
        {
            return value is JsonArray array && array.Count == 2 && IsInt(array[0]) && IsInt(array[1]);
        }

        private int[]? PaintPlane(
            JsonNode? planeNode,
            int cols,
            int rows,
            Dictionary<string, int> ids,
            string valueKey,
            string file,
            string path,
            string codePrefix)
        {
            if (planeNode is not JsonObject plane)
            {
                AddError($"{codePrefix}_INVALID", "plane must be an object", file, path);
                return null;
            }
            var data = new int[cols * rows];
            var baseId = Str(Prop(plane, "base"));
            if (baseId is null || !ids.TryGetValue(baseId, out var baseIndex))
            {
                AddError($"{codePrefix}_INVALID", $"unknown base tile: {JsString(plane, "base")}", file, $"{path}.base");
                Array.Clear(data, 0, data.Length);
            }
            else
            {
                Array.Fill(data, baseIndex);
            }
            if (Prop(plane, "overlays") is not JsonArray overlays)
            {
                AddError($"{codePrefix}_INVALID", "overlays must be an array", file, $"{path}.overlays");
                return data;
            }
            for (var index = 0; index < overlays.Count; index++)
            {
                var overlayPath = $"{path}.overlays[{index}]";
                if (overlays[index] is not JsonObject overlay)
                {
                    AddError($"{codePrefix}_INVALID", "overlay must be an object", file, overlayPath);
                    continue;
                }
                int x1, y1, x2, y2;
                if (overlay.ContainsKey("at"))
                {
                    if (!IsCoord(overlay["at"]))
                    {
                        AddError($"{codePrefix}_INVALID", "at must be [x, y]", file, $"{overlayPath}.at");
                        continue;
                    }
                    var at = (JsonArray)overlay["at"]!;
                    x1 = Int(at[0]);
                    y1 = Int(at[1]);
                    x2 = x1;
                    y2 = y1;
                }
                else if (overlay.ContainsKey("from") && overlay.ContainsKey("to"))
                {
                    if (!IsCoord(overlay["from"]) || !IsCoord(overlay["to"]))
                    {
                        AddError($"{codePrefix}_INVALID", "from/to must be [x, y]", file, overlayPath);
                        continue;
                    }
                    var from = (JsonArray)overlay["from"]!;
                    var to = (JsonArray)overlay["to"]!;
                    x1 = Int(from[0]);
                    y1 = Int(from[1]);
                    x2 = Int(to[0]);
                    y2 = Int(to[1]);
                    if (x1 > x2 || y1 > y2)
                    {
                        AddError($"{codePrefix}_INVALID", "rect from must be <= to", file, overlayPath);
                        continue;
                    }
                }
                else
                {
                    AddError($"{codePrefix}_INVALID", "overlay needs at or from/to", file, overlayPath);
                    continue;
                }
                var tileId = Str(Prop(overlay, valueKey));
                if (tileId is null || !ids.TryGetValue(tileId, out var tileIndex))
                {
                    AddError($"{codePrefix}_INVALID", $"unknown tile: {JsString(overlay, valueKey)}", file, $"{overlayPath}.{valueKey}");
                    continue;
                }
                if (x1 < 0 || y1 < 0 || x2 >= cols || y2 >= rows)
                {
                    AddError($"{codePrefix}_OUT_OF_BOUNDS", "overlay coordinates out of bounds", file, overlayPath);
                    continue;
                }
                for (var y = y1; y <= y2; y++)
                {
                    for (var x = x1; x <= x2; x++) data[y * cols + x] = tileIndex;
                }
            }
            return data;
        }

        private static string CanonicalEdge(int x, int y, string edge)
        {
            return edge switch
            {
                "N" => $"h:{x}:{y}",
                "S" => $"h:{x}:{y + 1}",
                "W" => $"v:{x}:{y}",
                _ => $"v:{x + 1}:{y}",
            };
        }

        public PackValidationResult Execute()
        {
            if (!Directory.Exists(_packRoot))
            {
                AddError("PACK_NOT_FOUND", $"pack directory not found: {_packRoot}");
                return BuildResult();
            }

            var manifestPath = Path.GetFullPath(Path.Combine(_packRoot, "pack.json"));
            _manifest = File.Exists(manifestPath)
                ? Obj(ReadJson(manifestPath))
                : null;
            if (_manifest is null)
            {
                if (!_errors.Any(error => error.Code == "PACK_NOT_FOUND"))
                {
                    AddError("INVALID_MANIFEST", "pack.json is missing or unreadable", Rel(manifestPath));
                }
            }
            else
            {
                ValidateManifest(_manifest, Rel(manifestPath));
                _manifestId = Str(Prop(_manifest, "id"));
                _manifestVersion = Str(Prop(_manifest, "version"));
            }

            LoadEntities();
            ValidateReferences();
            ValidateAnimations();
            ValidateAssets();
            return BuildResult();
        }

        private void ValidateManifest(JsonObject manifest, string file)
        {
            foreach (var key in new[] { "packFormat", "schemaVersion", "astVersion", "id", "version" })
            {
                if (!manifest.ContainsKey(key))
                    AddError("INVALID_MANIFEST", $"missing required field: {key}", file, key);
            }
            foreach (var pair in manifest)
            {
                if (!ManifestFields.Contains(pair.Key))
                    AddError("INVALID_MANIFEST", $"unknown manifest field: {pair.Key}", file, pair.Key);
            }
            if (Int(Prop(manifest, "packFormat"), -1) != 1)
                AddError("UNSUPPORTED_VERSION", "packFormat must be 1", file, "packFormat");
            if (!IsInt(Prop(manifest, "schemaVersion")))
                AddError("INVALID_MANIFEST", "schemaVersion must be an integer", file, "schemaVersion");
            if (!IsInt(Prop(manifest, "astVersion")))
                AddError("INVALID_MANIFEST", "astVersion must be an integer", file, "astVersion");
            var id = Str(Prop(manifest, "id"));
            if (id is null || !Regex.IsMatch(id, "^[a-z][a-z0-9_]*$"))
                AddError("INVALID_ID", "pack id must match [a-z][a-z0-9_]*", file, "id");
            var version = Str(Prop(manifest, "version"));
            if (string.IsNullOrEmpty(version))
                AddError("INVALID_MANIFEST", "version must be a non-empty string", file, "version");
            var ruleset = Str(Prop(manifest, "ruleset"));
            if (ruleset != "2014" && ruleset != "2024")
                AddError("INVALID_MANIFEST", "ruleset must be \"2014\" or \"2024\"", file, "ruleset");
            if (Prop(manifest, "dependencies") is not JsonArray)
                AddError("INVALID_MANIFEST", "dependencies must be an array", file, "dependencies");
            if (Prop(manifest, "overrides") is not JsonArray)
                AddError("INVALID_MANIFEST", "overrides must be an array", file, "overrides");
            var license = Obj(Prop(manifest, "license"));
            if (license is null || Str(Prop(license, "id")) is null)
                AddError("INVALID_MANIFEST", "license must be an object with an id", file, "license");
        }

        private void LoadEntities()
        {
            foreach (var (dirName, kind) in Kinds)
            {
                var directory = Path.Combine(_packRoot, dirName);
                if (!Directory.Exists(directory)) continue;
                var files = Directory.GetFiles(directory)
                    .Where(path => Path.GetFileName(path).EndsWith(".json", StringComparison.Ordinal))
                    .OrderBy(path => Path.GetFileName(path), StringComparer.Ordinal)
                    .ToList();
                foreach (var fullPath in files)
                {
                    var file = Rel(fullPath);
                    var data = Obj(ReadJson(fullPath));
                    if (data is null)
                    {
                        // Invalid JSON is already reported; JSON null/non-object entries behave like the TS checker.
                        if (_errors.Count > 0 && _errors[^1].Code == "INVALID_JSON" && _errors[^1].File == file) continue;
                        AddError("INVALID_SCHEMA", "entity must be a JSON object", file);
                        continue;
                    }
                    if (Str(Prop(data, "kind")) != kind)
                    {
                        AddError("KIND_MISMATCH", $"expected kind \"{kind}\", got \"{JsString(data, "kind")}\"", file, "kind");
                        continue;
                    }
                    if (_manifest is not null && !JsonNode.DeepEquals(Prop(data, "schemaVersion"), Prop(_manifest, "schemaVersion")))
                    {
                        AddError("UNSUPPORTED_VERSION", $"schemaVersion must equal manifest ({JsString(_manifest, "schemaVersion")})", file, "schemaVersion");
                    }
                    if (!IsInt(Prop(data, "version")) || Int(Prop(data, "version")) <= 0)
                        AddError("INVALID_SCHEMA", "version must be a positive integer", file, "version");
                    if (!IsNonEmptyString(Prop(data, "name")))
                        AddError("INVALID_SCHEMA", "name must be a non-empty string", file, "name");
                    if (_manifest is not null && data.ContainsKey("ruleset") &&
                        !JsonNode.DeepEquals(Prop(data, "ruleset"), Prop(_manifest, "ruleset")))
                    {
                        AddError("INVALID_SCHEMA", "entity ruleset must match manifest", file, "ruleset");
                    }
                    var packId = Str(Prop(_manifest!, "id"));
                    if (packId is not null && CheckId(packId, kind, Prop(data, "id"), file))
                    {
                        var id = Str(Prop(data, "id"))!;
                        if (_entities.ContainsKey(id))
                        {
                            AddError("DUPLICATE_ID", $"duplicate id: {id}", file, "id");
                        }
                        else
                        {
                            var entry = new EntityEntry { Entity = data, FilePath = file, FullPath = fullPath, Kind = kind };
                            _entities[id] = entry;
                            _byKind[kind][id] = entry;
                            _entityOrder.Add(entry);
                            _counts[kind]++;
                        }
                    }
                }
            }
        }

        private void ValidateReferences()
        {
            foreach (var entry in _entityOrder)
            {
                var entity = entry.Entity;
                var file = entry.FilePath;
                switch (entry.Kind)
                {
                    case "unit":
                    case "character":
                        ValidateActor(entity, file, entry.Kind);
                        break;
                    case "item":
                        ValidateItem(entity, file);
                        break;
                    case "object":
                        if (Prop(entity, "backpack") is { } backpack) CheckBackpack(backpack, file, "backpack");
                        if (Prop(entity, "interactions") is JsonArray interactions)
                        {
                            for (var index = 0; index < interactions.Count; index++)
                            {
                                if (interactions[index] is not JsonObject interaction) continue;
                                if (IsTruthy(Prop(interaction, "effectId")))
                                    CheckRef("effect", Prop(interaction, "effectId"), file, $"interactions[{index}].effectId");
                                if (IsTruthy(Prop(interaction, "triggerId")))
                                    CheckRef("trigger", Prop(interaction, "triggerId"), file, $"interactions[{index}].triggerId");
                            }
                        }
                        break;
                    case "effect":
                        ValidateEffectEntity(entity, file);
                        break;
                    case "condition":
                        ValidateConditionEntity(entity, file);
                        break;
                    case "area_effect":
                        ValidateAreaEffectEntity(entity, file);
                        break;
                    case "spell":
                        ValidateSpellEntity(entity, file);
                        break;
                    case "campaign":
                        ValidateCampaignEntity(entity, file);
                        break;
                    case "map":
                        ValidateMapEntity(entity, file, entry.FullPath);
                        break;
                }
            }
        }

        private static bool IsTruthy(JsonNode? node)
        {
            if (node is null) return false;
            if (node is JsonValue value)
            {
                return value.GetValueKind() switch
                {
                    JsonValueKind.String => value.TryGetValue<string>(out var s) && s.Length > 0,
                    JsonValueKind.Number => value.TryGetValue<double>(out var d) && d != 0,
                    JsonValueKind.True => true,
                    _ => false,
                };
            }
            return true;
        }

        private void ValidateActor(JsonObject entity, string file, string kind)
        {
            if (kind == "character")
            {
                CheckRef("unit", Prop(entity, "unitId"), file, "unitId");
            }
            if (Prop(entity, "equipment") is JsonArray equipment)
            {
                for (var index = 0; index < equipment.Count; index++)
                {
                    var itemId = equipment[index] is JsonObject entry ? Prop(entry, "itemId") : null;
                    CheckRef("item", itemId, file, $"equipment[{index}].itemId");
                }
            }
            else if (entity.ContainsKey("equipment"))
            {
                AddError("INVALID_SCHEMA", "equipment must be an array", file, "equipment");
            }
            if (Prop(entity, "backpack") is { } backpack && IsTruthy(backpack))
                CheckBackpack(backpack, file, "backpack");
            if (kind == "character" && Prop(entity, "spellcasting") is JsonObject spellcasting)
            {
                var classIds = new HashSet<string>(StringComparer.Ordinal);
                var sources = Prop(spellcasting, "sources") as JsonArray ?? new JsonArray();
                for (var sourceIndex = 0; sourceIndex < sources.Count; sourceIndex++)
                {
                    if (sources[sourceIndex] is not JsonObject source) continue;
                    var classId = Str(Prop(source, "classId"));
                    if (classId is not null) classIds.Add(classId);
                    var known = Prop(source, "known") as JsonArray ?? new JsonArray();
                    for (var index = 0; index < known.Count; index++)
                        CheckRef("spell", known[index], file, $"spellcasting.sources[{sourceIndex}].known[{index}]");
                    var prepared = Prop(source, "prepared") as JsonArray ?? new JsonArray();
                    for (var index = 0; index < prepared.Count; index++)
                        CheckRef("spell", prepared[index], file, $"spellcasting.sources[{sourceIndex}].prepared[{index}]");
                }
                var poolIds = new HashSet<string?>(StringComparer.Ordinal);
                var slots = Prop(spellcasting, "slots") as JsonArray ?? new JsonArray();
                for (var poolIndex = 0; poolIndex < slots.Count; poolIndex++)
                {
                    if (slots[poolIndex] is not JsonObject pool) continue;
                    var poolId = Str(Prop(pool, "id"));
                    if (poolId is not null && !poolIds.Add(poolId))
                        AddError("INVALID_CHARACTER", $"duplicate spell slot pool {poolId}", file, $"spellcasting.slots[{poolIndex}].id");
                    var poolClassIdNode = Prop(pool, "classId");
                    if (poolClassIdNode is not null)
                    {
                        var poolClassId = Str(poolClassIdNode);
                        if (poolClassId is null || !classIds.Contains(poolClassId))
                            AddError("INVALID_CHARACTER", $"unknown spellcasting source {poolClassId ?? "null"}", file, $"spellcasting.slots[{poolIndex}].classId");
                    }
                }
            }
        }

        private void ValidateItem(JsonObject entity, string file)
        {
            if (Prop(entity, "effects") is JsonArray effects)
            {
                for (var index = 0; index < effects.Count; index++)
                {
                    if (effects[index] is JsonObject effect && Str(Prop(effect, "effectId")) is { } effectId)
                    {
                        CheckRefString("effect", effectId, file, $"effects[{index}].effectId");
                    }
                    else if (effects[index] is not JsonObject effectObj || Prop(effectObj, "actions") is not JsonArray)
                    {
                        AddError("INVALID_SCHEMA", "effect entry must have effectId or actions", file, $"effects[{index}]");
                    }
                }
            }
            else if (entity.ContainsKey("effects"))
            {
                AddError("INVALID_SCHEMA", "effects must be an array", file, "effects");
            }
            if (entity.ContainsKey("durability") && entity["durability"] is not null)
            {
                if (entity["durability"] is not JsonObject durability)
                {
                    AddError("INVALID_ITEM", "durability must be an object or null", file, "durability");
                }
                else
                {
                    var maxNode = Prop(durability, "max");
                    if (!IsInt(maxNode) || Int(maxNode) <= 0)
                        AddError("INVALID_ITEM", "durability.max must be a positive integer", file, "durability.max");
                    if (durability.ContainsKey("breakOnZero") && durability["breakOnZero"] is not null &&
                        Prop(durability, "breakOnZero") is not JsonValue)
                        AddError("INVALID_ITEM", "durability.breakOnZero must be a boolean", file, "durability.breakOnZero");
                }
            }
            if (entity.ContainsKey("use") && entity["use"] is not null)
            {
                if (entity["use"] is not JsonObject use)
                    AddError("INVALID_ITEM", "use must be an object or null", file, "use");
                else
                    ValidateItemUse(use, file);
            }
        }

        private void ValidateItemUse(JsonObject use, string file)
        {
            var economy = Str(Prop(use, "economy")) ?? "action";
            if (economy is not ("action" or "bonusAction" or "free"))
                AddError("INVALID_ITEM_USE", $"unsupported use.economy {economy}", file, "use.economy");
            if (use.ContainsKey("saveDc") && use["saveDc"] is not null && (!IsInt(Prop(use, "saveDc")) || Int(Prop(use, "saveDc")) < 1 || Int(Prop(use, "saveDc")) > 30))
                AddError("INVALID_ITEM_USE", "use.saveDc must be an integer 1..30", file, "use.saveDc");
            if (use.ContainsKey("attackBonus") && use["attackBonus"] is not null && (!IsInt(Prop(use, "attackBonus")) || Int(Prop(use, "attackBonus")) < -20 || Int(Prop(use, "attackBonus")) > 20))
                AddError("INVALID_ITEM_USE", "use.attackBonus must be an integer -20..20", file, "use.attackBonus");
            var targeting = Obj(Prop(use, "targeting"));
            if (targeting is null)
            {
                AddError("INVALID_ITEM_USE", "use.targeting is required", file, "use.targeting");
            }
            else
            {
                var kind = Str(Prop(targeting, "kind"));
                if (kind is not ("self" or "unit" or "units" or "area"))
                {
                    AddError("INVALID_ITEM_USE", $"unsupported use.targeting.kind {kind ?? "null"}", file, "use.targeting.kind");
                }
                else if (kind is "unit" or "units")
                {
                    var rangeNode = Prop(targeting, "rangeFt");
                    if (!IsInt(rangeNode) || Int(rangeNode) < 0 || Int(rangeNode) > 300 || Int(rangeNode) % 5 != 0)
                        AddError("INVALID_ITEM_USE", "unit use rangeFt must be a multiple of 5 in 0..300", file, "use.targeting.rangeFt");
                    if (kind == "units")
                    {
                        var maxNode = Prop(targeting, "maxTargets");
                        if (!IsInt(maxNode) || Int(maxNode) < 1 || Int(maxNode) > 16)
                            AddError("INVALID_ITEM_USE", "units use maxTargets must be 1..16", file, "use.targeting.maxTargets");
                    }
                }
                else if (kind == "area")
                {
                    var area = Obj(Prop(targeting, "area"));
                    if (area is null)
                    {
                        AddError("INVALID_ITEM_USE", "area use requires area spec", file, "use.targeting.area");
                    }
                    else
                    {
                        var shape = Str(Prop(area, "shape"));
                        if (shape is not ("point" or "sphere" or "cube" or "cone" or "line" or "cylinder" or "emanation"))
                            AddError("INVALID_ITEM_USE", $"unsupported area shape {shape ?? "null"}", file, "use.targeting.area.shape");
                        var origin = Obj(Prop(area, "origin"));
                        if (origin is null) AddError("INVALID_ITEM_USE", "area.origin is required", file, "use.targeting.area.origin");
                        if (origin is not null && Str(Prop(origin, "kind")) == "selected")
                        {
                            var rangeNode = Prop(area, "rangeFt");
                            if (!IsInt(rangeNode) || Int(rangeNode) < 0 || Int(rangeNode) > 300 || Int(rangeNode) % 5 != 0)
                                AddError("INVALID_ITEM_USE", "selected area origin requires rangeFt multiple of 5 in 0..300", file, "use.targeting.area.rangeFt");
                        }
                        if (shape is "sphere" or "cylinder" or "emanation" &&
                            (!IsInt(Prop(area, "radiusFt")) || Int(Prop(area, "radiusFt")) < 5 || Int(Prop(area, "radiusFt")) > 150))
                            AddError("INVALID_ITEM_USE", "area.radiusFt must be 5..150", file, "use.targeting.area.radiusFt");
                    }
                }
            }
            if (Prop(use, "effects") is not JsonArray clauses || clauses.Count == 0)
            {
                AddError("INVALID_ITEM_USE", "use.effects must be a non-empty array", file, "use.effects");
                return;
            }
            for (var index = 0; index < clauses.Count; index++)
            {
                if (clauses[index] is not JsonObject clause)
                {
                    AddError("INVALID_ITEM_USE", "effect clause must be an object", file, $"use.effects[{index}]");
                    continue;
                }
                var path = $"use.effects[{index}]";
                var hasActions = clause.ContainsKey("actions") && clause["actions"] is not null;
                var hasEffect = clause.ContainsKey("effectId") && clause["effectId"] is not null;
                if (hasActions == hasEffect)
                    AddError("INVALID_ITEM_USE", "clause requires exactly one of actions or effectId", file, path);
                if (IsTruthy(Prop(clause, "effectId")))
                    CheckRef("effect", Prop(clause, "effectId"), file, $"{path}.effectId");
                if (Prop(clause, "actions") is JsonArray actions)
                {
                    WalkActions(actions, (actionNode, actionPath) =>
                    {
                        if (actionNode is not JsonObject action || Str(Prop(action, "op")) is not { } op)
                        {
                            AddError("INVALID_SCHEMA", "action must be an object with op", file, actionPath);
                            return;
                        }
                        if (op == "damage")
                        {
                            if (Prop(action, "parts") is not JsonArray parts || parts.Count == 0)
                            {
                                AddError("INVALID_SCHEMA", "damage requires non-empty parts array", file, $"{actionPath}.parts");
                            }
                            else
                            {
                                for (var partIndex = 0; partIndex < parts.Count; partIndex++)
                                {
                                    if (parts[partIndex] is not JsonObject part || !IsNonEmptyString(Prop(part, "damageType")))
                                        AddError("INVALID_SCHEMA", "damage part requires damageType", file, $"{actionPath}.parts[{partIndex}].damageType");
                                    ValidateAmountExpr(parts[partIndex] is JsonObject partObj ? Prop(partObj, "amount") : null, file, $"{actionPath}.parts[{partIndex}].amount");
                                }
                            }
                            if (action["resolution"] is JsonObject resolution)
                            {
                                var resolutionKind = Str(Prop(resolution, "kind"));
                                if (resolutionKind is not ("attack" or "save"))
                                    AddError("INVALID_ITEM_USE", "damage resolution kind must be attack or save", file, $"{actionPath}.resolution.kind");
                                if (resolutionKind == "save" && Str(Prop(resolution, "onSuccess")) is not (null or "none" or "half"))
                                    AddError("INVALID_ITEM_USE", "save onSuccess must be none or half", file, $"{actionPath}.resolution.onSuccess");
                            }
                            return;
                        }
                        if (op == "heal")
                        {
                            ValidateAmountExpr(Prop(action, "amount"), file, $"{actionPath}.amount");
                            return;
                        }
                        if (op == "forEach")
                        {
                            if (Str(Prop(action, "as")) is null || Prop(action, "actions") is not JsonArray || !IsInt(Prop(action, "max")))
                                AddError("INVALID_SCHEMA", "forEach requires over/as/max/actions", file, actionPath);
                            return;
                        }
                        if (ValidateSharedActionOp(action, file, actionPath)) return;
                        AddError("UNSUPPORTED_ACTION", $"unsupported item action op {op}", file, $"{actionPath}.op");
                    }, $"{path}.actions");
                }
            }
        }

        private static void ValidateTriggerNode(JsonNode? node, string file, string path, Action<string, string, string, string> addError)
        {
            if (node is not JsonObject obj)
            {
                addError("INVALID_TRIGGER", "trigger node must be an object", file, path);
                return;
            }
            if (obj.ContainsKey("event"))
            {
                var events = Prop(obj, "event") switch
                {
                    JsonArray array => array.ToList(),
                    var single => new List<JsonNode?> { single },
                };
                if (events.Count == 0 || events.Any(item => Str(item) is not { Length: > 0 }))
                {
                    addError("INVALID_TRIGGER", "trigger leaf event must be a non-empty string or array", file, $"{path}.event");
                }
                return;
            }
            var op = Str(Prop(obj, "op"));
            if (op == "all" || op == "any")
            {
                if (Prop(obj, "args") is not JsonArray args || args.Count == 0)
                {
                    addError("INVALID_TRIGGER", $"trigger {op} requires non-empty args", file, $"{path}.args");
                    return;
                }
                for (var index = 0; index < args.Count; index++)
                    ValidateTriggerNode(args[index], file, $"{path}.args[{index}]", addError);
                return;
            }
            if (op == "not")
            {
                ValidateTriggerNode(Prop(obj, "arg"), file, $"{path}.arg", addError);
                return;
            }
            addError("INVALID_TRIGGER", "trigger node must be a leaf or all/any/not group", file, path);
        }

        private void ValidateTriggerNode(JsonNode? node, string file, string path)
            => ValidateTriggerNode(node, file, path, AddError);

        private void ValidateAmountExpr(JsonNode? amount, string file, string path)
        {
            if (amount is JsonValue value && value.GetValueKind() == JsonValueKind.String &&
                value.TryGetValue<string>(out var text) && text.Trim().Length > 0)
            {
                return;
            }
            if (amount is JsonObject) return;
            AddError("INVALID_AMOUNT_EXPR", "amount must be a dice expression string or value expression object", file, path);
        }

        private bool ValidateSharedActionOp(JsonObject action, string file, string path)
        {
            var op = Str(Prop(action, "op"));
            if (op is null)
            {
                AddError("INVALID_SCHEMA", "action must be an object with op", file, path);
                return true;
            }
            switch (op)
            {
                case "applyCondition":
                {
                    var conditionId = Prop(action, "conditionId");
                    if (!IsNonEmptyString(conditionId)) AddError("INVALID_SCHEMA", "applyCondition requires conditionId", file, $"{path}.conditionId");
                    else CheckRef("condition", conditionId, file, $"{path}.conditionId");
                    if (Prop(action, "duration") is JsonObject duration && Str(Prop(duration, "kind")) == "instant")
                        AddError("INVALID_SCHEMA", "persistent condition duration cannot be instant", file, $"{path}.duration");
                    return true;
                }
                case "changeConditionLevel":
                {
                    var conditionId = Prop(action, "conditionId");
                    if (!IsNonEmptyString(conditionId)) AddError("INVALID_SCHEMA", "changeConditionLevel requires conditionId", file, $"{path}.conditionId");
                    else CheckRef("condition", conditionId, file, $"{path}.conditionId");
                    var modeNode = Prop(action, "mode");
                    if (action.ContainsKey("mode") && modeNode is not null)
                    {
                        var mode = Str(modeNode);
                        if (mode != "set" && mode != "add")
                            AddError("INVALID_SCHEMA", "changeConditionLevel mode must be set or add", file, $"{path}.mode");
                    }
                    return true;
                }
                case "removeCondition":
                {
                    var conditionId = Prop(action, "conditionId");
                    if (!IsNonEmptyString(conditionId)) AddError("INVALID_SCHEMA", "removeCondition requires conditionId", file, $"{path}.conditionId");
                    else CheckRef("condition", conditionId, file, $"{path}.conditionId");
                    return true;
                }
                case "createAreaEffect":
                {
                    var areaId = Prop(action, "areaId");
                    if (!IsNonEmptyString(areaId)) AddError("INVALID_SCHEMA", "createAreaEffect requires areaId", file, $"{path}.areaId");
                    else CheckRef("area_effect", areaId, file, $"{path}.areaId");
                    if (Prop(action, "duration") is JsonObject duration && Str(Prop(duration, "kind")) == "instant")
                        AddError("INVALID_SCHEMA", "persistent area effect duration cannot be instant", file, $"{path}.duration");
                    return true;
                }
                case "moveAreaEffect":
                case "removeAreaEffect":
                case "pushUnit":
                case "damageObject":
                    return true;
                default:
                    return false;
            }
        }

        private void ValidateConditionEntity(JsonObject entity, string file)
        {
            if (Prop(entity, "levels") is not JsonArray levels) return;
            for (var levelIndex = 0; levelIndex < levels.Count; levelIndex++)
            {
                if (levels[levelIndex] is not JsonObject level) continue;
                if (Prop(level, "rules") is not JsonArray rules) continue;
                for (var ruleIndex = 0; ruleIndex < rules.Count; ruleIndex++)
                {
                    if (rules[ruleIndex] is not JsonObject rule) continue;
                    var path = $"levels[{levelIndex}].rules[{ruleIndex}]";
                    ValidateTriggerNode(Prop(rule, "trigger"), file, $"{path}.trigger");
                    WalkActions(Prop(rule, "actions"), (action, actionPath) =>
                    {
                        if (action is JsonObject actionObject) ValidateSharedActionOp(actionObject, file, actionPath);
                    }, $"{path}.actions");
                }
            }
        }

        private void ValidateAreaEffectEntity(JsonObject entity, string file)
        {
            if (Prop(entity, "rules") is not JsonArray rules) return;
            for (var ruleIndex = 0; ruleIndex < rules.Count; ruleIndex++)
            {
                if (rules[ruleIndex] is not JsonObject rule) continue;
                var path = $"rules[{ruleIndex}]";
                ValidateTriggerNode(Prop(rule, "trigger"), file, $"{path}.trigger");
                WalkActions(Prop(rule, "actions"), (action, actionPath) =>
                {
                    if (action is JsonObject actionObject) ValidateSharedActionOp(actionObject, file, actionPath);
                }, $"{path}.actions");
            }
        }

        private void ValidateEffectEntity(JsonObject entity, string file)
        {
            ValidateTriggerNode(Prop(entity, "trigger"), file, "trigger");
            if (Prop(entity, "actions") is not JsonArray actions || actions.Count == 0)
            {
                AddError("INVALID_SCHEMA", "effect actions must be a non-empty array", file, "actions");
                return;
            }
            WalkActions(actions, (actionNode, path) =>
            {
                if (actionNode is not JsonObject action || Str(Prop(action, "op")) is not { } op)
                {
                    AddError("INVALID_SCHEMA", "action must be an object with op", file, path);
                    return;
                }
                if (op == "damage")
                {
                    if (Prop(action, "parts") is not JsonArray parts || parts.Count == 0)
                    {
                        AddError("INVALID_SCHEMA", "damage requires non-empty parts array", file, $"{path}.parts");
                    }
                    else
                    {
                        for (var index = 0; index < parts.Count; index++)
                        {
                            if (parts[index] is not JsonObject part || !IsNonEmptyString(Prop(part, "damageType")))
                                AddError("INVALID_SCHEMA", "damage part requires damageType", file, $"{path}.parts[{index}].damageType");
                            var partObj = parts[index] as JsonObject;
                            ValidateAmountExpr(partObj is null ? null : Prop(partObj, "amount"), file, $"{path}.parts[{index}].amount");
                        }
                    }
                    return;
                }
                if (op == "heal")
                {
                    ValidateAmountExpr(Prop(action, "amount"), file, $"{path}.amount");
                    return;
                }
                if (op == "forEach")
                {
                    if (Str(Prop(action, "as")) is null || Prop(action, "actions") is not JsonArray || !IsInt(Prop(action, "max")))
                        AddError("INVALID_SCHEMA", "forEach requires over/as/max/actions", file, path);
                    return;
                }
                if (op == "useEffect" && IsTruthy(Prop(action, "effectId")))
                {
                    CheckRef("effect", Prop(action, "effectId"), file, $"{path}.effectId");
                    return;
                }
                if (ValidateSharedActionOp(action, file, path)) return;
                AddError("UNSUPPORTED_ACTION", $"unsupported effect action op {op}", file, $"{path}.op");
            }, "actions");
        }

        private static void WalkActions(JsonNode? actionsNode, Action<JsonNode?, string> visit, string path = "actions")
        {
            if (actionsNode is not JsonArray actions) return;
            for (var index = 0; index < actions.Count; index++)
            {
                if (actions[index] is not JsonObject action) continue;
                var actionPath = $"{path}[{index}]";
                visit(action, actionPath);
                if (Prop(action, "actions") is JsonArray nested)
                    WalkActions(nested, visit, $"{actionPath}.actions");
                if (Prop(action, "args") is JsonArray args)
                {
                    for (var key = 0; key < args.Count; key++)
                    {
                        if (args[key] is JsonArray value)
                            WalkActions(value, visit, $"{actionPath}.args.{key}");
                    }
                }
            }
        }

        private void ValidateCampaignEntity(JsonObject entity, string file)
        {
            var map = Obj(Prop(entity, "map"));
            var mapId = Str(Prop(map, "mapId"));
            var layerZ = map is not null && map.ContainsKey("layerZ") ? Int(Prop(map, "layerZ"), 1) : 1;
            if (mapId is null)
            {
                // Missing map ref is caught by schema validation in the original tool; guard here.
            }
            else if (!_byKind["map"].TryGetValue(mapId, out var mapEntry))
            {
                AddError("MISSING_REFERENCE", $"unknown map {mapId}", file, "map.mapId");
            }
            else
            {
                var layers = Prop(mapEntry.Entity, "layers") as JsonArray ?? new JsonArray();
                JsonObject? layer = null;
                foreach (var candidate in layers.OfType<JsonObject>())
                {
                    if (Int(Prop(candidate, "z"), -1) == layerZ)
                    {
                        layer = candidate;
                        break;
                    }
                }
                if (layer is null)
                {
                    AddError("INVALID_CAMPAIGN", $"map layer z={layerZ} not found", file, "map.layerZ");
                }
                else
                {
                    var spawns = Prop(layer, "spawns") as JsonArray ?? new JsonArray();
                    var ids = new HashSet<string>(StringComparer.Ordinal);
                    var cells = new HashSet<string>(StringComparer.Ordinal);
                    void CheckActor(JsonObject actor, string path, string kind)
                    {
                        var actorId = Str(Prop(actor, "id"));
                        if (actorId is not null && !ids.Add(actorId))
                            AddError("INVALID_CAMPAIGN", $"duplicate actor id {actorId}", file, $"{path}.id");
                        if (kind == "player") CheckRef("character", Prop(actor, "characterId"), file, $"{path}.characterId");
                        else CheckRef("unit", Prop(actor, "unitId"), file, $"{path}.unitId");
                        var spawn = Obj(Prop(actor, "spawn"));
                        if (spawn is null) return;
                        int x, y;
                        if (spawn.ContainsKey("spawnRef"))
                        {
                            var spawnRef = Str(Prop(spawn, "spawnRef"));
                            var matches = spawns.OfType<JsonObject>()
                                .Where(entry => Str(Prop(entry, "ref")) == spawnRef)
                                .ToList();
                            if (matches.Count != 1)
                            {
                                AddError("INVALID_CAMPAIGN", $"spawnRef must match exactly one map spawn: {spawnRef ?? "undefined"}", file, $"{path}.spawn.spawnRef");
                                return;
                            }
                            x = Int(Prop(matches[0], "x"));
                            y = Int(Prop(matches[0], "y"));
                        }
                        else
                        {
                            x = Int(Prop(spawn, "x"));
                            y = Int(Prop(spawn, "y"));
                        }
                        var grid = Obj(Prop(mapEntry.Entity, "grid"));
                        var width = Int(Prop(grid, "width"));
                        var height = Int(Prop(grid, "height"));
                        if (IsInt(Prop(grid, "width")) && IsInt(Prop(grid, "height")) &&
                            (x < 0 || y < 0 || x >= width || y >= height))
                        {
                            AddError("INVALID_CAMPAIGN", "actor spawn out of bounds", file, $"{path}.spawn");
                            return;
                        }
                        var key = $"{x},{y}";
                        if (!cells.Add(key))
                            AddError("INVALID_CAMPAIGN", $"duplicate actor position {key}", file, $"{path}.spawn");
                    }
                    var players = Prop(entity, "players") as JsonArray ?? new JsonArray();
                    for (var index = 0; index < players.Count; index++)
                        if (players[index] is JsonObject actor) CheckActor(actor, $"players[{index}]", "player");
                    var enemies = Prop(entity, "enemies") as JsonArray ?? new JsonArray();
                    for (var index = 0; index < enemies.Count; index++)
                        if (enemies[index] is JsonObject actor) CheckActor(actor, $"enemies[{index}]", "enemy");
                }
            }
            var requirements = Obj(Prop(entity, "requirements"));
            var downloadIds = new HashSet<string?>(StringComparer.Ordinal);
            var downloads = Prop(requirements, "downloads") as JsonArray ?? new JsonArray();
            for (var index = 0; index < downloads.Count; index++)
            {
                if (downloads[index] is not JsonObject download) continue;
                var id = Str(Prop(download, "id"));
                if (id is not null && !downloadIds.Add(id))
                    AddError("INVALID_CAMPAIGN", $"duplicate download id {id}", file, $"requirements.downloads[{index}].id");
            }
        }

        private static void CheckExpr(JsonNode? expr, string path, List<string> errors, HashSet<string> allowedRoots, HashSet<string> boundVariables)
        {
            switch (expr)
            {
                case null:
                    return;
                case JsonValue value when value.GetValueKind() is JsonValueKind.Number or JsonValueKind.True or JsonValueKind.False or JsonValueKind.String:
                    return;
                case JsonArray:
                    return;
                case JsonObject obj:
                    if (obj.ContainsKey("ref"))
                    {
                        var refText = Str(Prop(obj, "ref"));
                        if (refText is null || !refText.StartsWith("$", StringComparison.Ordinal))
                        {
                            errors.Add($"{path}: ref must start with $");
                            return;
                        }
                        var root = refText[1..].Split('.')[0];
                        if (root.Length == 0)
                        {
                            errors.Add($"{path}: invalid ref {refText}");
                            return;
                        }
                        if (!allowedRoots.Contains(root) && !boundVariables.Contains(root))
                            errors.Add($"{path}: ref ${root} is not available in this scope");
                        return;
                    }
                    if (obj.ContainsKey("probe"))
                    {
                        CheckProbeScope(Prop(obj, "probe"), $"{path}.probe", errors, allowedRoots, boundVariables);
                        return;
                    }
                    if (obj.ContainsKey("op") && Prop(obj, "args") is JsonArray args)
                    {
                        for (var index = 0; index < args.Count; index++)
                            CheckExpr(args[index], $"{path}.args[{index}]", errors, allowedRoots, boundVariables);
                    }
                    return;
            }
        }

        private static void CheckProbeScope(JsonNode? probeRef, string path, List<string> errors, HashSet<string> allowedRoots, HashSet<string> boundVariables)
        {
            if (probeRef is JsonValue value && value.GetValueKind() == JsonValueKind.String) return;
            if (probeRef is not JsonObject obj) return;
            if (Prop(obj, "args") is JsonObject args)
            {
                foreach (var pair in args)
                    CheckExpr(pair.Value, $"{path}.args.{pair.Key}", errors, allowedRoots, boundVariables);
            }
        }

        private void ValidateSpellEntity(JsonObject entity, string file)
        {
            var ruleset = Str(Prop(entity, "ruleset"));
            if (entity.ContainsKey("ruleset") && ruleset is not null && ruleset != "2024")
                AddError("INVALID_SPELL", $"unsupported ruleset {ruleset}", file, "ruleset");
            var components = Obj(Prop(entity, "components"));
            var material = components is null ? null : Obj(Prop(components, "material"));
            if (material is not null && IsTruthy(Prop(material, "itemId")))
                CheckRef("item", Prop(material, "itemId"), file, "components.material.itemId");

            var spellLevel = Int(Prop(entity, "level"));
            var clauseIds = new HashSet<string?>(StringComparer.Ordinal);

            void CheckValueExpr(JsonNode? expr, string path, HashSet<string> vars)
            {
                var scopeErrors = new List<string>();
                CheckExpr(expr, path, scopeErrors, SpellRoots, vars);
                foreach (var message in scopeErrors) AddError("INVALID_SPELL_SCOPE", message, file, path);
            }

            void CheckAmount(JsonNode? amount, string path, HashSet<string> vars)
            {
                if (amount is JsonValue stringValue && stringValue.GetValueKind() == JsonValueKind.String &&
                    stringValue.TryGetValue<string>(out var diceText))
                {
                    var dice = Dice.Parse(diceText);
                    if (!dice.Ok) AddError("INVALID_SCALING", $"invalid dice expression: {dice.Reason}", file, path);
                    return;
                }
                if (amount is JsonObject amountObj && amountObj.ContainsKey("base"))
                {
                    var baseText = Str(Prop(amountObj, "base")) ?? "";
                    var baseDice = Dice.Parse(baseText);
                    if (!baseDice.Ok) AddError("INVALID_SCALING", $"invalid base dice: {baseDice.Reason}", file, $"{path}.base");
                    var baseCount = baseDice.Ok ? Dice.DiceCountOfTerms(baseDice.Terms) : 0;
                    if (amountObj.ContainsKey("bonus")) CheckValueExpr(Prop(amountObj, "bonus"), $"{path}.bonus", vars);
                    var scaling = Obj(Prop(amountObj, "scaling"));
                    if (scaling is null) return;
                    if (Str(Prop(scaling, "metric")) == "slotLevel")
                    {
                        if (spellLevel < 1) AddError("INVALID_SCALING", "slotLevel scaling requires level >= 1", file, $"{path}.scaling");
                        var step = Dice.Parse(Str(Prop(scaling, "perStep")) ?? "");
                        if (!step.Ok) AddError("INVALID_SCALING", $"invalid perStep dice: {step.Reason}", file, $"{path}.scaling.perStep");
                        var maxSteps = Math.Max(0, 9 - spellLevel);
                        if (baseCount + (step.Ok ? Dice.DiceCountOfTerms(step.Terms) : 0) * maxSteps > 400)
                            AddError("INVALID_SCALING", "scaled dice exceed limit", file, path);
                    }
                    else
                    {
                        if (spellLevel != 0) AddError("INVALID_SCALING", "characterLevel scaling requires a cantrip", file, $"{path}.scaling");
                        var thresholds = Prop(scaling, "thresholds") as JsonArray ?? new JsonArray();
                        var previous = 0.0;
                        for (var index = 0; index < thresholds.Count; index++)
                        {
                            var threshold = Num(thresholds[index]) ?? 0;
                            if (threshold <= previous)
                                AddError("INVALID_SCALING", "thresholds must be strictly increasing", file, $"{path}.scaling.thresholds[{index}]");
                            previous = threshold;
                        }
                        var step = Dice.Parse(Str(Prop(scaling, "perStep")) ?? "");
                        if (!step.Ok) AddError("INVALID_SCALING", $"invalid perStep dice: {step.Reason}", file, $"{path}.scaling.perStep");
                    }
                    return;
                }
                CheckValueExpr(amount, path, vars);
            }

            void CheckActions(JsonNode? actionsNode, string path, HashSet<string> vars)
            {
                if (actionsNode is not JsonArray actions) return;
                for (var index = 0; index < actions.Count; index++)
                {
                    if (actions[index] is not JsonObject action) continue;
                    var actionPath = $"{path}[{index}]";
                    var op = Str(Prop(action, "op"));
                    if (op == "damage")
                    {
                        CheckValueExpr(Prop(action, "target"), $"{actionPath}.target", vars);
                        var parts = Prop(action, "parts") as JsonArray ?? new JsonArray();
                        for (var partIndex = 0; partIndex < parts.Count; partIndex++)
                        {
                            var part = parts[partIndex] as JsonObject;
                            CheckAmount(part is null ? null : Prop(part, "amount"), $"{actionPath}.parts[{partIndex}].amount", vars);
                        }
                    }
                    else if (op == "heal")
                    {
                        CheckValueExpr(Prop(action, "target"), $"{actionPath}.target", vars);
                        CheckAmount(Prop(action, "amount"), $"{actionPath}.amount", vars);
                    }
                    else if (ValidateSharedActionOp(action, file, actionPath))
                    {
                        // shared action validated
                    }
                    else if (op == "forEach")
                    {
                        var over = Prop(action, "over");
                        var overObj = Obj(over);
                        var overRef = overObj is null ? null : Str(Prop(overObj, "ref"));
                        if (overRef != "$area.units" && overRef != "$targets")
                            AddError("INVALID_SPELL", "spell forEach over must be $area.units or $targets", file, $"{actionPath}.over");
                        CheckValueExpr(over, $"{actionPath}.over", vars);
                        var varName = Str(Prop(action, "as")) ?? "";
                        if (vars.Contains(varName))
                            AddError("INVALID_SPELL", $"loop variable ${varName} already bound", file, $"{actionPath}.as");
                        var next = new HashSet<string>(vars, StringComparer.Ordinal);
                        next.Add(varName);
                        CheckActions(Prop(action, "actions"), $"{actionPath}.actions", next);
                    }
                }
            }

            var effects = Prop(entity, "effects") as JsonArray;
            if (effects is null)
            {
                // Missing/non-array effects is normally reported by schema validation in the legacy tool.
                return;
            }
            for (var index = 0; index < effects.Count; index++)
            {
                if (effects[index] is not JsonObject clause) continue;
                var path = $"effects[{index}]";
                var clauseId = Str(Prop(clause, "id"));
                if (clauseId is not null && !clauseIds.Add(clauseId))
                    AddError("INVALID_SPELL", $"duplicate clause id {clauseId}", file, $"{path}.id");
                var hasActions = clause.ContainsKey("actions") && clause["actions"] is not null;
                var hasEffect = clause.ContainsKey("effectId") && clause["effectId"] is not null;
                if (hasActions == hasEffect)
                    AddError("INVALID_SPELL", "spell effect clause requires exactly one of actions or effectId", file, path);
                if (clause.ContainsKey("condition"))
                    CheckValueExpr(Prop(clause, "condition"), $"{path}.condition", new HashSet<string>(StringComparer.Ordinal));
                if (Prop(clause, "actions") is not null)
                    CheckActions(Prop(clause, "actions"), $"{path}.actions", new HashSet<string>(StringComparer.Ordinal));
                if (IsTruthy(Prop(clause, "effectId")))
                    CheckRef("effect", Prop(clause, "effectId"), file, $"{path}.effectId");
            }
        }

        private void ValidateMapEntity(JsonObject entity, string file, string fullPath)
        {
            var grid = Obj(Prop(entity, "grid"));
            var widthNode = Prop(grid, "width");
            var heightNode = Prop(grid, "height");
            var width = Int(widthNode);
            var height = Int(heightNode);
            var dimsOk = IsInt(widthNode) && IsInt(heightNode) && width > 0 && height > 0 && width <= 256 && height <= 256;
            if (!dimsOk)
                AddError("MAP_DIMENSIONS", "grid.width and grid.height must be integers 1..256", file, "grid");

            var tilesets = Obj(Prop(entity, "tilesets"));
            var groundTiles = Prop(tilesets, "ground") as JsonArray;
            var wallTiles = Prop(tilesets, "walls") as JsonArray;
            var groundIds = new Dictionary<string, int>(StringComparer.Ordinal);
            var wallIds = new Dictionary<string, int>(StringComparer.Ordinal);
            if (groundTiles is null || groundTiles.Count == 0)
            {
                AddError("INVALID_TILESET", "tilesets.ground must be a non-empty array", file, "tilesets.ground");
            }
            else
            {
                for (var index = 0; index < groundTiles.Count; index++)
                {
                    var tile = groundTiles[index] as JsonObject;
                    var id = tile is null ? null : Str(Prop(tile, "id"));
                    if (string.IsNullOrEmpty(id)) AddError("INVALID_TILESET", "ground tile id is required", file, $"tilesets.ground[{index}].id");
                    else if (!groundIds.TryAdd(id, index)) AddError("INVALID_TILESET", $"duplicate ground tile id: {id}", file, $"tilesets.ground[{index}].id");
                }
            }
            if (wallTiles is null || wallTiles.Count == 0)
            {
                AddError("INVALID_TILESET", "tilesets.walls must be a non-empty array", file, "tilesets.walls");
            }
            else
            {
                for (var index = 0; index < wallTiles.Count; index++)
                {
                    var tile = wallTiles[index] as JsonObject;
                    var id = tile is null ? null : Str(Prop(tile, "id"));
                    if (string.IsNullOrEmpty(id)) AddError("INVALID_TILESET", "wall tile id is required", file, $"tilesets.walls[{index}].id");
                    else if (!wallIds.TryAdd(id, index)) AddError("INVALID_TILESET", $"duplicate wall tile id: {id}", file, $"tilesets.walls[{index}].id");
                }
            }
            if (wallTiles is not null && wallTiles.Count > 0 &&
                (wallTiles[0] is not JsonObject firstWall || Str(Prop(firstWall, "id")) != "none"))
            {
                AddWarning("INVALID_TILESET", "tilesets.walls[0] is conventionally \"none\"", file, "tilesets.walls[0].id");
            }

            var layers = Prop(entity, "layers") as JsonArray ?? new JsonArray();
            if (layers.Count == 0) AddError("INVALID_MAP", "layers must be non-empty", file, "layers");
            var tilesNode = Prop(entity, "tiles");
            var external = tilesNode is JsonObject;
            DecodedTiles? decodedTiles = null;
            var tileFt = grid is null ? 0 : Int(Prop(grid, "tileFt"));
            if (external)
            {
                var tiles = (JsonObject)tilesNode!;
                var tilesFile = Str(Prop(tiles, "file"));
                var formatVersionOk = IsInt(Prop(tiles, "formatVersion")) && Int(Prop(tiles, "formatVersion")) == 1;
                var compression = Str(Prop(tiles, "compression"));
                var hash = Str(Prop(tiles, "hash"));
                var validManifest =
                    tilesFile is not null && Regex.IsMatch(tilesFile, "^[A-Za-z0-9_.-]+\\.tiles$") &&
                    formatVersionOk &&
                    (compression == "none" || compression == "gzip") &&
                    hash is not null && Regex.IsMatch(hash, "^[0-9a-f]{8}$");
                if (!validManifest)
                {
                    AddError("TILES_MANIFEST_INVALID", "invalid tiles reference", file, "tiles");
                }
                else
                {
                    var tilePath = Path.Combine(Path.GetDirectoryName(fullPath) ?? "", tilesFile!);
                    if (!File.Exists(tilePath))
                    {
                        AddError("TILES_FILE_MISSING", $"tile file not found: {tilesFile}", file, "tiles.file");
                    }
                    else
                    {
                        try
                        {
                            var decoded = TileCodec.Decode(File.ReadAllBytes(tilePath), TileCodec.GzipDecompress);
                            if (!dimsOk ||
                                decoded.Width != width ||
                                decoded.Height != height ||
                                decoded.TileFt != tileFt ||
                                decoded.GroundTypeCount != (groundTiles?.Count ?? 0) ||
                                decoded.WallTypeCount != (wallTiles?.Count ?? 0) ||
                                decoded.Layers.Count != layers.Count)
                            {
                                AddError("TILES_HEADER_INVALID", "tile header does not match map metadata", file, "tiles");
                            }
                            if (decoded.Compression != compression)
                                AddError("TILES_HEADER_INVALID", "compression does not match manifest", file, "tiles.compression");
                            if (decoded.Hash != hash)
                                AddError("TILES_HASH_MISMATCH", $"hash mismatch: file {decoded.Hash}, manifest {hash}", file, "tiles.hash");
                            decodedTiles = decoded;
                        }
                        catch (Exception error)
                        {
                            AddError("TILES_FILE_INVALID", error.Message, file, "tiles.file");
                        }
                    }
                }
            }

            var zSeen = new HashSet<int>();
            var placementIds = new HashSet<string?>(StringComparer.Ordinal);
            for (var layerIndex = 0; layerIndex < layers.Count; layerIndex++)
            {
                if (layers[layerIndex] is not JsonObject layer) continue;
                var layerPath = $"layers[{layerIndex}]";
                var z = Int(Prop(layer, "z"));
                if (!zSeen.Add(z)) AddError("INVALID_MAP", $"duplicate layer z: {z}", file, $"{layerPath}.z");

                int[]? ground = null;
                int[]? horizontalWalls = null;
                int[]? verticalWalls = null;
                if (external)
                {
                    if (layer.ContainsKey("ground") || layer.ContainsKey("walls"))
                        AddError("TILES_SOURCE_CONFLICT", "layer must not inline ground/walls when tiles is used", file, layerPath);
                    var decodedLayer = decodedTiles?.Layers.FirstOrDefault(candidate => candidate.Z == z);
                    if (decodedLayer is not null)
                    {
                        ground = decodedLayer.Ground.Select(value => (int)value).ToArray();
                        horizontalWalls = decodedLayer.Horizontal.Select(value => (int)value).ToArray();
                        verticalWalls = decodedLayer.Vertical.Select(value => (int)value).ToArray();
                    }
                }
                else if (dimsOk)
                {
                    var groundNode = Prop(layer, "ground");
                    if (groundNode is not JsonObject groundObj)
                    {
                        AddError("INVALID_GRID", "layer.ground is required", file, $"{layerPath}.ground");
                    }
                    else
                    {
                        ground = PaintPlane(groundObj, width, height, groundIds, "tile", file, $"{layerPath}.ground", "GROUND");
                    }
                    if (Prop(layer, "walls") is not JsonObject wallsObj)
                    {
                        AddError("INVALID_GRID", "layer.walls is required", file, $"{layerPath}.walls");
                    }
                    else
                    {
                        horizontalWalls = PaintPlane(Prop(wallsObj, "horizontal"), width, height + 1, wallIds, "wall", file, $"{layerPath}.walls.horizontal", "WALL");
                        verticalWalls = PaintPlane(Prop(wallsObj, "vertical"), width + 1, height, wallIds, "wall", file, $"{layerPath}.walls.vertical", "WALL");
                    }
                }

                var occupiedCells = new HashSet<string>(StringComparer.Ordinal);
                var occupiedEdges = new HashSet<string>(StringComparer.Ordinal);
                var objects = Prop(layer, "objects") as JsonArray ?? new JsonArray();
                for (var objectIndex = 0; objectIndex < objects.Count; objectIndex++)
                {
                    if (objects[objectIndex] is not JsonObject obj) continue;
                    var objectPath = $"{layerPath}.objects[{objectIndex}]";
                    var placementId = Str(Prop(obj, "id"));
                    if (placementId is not null && !placementIds.Add(placementId))
                        AddError("DUPLICATE_PLACEMENT_ID", $"duplicate placement id: {placementId}", file, $"{objectPath}.id");
                    var x = Int(Prop(obj, "x"), -1);
                    var y = Int(Prop(obj, "y"), -1);
                    var inBounds = dimsOk && IsInt(Prop(obj, "x")) && IsInt(Prop(obj, "y")) &&
                        x >= 0 && y >= 0 && x < width && y < height;
                    if (!inBounds)
                    {
                        AddError("OBJECT_PLACEMENT_INVALID", "object placement is out of bounds", file, objectPath);
                        continue;
                    }
                    var edgeNode = Prop(obj, "edge");
                    var edge = Str(edgeNode);
                    var hasEdge = IsTruthy(edgeNode);
                    if (hasEdge && edge is not ("N" or "E" or "S" or "W"))
                        AddError("OBJECT_PLACEMENT_INVALID", "edge must be N/E/S/W", file, $"{objectPath}.edge");
                    var objectId = Str(Prop(obj, "objectId"));
                    if (objectId is null)
                    {
                        AddError("OBJECT_PLACEMENT_INVALID", "objectId is required", file, objectPath);
                        continue;
                    }
                    CheckRefString("object", objectId, file, $"{objectPath}.objectId");
                    var content = _byKind["object"].TryGetValue(objectId, out var objectEntry) ? objectEntry.Entity : null;
                    if (content is not null)
                    {
                        var blocksEdge = Bool(Prop(content, "blocksEdge")) == true;
                        var occupiesCell = Bool(Prop(content, "occupiesCell")) == true;
                        if (hasEdge && edge is "N" or "E" or "S" or "W")
                        {
                            if (!blocksEdge || occupiesCell)
                                AddError("OBJECT_PLACEMENT_CONFLICT", "edge placement requires blocksEdge object", file, objectPath);
                            var key = CanonicalEdge(x, y, edge!);
                            if (!occupiedEdges.Add(key))
                                AddError("OBJECT_PLACEMENT_CONFLICT", $"duplicate object on edge {key}", file, objectPath);
                        }
                        else if (!hasEdge)
                        {
                            if (!occupiesCell || blocksEdge)
                                AddError("OBJECT_PLACEMENT_CONFLICT", "cell placement requires occupiesCell object", file, objectPath);
                            var key = $"{x},{y}";
                            if (!occupiedCells.Add(key))
                                AddError("OBJECT_PLACEMENT_CONFLICT", $"duplicate object on cell {key}", file, objectPath);
                        }
                    }
                }

                var spawns = Prop(layer, "spawns") as JsonArray ?? new JsonArray();
                for (var spawnIndex = 0; spawnIndex < spawns.Count; spawnIndex++)
                {
                    if (spawns[spawnIndex] is not JsonObject spawn) continue;
                    var spawnPath = $"{layerPath}.spawns[{spawnIndex}]";
                    var sx = Int(Prop(spawn, "x"), -1);
                    var sy = Int(Prop(spawn, "y"), -1);
                    if (!dimsOk || !IsInt(Prop(spawn, "x")) || !IsInt(Prop(spawn, "y")) ||
                        sx < 0 || sy < 0 || sx >= width || sy >= height)
                    {
                        AddError("SPAWN_INVALID", "spawn is out of bounds", file, spawnPath);
                    }
                    else
                    {
                        if (occupiedCells.Contains($"{sx},{sy}"))
                            AddError("SPAWN_INVALID", "spawn cell is occupied by a cell object", file, spawnPath);
                        if (ground is not null && groundTiles is not null)
                        {
                            var tileIndex = ground[sy * width + sx];
                            var tile = tileIndex >= 0 && tileIndex < groundTiles.Count ? groundTiles[tileIndex] as JsonObject : null;
                            if (tile is null || Bool(Prop(tile, "walkable")) == false)
                                AddError("SPAWN_INVALID", "spawn cell is not walkable", file, spawnPath);
                        }
                    }
                    var spawnRef = Prop(spawn, "ref");
                    if (spawnRef is JsonValue value && value.GetValueKind() == JsonValueKind.String)
                    {
                        var refId = Str(spawnRef) ?? "";
                        if (!_byKind["character"].ContainsKey(refId) && !_byKind["unit"].ContainsKey(refId))
                            AddError("SPAWN_REF_MISSING", $"unknown character/unit id: {refId}", file, $"{spawnPath}.ref");
                    }
                    else
                    {
                        AddError("SPAWN_INVALID", "spawn ref is required", file, $"{spawnPath}.ref");
                    }
                    _ = horizontalWalls;
                    _ = verticalWalls;
                }

                var triggers = Prop(layer, "triggers") as JsonArray ?? new JsonArray();
                for (var triggerIndex = 0; triggerIndex < triggers.Count; triggerIndex++)
                {
                    if (triggers[triggerIndex] is JsonObject trigger && IsTruthy(Prop(trigger, "triggerId")))
                        CheckRef("trigger", Prop(trigger, "triggerId"), file, $"{layerPath}.triggers[{triggerIndex}].triggerId");
                    else
                        AddError("TRIGGER_REF_MISSING", "triggerId is required", file, $"{layerPath}.triggers[{triggerIndex}]");
                }
            }
        }

        private void ValidateAnimations()
        {
            if (_manifestId is null) return;
            var animationDir = Path.Combine(_packRoot, "assets", "animations");
            if (!Directory.Exists(animationDir)) return;
            var animationIds = new HashSet<string>(StringComparer.Ordinal);
            var parsedAnimations = new List<(JsonObject Animation, string File)>();
            var files = Directory.GetFiles(animationDir)
                .Where(path => Path.GetFileName(path).EndsWith(".json", StringComparison.OrdinalIgnoreCase))
                .OrderBy(path => Path.GetFileName(path), StringComparer.Ordinal)
                .ToList();
            foreach (var fullPath in files)
            {
                var file = Rel(fullPath);
                var raw = Obj(ReadJson(fullPath));
                if (raw is null) continue;
                var schemaErrors = new List<string>();
                ValidateAnimationSchema(raw, schemaErrors);
                if (schemaErrors.Count > 0)
                {
                    foreach (var message in schemaErrors) AddError("INVALID_ANIMATION", message, file);
                    continue;
                }
                var animationId = Str(Prop(raw, "id"))!;
                var idPrefix = $"{_manifestId}:animation.";
                if (!animationId.StartsWith(idPrefix, StringComparison.Ordinal))
                    AddError("INVALID_ID", $"animation id must start with \"{idPrefix}\"", file, "id");
                var expectedName = Path.GetFileName(fullPath)[..^".json".Length];
                if (animationId.Length < idPrefix.Length || animationId[idPrefix.Length..] != expectedName)
                    AddError("INVALID_ID", $"animation file name must match id suffix \"{expectedName}\"", file, "id");
                if (!animationIds.Add(animationId))
                {
                    AddError("DUPLICATE_ID", $"duplicate animation id: {animationId}", file, "id");
                    continue;
                }
                _animations.Add((animationId, file));
                parsedAnimations.Add((raw, file));
            }
            // Check trigger/binding references using parsed animations.
            foreach (var (animation, file) in parsedAnimations)
            {
                var triggers = Prop(animation, "triggers") as JsonArray ?? new JsonArray();
                for (var index = 0; index < triggers.Count; index++)
                {
                    var target = triggers[index] is JsonObject trigger ? Str(Prop(trigger, "animation")) : null;
                    if (target is not null && !animationIds.Contains(target))
                        AddError("MISSING_REFERENCE", $"unknown animation {target}", file, $"triggers[{index}].animation");
                }
                var bindings = Prop(animation, "bindings") as JsonArray ?? new JsonArray();
                for (var index = 0; index < bindings.Count; index++)
                {
                    if (bindings[index] is not JsonObject binding) continue;
                    var kind = Str(Prop(binding, "kind"));
                    var id = Str(Prop(binding, "id"));
                    var known = kind switch
                    {
                        "spell" => id is not null && _byKind["spell"].ContainsKey(id),
                        "effect" => id is not null && _byKind["effect"].ContainsKey(id),
                        "item" => id is not null && _byKind["item"].ContainsKey(id),
                        _ => true,
                    };
                    if (!known)
                        AddError("MISSING_REFERENCE", $"unknown {kind} {id}", file, $"bindings[{index}].id");
                }
            }
        }

        private static void ValidateAnimationSchema(JsonObject raw, List<string> errors)
        {
            if (Int(Prop(raw, "formatVersion"), -1) != 1) errors.Add("formatVersion must be 1");
            var id = Str(Prop(raw, "id"));
            if (id is null || !Regex.IsMatch(id, "^[a-z0-9_]+:animation\\.[a-z][a-z0-9_]*$"))
                errors.Add("animation id must be <packId>:animation.<snake_case>");
            var duration = Prop(raw, "durationMs");
            if (!IsInt(duration) || Int(duration) < 50 || Int(duration) > 10000)
                errors.Add("durationMs must be an integer 50..10000");
            var layers = Prop(raw, "layers") as JsonArray;
            if (layers is null || layers.Count < 1 || layers.Count > 32)
            {
                errors.Add("layers must contain 1..32 entries");
            }
            else
            {
                for (var index = 0; index < layers.Count; index++)
                {
                    if (layers[index] is not JsonObject layer)
                    {
                        errors.Add($"layers[{index}] must be an object");
                        continue;
                    }
                    var type = Str(Prop(layer, "type"));
                    if (type is not ("projectile" or "burst" or "ring" or "flash"))
                    {
                        errors.Add($"layers[{index}].type is invalid");
                        continue;
                    }
                    var start = Num(Prop(layer, "start"));
                    var end = Num(Prop(layer, "end"));
                    if (start is null || start < 0 || start > 1) errors.Add($"layers[{index}].start is invalid");
                    if (end is null || end < 0 || end > 1) errors.Add($"layers[{index}].end is invalid");
                    if (start is not null && end is not null && end <= start)
                        errors.Add("layer end must be greater than start");
                }
            }
            if (Prop(raw, "resultAt") is { } resultAt)
            {
                var value = Num(resultAt);
                if (value is null || value < 0 || value > 1) errors.Add("resultAt must be 0..1");
            }
        }

        private void ValidateAssets()
        {
            if (_manifestId is null) return;
            var seen = new HashSet<string>(StringComparer.Ordinal);
            foreach (var entry in _entityOrder)
            {
                WalkStrings(entry.Entity, (value, path) =>
                {
                    if (!value.StartsWith(_manifestId + ":", StringComparison.Ordinal)) return;
                    if (!seen.Add(value)) return;
                    _assetRefs.Add((value, entry.FilePath, path));
                });
            }
            foreach (var (key, file, path) in _assetRefs)
            {
                var rest = key[(_manifestId.Length + 1)..];
                var dot = rest.IndexOf('.');
                if (dot <= 0)
                {
                    AddWarning("INVALID_ASSET_KEY", $"asset key must be <prefix>.<name>: {key}", file, path);
                    continue;
                }
                var prefix = rest[..dot];
                var name = rest[(dot + 1)..];
                if (!AssetDirs.TryGetValue(prefix, out var dir))
                {
                    AddWarning("INVALID_ASSET_KEY", $"unknown asset prefix \"{prefix}\" in {key}", file, path);
                    continue;
                }
                if (!Regex.IsMatch(name, "^[a-z][a-z0-9_]*$"))
                {
                    AddWarning("INVALID_ASSET_KEY", $"asset name must be snake_case: {key}", file, path);
                    continue;
                }
                var exts = prefix == "animation" ? AnimationAssetExts : AssetExts;
                var found = exts.Any(ext => File.Exists(Path.Combine(_packRoot, "assets", dir, name + ext)));
                if (!found)
                {
                    AddWarning("ASSET_MISSING", $"no asset file for {key} (looked in assets/{dir}/)", file, path);
                }
            }
        }

        private PackValidationResult BuildResult()
        {
            var counts = Kinds.Select(entry => (entry.Kind, _counts[entry.Kind])).ToList();
            return new PackValidationResult
            {
                Ok = _errors.Count == 0,
                Pack = _manifestId,
                Version = _manifestVersion,
                Counts = counts,
                TotalEntities = counts.Sum(entry => entry.Item2),
                Animations = _animations.Count,
                AssetRefs = _assetRefs.Count,
                Errors = _errors,
                Warnings = _warnings,
            };
        }
    }
}
