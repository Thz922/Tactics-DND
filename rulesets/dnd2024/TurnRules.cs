using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

public static class TurnRules
{
    public static JsonObject FullEconomy(JsonObject unit)
    {
        return new JsonObject
        {
            ["action"] = true,
            ["bonusAction"] = true,
            ["reaction"] = true,
            ["movementFt"] = J.Int(Derive.SpeedFor(unit, "walk"), "final"),
            ["spellSlotUsed"] = false,
        };
    }

    public static JsonObject ResetEconomy(JsonObject unit)
    {
        if (!Derive.IsCreature(unit)) return unit;
        var next = (JsonObject)unit.DeepClone();
        next["economy"] = FullEconomy(unit);
        return next;
    }

    public static JsonObject? ActiveUnit(JsonObject state)
    {
        var order = J.ArrAt(state, "order");
        var index = J.Int(state, "activeIndex");
        if (index < 0 || index >= order.Count) return null;
        var unitId = J.NodeStrOrNull(order[index]);
        if (unitId is null) return null;
        var unit = GridRules.FindUnit(state, unitId);
        return unit is not null && Derive.IsCreature(unit) ? unit : null;
    }

    public static bool IsEligible(JsonObject state, string unitId)
    {
        var unit = GridRules.FindUnit(state, unitId);
        return unit is not null && Derive.IsCreature(unit) && J.Str(unit, "status") == "active";
    }

    public static AdvanceResult OnTurnStart(JsonObject state, string unitId)
    {
        var units = new JsonArray();
        foreach (var unit in J.ArrAt(state, "units").OfType<JsonObject>())
        {
            units.Add(J.Str(unit, "id") == unitId ? ResetEconomy(unit) : unit.DeepClone());
        }
        var next = (JsonObject)state.DeepClone();
        next["units"] = units;
        return new AdvanceResult { State = next, Events = new List<JsonObject>() };
    }

    public static AdvanceResult OnTurnEnd(JsonObject state) => new() { State = state, Events = new List<JsonObject>() };
}
