using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

public sealed class ResolvedSpellTargeting
{
    public string SpellId { get; init; } = "";
    public List<string> Targets { get; init; } = new();
    public List<JsonObject> Aims { get; init; } = new();
    public JsonObject? Area { get; init; }
    public JsonObject? AreaSnapshot { get; init; }
    public string SelfId { get; init; } = "";
    public string? FirstTarget => Targets.Count > 0 ? Targets[0] : null;
    public JsonObject Args { get; init; } = new();
    public JsonObject SpellToken { get; init; } = new();
    public JsonObject? ItemToken { get; init; }
    public Dictionary<string, JsonNode?> BaseVariables()
    {
        var variables = new Dictionary<string, JsonNode?>
        {
            ["spell"] = SpellToken.DeepClone(),
            ["targets"] = new JsonArray(Targets.Select(id => (JsonNode?)JsonValue.Create(id)).ToArray()),
            ["area"] = Area?.DeepClone(),
        };
        if (ItemToken is not null) variables["item"] = ItemToken.DeepClone();
        return variables;
    }

    public JsonObject ToJson()
    {
        return new JsonObject
        {
            ["spellId"] = SpellId,
            ["targets"] = new JsonArray(Targets.Select(id => (JsonNode?)JsonValue.Create(id)).ToArray()),
            ["aims"] = new JsonArray(Aims.Select(a => (JsonNode?)a.DeepClone()).ToArray()),
            ["area"] = Area?.DeepClone(),
            ["areaSnapshot"] = AreaSnapshot?.DeepClone(),
            ["tokens"] = new JsonObject
            {
                ["self"] = SelfId,
                ["target"] = FirstTarget,
                ["targets"] = new JsonArray(Targets.Select(id => (JsonNode?)JsonValue.Create(id)).ToArray()),
                ["area"] = Area?.DeepClone(),
                ["args"] = Args.DeepClone(),
                ["spell"] = SpellToken.DeepClone(),
            },
        };
    }
}

public sealed class SpellTargetingResult
{
    public bool Ok { get; init; }
    public string Reason { get; init; } = "";
    public ResolvedSpellTargeting? Targeting { get; init; }
}

public static class SpellsTargeting
{
    private sealed class CasterInfo
    {
        public int CasterLevel { get; init; }
        public string? SourceId { get; init; }
        public int AbilityMod { get; init; }
    }

    private static JsonNode? LookupPath(JsonNode? value, string[] segments)
    {
        var current = value;
        foreach (var segment in segments)
        {
            if (current is not JsonObject obj || !obj.ContainsKey(segment)) return null;
            current = obj[segment];
        }
        return current;
    }

    private static Func<string, (string? UnitId, JsonObject? Cell)?> MakeResolver(string self, string? target, List<string> targets, JsonObject args)
    {
        return reference =>
        {
            if (!reference.StartsWith('$')) return null;
            var parts = reference[1..].Split('.');
            var root = parts[0];
            var segments = parts.Skip(1).ToArray();
            JsonNode? raw;
            switch (root)
            {
                case "self": raw = JsonValue.Create(self); break;
                case "source": raw = JsonValue.Create(self); break;
                case "target": raw = target is null ? null : JsonValue.Create(target); break;
                case "targets":
                    raw = null;
                    break;
                case "args": raw = segments.Length == 0 ? args : LookupPath(args, segments); break;
                default: return null;
            }
            if (root == "targets")
            {
                if (segments.Length > 0)
                {
                    if (!int.TryParse(segments[0], out var index) || index < 0) return null;
                    raw = index < targets.Count ? JsonValue.Create(targets[index]) : null;
                }
                else
                {
                    raw = new JsonArray(targets.Select(id => (JsonNode?)JsonValue.Create(id)).ToArray());
                }
            }
            string? text = null;
            if (raw is JsonValue jv)
            {
                if (jv.TryGetValue<string>(out var s)) text = s;
                else if (jv.TryGetValue<System.Text.Json.JsonElement>(out var el) && el.ValueKind == System.Text.Json.JsonValueKind.String) text = el.GetString();
            }
            if (text is not null) return (text, null);
            if (raw is JsonObject record && record.ContainsKey("x") && record.ContainsKey("y"))
            {
                var x = J.Num(record, "x", double.NaN);
                var y = J.Num(record, "y", double.NaN);
                if (!double.IsNaN(x) && !double.IsNaN(y) && Math.Truncate(x) == x && Math.Truncate(y) == y && x >= 0 && y >= 0)
                {
                    var cell = new JsonObject { ["x"] = x, ["y"] = y };
                    if (record.ContainsKey("z") && record["z"] is not null)
                    {
                        var z = J.Num(record, "z", double.NaN);
                        if (!double.IsNaN(z)) cell["z"] = z;
                    }
                    return (null, cell);
                }
            }
            return null;
        };
    }

    private static CasterInfo CasterSpellInfo(JsonObject caster, JsonObject request)
    {
        var casterLevel = request.ContainsKey("casterLevel") && request["casterLevel"] is not null ? (int?)J.Int(request, "casterLevel") : null;
        var sourceId = J.StrOrNull(request, "sourceId");
        string? ability = null;
        if (J.Str(caster, "tier") == "character")
        {
            casterLevel ??= Derive.TotalLevel(caster);
            var spellcasting = J.GetObj(caster, "spellcasting");
            if (spellcasting is not null)
            {
                var sources = J.ArrAt(spellcasting, "sources").OfType<JsonObject>().ToList();
                JsonObject? source = null;
                if (!string.IsNullOrEmpty(sourceId))
                {
                    source = sources.FirstOrDefault(entry => J.Str(entry, "classId") == sourceId);
                }
                source ??= sources.Count > 0 ? sources[0] : null;
                if (source is not null)
                {
                    if (sourceId is null) sourceId = J.Str(source, "classId");
                    ability = J.StrOrNull(source, "ability");
                }
            }
        }
        else
        {
            casterLevel ??= 1;
            var spellcasting = J.GetObj(caster, "spellcasting");
            if (spellcasting is not null) ability = J.StrOrNull(spellcasting, "ability");
        }
        var abilityMod = request.ContainsKey("abilityMod") && request["abilityMod"] is not null
            ? J.Int(request, "abilityMod")
            : (ability is not null ? Derive.AbilityModValue(caster, ability) : 0);
        return new CasterInfo { CasterLevel = casterLevel ?? 1, SourceId = sourceId, AbilityMod = abilityMod };
    }

    private static SpellTargetingResult Fail(string reason) => new() { Ok = false, Reason = reason };

    public static SpellTargetingResult ResolveSpellTargeting(JsonObject state, JsonObject spell, JsonObject request, MapRegistry maps)
    {
        var casterId = J.Str(request, "casterId");
        var caster = GridRules.FindUnit(state, casterId);
        if (caster is null || !Derive.IsCreature(caster) || J.Str(caster, "status") != "active") return Fail("CAST_TARGET_INVALID");
        var spellLevel = J.Int(spell, "level");
        int slotLevel;
        if (spellLevel == 0)
        {
            if (request.ContainsKey("slotLevel") && request["slotLevel"] is not null && J.Int(request, "slotLevel") != 0) return Fail("SLOT_LEVEL_INVALID");
            slotLevel = 0;
        }
        else
        {
            slotLevel = request.ContainsKey("slotLevel") && request["slotLevel"] is not null ? J.Int(request, "slotLevel") : spellLevel;
        }
        if (slotLevel < spellLevel || slotLevel > 9) return Fail("SLOT_LEVEL_INVALID");
        var info = CasterSpellInfo(caster, request);
        var map = GridRules.LocateGrid(state, maps);
        if (map is null) return Fail("MAP_UNAVAILABLE");
        var args = request.ContainsKey("args") && request["args"] is JsonObject requestArgs ? (JsonObject)requestArgs.DeepClone() : new JsonObject();
        var areaAim = J.GetObj(request, "areaAim");
        if (areaAim is not null)
        {
            var direction = J.StrOrNull(areaAim, "direction");
            if (!string.IsNullOrEmpty(direction)) args["direction"] = direction;
            if (areaAim.ContainsKey("axisDeg") && areaAim["axisDeg"] is not null) args["axisDeg"] = J.Int(areaAim, "axisDeg");
            if (areaAim.ContainsKey("elevationDeg") && areaAim["elevationDeg"] is not null) args["elevationDeg"] = J.Int(areaAim, "elevationDeg");
        }
        var targetingSpec = J.GetObj(spell, "targeting") ?? new JsonObject();
        var kind = J.Str(targetingSpec, "kind");
        var targets = new List<string>();
        var aims = new List<JsonObject>();
        JsonObject? area = null;
        JsonObject? areaSnapshot = null;
        var casterPosition = J.GetObj(caster, "position")!;

        if (kind == "self")
        {
        }
        else if (kind == "unit" || kind == "units")
        {
            var requestedAims = J.ArrAt(request, "aims").OfType<JsonObject>().ToList();
            if (kind == "unit" && requestedAims.Count != 1) return Fail("CAST_TARGET_INVALID");
            var maxTargets = targetingSpec.ContainsKey("maxTargets") && targetingSpec["maxTargets"] is not null ? J.Int(targetingSpec, "maxTargets") : 0;
            if (kind == "units" && (requestedAims.Count < 1 || requestedAims.Count > maxTargets)) return Fail("CAST_TARGET_INVALID");
            var seenTargets = new HashSet<string>();
            foreach (var requested in requestedAims)
            {
                var rangeFt = J.Num(targetingSpec, "rangeFt");
                var aim = SpellsAim.ResolveSpellAimPoint(state, map, casterPosition, spell, rangeFt, requested, true);
                if (aim is null) return Fail("OUT_OF_RANGE");
                aims.Add(aim);
                var blockedBy = J.GetObj(aim, "blockedBy");
                var blockedUnitId = blockedBy is not null && J.Str(blockedBy, "kind") == "unit" ? J.StrOrNull(blockedBy, "unitId") : null;
                var targetId = SpellsAim.ActiveCreatureIdsAtPosition(state, map, aim["impact"], blockedUnitId).FirstOrDefault();
                if (targetId is not null && (kind == "unit" || !seenTargets.Contains(targetId)))
                {
                    seenTargets.Add(targetId);
                    targets.Add(targetId);
                }
            }
        }
        else
        {
            var areaSpec = J.GetObj(targetingSpec, "area");
            if (areaSpec is null) return Fail("CAST_TARGET_INVALID");
            var baseZ = map.Layers.OrderBy(layer => layer.Z).Select(layer => (int?)layer.Z).FirstOrDefault() ?? 1;
            var casterZ = GamePositionZ(casterPosition);
            var resolveRef = MakeResolver(J.Str(caster, "id"), null, new List<string>(), args);
            var specOrigin = J.GetObj(areaSpec, "origin") ?? new JsonObject();
            JsonObject? requested = null;
            var originKind = J.Str(specOrigin, "kind");
            if (originKind == "selected")
            {
                var raw = areaAim is null ? null : J.GetObj(areaAim, "origin");
                if (raw is null) return Fail("AREA_AIM_REQUIRED");
                requested = new JsonObject
                {
                    ["x"] = J.Num(raw, "x"),
                    ["y"] = J.Num(raw, "y"),
                    ["z"] = raw.ContainsKey("z") && raw["z"] is not null ? J.Num(raw, "z") : casterZ,
                };
            }
            else if (originKind == "self")
            {
                requested = AimSpace.AimPoint(casterPosition);
            }
            else if (originKind == "unit")
            {
                var unitRef = J.GetObj(J.GetObj(specOrigin, "unit"), "ref");
                var resolvedRef = resolveRef(J.NodeStr(unitRef));
                if (resolvedRef is null || resolvedRef.Value.UnitId is null) return Fail("AREA_ORIGIN_INVALID");
                var originUnit = GridRules.FindUnit(state, resolvedRef.Value.UnitId);
                if (originUnit is null) return Fail("AREA_ORIGIN_INVALID");
                requested = AimSpace.AimPoint(J.GetObj(originUnit, "position"));
            }
            else
            {
                var cell = J.GetObj(specOrigin, "cell") ?? new JsonObject();
                requested = new JsonObject
                {
                    ["x"] = J.Num(cell, "x"),
                    ["y"] = J.Num(cell, "y"),
                    ["z"] = cell.ContainsKey("z") && cell["z"] is not null ? J.Num(cell, "z") : baseZ,
                };
            }
            var rangeFt = areaSpec.ContainsKey("rangeFt") && areaSpec["rangeFt"] is not null ? J.Num(areaSpec, "rangeFt") : 0;
            var aim = SpellsAim.ResolveSpellAimPoint(state, map, casterPosition, spell, rangeFt, requested, true);
            if (aim is null) return Fail("OUT_OF_RANGE");
            aims.Add(aim);
            var correctedOrigin = J.GetObj(aim, "impact")!;
            args["point"] = correctedOrigin.DeepClone();
            var areaContext = new DndAreaContext
            {
                Maps = maps,
                SelfId = J.Str(caster, "id"),
                ResolveRef = resolveRef,
                AimedDirection = areaAim is null ? null : J.StrOrNull(areaAim, "direction"),
                AimedAxisDeg = areaAim is not null && areaAim.ContainsKey("axisDeg") && areaAim["axisDeg"] is not null ? J.Int(areaAim, "axisDeg") : null,
                AimedElevationDeg = areaAim is not null && areaAim.ContainsKey("elevationDeg") && areaAim["elevationDeg"] is not null ? J.Int(areaAim, "elevationDeg") : null,
                TargetId = areaAim is null ? null : J.StrOrNull(areaAim, "targetId"),
                ResolvedOrigin = correctedOrigin,
            };
            var areaResult = AreaAdapter.Resolve(state, areaSpec, areaContext);
            if (!areaResult.Ok) return Fail(areaResult.Reason);
            area = areaResult.Context;
            areaSnapshot = areaResult.Snapshot;
        }

        var spellToken = new JsonObject
        {
            ["id"] = J.Str(spell, "id"),
            ["level"] = spellLevel,
            ["slotLevel"] = slotLevel,
            ["upcast"] = spellLevel == 0 ? 0 : slotLevel - spellLevel,
            ["casterLevel"] = info.CasterLevel,
            ["sourceId"] = info.SourceId,
            ["abilityMod"] = info.AbilityMod,
        };
        var resolved = new ResolvedSpellTargeting
        {
            SpellId = J.Str(spell, "id"),
            Targets = targets,
            Aims = aims,
            Area = area,
            AreaSnapshot = areaSnapshot,
            SelfId = J.Str(caster, "id"),
            Args = args,
            SpellToken = spellToken,
        };
        return new SpellTargetingResult { Ok = true, Targeting = resolved };
    }

    /// <summary>物品使用目标解析：沿用同一瞄准/区域管线，无环位/VSM 限制，令牌为使用者与 $item。</summary>
    public static SpellTargetingResult ResolveItemTargeting(JsonObject state, JsonObject use, JsonObject itemToken, JsonObject request, MapRegistry maps)
    {
        var userId = J.Str(request, "unitId");
        var user = GridRules.FindUnit(state, userId);
        if (user is null || !Derive.IsCreature(user) || J.Str(user, "status") != "active") return Fail("CAST_TARGET_INVALID");
        var map = GridRules.LocateGrid(state, maps);
        if (map is null) return Fail("MAP_UNAVAILABLE");
        var args = request.ContainsKey("args") && request["args"] is JsonObject requestArgs ? (JsonObject)requestArgs.DeepClone() : new JsonObject();
        var areaAim = J.GetObj(request, "areaAim");
        if (areaAim is not null)
        {
            var direction = J.StrOrNull(areaAim, "direction");
            if (!string.IsNullOrEmpty(direction)) args["direction"] = direction;
            if (areaAim.ContainsKey("axisDeg") && areaAim["axisDeg"] is not null) args["axisDeg"] = J.Int(areaAim, "axisDeg");
            if (areaAim.ContainsKey("elevationDeg") && areaAim["elevationDeg"] is not null) args["elevationDeg"] = J.Int(areaAim, "elevationDeg");
        }
        var targetingSpec = J.GetObj(use, "targeting") ?? new JsonObject();
        var kind = J.Str(targetingSpec, "kind");
        var targets = new List<string>();
        var aims = new List<JsonObject>();
        JsonObject? area = null;
        JsonObject? areaSnapshot = null;
        var userPosition = J.GetObj(user, "position")!;
        if (kind == "self")
        {
        }
        else if (kind == "unit" || kind == "units")
        {
            var requestedAims = J.ArrAt(request, "aims").OfType<JsonObject>().ToList();
            if (kind == "unit" && requestedAims.Count != 1) return Fail("CAST_TARGET_INVALID");
            var maxTargets = targetingSpec.ContainsKey("maxTargets") && targetingSpec["maxTargets"] is not null ? J.Int(targetingSpec, "maxTargets") : 0;
            if (kind == "units" && (requestedAims.Count < 1 || requestedAims.Count > maxTargets)) return Fail("CAST_TARGET_INVALID");
            var seenTargets = new HashSet<string>();
            foreach (var requested in requestedAims)
            {
                var rangeFt = targetingSpec.ContainsKey("rangeFt") && targetingSpec["rangeFt"] is not null ? J.Num(targetingSpec, "rangeFt") : 0;
                var aim = SpellsAim.ResolveSpellAimPoint(state, map, userPosition, use, rangeFt, requested, true);
                if (aim is null) return Fail("OUT_OF_RANGE");
                aims.Add(aim);
                var blockedBy = J.GetObj(aim, "blockedBy");
                var blockedUnitId = blockedBy is not null && J.Str(blockedBy, "kind") == "unit" ? J.StrOrNull(blockedBy, "unitId") : null;
                var targetId = SpellsAim.ActiveCreatureIdsAtPosition(state, map, aim["impact"], blockedUnitId).FirstOrDefault();
                if (targetId is not null && (kind == "unit" || !seenTargets.Contains(targetId)))
                {
                    seenTargets.Add(targetId);
                    targets.Add(targetId);
                }
            }
        }
        else if (kind == "area")
        {
            var areaSpec = J.GetObj(targetingSpec, "area");
            if (areaSpec is null) return Fail("CAST_TARGET_INVALID");
            var baseZ = map.Layers.OrderBy(layer => layer.Z).Select(layer => (int?)layer.Z).FirstOrDefault() ?? 1;
            var casterZ = GamePositionZ(userPosition);
            var resolveRef = MakeResolver(userId, null, new List<string>(), args);
            var specOrigin = J.GetObj(areaSpec, "origin") ?? new JsonObject();
            JsonObject? requested = null;
            var originKind = J.Str(specOrigin, "kind");
            if (originKind == "selected")
            {
                var raw = areaAim is null ? null : J.GetObj(areaAim, "origin");
                if (raw is null) return Fail("AREA_AIM_REQUIRED");
                requested = new JsonObject
                {
                    ["x"] = J.Num(raw, "x"),
                    ["y"] = J.Num(raw, "y"),
                    ["z"] = raw.ContainsKey("z") && raw["z"] is not null ? J.Num(raw, "z") : casterZ,
                };
            }
            else if (originKind == "self")
            {
                requested = AimSpace.AimPoint(userPosition);
            }
            else if (originKind == "unit")
            {
                var unitRef = J.GetObj(J.GetObj(specOrigin, "unit"), "ref");
                var resolvedRef = resolveRef(J.NodeStr(unitRef));
                if (resolvedRef is null || resolvedRef.Value.UnitId is null) return Fail("AREA_ORIGIN_INVALID");
                var originUnit = GridRules.FindUnit(state, resolvedRef.Value.UnitId);
                if (originUnit is null) return Fail("AREA_ORIGIN_INVALID");
                requested = AimSpace.AimPoint(J.GetObj(originUnit, "position"));
            }
            else
            {
                var cell = J.GetObj(specOrigin, "cell") ?? new JsonObject();
                requested = new JsonObject
                {
                    ["x"] = J.Num(cell, "x"),
                    ["y"] = J.Num(cell, "y"),
                    ["z"] = cell.ContainsKey("z") && cell["z"] is not null ? J.Num(cell, "z") : baseZ,
                };
            }
            var rangeFt = areaSpec.ContainsKey("rangeFt") && areaSpec["rangeFt"] is not null ? J.Num(areaSpec, "rangeFt") : 0;
            var aim = SpellsAim.ResolveSpellAimPoint(state, map, userPosition, use, rangeFt, requested, true);
            if (aim is null) return Fail("OUT_OF_RANGE");
            aims.Add(aim);
            var correctedOrigin = J.GetObj(aim, "impact")!;
            args["point"] = correctedOrigin.DeepClone();
            var areaContext = new DndAreaContext
            {
                Maps = maps,
                SelfId = userId,
                ResolveRef = resolveRef,
                AimedDirection = areaAim is null ? null : J.StrOrNull(areaAim, "direction"),
                AimedAxisDeg = areaAim is not null && areaAim.ContainsKey("axisDeg") && areaAim["axisDeg"] is not null ? J.Int(areaAim, "axisDeg") : null,
                AimedElevationDeg = areaAim is not null && areaAim.ContainsKey("elevationDeg") && areaAim["elevationDeg"] is not null ? J.Int(areaAim, "elevationDeg") : null,
                TargetId = areaAim is null ? null : J.StrOrNull(areaAim, "targetId"),
                ResolvedOrigin = correctedOrigin,
            };
            var areaResult = AreaAdapter.Resolve(state, areaSpec, areaContext);
            if (!areaResult.Ok) return Fail(areaResult.Reason);
            area = areaResult.Context;
            areaSnapshot = areaResult.Snapshot;
        }
        else
        {
            return Fail("CAST_TARGET_INVALID");
        }
        return new SpellTargetingResult
        {
            Ok = true,
            Targeting = new ResolvedSpellTargeting
            {
                SpellId = "",
                Targets = targets,
                Aims = aims,
                Area = area,
                AreaSnapshot = areaSnapshot,
                SelfId = userId,
                Args = args,
                SpellToken = new JsonObject(),
                ItemToken = itemToken,
            },
        };
    }

    private static double GamePositionZ(JsonNode? position) => GridRules.ZOf(position);
}
