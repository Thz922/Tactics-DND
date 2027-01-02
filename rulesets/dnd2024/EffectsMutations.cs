using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

public static class EffectsMutations
{
    public static MutationResult DealDamageToUnit(JsonObject state, string targetId, double amount, string sourceId, bool critical, string damageType, List<JsonObject> events)
    {
        var target = GridRules.FindUnit(state, targetId);
        if (target is null || J.Str(target, "status") != "active") return MutationResult.Fail($"EFFECT_TARGET_NOT_ACTIVE:{targetId}");
        var finalAmount = Math.Max(0, amount);
        var hpAfter = Math.Max(0, J.Int(target, "hp") - finalAmount);
        var status = hpAfter > 0 ? "active" : Derive.IsCreature(target) ? "dead" : "destroyed";
        var updated = (JsonObject)target.DeepClone();
        updated["hp"] = hpAfter;
        updated["status"] = status;
        var nextState = RuleUtil.ReplaceUnit(state, updated);
        events.Add(new JsonObject
        {
            ["kind"] = "DamageDealt",
            ["sourceId"] = sourceId,
            ["targetId"] = targetId,
            ["amount"] = finalAmount,
            ["hpAfter"] = hpAfter,
            ["critical"] = critical,
            ["damageType"] = damageType,
        });
        if (hpAfter == 0) events.Add(new JsonObject { ["kind"] = "UnitDied", ["unitId"] = targetId });
        return MutationResult.Success(nextState);
    }

    public static MutationResult HealUnit(JsonObject state, string targetId, double amount, string sourceId, List<JsonObject> events)
    {
        var target = GridRules.FindUnit(state, targetId);
        if (target is null || J.Str(target, "status") != "active") return MutationResult.Fail($"EFFECT_TARGET_NOT_ACTIVE:{targetId}");
        var finalAmount = Math.Max(0, amount);
        var max = J.Int(Derive.MaxHp(target), "final");
        var hpAfter = Math.Min(max, J.Int(target, "hp") + finalAmount);
        var healed = Math.Max(0, hpAfter - J.Int(target, "hp"));
        var updated = (JsonObject)target.DeepClone();
        updated["hp"] = hpAfter;
        events.Add(new JsonObject
        {
            ["kind"] = "HealingDone",
            ["sourceId"] = sourceId,
            ["targetId"] = targetId,
            ["amount"] = healed,
            ["hpAfter"] = hpAfter,
        });
        return MutationResult.Success(RuleUtil.ReplaceUnit(state, updated));
    }
}
