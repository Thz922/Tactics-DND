using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

public static class ItemUseRules
{
    private static JsonObject? BackpackFor(JsonObject unit, PackContent content)
    {
        if (J.GetObj(unit, "backpack") is JsonObject runtime) return runtime;
        if (J.Str(unit, "tier") != "character") return null;
        var definition = content.Characters.Get(J.Str(unit, "contentId"));
        return definition is null ? null : Inventory.InitializeBackpack(J.GetObj(definition, "backpack"), content.Items);
    }

    private static string EconomyOf(JsonObject use) => J.StrOrNull(use, "economy") ?? "action";

    private static string? DisabledReason(JsonObject actor, JsonObject entry, JsonObject? item, JsonObject? use)
    {
        if (item is null || use is null) return "ITEM_NOT_USABLE";
        if (Inventory.IsExhausted(entry, item)) return "ITEM_EXHAUSTED";
        var economy = J.GetObj(actor, "economy") ?? new JsonObject();
        var kind = EconomyOf(use);
        if (kind == "action" && !J.Bool(economy, "action")) return "NO_ACTION";
        if (kind == "bonusAction" && !J.Bool(economy, "bonusAction")) return "NO_BONUS_ACTION";
        if (kind is not ("action" or "bonusAction" or "free")) return "INVALID_ITEM_ECONOMY";
        return null;
    }

    private static JsonObject BuildGeometry(JsonObject state, JsonObject actor, JsonObject use, PackContent content, CompiledMap map)
    {
        var geometry = new JsonObject
        {
            ["rangeCells"] = new JsonArray(),
            ["targets"] = new JsonArray(),
            ["areaOrigins"] = new JsonArray(),
            ["areaCandidates"] = new JsonArray(),
            ["aims"] = new JsonArray(),
        };
        var targeting = J.GetObj(use, "targeting") ?? new JsonObject();
        var kind = J.Str(targeting, "kind");
        var actorPos = J.GetObj(actor, "position");
        if (actorPos is null) return geometry;
        if (kind is "unit" or "units")
        {
            var rangeFt = targeting.ContainsKey("rangeFt") && targeting["rangeFt"] is not null ? J.Num(targeting, "rangeFt") : 0;
            var cells = SpellsAim.SpellIdealCells(state, map, actorPos, use, rangeFt, true);
            var aims = SpellsAim.SpellAimOptions(state, map, actorPos, use, rangeFt, cells, true).Aims;
            geometry["aims"] = new JsonArray(aims.Select(aim => (JsonNode?)aim.DeepClone()).ToArray());
            geometry["rangeCells"] = new JsonArray(aims.Select(aim => (JsonNode?)J.GetObj(aim, "requested")!.DeepClone()).ToArray());
            var targetSet = new HashSet<string>(aims.SelectMany(aim => J.ArrAt(aim, "targetIds").Select(node => J.NodeStr(node))));
            var targets = J.ArrAt(state, "units").OfType<JsonObject>()
                .Where(unit => Derive.IsCreature(unit) && J.Str(unit, "status") == "active" && targetSet.Contains(J.Str(unit, "id")))
                .Select(unit => J.Str(unit, "id")).ToList();
            geometry["targets"] = new JsonArray(targets.Select(id => (JsonNode?)JsonValue.Create(id)).ToArray());
        }
        else if (kind == "area")
        {
            var area = J.GetObj(targeting, "area") ?? new JsonObject();
            var affects = J.Str(area, "affects", "all");
            var actorFaction = J.Str(actor, "faction");
            var candidates = new List<string>();
            foreach (var unit in J.ArrAt(state, "units").OfType<JsonObject>())
            {
                if (!Derive.IsCreature(unit) || J.Str(unit, "status") != "active") continue;
                var hostile = J.Str(unit, "faction") != actorFaction;
                if (affects == "allies" && hostile) continue;
                if (affects == "enemies" && !hostile) continue;
                candidates.Add(J.Str(unit, "id"));
            }
            candidates.Sort(StringComparer.Ordinal);
            geometry["areaCandidates"] = new JsonArray(candidates.Select(id => (JsonNode?)JsonValue.Create(id)).ToArray());
            var origin = J.GetObj(area, "origin") ?? new JsonObject();
            if (J.Str(origin, "kind") == "selected")
            {
                var rangeFt = area.ContainsKey("rangeFt") && area["rangeFt"] is not null ? J.Num(area, "rangeFt") : 0;
                var cells = SpellsAim.SpellIdealCells(state, map, actorPos, use, rangeFt, true);
                var aims = SpellsAim.SpellAimOptions(state, map, actorPos, use, rangeFt, cells, true).Aims;
                geometry["aims"] = new JsonArray(aims.Select(aim => (JsonNode?)aim.DeepClone()).ToArray());
                geometry["areaOrigins"] = new JsonArray(aims.Select(aim => (JsonNode?)J.GetObj(aim, "requested")!.DeepClone()).ToArray());
            }
        }
        return geometry;
    }

    private static string? TargetingProblem(JsonObject use, JsonObject geometry)
    {
        var targeting = J.GetObj(use, "targeting") ?? new JsonObject();
        var kind = J.Str(targeting, "kind");
        if (kind is "unit" or "units" && J.ArrAt(geometry, "aims").Count == 0) return "NO_VALID_AIM";
        if (kind == "area" && J.Str(J.GetObj(J.GetObj(targeting, "area"), "origin"), "kind") == "selected" &&
            J.ArrAt(geometry, "areaOrigins").Count == 0) return "NO_VALID_ORIGIN";
        return null;
    }

    public static JsonArray BuildOptions(JsonObject state, JsonObject actor, PackContent content)
    {
        var options = new JsonArray();
        var backpack = BackpackFor(actor, content);
        if (backpack is null) return options;
        var map = GridRules.LocateGrid(state, content.Maps);
        foreach (var reference in Inventory.Flatten(backpack))
        {
            var entry = reference.Entry;
            var itemId = J.Str(entry, "itemId");
            var item = content.Items.Get(itemId);
            var use = item is null ? null : J.GetObj(item, "use");
            var quantity = Math.Max(0, J.Int(entry, "quantity", 1));
            var usesRemaining = entry["usesRemaining"] is null ? (int?)null : J.Int(entry, "usesRemaining");
            var durability = entry["durability"] is null ? (int?)null : J.Int(entry, "durability");
            var maxDurability = entry["maxDurability"] is null ? (int?)null : J.Int(entry, "maxDurability");
            var disabledReason = DisabledReason(actor, entry, item, use);
            JsonObject geometry = new()
            {
                ["rangeCells"] = new JsonArray(),
                ["targets"] = new JsonArray(),
                ["areaOrigins"] = new JsonArray(),
                ["areaCandidates"] = new JsonArray(),
                ["aims"] = new JsonArray(),
            };
            if (item is not null && use is not null && map is not null)
            {
                geometry = BuildGeometry(state, actor, use, content, map);
                disabledReason ??= TargetingProblem(use, geometry);
            }
            var targeting = use is null ? null : J.GetObj(use, "targeting") ?? new JsonObject();
            var kind = targeting is null ? "" : J.Str(targeting, "kind");
            var areaSpec = targeting is null ? null : J.GetObj(targeting, "area");
            double? rangeFt = null;
            if (kind is "unit" or "units") rangeFt = targeting is not null && targeting.ContainsKey("rangeFt") && targeting["rangeFt"] is not null ? J.Num(targeting, "rangeFt") : 0;
            else if (kind == "area") rangeFt = areaSpec is not null && areaSpec.ContainsKey("rangeFt") && areaSpec["rangeFt"] is not null ? J.Num(areaSpec, "rangeFt") : null;
            var presentation = item is null ? null : J.GetObj(item, "presentation");
            options.Add(new JsonObject
            {
                ["itemId"] = itemId,
                ["name"] = item is null ? itemId : J.Str(item, "name"),
                ["description"] = item is null ? null : J.StrOrNull(item, "description"),
                ["icon"] = presentation is null ? null : J.StrOrNull(presentation, "icon"),
                ["category"] = item is null ? null : J.StrOrNull(item, "category"),
                ["entryPath"] = Inventory.PathArray(reference.Path),
                ["quantity"] = quantity,
                ["usesRemaining"] = usesRemaining,
                ["durability"] = durability,
                ["maxDurability"] = maxDurability,
                ["economy"] = use is null ? null : EconomyOf(use),
                ["available"] = disabledReason is null,
                ["disabledReason"] = disabledReason,
                ["targeting"] = new JsonObject
                {
                    ["kind"] = kind,
                    ["maxTargets"] = kind == "units" && targeting is not null ? J.Int(targeting, "maxTargets") : null,
                    ["rangeFt"] = rangeFt,
                },
                ["area"] = use is null ? null : SpellsOptions.OptionArea(use),
                ["effectKind"] = use is null ? null : SpellsOptions.InferEffectKind(use),
                ["rangeCells"] = J.ArrAt(geometry, "rangeCells").DeepClone(),
                ["targets"] = J.ArrAt(geometry, "targets").DeepClone(),
                ["areaOrigins"] = J.ArrAt(geometry, "areaOrigins").DeepClone(),
                ["areaCandidates"] = J.ArrAt(geometry, "areaCandidates").DeepClone(),
                ["aims"] = J.ArrAt(geometry, "aims").DeepClone(),
            });
        }
        return options;
    }

    private static bool HasNonNull(JsonObject cmd, string key) => cmd.ContainsKey(key) && cmd[key] is not null;

    public static RulesOutcome Apply(JsonObject state, JsonObject cmd, PackContent content)
    {
        var actor = TurnRules.ActiveUnit(state);
        if (actor is null || J.Str(actor, "status") != "active" || J.Str(actor, "id") != J.Str(cmd, "unitId")) return RulesOutcome.Reject("NOT_ACTIVE");
        var itemId = J.Str(cmd, "itemId");
        var backpack = BackpackFor(actor, content);
        if (backpack is null) return RulesOutcome.Reject("ITEM_NOT_FOUND");
        int[]? path = null;
        if (HasNonNull(cmd, "entryPath"))
        {
            path = Inventory.ReadPath(cmd["entryPath"]);
            if (path is null) return RulesOutcome.Reject("ITEM_NOT_FOUND");
        }
        var reference = Inventory.FindEntry(backpack, itemId, path);
        if (reference is null || J.Int(reference.Entry, "quantity", 1) <= 0) return RulesOutcome.Reject("ITEM_NOT_FOUND");
        var item = content.Items.Get(itemId);
        if (item is null) return RulesOutcome.Reject("ITEM_UNKNOWN");
        var use = J.GetObj(item, "use");
        if (use is null) return RulesOutcome.Reject("ITEM_NOT_USABLE");
        if (Inventory.IsExhausted(reference.Entry, item)) return RulesOutcome.Reject("ITEM_EXHAUSTED");
        var economy = J.GetObj(actor, "economy") ?? new JsonObject();
        var economyKind = EconomyOf(use);
        if (economyKind == "action" && !J.Bool(economy, "action")) return RulesOutcome.Reject("NO_ACTION");
        if (economyKind == "bonusAction" && !J.Bool(economy, "bonusAction")) return RulesOutcome.Reject("NO_BONUS_ACTION");
        if (economyKind is not ("action" or "bonusAction" or "free")) return RulesOutcome.Reject("INVALID_ITEM_ECONOMY");

        var targetingSpec = J.GetObj(use, "targeting") ?? new JsonObject();
        var kind = J.Str(targetingSpec, "kind");
        var hasAims = HasNonNull(cmd, "aims");
        var hasAreaAim = HasNonNull(cmd, "areaAim");
        if (kind == "area" && hasAims) return RulesOutcome.Reject("INVALID_TARGETING_ARGS");
        if ((kind == "unit" || kind == "units") && hasAreaAim) return RulesOutcome.Reject("INVALID_TARGETING_ARGS");
        if (kind == "self" && (hasAims || hasAreaAim)) return RulesOutcome.Reject("INVALID_TARGETING_ARGS");
        if ((kind == "unit" || kind == "units") && !hasAims) return RulesOutcome.Reject("INVALID_TARGETING_ARGS");
        if (kind == "area" && hasAims) return RulesOutcome.Reject("INVALID_TARGETING_ARGS");

        var entry = reference.Entry;
        var itemToken = new JsonObject
        {
            ["id"] = itemId,
            ["name"] = J.Str(item, "name"),
            ["quantity"] = J.Int(entry, "quantity", 1),
            ["usesRemaining"] = entry["usesRemaining"]?.DeepClone(),
            ["durability"] = entry["durability"]?.DeepClone(),
        };
        var request = new JsonObject
        {
            ["unitId"] = J.Str(actor, "id"),
            ["aims"] = hasAims ? cmd["aims"]!.DeepClone() : null,
            ["areaAim"] = hasAreaAim ? cmd["areaAim"]!.DeepClone() : null,
        };
        if (cmd["args"] is JsonObject customArgs) request["args"] = customArgs.DeepClone();
        var targetingResult = SpellsTargeting.ResolveItemTargeting(state, use, itemToken, request, content.Maps);
        if (!targetingResult.Ok) return RulesOutcome.Reject(targetingResult.Reason);
        var targeting = targetingResult.Targeting!;

        var (updatedBackpack, change) = Inventory.ApplyUse(backpack, reference.Path, item);
        var spent = (JsonObject)actor.DeepClone();
        spent["backpack"] = updatedBackpack;
        var nextEconomy = J.CloneObj(actor["economy"]);
        if (economyKind == "action") nextEconomy["action"] = false;
        else if (economyKind == "bonusAction") nextEconomy["bonusAction"] = false;
        spent["economy"] = nextEconomy;
        var committed = RuleUtil.ReplaceUnits(state, new[] { spent });

        var areaContext = targeting.Area;
        var useEvent = new JsonObject
        {
            ["kind"] = "ItemUsed",
            ["unitId"] = J.Str(actor, "id"),
            ["itemId"] = itemId,
            ["itemName"] = J.Str(item, "name"),
            ["entryPath"] = Inventory.PathArray(reference.Path),
            ["targets"] = new JsonArray(targeting.Targets.Select(id => (JsonNode?)JsonValue.Create(id)).ToArray()),
            ["aims"] = new JsonArray(targeting.Aims.Select(aim => (JsonNode?)aim.DeepClone()).ToArray()),
            ["area"] = targeting.Area?.DeepClone(),
            ["areaOrigin"] = areaContext is null ? null : RuleUtil.PositionOf(J.GetObj(areaContext, "origin")),
            ["areaCells"] = areaContext is null
                ? new JsonArray()
                : new JsonArray(J.ArrAt(areaContext, "cells").OfType<JsonObject>().Select(cell => (JsonNode?)new JsonObject { ["x"] = J.Num(cell, "x"), ["y"] = J.Num(cell, "y"), ["z"] = J.Num(cell, "z", 1) }).ToArray()),
            ["quantityAfter"] = change.QuantityAfter,
            ["usesRemaining"] = change.UsesRemaining,
            ["durabilityAfter"] = change.DurabilityAfter,
            ["consumed"] = change.Consumed,
            ["broken"] = change.Broken,
        };
        if ((kind == "unit" || kind == "units") && targeting.Targets.Count == 0)
        {
            return RulesOutcome.Accept(committed, new List<JsonObject> { useEvent });
        }
        var syntheticSpell = new JsonObject
        {
            ["id"] = itemId,
            ["name"] = J.Str(item, "name"),
            ["targeting"] = targetingSpec.DeepClone(),
            ["effects"] = J.CloneArr(use["effects"]),
        };
        var executionInput = new SpellExecutionInput
        {
            State = committed,
            Spell = syntheticSpell,
            CasterId = J.Str(actor, "id"),
            SourceId = null,
            Ability = "int",
            SlotLevel = 0,
            Upcast = 0,
            CasterLevel = 1,
            AbilityMod = 0,
            Targeting = targeting,
            CastEvent = useEvent,
            Effects = content.Effects,
            Services = new ActionServices { Conditions = content.Conditions, AreaEffects = content.AreaEffects, Maps = content.Maps },
            IsItem = true,
            ItemName = J.Str(item, "name"),
            SaveDcOverride = use.ContainsKey("saveDc") && use["saveDc"] is not null ? J.Int(use, "saveDc") : 13,
            AttackBonusOverride = use.ContainsKey("attackBonus") && use["attackBonus"] is not null ? J.Int(use, "attackBonus") : 0,
        };
        var executed = SpellsExecute.ExecuteSpellEffects(executionInput);
        var events = new List<JsonObject> { useEvent };
        events.AddRange(executed.Events);
        return RulesOutcome.Accept(executed.State, events);
    }
}
