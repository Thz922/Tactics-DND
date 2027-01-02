using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

public sealed class DeriveContent
{
    public DefinitionRegistry? Items { get; init; }
    public DefinitionRegistry? Effects { get; init; }
    public DefinitionRegistry? Characters { get; init; }
    public DefinitionRegistry? Conditions { get; init; }
}

public static class Derive
{
    public static bool IsCreature(JsonNode? unit)
    {
        var tier = J.StrOrNull(unit, "tier");
        return tier is "entity" or "character";
    }

    public static bool IsWorldObject(JsonNode? unit) => J.StrOrNull(unit, "tier") == "worldObject";

    // ---- modifiers ----
    public static List<JsonObject> CollectModifiers(JsonObject unit)
    {
        var raw = new List<JsonObject>();
        foreach (var effect in J.ArrAt(unit, "effects").OfType<JsonObject>())
        {
            foreach (var modifier in J.ArrAt(effect, "modifiers").OfType<JsonObject>()) raw.Add(modifier);
        }
        if (IsCreature(unit))
        {
            foreach (var item in J.ArrAt(unit, "equipment").OfType<JsonObject>())
            {
                foreach (var modifier in J.ArrAt(item, "modifiers").OfType<JsonObject>()) raw.Add(modifier);
            }
            foreach (var condition in J.ArrAt(unit, "conditions").OfType<JsonObject>())
            {
                foreach (var modifier in J.ArrAt(condition, "modifiers").OfType<JsonObject>()) raw.Add(modifier);
            }
        }
        var seen = new HashSet<string>();
        var output = new List<JsonObject>();
        foreach (var modifier in raw)
        {
            var id = J.Str(modifier, "id");
            if (seen.Add(id)) output.Add(modifier);
        }
        return output;
    }

    public static List<JsonObject> ModifiersFor(JsonObject unit, string target, string? appliesTo)
    {
        return CollectModifiers(unit).Where(modifier =>
        {
            if (J.Str(modifier, "target") != target) return false;
            var applies = J.StrOrNull(modifier, "appliesTo");
            return applies is null || applies == "all" || applies == appliesTo;
        }).ToList();
    }

    private static JsonObject ToEntry(JsonObject modifier)
    {
        return new JsonObject
        {
            ["sourceId"] = J.Str(modifier, "id"),
            ["label"] = J.Str(modifier, "id"),
            ["op"] = J.Str(modifier, "op"),
            ["value"] = J.Int(modifier, "value"),
            ["bonusType"] = J.StrOrNull(modifier, "bonusType"),
        };
    }

    private static (int Total, JsonArray Entries) ApplyStackedAdds(List<JsonObject> modifiers)
    {
        var typed = new Dictionary<string, List<JsonObject>>();
        var untyped = new List<JsonObject>();
        foreach (var modifier in modifiers)
        {
            if (J.Str(modifier, "op") != "add") continue;
            var bonusType = J.Str(modifier, "bonusType");
            if (bonusType == "untyped")
            {
                untyped.Add(modifier);
                continue;
            }
            if (!typed.TryGetValue(bonusType, out var group))
            {
                group = new List<JsonObject>();
                typed[bonusType] = group;
            }
            group.Add(modifier);
        }
        var selected = new List<JsonObject>(untyped);
        foreach (var group in typed.Values)
        {
            var positive = group.Where(modifier => J.Int(modifier, "value") > 0).ToList();
            var negative = group.Where(modifier => J.Int(modifier, "value") < 0).ToList();
            if (positive.Count > 0)
            {
                var best = positive[0];
                foreach (var candidate in positive.Skip(1)) if (J.Int(candidate, "value") > J.Int(best, "value")) best = candidate;
                selected.Add(best);
            }
            if (negative.Count > 0)
            {
                var worst = negative[0];
                foreach (var candidate in negative.Skip(1)) if (J.Int(candidate, "value") < J.Int(worst, "value")) worst = candidate;
                selected.Add(worst);
            }
        }
        selected.Sort((a, b) => string.CompareOrdinal(J.Str(a, "id"), J.Str(b, "id")));
        var entries = new JsonArray();
        var total = 0;
        foreach (var modifier in selected)
        {
            total += J.Int(modifier, "value");
            entries.Add(ToEntry(modifier));
        }
        return (total, entries);
    }

    public static JsonObject Combine(int baseValue, string baseLabel, string baseSourceId, List<JsonObject> modifiers)
    {
        var breakdown = new JsonArray
        {
            new JsonObject { ["sourceId"] = baseSourceId, ["label"] = baseLabel, ["op"] = "base", ["value"] = baseValue },
        };
        var current = baseValue;
        var sets = modifiers.Where(modifier => J.Str(modifier, "op") == "set")
            .OrderBy(modifier => J.Str(modifier, "id"), StringComparer.Ordinal).ToList();
        var hasSet = sets.Count > 0;
        foreach (var modifier in sets)
        {
            current = J.Int(modifier, "value");
            breakdown.Add(ToEntry(modifier));
        }
        foreach (var modifier in modifiers)
        {
            var op = J.Str(modifier, "op");
            if (op == "min")
            {
                current = Math.Min(current, J.Int(modifier, "value"));
                breakdown.Add(ToEntry(modifier));
            }
            else if (op == "max")
            {
                current = Math.Max(current, J.Int(modifier, "value"));
                breakdown.Add(ToEntry(modifier));
            }
        }
        if (!hasSet)
        {
            var (total, entries) = ApplyStackedAdds(modifiers);
            current += total;
            foreach (var entry in entries.OfType<JsonObject>()) breakdown.Add(entry.DeepClone());
        }
        return new JsonObject { ["final"] = current, ["breakdown"] = breakdown };
    }

    public static JsonObject CombineParts(List<(string SourceId, string Label, int Value)> parts, List<JsonObject> modifiers)
    {
        var baseValue = parts.Sum(part => part.Value);
        var combined = Combine(baseValue, "基础", "base", modifiers);
        var granular = new JsonArray();
        foreach (var part in parts)
        {
            granular.Add(new JsonObject { ["sourceId"] = part.SourceId, ["label"] = part.Label, ["op"] = "base", ["value"] = part.Value });
        }
        var combinedBreakdown = J.ArrAt(combined, "breakdown");
        for (var i = 1; i < combinedBreakdown.Count; i++) granular.Add(combinedBreakdown[i]!.DeepClone());
        return new JsonObject { ["final"] = J.Int(combined, "final"), ["breakdown"] = granular };
    }

    public static JsonArray RollBonusEntries(JsonNode? value)
    {
        var entries = new JsonArray();
        var listed = 0;
        foreach (var entry in J.ArrAt(value, "breakdown").OfType<JsonObject>())
        {
            var op = J.Str(entry, "op");
            var amount = J.Int(entry, "value");
            if ((op == "base" || op == "add") && amount != 0)
            {
                entries.Add(new JsonObject
                {
                    ["sourceId"] = J.Str(entry, "sourceId"),
                    ["label"] = J.Str(entry, "label"),
                    ["value"] = amount,
                });
                listed += amount;
            }
        }
        var final = J.Int(value, "final");
        var remainder = final - listed;
        if (remainder != 0)
        {
            entries.Add(new JsonObject
            {
                ["sourceId"] = "bonus.other",
                ["label"] = entries.Count == 0 ? "调整值" : "其他修正",
                ["value"] = remainder,
            });
        }
        return entries;
    }

    // ---- abilities ----
    public static int AbilityMod(int score) => (int)Math.Floor((score - 10) / 2.0);
    public static int AbilityModValue(JsonObject unit, string key) => AbilityMod(J.Int(J.GetObj(unit, "abilities"), key));
    public static int TotalLevel(JsonObject unit)
    {
        if (J.Str(unit, "tier") != "character") return 0;
        var total = 0;
        foreach (var entry in J.ArrAt(unit, "classes").OfType<JsonObject>()) total += J.Int(entry, "level");
        return total;
    }

    public static int ChallengeProficiency(double rating)
    {
        if (rating < 1) return 2;
        return 2 + (int)Math.Floor((rating - 1) / 4);
    }

    public static int ProficiencyBonusNumber(JsonObject unit)
    {
        if (J.Str(unit, "tier") == "character")
        {
            var level = Math.Max(1, TotalLevel(unit));
            return 2 + (int)Math.Floor((level - 1) / 4.0);
        }
        if (unit.ContainsKey("proficiencyOverride") && unit["proficiencyOverride"] is not null)
        {
            return J.Int(unit, "proficiencyOverride");
        }
        var challenge = J.GetObj(unit, "challenge");
        var rating = challenge is null ? 0 : J.Num(challenge, "rating");
        return ChallengeProficiency(rating);
    }

    public static JsonObject ProficiencyBonusValue(JsonObject unit)
    {
        if (J.Str(unit, "tier") == "character")
        {
            var level = Math.Max(1, TotalLevel(unit));
            return Combine(2 + (int)Math.Floor((level - 1) / 4.0), $"角色等级 {level}", "proficiency.level", new List<JsonObject>());
        }
        if (unit.ContainsKey("proficiencyOverride") && unit["proficiencyOverride"] is not null)
        {
            return Combine(J.Int(unit, "proficiencyOverride"), "内容显式熟练", "proficiency.override", new List<JsonObject>());
        }
        var challenge = J.GetObj(unit, "challenge");
        var rating = challenge is null ? 0 : J.Num(challenge, "rating");
        return Combine(ChallengeProficiency(rating), $"CR {JsJson.FormatNumber(rating)}", "proficiency.cr", new List<JsonObject>());
    }

    public static JsonObject SaveBonus(JsonObject unit, string key)
    {
        var parts = new List<(string, string, int)>
        {
            ($"ability.{key}", $"{key.ToUpperInvariant()} 调整值", AbilityModValue(unit, key)),
        };
        if (J.ArrAt(unit, "saveProficiencies").Any(item => J.NodeStr(item) == key))
        {
            parts.Add(("proficiency.save", "豁免熟练", ProficiencyBonusNumber(unit)));
        }
        return CombineParts(parts, ModifiersFor(unit, "save", key));
    }

    public static JsonObject InitiativeBonus(JsonObject unit)
    {
        var parts = new List<(string, string, int)>
        {
            ("ability.dex", "DEX 调整值", AbilityModValue(unit, "dex")),
        };
        return CombineParts(parts, ModifiersFor(unit, "initiative", null));
    }

    private static readonly Dictionary<string, string> SkillAbilityMap = new()
    {
        ["acrobatics"] = "dex", ["animal_handling"] = "wis", ["arcana"] = "int", ["athletics"] = "str",
        ["deception"] = "cha", ["history"] = "int", ["insight"] = "wis", ["intimidation"] = "cha",
        ["investigation"] = "int", ["medicine"] = "wis", ["nature"] = "int", ["perception"] = "wis",
        ["performance"] = "cha", ["persuasion"] = "cha", ["religion"] = "int", ["sleight_of_hand"] = "dex",
        ["stealth"] = "dex", ["survival"] = "wis",
    };

    public static string SkillAbility(string skill) => SkillAbilityMap.TryGetValue(skill, out var ability) ? ability : "int";

    public static JsonObject SkillBonus(JsonObject unit, string skill)
    {
        var key = SkillAbility(skill);
        var parts = new List<(string, string, int)>
        {
            ($"ability.{key}", $"{key.ToUpperInvariant()} 调整值", AbilityModValue(unit, key)),
        };
        JsonObject? entry = null;
        foreach (var candidate in J.ArrAt(unit, "skillProficiencies").OfType<JsonObject>())
        {
            if (J.Str(candidate, "skill") == skill) { entry = candidate; break; }
        }
        if (entry is not null && J.Bool(entry, "proficient")) parts.Add(("proficiency.skill", "技能熟练", ProficiencyBonusNumber(unit)));
        if (entry is not null && J.Bool(entry, "expertise")) parts.Add(("proficiency.expertise", "专精", ProficiencyBonusNumber(unit)));
        return CombineParts(parts, ModifiersFor(unit, "check", skill));
    }

    public static JsonObject? SpellSaveDC(JsonObject unit)
    {
        string? ability;
        if (J.Str(unit, "tier") == "character")
        {
            var spellcasting = J.GetObj(unit, "spellcasting");
            var sources = J.ArrAt(spellcasting, "sources");
            ability = sources.Count > 0 && sources[0] is JsonObject source ? J.StrOrNull(source, "ability") : null;
        }
        else
        {
            ability = J.StrOrNull(J.GetObj(unit, "spellcasting"), "ability");
        }
        if (ability is null) return null;
        var parts = new List<(string, string, int)>
        {
            ("base.dc", "基础 8", 8),
            ("proficiency", "熟练", ProficiencyBonusNumber(unit)),
            ($"ability.{ability}", $"{ability.ToUpperInvariant()} 调整值", AbilityModValue(unit, ability)),
        };
        return CombineParts(parts, ModifiersFor(unit, "spellSaveDc", null));
    }

    public static JsonObject SpellAttackBonus(JsonObject caster, string ability)
    {
        var parts = new List<(string, string, int)>
        {
            ($"ability.{ability}", $"{ability.ToUpperInvariant()} 调整值", AbilityModValue(caster, ability)),
            ("proficiency.spell", "施法熟练", ProficiencyBonusNumber(caster)),
        };
        return CombineParts(parts, ModifiersFor(caster, "attack", null));
    }

    public static JsonObject SpellSaveDcFor(JsonObject caster, string ability)
    {
        var parts = new List<(string, string, int)>
        {
            ("base.dc", "基础 8", 8),
            ("proficiency.spell", "施法熟练", ProficiencyBonusNumber(caster)),
            ($"ability.{ability}", $"{ability.ToUpperInvariant()} 调整值", AbilityModValue(caster, ability)),
        };
        return CombineParts(parts, ModifiersFor(caster, "spellSaveDc", null));
    }

    // ---- armor / hp / speed ----
    private static int? DexCap(JsonNode? armor)
    {
        if (armor is not JsonObject obj || !obj.ContainsKey("dexCap") || obj["dexCap"] is null) return null;
        return J.Int(obj, "dexCap");
    }

    public static JsonObject ArmorClass(JsonObject unit)
    {
        var creature = IsCreature(unit);
        var dex = creature ? AbilityModValue(unit, "dex") : 0;
        var candidates = new List<(int Value, string SourceId, string Label)>();
        if (creature)
        {
            candidates.Add((10 + dex, "ac.unarmored", "无甲 10 + DEX"));
            foreach (var item in J.ArrAt(unit, "equipment").OfType<JsonObject>())
            {
                var armor = J.GetObj(item, "armor");
                if (armor is null) continue;
                var baseAc = J.Int(armor, "baseAc");
                var cap = DexCap(armor);
                var dexPart = cap == 0 ? 0 : cap is null ? dex : Math.Min(dex, cap.Value);
                candidates.Add((baseAc + dexPart, $"ac.armor.{J.Str(item, "itemId")}", $"{J.Str(item, "name")} {baseAc}{(dexPart != 0 ? $" + {dexPart}" : "")}"));
            }
            var natural = J.GetObj(unit, "defenses")?["naturalAc"];
            if (natural is not null) candidates.Add((J.Int(J.GetObj(unit, "defenses"), "naturalAc"), "ac.natural", "天生护甲"));
        }
        else
        {
            var defenses = J.GetObj(unit, "defenses");
            var naturalValue = defenses is not null && defenses.ContainsKey("naturalAc") && defenses["naturalAc"] is not null ? J.Int(defenses, "naturalAc") : 10;
            candidates.Add((naturalValue, "ac.object", "物件 AC"));
        }
        var best = candidates.OrderByDescending(c => c.Value).ThenBy(c => c.SourceId, StringComparer.Ordinal).First();
        var parts = new List<(string, string, int)> { (best.SourceId, best.Label, best.Value) };
        if (creature)
        {
            foreach (var item in J.ArrAt(unit, "equipment").OfType<JsonObject>())
            {
                var shield = J.GetObj(item, "shield");
                if (shield is not null) parts.Add(($"ac.shield.{J.Str(item, "itemId")}", J.Str(item, "name"), J.Int(shield, "bonus")));
            }
        }
        return CombineParts(parts, ModifiersFor(unit, "ac", null));
    }

    public static JsonObject MaxHp(JsonObject unit)
    {
        var value = Combine(J.Int(unit, "baseMaxHp"), "基础最大 HP", "hp.base", ModifiersFor(unit, "maxHp", null));
        value["final"] = Math.Max(1, J.Int(value, "final"));
        return value;
    }

    public static JsonObject SpeedFor(JsonObject unit, string mode)
    {
        var speed = J.GetObj(unit, "speed");
        var value = Combine(J.Int(speed, mode), $"{mode} 速度", $"speed.{mode}", ModifiersFor(unit, "speed", mode));
        value["final"] = Math.Max(0, J.Int(value, "final"));
        return value;
    }

    // ---- attack ----
    public static JsonObject? WeaponAction(JsonObject unit)
    {
        var actions = J.ArrAt(unit, "actions").OfType<JsonObject>().ToList();
        return actions.FirstOrDefault(action => J.Str(action, "kind") == "weapon" && J.Has(action, "attack") && action["attack"] is not null)
            ?? actions.FirstOrDefault(action => J.Has(action, "attack") && action["attack"] is not null);
    }

    public static JsonObject AttackBonus(JsonObject unit, JsonObject action)
    {
        var attack = J.GetObj(action, "attack");
        if (attack is null) return new JsonObject { ["final"] = 0, ["breakdown"] = new JsonArray() };
        var ability = J.Str(attack, "ability");
        var parts = new List<(string, string, int)>
        {
            ($"ability.{ability}", $"{ability.ToUpperInvariant()} 调整值", AbilityModValue(unit, ability)),
        };
        if (J.Bool(attack, "proficient")) parts.Add(("proficiency.weapon", "武器熟练", ProficiencyBonusNumber(unit)));
        var magic = J.Int(attack, "magicBonus");
        if (magic != 0) parts.Add(("weapon.magic", "武器魔法加值", magic));
        return CombineParts(parts, ModifiersFor(unit, "attack", J.Str(action, "id")));
    }

    public static int DamageBonus(JsonObject unit, JsonObject action)
    {
        var attack = J.GetObj(action, "attack");
        if (attack is null) return 0;
        var extra = J.Int(Combine(0, "基础", "damage.base", ModifiersFor(unit, "damage", J.Str(action, "id"))), "final");
        return AbilityModValue(unit, J.Str(attack, "ability")) + J.Int(attack, "extraDamageBonus") + extra;
    }

    private static string ShortEffectName(string effectId) => effectId.Split('.').Last();
    private static string ShortContentId(string contentId) => contentId.Split('.').Last();

    public static JsonObject? WeaponProjection(JsonObject unit, JsonObject action, DeriveContent? content = null)
    {
        var attack = J.GetObj(action, "attack");
        if (attack is null) return null;
        var actionId = J.Str(action, "id");
        JsonObject? equipped = null;
        foreach (var entry in J.ArrAt(unit, "equipment").OfType<JsonObject>())
        {
            var itemId = J.Str(entry, "itemId");
            if (actionId == $"action.{itemId}" || actionId == $"action.{itemId}.thrown") { equipped = entry; break; }
        }
        var equippedItemId = equipped is null ? null : J.StrOrNull(equipped, "itemId");
        var definition = equippedItemId is null ? null : content?.Items?.Get(equippedItemId);
        var effects = new JsonArray();
        if (definition is not null)
        {
            foreach (var entry in J.ArrAt(definition, "effects").OfType<JsonObject>())
            {
                var effectId = J.StrOrNull(entry, "effectId");
                if (effectId is null) continue;
                var effectDefinition = content?.Effects?.Get(effectId);
                effects.Add(new JsonObject
                {
                    ["id"] = effectId,
                    ["name"] = effectDefinition is null ? ShortEffectName(effectId) : J.Str(effectDefinition, "name"),
                    ["description"] = effectDefinition is null ? null : J.StrOrNull(effectDefinition, "description"),
                });
            }
        }
        else if (equippedItemId is not null)
        {
            foreach (var instance in J.ArrAt(unit, "effects").OfType<JsonObject>())
            {
                if (J.StrOrNull(instance, "sourceId") != equippedItemId) continue;
                var effectId = J.Str(instance, "effectId");
                var effectDefinition = content?.Effects?.Get(effectId);
                effects.Add(new JsonObject
                {
                    ["id"] = effectId,
                    ["name"] = effectDefinition is null ? ShortEffectName(effectId) : J.Str(effectDefinition, "name"),
                    ["description"] = effectDefinition is null ? null : J.StrOrNull(effectDefinition, "description"),
                });
            }
        }
        var weaponDefinition = definition is null ? null : J.GetObj(definition, "weapon");
        var method = J.StrOrNull(attack, "method") ?? J.Str(attack, "kind");
        var projection = new JsonObject
        {
            ["actionId"] = actionId,
            ["name"] = J.Str(action, "name"),
            ["itemId"] = equippedItemId,
            ["kind"] = J.Str(attack, "kind"),
            ["method"] = method,
            ["attackBonus"] = AttackBonus(unit, action),
            ["damage"] = new JsonObject
            {
                ["dice"] = J.GetObj(attack, "damageDice")?.DeepClone() ?? new JsonObject(),
                ["bonus"] = DamageBonus(unit, action),
                ["type"] = J.StrOrNull(attack, "damageType"),
            },
            ["rangeFt"] = J.Int(attack, "rangeFt"),
            ["longRangeFt"] = method == "thrown"
                ? LongRangeThrown(weaponDefinition)
                : (weaponDefinition is not null && weaponDefinition.ContainsKey("longRangeFt") && weaponDefinition["longRangeFt"] is not null ? J.Int(weaponDefinition, "longRangeFt") : null),
            ["properties"] = weaponDefinition is not null && weaponDefinition["properties"] is JsonArray props
                ? new JsonArray(props.Select(item => item?.DeepClone()).ToArray())
                : new JsonArray(),
            ["mastery"] = weaponDefinition is null ? null : J.StrOrNull(weaponDefinition, "mastery"),
            ["effects"] = effects,
        };
        JsonNode? parameters = attack.ContainsKey("parameters") && attack["parameters"] is not null
            ? attack["parameters"]
            : weaponDefinition?["parameters"];
        if (parameters is not null) projection["parameters"] = parameters.DeepClone();
        return projection;
    }

    private static int? LongRangeThrown(JsonObject? weaponDefinition)
    {
        var thrown = J.GetObj(weaponDefinition, "thrown");
        if (thrown is null || !thrown.ContainsKey("longFt") || thrown["longFt"] is null) return null;
        return J.Int(thrown, "longFt");
    }

    public static JsonArray WeaponRecord(JsonObject unit, DeriveContent? content = null)
    {
        var weapons = new JsonArray();
        foreach (var action in J.ArrAt(unit, "actions").OfType<JsonObject>())
        {
            if (!action.ContainsKey("attack") || action["attack"] is null) continue;
            var projection = WeaponProjection(unit, action, content);
            if (projection is not null) weapons.Add(projection);
        }
        return weapons;
    }

    // ---- derived sheet ----
    public static JsonArray ConditionRecords(JsonObject unit, DeriveContent? content = null)
    {
        var output = new JsonArray();
        foreach (var instance in J.ArrAt(unit, "conditions").OfType<JsonObject>())
        {
            var conditionId = J.Str(instance, "conditionId");
            var definition = content?.Conditions?.Get(conditionId);
            var level = J.Int(instance, "level");
            JsonObject? levelDef = null;
            if (definition is not null)
            {
                var levelArr = J.ArrAt(definition, "levels");
                foreach (var entry in levelArr.OfType<JsonObject>())
                {
                    if (J.Int(entry, "level") == level) { levelDef = entry; break; }
                }
            }
            var maxLevel = definition is null ? Math.Max(level, 1) : J.ArrAt(definition, "levels").Count;
            var presentation = definition is null ? null : J.GetObj(definition, "presentation");
            output.Add(new JsonObject
            {
                ["instanceId"] = J.Str(instance, "id"),
                ["conditionId"] = conditionId,
                ["name"] = definition is null ? conditionId : J.Str(definition, "name"),
                ["level"] = level,
                ["maxLevel"] = maxLevel,
                ["levelName"] = levelDef is null ? null : J.StrOrNull(levelDef, "name"),
                ["description"] = (levelDef is not null ? J.StrOrNull(levelDef, "description") : null) ?? (definition is not null ? J.StrOrNull(definition, "description") : null),
                ["modifiers"] = new JsonArray(J.ArrAt(instance, "modifiers").Select(m => m?.DeepClone()).ToArray()),
                ["duration"] = J.GetObj(instance, "duration")?.DeepClone() ?? new JsonObject { ["kind"] = "permanent", ["remaining"] = null },
                ["color"] = presentation is null ? null : J.StrOrNull(presentation, "color"),
                ["icon"] = presentation is null ? null : J.StrOrNull(presentation, "icon"),
            });
        }
        return output;
    }

    public static JsonObject AbilityModRecord(JsonObject unit)
    {
        var record = new JsonObject();
        foreach (var key in new[] { "str", "dex", "con", "int", "wis", "cha" })
        {
            record[key] = Combine(AbilityModValue(unit, key), $"{key.ToUpperInvariant()} 调整值", $"ability.{key}", new List<JsonObject>());
        }
        return record;
    }

    public static JsonArray EquipmentRecord(JsonObject unit, DeriveContent? content = null)
    {
        var output = new JsonArray();
        foreach (var equipped in J.ArrAt(unit, "equipment").OfType<JsonObject>())
        {
            var itemId = J.Str(equipped, "itemId");
            var definition = content?.Items?.Get(itemId);
            var effects = new JsonArray();
            if (definition is not null)
            {
                foreach (var entry in J.ArrAt(definition, "effects").OfType<JsonObject>())
                {
                    var effectId = J.StrOrNull(entry, "effectId");
                    if (effectId is null) continue;
                    var effectDefinition = content?.Effects?.Get(effectId);
                    effects.Add(new JsonObject
                    {
                        ["id"] = effectId,
                        ["name"] = effectDefinition is null ? ShortEffectName(effectId) : J.Str(effectDefinition, "name"),
                        ["description"] = effectDefinition is null ? null : J.StrOrNull(effectDefinition, "description"),
                    });
                }
            }
            else
            {
                foreach (var instance in J.ArrAt(unit, "effects").OfType<JsonObject>())
                {
                    if (J.StrOrNull(instance, "sourceId") != itemId) continue;
                    var effectId = J.Str(instance, "effectId");
                    var effectDefinition = content?.Effects?.Get(effectId);
                    effects.Add(new JsonObject
                    {
                        ["id"] = effectId,
                        ["name"] = effectDefinition is null ? ShortEffectName(effectId) : J.Str(effectDefinition, "name"),
                        ["description"] = effectDefinition is null ? null : J.StrOrNull(effectDefinition, "description"),
                    });
                }
            }
            output.Add(new JsonObject
            {
                ["slot"] = J.Str(equipped, "slot"),
                ["itemId"] = itemId,
                ["name"] = definition is null ? J.Str(equipped, "name") : J.Str(definition, "name"),
                ["description"] = definition is null ? null : J.StrOrNull(definition, "description"),
                ["category"] = definition is null ? null : J.StrOrNull(definition, "category"),
                ["rarity"] = definition is null ? null : J.StrOrNull(definition, "rarity"),
                ["hands"] = J.Int(equipped, "hands"),
                ["effects"] = effects,
                ["modifiers"] = new JsonArray(J.ArrAt(equipped, "modifiers").Select(m => m?.DeepClone()).ToArray()),
            });
        }
        return output;
    }

    public static JsonArray BackpackEntries(JsonObject backpack, DeriveContent? content)
    {
        var entries = new JsonArray();
        void Visit(JsonObject current, int depth)
        {
            if (depth > 4) return;
            foreach (var entry in J.ArrAt(current, "entries").OfType<JsonObject>())
            {
                var itemId = J.Str(entry, "itemId");
                var item = content?.Items?.Get(itemId);
                var presentation = item is null ? null : J.GetObj(item, "presentation");
                var durability = entry["durability"] is null ? (int?)null : J.Int(entry, "durability");
                var maxDurability = entry["maxDurability"] is null ? (int?)null : J.Int(entry, "maxDurability");
                var usesRemaining = entry["usesRemaining"] is null ? (int?)null : J.Int(entry, "usesRemaining");
                entries.Add(new JsonObject
                {
                    ["itemId"] = itemId,
                    ["name"] = item is null ? ShortContentId(itemId) : J.Str(item, "name"),
                    ["description"] = item is null ? null : J.StrOrNull(item, "description"),
                    ["category"] = item is null ? null : J.StrOrNull(item, "category"),
                    ["icon"] = presentation is null ? null : J.StrOrNull(presentation, "icon"),
                    ["quantity"] = J.Int(entry, "quantity", 1),
                    ["depth"] = depth,
                    ["usesRemaining"] = usesRemaining,
                    ["durability"] = durability,
                    ["maxDurability"] = maxDurability,
                    ["broken"] = durability is not null && maxDurability is not null && durability <= 0,
                });
                if (entry["container"] is JsonObject container) Visit(container, depth + 1);
            }
        }
        Visit(backpack, 0);
        return entries;
    }

    public static JsonArray BackpackRecord(JsonObject unit, DeriveContent? content = null)
    {
        var entries = new JsonArray();
        if (J.Str(unit, "tier") != "character") return entries;
        if (J.GetObj(unit, "backpack") is JsonObject runtime)
        {
            return BackpackEntries(runtime, content);
        }
        var definition = content?.Characters?.Get(J.Str(unit, "contentId"));
        var backpack = definition is null ? null : J.GetObj(definition, "backpack");
        if (backpack is null) return entries;
        return BackpackEntries(backpack, content);
    }

    public static JsonObject SpeedRecord(JsonObject unit)
    {
        var record = new JsonObject();
        foreach (var mode in new[] { "walk", "fly", "swim", "climb", "burrow" })
        {
            var value = SpeedFor(unit, mode);
            if (mode == "walk" || J.Int(value, "final") > 0) record[mode] = value;
        }
        return record;
    }

    public static JsonObject AttackRecord(JsonObject unit)
    {
        var record = new JsonObject();
        foreach (var action in J.ArrAt(unit, "actions").OfType<JsonObject>())
        {
            if (action.ContainsKey("attack") && action["attack"] is not null) record[J.Str(action, "id")] = AttackBonus(unit, action);
        }
        return record;
    }

    public static JsonObject SaveRecord(JsonObject unit)
    {
        var record = new JsonObject();
        foreach (var key in new[] { "str", "dex", "con", "int", "wis", "cha" }) record[key] = SaveBonus(unit, key);
        return record;
    }

    public static JsonObject SkillRecord(JsonObject unit)
    {
        var keys = new HashSet<string>();
        foreach (var entry in J.ArrAt(unit, "skillProficiencies").OfType<JsonObject>()) keys.Add(J.Str(entry, "skill"));
        if (J.Str(unit, "tier") == "character")
        {
            foreach (var skill in J.ArrAt(unit, "expertise")) keys.Add(J.NodeStr(skill));
        }
        var record = new JsonObject();
        foreach (var skill in keys.OrderBy(key => key, StringComparer.Ordinal)) record[skill] = SkillBonus(unit, skill);
        return record;
    }

    public static JsonObject SheetFor(JsonObject unit, DeriveContent? content = null)
    {
        if (!IsCreature(unit))
        {
            return new JsonObject
            {
                ["unitId"] = J.Str(unit, "id"),
                ["ac"] = ArmorClass(unit),
                ["maxHp"] = MaxHp(unit),
                ["initiative"] = new JsonObject { ["final"] = 0, ["breakdown"] = new JsonArray() },
                ["proficiencyBonus"] = new JsonObject { ["final"] = 0, ["breakdown"] = new JsonArray() },
                ["speed"] = new JsonObject(),
                ["attacks"] = new JsonObject(),
                ["saves"] = new JsonObject(),
                ["skills"] = new JsonObject(),
                ["spellSaveDC"] = null,
                ["abilityMods"] = new JsonObject(),
                ["equipment"] = new JsonArray(),
                ["weapons"] = new JsonArray(),
                ["backpack"] = new JsonArray(),
                ["conditions"] = new JsonArray(),
            };
        }
        return new JsonObject
        {
            ["unitId"] = J.Str(unit, "id"),
            ["ac"] = ArmorClass(unit),
            ["maxHp"] = MaxHp(unit),
            ["initiative"] = InitiativeBonus(unit),
            ["proficiencyBonus"] = ProficiencyBonusValue(unit),
            ["speed"] = SpeedRecord(unit),
            ["attacks"] = AttackRecord(unit),
            ["saves"] = SaveRecord(unit),
            ["skills"] = SkillRecord(unit),
            ["spellSaveDC"] = SpellSaveDC(unit),
            ["abilityMods"] = AbilityModRecord(unit),
            ["equipment"] = EquipmentRecord(unit, content),
            ["weapons"] = WeaponRecord(unit, content),
            ["backpack"] = BackpackRecord(unit, content),
            ["conditions"] = ConditionRecords(unit, content),
        };
    }

    public static JsonArray Sheets(JsonObject state, DeriveContent? content = null)
    {
        var sheets = new JsonArray();
        foreach (var unit in J.ArrAt(state, "units").OfType<JsonObject>()) sheets.Add(SheetFor(unit, content));
        return sheets;
    }
}
