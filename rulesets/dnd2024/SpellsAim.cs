using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

/// <summary>spells/aim.ts：法术传播瞄准方法/参数与施法、攻击落点目标解析。</summary>
public static class SpellsAim
{
    public static string SpellAimMethod(JsonNode? spell)
    {
        var propagation = J.GetObj(spell, "propagation");
        if (propagation is null) return "simultaneous";
        return J.StrOrNull(propagation, "mode") ?? "simultaneous";
    }

    public static double SpellIgnoreWallsBelowFt(JsonNode? spell)
    {
        var propagation = J.GetObj(spell, "propagation");
        if (propagation is null) return 0;
        return AimJson.NumberOrNull(propagation, "ignoreWallsBelowFt") ?? 0;
    }

    public static JsonNode? SpellAimParameters(JsonNode? spell)
    {
        var propagation = J.GetObj(spell, "propagation");
        if (propagation is null) return null;
        return propagation.ContainsKey("parameters") && propagation["parameters"] is not null
            ? propagation["parameters"]!.DeepClone()
            : null;
    }

    /// <summary>连续落点空间内所有存活生物（保持 state.units 顺序；法术允许自身空间）。</summary>
    public static List<string> ActiveCreatureIdsAtPosition(
        JsonObject state,
        CompiledMap map,
        JsonNode? position,
        string? preferredUnitId = null)
    {
        return AimSpace.ActiveCreaturesAtPoint(state, map, position, null, preferredUnitId)
            .Select(unit => J.Str(unit, "id"))
            .ToList();
    }

    /// <summary>武器攻击落点空间内的存活生物：任意阵营，但排除攻击者自身。</summary>
    public static List<string> ActiveCreatureIdsAtImpactForAttack(
        JsonObject state,
        CompiledMap map,
        JsonNode? impact,
        string attackerId,
        string? preferredUnitId = null)
    {
        return AimSpace.ActiveCreaturesAtPoint(state, map, impact, attackerId, preferredUnitId)
            .Select(unit => J.Str(unit, "id"))
            .ToList();
    }

    public static JsonObject? ResolveSpellAimPoint(
        JsonObject state,
        CompiledMap map,
        JsonNode? casterPosition,
        JsonNode? spell,
        double rangeFt,
        JsonNode? requested,
        bool includeOrigin = true)
    {
        var method = SpellAimMethod(spell);
        if (!AimMethods.IsIdealAimPoint(
                map,
                casterPosition,
                AimSpace.AimPoint(requested),
                method,
                rangeFt,
                includeOrigin,
                state))
        {
            return null;
        }
        var resolver = AimMethods.CreateAimResolver(new AimResolverOptions
        {
            State = state,
            Map = map,
            From = casterPosition,
            Method = method,
            RangeFt = rangeFt,
            IgnoreWallsBelowFt = SpellIgnoreWallsBelowFt(spell),
            Parameters = SpellAimParameters(spell),
        });
        return resolver(AimSpace.AimPoint(requested));
    }

    public static List<JsonObject> SpellIdealCells(
        JsonObject state,
        CompiledMap map,
        JsonNode? casterPosition,
        JsonNode? spell,
        double rangeFt,
        bool includeOrigin = true)
    {
        return AimMethods.IdealAimCells(
            map,
            casterPosition,
            SpellAimMethod(spell),
            rangeFt,
            includeOrigin,
            state);
    }

    private static IEnumerable<JsonNode?> EnumerateCells(object? cells)
    {
        if (cells is null) return Array.Empty<JsonNode?>();
        if (cells is JsonArray array) return array;
        if (cells is IEnumerable<JsonNode?> nodes) return nodes;
        if (cells is System.Collections.IEnumerable sequence)
        {
            var list = new List<JsonNode?>();
            foreach (var item in sequence) list.Add(item as JsonNode);
            return list;
        }
        return Array.Empty<JsonNode?>();
    }

    /// <summary>
    /// 法术理想格解析为 AimOption 列表：返回 { Aims, Method }（TS spellAimOptions 形状）。
    /// 每个 AimOption 为 AimResult 加上 targetIds；结果可按 IEnumerable&lt;JsonObject&gt; 枚举 aims。
    /// </summary>
    public static SpellAimOptionsResult SpellAimOptions(
        JsonObject state,
        CompiledMap map,
        JsonNode? casterPosition,
        JsonNode? spell,
        double rangeFt,
        object? cells,
        bool includeOrigin = true)
    {
        var method = SpellAimMethod(spell);
        var resolver = AimMethods.CreateAimResolver(new AimResolverOptions
        {
            State = state,
            Map = map,
            From = casterPosition,
            Method = method,
            RangeFt = rangeFt,
            IgnoreWallsBelowFt = SpellIgnoreWallsBelowFt(spell),
            Parameters = SpellAimParameters(spell),
        });
        var aims = new List<JsonObject>();
        foreach (var cell in EnumerateCells(cells))
        {
            var requested = AimSpace.AimPoint(cell);
            if (!AimMethods.IsIdealAimPoint(map, casterPosition, requested, method, rangeFt, includeOrigin, state))
            {
                continue;
            }
            var aim = resolver(requested);
            var blockedBy = J.GetObj(aim, "blockedBy");
            var preferred = blockedBy is not null && J.Str(blockedBy, "kind") == "unit"
                ? J.StrOrNull(blockedBy, "unitId")
                : null;
            var targetIds = ActiveCreatureIdsAtPosition(state, map, aim["impact"], preferred);
            var option = (JsonObject)aim.DeepClone();
            option["targetIds"] = new JsonArray(targetIds.Select(id => (JsonNode?)JsonValue.Create(id)).ToArray());
            aims.Add(option);
        }
        return new SpellAimOptionsResult { Aims = aims, Method = method };
    }
}
