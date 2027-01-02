using System.Text.Json.Nodes;
using TacticsDND.Content;
using TacticsDND.Core;
using TacticsDND.Engine;
using TacticsDND.Rulesets.Dnd2024;

namespace TacticsDND.Conformance;

public static class ItemConformance
{
    private static void Check(string label, string expected, string actual)
    {
        if (expected != actual) throw new InvalidOperationException($"{label}: expected {expected}, got {actual}");
    }

    private static void True(string label, bool condition)
    {
        if (!condition) throw new InvalidOperationException(label);
    }

    private static JsonObject TowerState(PackContent content)
    {
        var started = CampaignEncounters.CreateStart(20261212, "2024", content, "dnd_5e.campaign.tower_ambush");
        var state = (JsonObject)started.State.DeepClone();
        var order = new JsonArray();
        order.Add("pc.tairitsu");
        foreach (var id in J.ArrAt(state, "order")) if (J.NodeStr(id) != "pc.tairitsu") order.Add(id?.DeepClone());
        state["order"] = order;
        state["activeIndex"] = 0;
        state["phase"] = "turn";
        return state;
    }

    private static JsonObject MutateUnit(JsonObject state, string unitId, Action<JsonObject> mutate)
    {
        var clone = (JsonObject)state.DeepClone();
        var units = J.CloneArr(state["units"]);
        foreach (var unit in units.OfType<JsonObject>())
        {
            if (J.Str(unit, "id") != unitId) continue;
            mutate(unit);
        }
        clone["units"] = units;
        return clone;
    }

    private static JsonObject ResetEconomy(JsonObject state, string unitId)
    {
        return MutateUnit(state, unitId, unit =>
        {
            var economy = J.CloneObj(unit["economy"]);
            economy["action"] = true;
            economy["bonusAction"] = true;
            unit["economy"] = economy;
        });
    }

    public static void Run(string packDir)
    {
        var content = PackLoader.LoadPack(packDir);
        var ruleset = new Dnd2024Ruleset(content);
        var engine = new BattleEngine(ruleset, new EffectRuntimeContext { Effects = content.Effects });
        var state = TowerState(content);

        // Runtime backpacks initialized on characters and objects.
        var actor = J.ArrAt(state, "units").OfType<JsonObject>().First(u => J.Str(u, "id") == "pc.tairitsu");
        var backpack = J.GetObj(actor, "backpack")!;
        var entries = J.ArrAt(backpack, "entries");
        Check("item.backpack.count", "3", entries.Count.ToString());
        Check("item.backpack.potion", "2", J.Int(entries[0] as JsonObject, "quantity").ToString());
        Check("item.backpack.potion.uses", "1", J.Int(entries[0] as JsonObject, "usesRemaining").ToString());
        Check("item.backpack.flask", "2", J.Int(entries[1] as JsonObject, "quantity").ToString());
        Check("item.backpack.dressing", "3", J.Int(entries[2] as JsonObject, "durability").ToString());
        var trackedObject = false;
        foreach (var campaignId in new[] { "dnd_5e.campaign.goblin_warren", "dnd_5e.campaign.muster_field_betrayal", "dnd_5e.campaign.tower_ambush" })
        {
            var started = CampaignEncounters.CreateStart(20261212, "2024", content, campaignId);
            foreach (var obj in J.ArrAt(J.GetObj(started.State, "map"), "objects").OfType<JsonObject>())
            {
                if (J.GetObj(obj, "backpack") is JsonObject objectBackpack && J.ArrAt(objectBackpack, "entries").Count > 0)
                {
                    trackedObject = true;
                    Check("item.backpack.object.chest", "dnd_5e.object.chest", J.Str(obj, "objectId"));
                    Check("item.backpack.object.flask.uses", "null", J.IntOrNull(J.ArrAt(objectBackpack, "entries").OfType<JsonObject>().FirstOrDefault(e => J.Str(e, "itemId") == "dnd_5e.item.fire_flask"), "usesRemaining")?.ToString() ?? "null");
                }
            }
        }
        True("item.backpack.objectMissing", trackedObject);

        // ItemOptions projection.
        var legal = engine.Legal(state);
        var options = J.ArrAt(legal, "itemOptions").OfType<JsonObject>().ToList();
        Check("item.options.count", "3", options.Count.ToString());
        var potionOption = options.First(o => J.Str(o, "itemId") == "dnd_5e.item.potion_of_healing");
        var flaskOption = options.First(o => J.Str(o, "itemId") == "dnd_5e.item.fire_flask");
        var dressingOption = options.First(o => J.Str(o, "itemId") == "dnd_5e.item.field_dressing");
        True("item.options.potionAvailable", J.Bool(potionOption, "available"));
        Check("item.options.potion.kind", "self", J.Str(potionOption["targeting"], "kind"));
        Check("item.options.potion.icon", "dnd_5e:item.potion", J.StrOrNull(potionOption, "icon") ?? "null");
        True("item.options.flaskAvailable", J.Bool(flaskOption, "available"));
        Check("item.options.flask.kind", "area", J.Str(flaskOption["targeting"], "kind"));
        Check("item.options.flask.range", "30", J.Int(flaskOption["targeting"], "rangeFt").ToString());
        True("item.options.flask.origins", J.ArrAt(flaskOption, "areaOrigins").Count > 0);
        Check("item.options.dressing.durability", "3", J.Int(dressingOption, "durability").ToString());
        Check("item.options.dressing.economy", "bonusAction", J.Str(dressingOption, "economy"));

        // No-action / unusable item reasons.
        var noEconomy = MutateUnit(state, "pc.tairitsu", unit =>
        {
            var economy = J.CloneObj(unit["economy"]);
            economy["action"] = false;
            economy["bonusAction"] = false;
            unit["economy"] = economy;
        });
        var noEconOptions = J.ArrAt(engine.Legal(noEconomy), "itemOptions").OfType<JsonObject>().ToList();
        Check("item.options.noAction", "NO_ACTION", J.StrOrNull(noEconOptions.First(o => J.Str(o, "itemId") == "dnd_5e.item.fire_flask"), "disabledReason") ?? "null");
        Check("item.options.noBonus", "NO_BONUS_ACTION", J.StrOrNull(noEconOptions.First(o => J.Str(o, "itemId") == "dnd_5e.item.potion_of_healing"), "disabledReason") ?? "null");
        var noActionResult = engine.ApplyCommand(noEconomy, new JsonObject { ["kind"] = "UseItem", ["unitId"] = "pc.tairitsu", ["itemId"] = "dnd_5e.item.potion_of_healing", ["entryPath"] = new JsonArray(0) });
        Check("item.noAction.rejected", "NO_BONUS_ACTION", noActionResult.Accepted ? "accepted" : noActionResult.Reason);
        Check("item.noAction.unchanged", JsJson.HashState(noEconomy), JsJson.HashState(noActionResult.State ?? new JsonObject()));

        // Potion: validate, consume bonus action + one copy, heal, deterministic.
        var hurt = MutateUnit(state, "pc.tairitsu", unit => unit["hp"] = 5);
        var potionCommand = new JsonObject { ["kind"] = "UseItem", ["unitId"] = "pc.tairitsu", ["itemId"] = "dnd_5e.item.potion_of_healing", ["entryPath"] = new JsonArray(0) };
        var potionBad = engine.ApplyCommand(hurt, new JsonObject { ["kind"] = "UseItem", ["unitId"] = "pc.tairitsu", ["itemId"] = "dnd_5e.item.potion_of_healing", ["entryPath"] = new JsonArray(0), ["aims"] = new JsonArray(new JsonObject { ["x"] = 1, ["y"] = 7, ["z"] = 1 }) });
        Check("item.potion.invalidArgs", "INVALID_TARGETING_ARGS", potionBad.Accepted ? "accepted" : potionBad.Reason);
        Check("item.potion.invalidUnchanged", JsJson.HashState(hurt), JsJson.HashState(potionBad.State ?? new JsonObject()));
        var potionResult = engine.ApplyCommand(hurt, potionCommand);
        True("item.potion.accepted", potionResult.Accepted);
        True("item.potion.itemUsed", potionResult.Events.Any(e => J.Str(e, "kind") == "ItemUsed"));
        True("item.potion.healed", potionResult.Events.Any(e => J.Str(e, "kind") == "HealingDone"));
        var afterPotion = J.ArrAt(potionResult.State, "units").OfType<JsonObject>().First(u => J.Str(u, "id") == "pc.tairitsu");
        True("item.potion.hpHealed", J.Int(afterPotion, "hp") > 5);
        True("item.potion.bonusSpent", !J.Bool(J.GetObj(afterPotion, "economy"), "bonusAction"));
        Check("item.potion.quantityAfter", "1", J.Int(J.ArrAt(J.GetObj(afterPotion, "backpack"), "entries")[0] as JsonObject, "quantity").ToString());
        var potionRepeat = engine.ApplyCommand(hurt, potionCommand);
        Check("item.potion.deterministicHash", potionResult.Hash, potionRepeat.Hash);
        Check("item.potion.deterministicEvents", JsJson.Canonical(new JsonArray(potionResult.Events.Select(e => (JsonNode?)e).ToArray())), JsJson.Canonical(new JsonArray(potionRepeat.Events.Select(e => (JsonNode?)e).ToArray())));

        // Fire flask: needs coordinate, validates before spending, area DEX save.
        var flaskPath = J.ArrAt(flaskOption, "entryPath").DeepClone();
        var flaskBadArgs = engine.ApplyCommand(state, new JsonObject { ["kind"] = "UseItem", ["unitId"] = "pc.tairitsu", ["itemId"] = "dnd_5e.item.fire_flask", ["entryPath"] = flaskPath.DeepClone(), ["aims"] = new JsonArray(new JsonObject { ["x"] = 1, ["y"] = 6, ["z"] = 1 }) });
        Check("item.flask.aimsRejected", "INVALID_TARGETING_ARGS", flaskBadArgs.Accepted ? "accepted" : flaskBadArgs.Reason);
        var flaskOut = engine.ApplyCommand(state, new JsonObject { ["kind"] = "UseItem", ["unitId"] = "pc.tairitsu", ["itemId"] = "dnd_5e.item.fire_flask", ["entryPath"] = flaskPath.DeepClone(), ["areaAim"] = new JsonObject { ["origin"] = new JsonObject { ["x"] = 30, ["y"] = 30, ["z"] = 1 } } });
        Check("item.flask.outOfRange", "OUT_OF_RANGE", flaskOut.Accepted ? "accepted" : flaskOut.Reason);
        if (flaskOut.State is not null) Check("item.flask.outOfRangeUnchanged", JsJson.HashState(state), JsJson.HashState(flaskOut.State));
        var flaskCmd = new JsonObject
        {
            ["kind"] = "UseItem",
            ["unitId"] = "pc.tairitsu",
            ["itemId"] = "dnd_5e.item.fire_flask",
            ["entryPath"] = flaskPath.DeepClone(),
            ["areaAim"] = new JsonObject { ["origin"] = new JsonObject { ["x"] = 2, ["y"] = 6, ["z"] = 1 } },
        };
        var flaskResult = engine.ApplyCommand(state, flaskCmd);
        True("item.flask.accepted", flaskResult.Accepted);
        True("item.flask.itemUsed", flaskResult.Events.Any(e => J.Str(e, "kind") == "ItemUsed" && J.Bool(e, "consumed")));
        var saves = flaskResult.Events.Where(e => J.Str(e, "kind") == "SavingThrowRolled").ToList();
        True("item.flask.save", saves.Count > 0 && saves.All(e => J.StrOrNull(e, "itemId") == "dnd_5e.item.fire_flask" && J.Int(e, "dc") == 13));
        True("item.flask.damage", flaskResult.Events.Any(e => J.Str(e, "kind") == "DamageDealt" && J.StrOrNull(e, "damageType") == "fire"));
        var afterFlask = J.ArrAt(flaskResult.State, "units").OfType<JsonObject>().First(u => J.Str(u, "id") == "pc.tairitsu");
        True("item.flask.actionSpent", !J.Bool(J.GetObj(afterFlask, "economy"), "action"));
        Check("item.flask.quantityAfter", "1", J.Int(J.ArrAt(J.GetObj(afterFlask, "backpack"), "entries")[1] as JsonObject, "quantity").ToString());
        var flaskRepeat = engine.ApplyCommand(state, flaskCmd);
        Check("item.flask.deterministicHash", flaskResult.Hash, flaskRepeat.Hash);

        // Durability: decrement, no wear on rejected use, break at zero.
        var dressingState = state;
        var expectedDurability = new[] { 2, 1, 0 };
        for (var use = 0; use < 3; use++)
        {
            dressingState = ResetEconomy(dressingState, "pc.tairitsu");
            var opt = J.ArrAt(engine.Legal(dressingState), "itemOptions").OfType<JsonObject>().First(o => J.Str(o, "itemId") == "dnd_5e.item.field_dressing");
            Check($"item.durability.before[{use}]", (3 - use).ToString(), J.Int(opt, "durability").ToString());
            if (use == 0)
            {
                var noBonus = MutateUnit(dressingState, "pc.tairitsu", unit =>
                {
                    var economy = J.CloneObj(unit["economy"]);
                    economy["bonusAction"] = false;
                    unit["economy"] = economy;
                });
                var rejected = engine.ApplyCommand(noBonus, new JsonObject { ["kind"] = "UseItem", ["unitId"] = "pc.tairitsu", ["itemId"] = "dnd_5e.item.field_dressing", ["entryPath"] = J.ArrAt(opt, "entryPath").DeepClone() });
                Check("item.durability.rejected", "NO_BONUS_ACTION", rejected.Accepted ? "accepted" : rejected.Reason);
                Check("item.durability.rejectUnchanged", JsJson.HashState(noBonus), JsJson.HashState(rejected.State ?? new JsonObject()));
            }
            var used = engine.ApplyCommand(dressingState, new JsonObject { ["kind"] = "UseItem", ["unitId"] = "pc.tairitsu", ["itemId"] = "dnd_5e.item.field_dressing", ["entryPath"] = J.ArrAt(opt, "entryPath").DeepClone() });
            True($"item.durability.accepted[{use}]", used.Accepted);
            var usedEvent = used.Events.First(e => J.Str(e, "kind") == "ItemUsed");
            if (use < 2)
            {
                Check($"item.durability.after[{use}]", expectedDurability[use].ToString(), J.Int(usedEvent, "durabilityAfter").ToString());
                True($"item.durability.notBroken[{use}]", !J.Bool(usedEvent, "broken"));
            }
            else
            {
                True("item.durability.broken", J.Bool(usedEvent, "broken"));
                Check("item.durability.removed", "0", J.Int(usedEvent, "quantityAfter").ToString());
            }
            dressingState = used.State!;
        }
        True("item.durability.goneOption", !J.ArrAt(engine.Legal(ResetEconomy(dressingState, "pc.tairitsu")), "itemOptions").OfType<JsonObject>().Any(o => J.Str(o, "itemId") == "dnd_5e.item.field_dressing"));

        // Unusable non-use item appears disabled (goblin warren blue quartz in hero backpack).
        var goblin = CampaignEncounters.CreateStart(20261212, "2024", content, "dnd_5e.campaign.goblin_warren");
        var goblinLegal = engine.Legal(goblin.State);
        True("item.goblin.quartzDisabled", J.ArrAt(goblinLegal, "itemOptions").OfType<JsonObject>().Any(o => J.Str(o, "itemId") == "dnd_5e.item.blue_quartz" && !J.Bool(o, "available") && J.StrOrNull(o, "disabledReason") == "ITEM_NOT_USABLE"));
    }
}
