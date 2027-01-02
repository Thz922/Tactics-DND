using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

public static class SpellsOptions
{
    private sealed class LegalGeometry
    {
        public List<string> Targets { get; set; } = new();
        public List<JsonObject> AreaOrigins { get; set; } = new();
        public List<JsonObject> RangeCells { get; set; } = new();
        public List<string> AreaCandidates { get; set; } = new();
        public List<JsonObject> Aims { get; set; } = new();
        public string EffectKind { get; set; } = "other";
    }

    internal static string InferEffectKind(JsonObject spell)
    {
        var harm = false;
        var heal = false;
        void Visit(JsonNode? actionsNode)
        {
            foreach (var action in (actionsNode as JsonArray ?? new JsonArray()).OfType<JsonObject>())
            {
                var op = J.Str(action, "op");
                if (op == "damage") harm = true;
                else if (op == "heal") heal = true;
                else if (op == "forEach") Visit(action["actions"]);
            }
        }
        foreach (var clause in J.ArrAt(spell, "effects").OfType<JsonObject>())
        {
            if (clause["actions"] is JsonArray actions) Visit(actions);
        }
        return harm ? "harm" : heal ? "heal" : "other";
    }

    private static List<string> AreaCandidatesFor(JsonObject state, JsonObject actor, JsonObject spell)
    {
        var targeting = J.GetObj(spell, "targeting") ?? new JsonObject();
        if (J.Str(targeting, "kind") != "area") return new List<string>();
        var area = J.GetObj(targeting, "area") ?? new JsonObject();
        var affects = J.Str(area, "affects", "all");
        var actorFaction = J.Str(actor, "faction");
        var result = new List<string>();
        foreach (var unit in J.ArrAt(state, "units").OfType<JsonObject>())
        {
            if (!Derive.IsCreature(unit) || J.Str(unit, "status") != "active") continue;
            var hostile = J.Str(unit, "faction") != actorFaction;
            if (affects == "allies" && hostile) continue;
            if (affects == "enemies" && !hostile) continue;
            result.Add(J.Str(unit, "id"));
        }
        result.Sort(StringComparer.Ordinal);
        return result;
    }

    private static LegalGeometry LegalGeometryFor(JsonObject state, JsonObject actor, JsonObject spell, MapRegistry maps)
    {
        var geometry = new LegalGeometry { EffectKind = InferEffectKind(spell) };
        var targeting = J.GetObj(spell, "targeting") ?? new JsonObject();
        var kind = J.Str(targeting, "kind");
        if (kind == "self") return geometry;
        var map = GridRules.LocateGrid(state, maps);
        if (map is null) return geometry;
        var casterPosition = J.GetObj(actor, "position");
        if (kind == "unit" || kind == "units")
        {
            var rangeFt = J.Num(targeting, "rangeFt");
            var cells = SpellsAim.SpellIdealCells(state, map, casterPosition, spell, rangeFt, true);
            geometry.Aims = SpellsAim.SpellAimOptions(state, map, casterPosition, spell, rangeFt, cells, true).Aims;
            geometry.RangeCells = geometry.Aims.Select(aim => (JsonObject)J.GetObj(aim, "requested")!.DeepClone()).ToList();
            var targetSet = new HashSet<string>(geometry.Aims.SelectMany(aim => J.ArrAt(aim, "targetIds").Select(id => J.NodeStr(id))));
            geometry.Targets = J.ArrAt(state, "units").OfType<JsonObject>()
                .Where(unit => Derive.IsCreature(unit) && J.Str(unit, "status") == "active" && targetSet.Contains(J.Str(unit, "id")))
                .Select(unit => J.Str(unit, "id")).ToList();
            return geometry;
        }
        geometry.AreaCandidates = AreaCandidatesFor(state, actor, spell);
        var area = J.GetObj(targeting, "area") ?? new JsonObject();
        var origin = J.GetObj(area, "origin") ?? new JsonObject();
        if (J.Str(origin, "kind") == "selected")
        {
            var rangeFt = area.ContainsKey("rangeFt") && area["rangeFt"] is not null ? J.Num(area, "rangeFt") : 0;
            var cells = SpellsAim.SpellIdealCells(state, map, casterPosition, spell, rangeFt, true);
            geometry.Aims = SpellsAim.SpellAimOptions(state, map, casterPosition, spell, rangeFt, cells, true).Aims;
            geometry.AreaOrigins = geometry.Aims.Select(aim => (JsonObject)J.GetObj(aim, "requested")!.DeepClone()).ToList();
        }
        return geometry;
    }

    private static string? TargetingProblem(JsonObject spell, LegalGeometry geometry)
    {
        var targeting = J.GetObj(spell, "targeting") ?? new JsonObject();
        var kind = J.Str(targeting, "kind");
        if ((kind == "unit" || kind == "units") && geometry.Aims.Count == 0) return "NO_VALID_AIM";
        if (kind == "area" && J.Str(J.GetObj(J.GetObj(targeting, "area"), "origin"), "kind") == "selected" && geometry.AreaOrigins.Count == 0) return "NO_VALID_ORIGIN";
        return null;
    }

    private static string? BaseProblem(JsonObject actor, JsonObject spell)
    {
        var castingKind = J.Str(J.GetObj(spell, "castingTime"), "kind");
        var economy = J.GetObj(actor, "economy") ?? new JsonObject();
        if (castingKind == "reaction") return "SPELL_CASTING_TIME_UNSUPPORTED";
        if (castingKind == "action" && !J.Bool(economy, "action")) return "NO_ACTION";
        if (castingKind == "bonusAction" && !J.Bool(economy, "bonusAction")) return "NO_BONUS_ACTION";
        var vsm = SpellsVsm.CheckSpellComponents(actor, spell);
        if (!vsm.Ok) return vsm.Reason ?? "VSM_FAILED";
        return null;
    }

    private static JsonObject? InferResolution(JsonObject spell)
    {
        JsonObject? Visit(JsonNode? actionsNode)
        {
            foreach (var action in (actionsNode as JsonArray ?? new JsonArray()).OfType<JsonObject>())
            {
                if (J.Str(action, "op") == "damage" && action["resolution"] is JsonObject resolution)
                {
                    if (J.Str(resolution, "kind") == "attack")
                    {
                        return new JsonObject { ["kind"] = "attack", ["ability"] = null, ["onSuccess"] = null };
                    }
                    return new JsonObject
                    {
                        ["kind"] = "save",
                        ["ability"] = resolution["ability"]?.DeepClone(),
                        ["onSuccess"] = resolution.ContainsKey("onSuccess") ? resolution["onSuccess"]?.DeepClone() : null,
                    };
                }
                if (J.Str(action, "op") == "forEach")
                {
                    var nested = Visit(action["actions"]);
                    if (nested is not null) return nested;
                }
            }
            return null;
        }
        foreach (var clause in J.ArrAt(spell, "effects").OfType<JsonObject>())
        {
            if (clause["actions"] is not JsonArray actions) continue;
            var found = Visit(actions);
            if (found is not null) return found;
        }
        return null;
    }

    internal static JsonObject? OptionArea(JsonObject spell)
    {
        var targeting = J.GetObj(spell, "targeting") ?? new JsonObject();
        if (J.Str(targeting, "kind") != "area") return null;
        var area = J.GetObj(targeting, "area") ?? new JsonObject();
        var shape = J.Str(area, "shape");
        bool IsRadius = shape is "sphere" or "cylinder" or "emanation";
        var result = new JsonObject
        {
            ["shape"] = shape,
            ["radiusFt"] = IsRadius ? area["radiusFt"]?.DeepClone() : null,
            ["sizeFt"] = shape == "cube" ? area["sizeFt"]?.DeepClone() : null,
            ["lengthFt"] = shape is "cone" or "line" ? area["lengthFt"]?.DeepClone() : null,
            ["widthFt"] = shape == "line" ? (area.ContainsKey("widthFt") && area["widthFt"] is not null ? area["widthFt"]!.DeepClone() : 5) : null,
            ["heightFt"] = shape == "cylinder" ? area["heightFt"]?.DeepClone() : null,
            ["affects"] = J.Str(area, "affects", "all"),
            ["originKind"] = J.Str(J.GetObj(area, "origin"), "kind"),
        };
        if (shape == "cube")
        {
            var direction = J.StrOrNull(area, "direction");
            result["direction"] = direction == "aimed" ? null : direction;
            result["directionMode"] = direction == "aimed" ? "aimed" : "fixed";
            result["axisDeg"] = null;
            result["axisMode"] = null;
            result["elevationDeg"] = null;
            result["spreadDeg"] = null;
            result["includeOrigin"] = false;
            result["metric"] = null;
            return result;
        }
        if (shape is "cone" or "line")
        {
            var axisRaw = area["axisDeg"];
            var isNumber = axisRaw is JsonValue && !(axisRaw is JsonValue jv && (jv.TryGetValue<string>(out _) || (jv.TryGetValue<System.Text.Json.JsonElement>(out var el) && el.ValueKind == System.Text.Json.JsonValueKind.String)));
            result["direction"] = null;
            result["directionMode"] = null;
            result["axisDeg"] = isNumber ? axisRaw!.DeepClone() : null;
            result["axisMode"] = isNumber ? "fixed" : axisRaw?.DeepClone();
            result["elevationDeg"] = area.ContainsKey("elevationDeg") && area["elevationDeg"] is not null ? area["elevationDeg"]!.DeepClone() : 0;
            result["spreadDeg"] = shape == "cone" ? area["spreadDeg"]?.DeepClone() : null;
            result["includeOrigin"] = area.ContainsKey("includeOrigin") && area["includeOrigin"] is not null && J.Bool(area, "includeOrigin");
            result["metric"] = null;
            return result;
        }
        result["direction"] = null;
        result["directionMode"] = null;
        result["axisDeg"] = null;
        result["axisMode"] = null;
        result["elevationDeg"] = null;
        result["spreadDeg"] = null;
        result["includeOrigin"] = false;
        result["metric"] = IsRadius ? (J.StrOrNull(area, "metric") ?? "euclidean") : null;
        return result;
    }

    private static JsonObject OptionFor(JsonObject spell, string sourceId, JsonArray slotOptions, string? disabledReason, LegalGeometry geometry)
    {
        var targeting = J.GetObj(spell, "targeting") ?? new JsonObject();
        var kind = J.Str(targeting, "kind");
        var components = J.GetObj(spell, "components") ?? new JsonObject();
        var material = J.GetObj(components, "material");
        var duration = J.GetObj(spell, "duration") ?? new JsonObject();
        var durationKind = J.Str(duration, "kind");
        var areaSpec = J.GetObj(targeting, "area");
        double? rangeFt = null;
        if (kind is "unit" or "units") rangeFt = J.Num(targeting, "rangeFt");
        else if (kind == "area") rangeFt = areaSpec is not null && areaSpec.ContainsKey("rangeFt") && areaSpec["rangeFt"] is not null ? J.Num(areaSpec, "rangeFt") : null;
        return new JsonObject
        {
            ["spellId"] = J.Str(spell, "id"),
            ["name"] = J.Str(spell, "name"),
            ["description"] = J.StrOrNull(spell, "description"),
            ["school"] = J.Str(spell, "school"),
            ["baseLevel"] = J.Int(spell, "level"),
            ["castingTime"] = J.Str(J.GetObj(spell, "castingTime"), "kind"),
            ["sourceId"] = sourceId,
            ["available"] = disabledReason is null,
            ["disabledReason"] = disabledReason,
            ["components"] = new JsonObject
            {
                ["verbal"] = J.Bool(components, "verbal"),
                ["somatic"] = J.Bool(components, "somatic"),
                ["materialText"] = material is null ? null : J.StrOrNull(material, "text"),
                ["materialCostGp"] = material is null || !material.ContainsKey("costGp") || material["costGp"] is null ? null : J.Int(material, "costGp"),
            },
            ["duration"] = new JsonObject
            {
                ["kind"] = durationKind,
                ["amount"] = durationKind == "timed" ? duration["amount"]?.DeepClone() : null,
                ["unit"] = durationKind == "timed" ? duration["unit"]?.DeepClone() : null,
            },
            ["concentration"] = J.Bool(spell, "concentration"),
            ["ritual"] = J.Bool(spell, "ritual"),
            ["targeting"] = new JsonObject
            {
                ["kind"] = kind,
                ["maxTargets"] = kind == "units" ? J.Int(targeting, "maxTargets") : null,
                ["rangeFt"] = rangeFt,
            },
            ["area"] = OptionArea(spell),
            ["resolution"] = InferResolution(spell),
            ["effectKind"] = geometry.EffectKind,
            ["slotOptions"] = slotOptions.DeepClone(),
            ["rangeCells"] = new JsonArray(geometry.RangeCells.Select(c => (JsonNode?)c.DeepClone()).ToArray()),
            ["targets"] = new JsonArray(geometry.Targets.Select(id => (JsonNode?)JsonValue.Create(id)).ToArray()),
            ["areaOrigins"] = new JsonArray(geometry.AreaOrigins.Select(c => (JsonNode?)c.DeepClone()).ToArray()),
            ["areaCandidates"] = new JsonArray(geometry.AreaCandidates.Select(id => (JsonNode?)JsonValue.Create(id)).ToArray()),
            ["aims"] = new JsonArray(geometry.Aims.Select(a => (JsonNode?)a.DeepClone()).ToArray()),
        };
    }

    public static JsonArray BuildSpellOptions(JsonObject state, JsonObject actor, MapRegistry maps, DefinitionRegistry? spells)
    {
        var options = new JsonArray();
        if (spells is null || J.Str(actor, "tier") != "character" || J.GetObj(actor, "spellcasting") is null) return options;
        var spellcasting = J.GetObj(actor, "spellcasting")!;
        foreach (var source in J.ArrAt(spellcasting, "sources").OfType<JsonObject>())
        {
            foreach (var spellId in SpellsAccess.SourceSpellIds(source))
            {
                var spell = spells.Get(spellId);
                if (spell is null) continue;
                var castingKind = J.Str(J.GetObj(spell, "castingTime"), "kind");
                if (castingKind is not ("action" or "bonusAction" or "reaction")) continue;
                var geometry = LegalGeometryFor(state, actor, spell, maps);
                var baseProblem = BaseProblem(actor, spell);
                var targetProblem = TargetingProblem(spell, geometry);
                var sharedProblem = baseProblem ?? targetProblem;
                var slotOptions = new JsonArray();
                var spellLevel = J.Int(spell, "level");
                if (spellLevel == 0)
                {
                    slotOptions.Add(new JsonObject
                    {
                        ["poolId"] = null,
                        ["slotLevel"] = 0,
                        ["upcast"] = 0,
                        ["remaining"] = 0,
                        ["available"] = sharedProblem is null,
                        ["disabledReason"] = sharedProblem,
                    });
                }
                else
                {
                    var availableSlots = new List<(string PoolId, int SlotLevel, int Remaining)>();
                    foreach (var pool in J.ArrAt(spellcasting, "slots").OfType<JsonObject>())
                    {
                        foreach (var entry in J.ArrAt(pool, "levels").OfType<JsonObject>())
                        {
                            if (J.Int(entry, "level") >= spellLevel)
                            {
                                availableSlots.Add((J.Str(pool, "id"), J.Int(entry, "level"), Math.Max(0, J.Int(entry, "max") - J.Int(entry, "used"))));
                            }
                        }
                    }
                    availableSlots = availableSlots.OrderBy(s => s.SlotLevel).ThenBy(s => s.PoolId, StringComparer.Ordinal).ToList();
                    if (availableSlots.Count == 0)
                    {
                        slotOptions.Add(new JsonObject
                        {
                            ["poolId"] = null,
                            ["slotLevel"] = spellLevel,
                            ["upcast"] = 0,
                            ["remaining"] = 0,
                            ["available"] = false,
                            ["disabledReason"] = sharedProblem ?? "NO_SLOT",
                        });
                    }
                    else
                    {
                        var economy = J.GetObj(actor, "economy") ?? new JsonObject();
                        var slotUsed = J.Bool(economy, "spellSlotUsed");
                        foreach (var slot in availableSlots)
                        {
                            var slotProblem = slot.Remaining <= 0 ? "NO_SLOT" : slotUsed ? "SPELL_SLOT_USED_THIS_TURN" : null;
                            var disabledReason = sharedProblem ?? slotProblem;
                            slotOptions.Add(new JsonObject
                            {
                                ["poolId"] = slot.PoolId,
                                ["slotLevel"] = slot.SlotLevel,
                                ["upcast"] = slot.SlotLevel - spellLevel,
                                ["remaining"] = slot.Remaining,
                                ["available"] = disabledReason is null,
                                ["disabledReason"] = disabledReason,
                            });
                        }
                    }
                }
                var firstAvailable = slotOptions.OfType<JsonObject>().FirstOrDefault(slot => J.Bool(slot, "available"));
                var disabled = firstAvailable is not null
                    ? null
                    : (slotOptions.Count > 0 && slotOptions[0] is JsonObject first && J.StrOrNull(first, "disabledReason") is { } reason
                        ? reason
                        : (sharedProblem ?? "NO_SLOT"));
                options.Add(OptionFor(spell, J.Str(source, "classId"), slotOptions, disabled, geometry));
            }
        }
        return options;
    }
}
