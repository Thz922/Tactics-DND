using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

public sealed class AttackResolution
{
    public JsonObject Target { get; init; } = new();
    public RngState Rng { get; init; }
    public List<JsonObject> Events { get; init; } = new();
    public bool Hit { get; init; }
    public bool Critical { get; init; }
}

public static class Combat
{
    public static int AttackBonus(JsonObject unit)
    {
        var action = Derive.WeaponAction(unit);
        return action is null ? 0 : J.Int(Derive.AttackBonus(unit, action), "final");
    }

    public static int DamageBonus(JsonObject unit)
    {
        var action = Derive.WeaponAction(unit);
        return action is null ? 0 : Derive.DamageBonus(unit, action);
    }

    public static AttackResolution ResolveAttack(JsonObject attacker, JsonObject target, RngState rng, JsonObject? selectedAction = null)
    {
        var action = selectedAction ?? Derive.WeaponAction(attacker);
        var attack = action is null ? null : J.GetObj(action, "attack");
        if (action is null || attack is null)
        {
            return new AttackResolution { Target = target, Rng = rng, Events = new List<JsonObject>(), Hit = false, Critical = false };
        }
        var attackRoll = rng.RollD20();
        var current = attackRoll.Next;
        var bonus = Derive.AttackBonus(attacker, action);
        var total = attackRoll.Value + J.Int(bonus, "final");
        var critical = attackRoll.Value == 20;
        var targetAc = J.Int(Derive.ArmorClass(target), "final");
        var hit = critical || (attackRoll.Value != 1 && total >= targetAc);
        var events = new List<JsonObject>
        {
            new()
            {
                ["kind"] = "AttackRolled",
                ["attackerId"] = J.Str(attacker, "id"),
                ["targetId"] = J.Str(target, "id"),
                ["d20"] = attackRoll.Value,
                ["total"] = total,
                ["ac"] = targetAc,
                ["hit"] = hit,
                ["critical"] = critical,
                ["bonusBreakdown"] = Derive.RollBonusEntries(bonus),
            },
        };
        var nextTarget = target;
        if (hit)
        {
            var damageDice = J.GetObj(attack, "damageDice") ?? new JsonObject();
            var diceRoll = Dice.EvaluatePool(J.Int(damageDice, "count"), J.Int(damageDice, "faces"), Derive.DamageBonus(attacker, action), current, critical);
            current = diceRoll.Rng;
            var amount = Math.Max(0, diceRoll.Ok ? diceRoll.Total : 0);
            var hpAfter = Math.Max(0, J.Int(target, "hp") - amount);
            var status = hpAfter > 0 ? "active" : Derive.IsCreature(target) ? "dead" : "destroyed";
            nextTarget = (JsonObject)target.DeepClone();
            nextTarget["hp"] = hpAfter;
            nextTarget["status"] = status;
            events.Add(new JsonObject
            {
                ["kind"] = "DamageDealt",
                ["sourceId"] = J.Str(attacker, "id"),
                ["targetId"] = J.Str(target, "id"),
                ["amount"] = amount,
                ["hpAfter"] = hpAfter,
                ["critical"] = critical,
                ["damageType"] = J.Str(attack, "damageType"),
            });
            if (hpAfter == 0) events.Add(new JsonObject { ["kind"] = "UnitDied", ["unitId"] = J.Str(target, "id") });
        }
        return new AttackResolution { Target = nextTarget, Rng = current, Events = events, Hit = hit, Critical = critical };
    }
}
