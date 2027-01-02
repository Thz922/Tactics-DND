using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

public sealed class VsmCheck
{
    public bool Ok { get; init; }
    public string? Reason { get; init; }
    public bool Verbal { get; init; }
    public bool Somatic { get; init; }
    public bool Material { get; init; }
}

public static class SpellsVsm
{
    private static readonly HashSet<string> Incapacitating = new() { "incapacitated", "stunned", "paralyzed", "unconscious", "petrified" };
    private static string ShortName(string conditionId) => conditionId.Split('.').Last();

    public static VsmCheck CheckSpellComponents(JsonObject caster, JsonObject spell)
    {
        var components = J.GetObj(spell, "components") ?? new JsonObject();
        var verbal = J.Bool(components, "verbal");
        var somatic = J.Bool(components, "somatic");
        var material = J.GetObj(components, "material");
        bool BlocksVerbal() => J.ArrAt(caster, "conditions").OfType<JsonObject>().Any(condition =>
        {
            var name = ShortName(J.Str(condition, "conditionId"));
            return Incapacitating.Contains(name) || name == "silenced";
        });
        bool BlocksSomatic() => J.ArrAt(caster, "conditions").OfType<JsonObject>().Any(condition => Incapacitating.Contains(ShortName(J.Str(condition, "conditionId"))));
        bool FreeHand() => J.ArrAt(caster, "equipment").OfType<JsonObject>().Sum(item => J.Int(item, "hands")) < 2;
        bool MaterialAvailable()
        {
            if (material is null) return true;
            var itemId = J.StrOrNull(material, "itemId");
            if (itemId is not null) return J.ArrAt(caster, "equipment").OfType<JsonObject>().Any(item => J.Str(item, "itemId") == itemId);
            return J.Int(material, "costGp") == 0;
        }
        var verbalOk = !verbal || !BlocksVerbal();
        var somaticOk = !somatic || (!BlocksSomatic() && FreeHand());
        var materialOk = material is null || MaterialAvailable();
        string? reason = null;
        if (!verbalOk) reason = "VSM_VERBAL_BLOCKED";
        else if (!somaticOk) reason = BlocksSomatic() ? "VSM_SOMATIC_BLOCKED" : "VSM_SOMATIC_NO_FREE_HAND";
        else if (!materialOk) reason = "VSM_MATERIAL_MISSING";
        return new VsmCheck { Ok = verbalOk && somaticOk && materialOk, Reason = reason, Verbal = verbalOk, Somatic = somaticOk, Material = materialOk };
    }
}

public static class SpellsAccess
{
    public static List<string> SourceSpellIds(JsonObject source)
    {
        var prepared = J.ArrAt(source, "prepared");
        var list = prepared.Count > 0 ? prepared : J.ArrAt(source, "known");
        return list.Select(item => J.NodeStr(item)).Distinct().OrderBy(item => item, StringComparer.Ordinal).ToList();
    }

    public static bool SourceProvidesSpell(JsonObject source, string spellId) => SourceSpellIds(source).Contains(spellId);

    public static (bool Ok, JsonObject? Source, string Reason) SelectSpellSource(JsonObject caster, string spellId, string? requestedSourceId = null)
    {
        if (J.Str(caster, "tier") != "character") return (false, null, "NO_SPELLCASTING");
        var spellcasting = J.GetObj(caster, "spellcasting");
        if (spellcasting is null) return (false, null, "NO_SPELLCASTING");
        var sources = J.ArrAt(spellcasting, "sources").OfType<JsonObject>().ToList();
        if (requestedSourceId is not null)
        {
            var source = sources.FirstOrDefault(entry => J.Str(entry, "classId") == requestedSourceId);
            if (source is null) return (false, null, "CAST_SOURCE_INVALID");
            if (!SourceProvidesSpell(source, spellId)) return (false, null, "SPELL_NOT_PREPARED");
            return (true, source, "");
        }
        var matches = sources.Where(entry => SourceProvidesSpell(entry, spellId)).ToList();
        if (matches.Count == 0) return (false, null, "SPELL_NOT_PREPARED");
        if (matches.Count > 1) return (false, null, "CAST_SOURCE_REQUIRED");
        return (true, matches[0], "");
    }

    public static (bool Ok, string SlotPoolId, int SlotLevel, JsonObject? Pool, JsonObject? Level, string Reason) SelectSpellSlot(JsonObject caster, JsonObject spell, int? requestedSlotLevel, string? requestedSlotPoolId)
    {
        var spellLevel = J.Int(spell, "level", J.Int(spell, "baseLevel"));
        if (spellLevel == 0)
        {
            if (requestedSlotLevel is not null && requestedSlotLevel != 0) return (false, "", 0, null, null, "SLOT_LEVEL_INVALID");
            if (requestedSlotPoolId is not null) return (false, "", 0, null, null, "SLOT_LEVEL_INVALID");
            return (true, null!, 0, null, null, "");
        }
        if (J.Str(caster, "tier") != "character" || J.GetObj(caster, "spellcasting") is null) return (false, "", 0, null, null, "NO_SPELLCASTING");
        var slotLevel = requestedSlotLevel ?? spellLevel;
        if (slotLevel < spellLevel || slotLevel > 9) return (false, "", 0, null, null, "SLOT_LEVEL_INVALID");
        var pools = J.ArrAt(J.GetObj(caster, "spellcasting"), "slots").OfType<JsonObject>().ToList();
        if (requestedSlotPoolId is not null)
        {
            var pool = pools.FirstOrDefault(entry => J.Str(entry, "id") == requestedSlotPoolId);
            if (pool is null) return (false, "", 0, null, null, "SLOT_POOL_INVALID");
            var level = J.ArrAt(pool, "levels").OfType<JsonObject>().FirstOrDefault(entry => J.Int(entry, "level") == slotLevel);
            if (level is null || J.Int(level, "used") >= J.Int(level, "max")) return (false, "", 0, null, null, "NO_SLOT");
            return (true, J.Str(pool, "id"), slotLevel, pool, level, "");
        }
        var candidates = new List<(JsonObject Pool, JsonObject Level)>();
        foreach (var pool in pools)
        {
            var level = J.ArrAt(pool, "levels").OfType<JsonObject>().FirstOrDefault(entry => J.Int(entry, "level") == slotLevel);
            if (level is not null && J.Int(level, "used") < J.Int(level, "max")) candidates.Add((pool, level));
        }
        if (candidates.Count == 0) return (false, "", 0, null, null, "NO_SLOT");
        if (candidates.Count > 1) return (false, "", 0, null, null, "SLOT_POOL_REQUIRED");
        return (true, J.Str(candidates[0].Pool, "id"), slotLevel, candidates[0].Pool, candidates[0].Level, "");
    }
}
