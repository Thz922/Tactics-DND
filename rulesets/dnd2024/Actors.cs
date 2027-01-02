using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

public static class Actors
{
    private static (int Count, int Faces) ParseDamageDice(string expression)
    {
        if (expression == "1d1") return (1, 1);
        var parsed = Dice.Parse(expression);
        if (!parsed.Ok || parsed.Terms.Count != 1) throw new InvalidOperationException($"INVALID_WEAPON_DICE:{expression}");
        var term = parsed.Terms[0];
        if (term.Kind != "dice" || term.Sign != 1) throw new InvalidOperationException($"INVALID_WEAPON_DICE:{expression}");
        return (term.Count, term.Faces);
    }

    private static JsonObject? BuildWeaponProfile(JsonObject item, JsonObject abilities, JsonArray weaponProficiencies)
    {
        var weapon = J.GetObj(item, "weapon");
        if (weapon is null) return null;
        string ability;
        var weaponAbility = J.Str(weapon, "ability");
        if (weaponAbility == "finesse")
        {
            ability = Derive.AbilityMod(J.Int(abilities, "str")) >= Derive.AbilityMod(J.Int(abilities, "dex")) ? "str" : "dex";
        }
        else
        {
            ability = weaponAbility;
        }
        var category = J.Str(weapon, "category");
        var damage = J.GetObj(weapon, "damage") ?? new JsonObject();
        var dice = ParseDamageDice(J.Str(damage, "dice"));
        var profile = new JsonObject
        {
            ["ability"] = ability,
            ["proficient"] = weaponProficiencies.Any(entry => J.NodeStr(entry) == category),
            ["magicBonus"] = weapon.ContainsKey("magicBonus") && weapon["magicBonus"] is not null ? J.Int(weapon, "magicBonus") : 0,
            ["damageDice"] = new JsonObject { ["count"] = dice.Count, ["faces"] = dice.Faces },
            ["damageType"] = J.Str(damage, "type"),
            ["extraDamageBonus"] = 0,
            ["rangeFt"] = J.Int(weapon, "rangeFt"),
            ["kind"] = J.Str(weapon, "kind"),
            ["method"] = J.Str(weapon, "kind"),
        };
        if (weapon.ContainsKey("parameters") && weapon["parameters"] is not null) profile["parameters"] = weapon["parameters"]!.DeepClone();
        return profile;
    }

    private static (JsonArray Equipment, JsonArray Actions, JsonObject EquipmentSlots) ResolveEquipment(
        JsonArray entries,
        JsonObject abilities,
        JsonArray weaponProficiencies,
        PackContent content)
    {
        var equipment = new JsonArray();
        var actions = new JsonArray();
        var equipmentSlots = new JsonObject
        {
            ["armor"] = null, ["shield"] = null, ["mainHand"] = null, ["offHand"] = null,
            ["ring1"] = null, ["ring2"] = null, ["amulet"] = null, ["other"] = null,
        };
        foreach (var entry in entries.OfType<JsonObject>())
        {
            var itemId = J.Str(entry, "itemId");
            var item = content.Items.Get(itemId) ?? throw new InvalidOperationException($"UNKNOWN_ITEM:{itemId}");
            var slot = J.Str(entry, "slot");
            var equip = J.GetObj(item, "equip");
            var equipSlots = J.ArrAt(equip, "slots");
            if (equip is null || !equipSlots.Any(itemSlot => J.NodeStr(itemSlot) == slot))
            {
                throw new InvalidOperationException($"INVALID_EQUIP_SLOT:{itemId}@{slot}");
            }
            if (equipmentSlots.ContainsKey(slot) && equipmentSlots[slot] is not null)
            {
                throw new InvalidOperationException($"DUPLICATE_EQUIP_SLOT:{slot}");
            }
            equipmentSlots[slot] = itemId;
            var weapon = BuildWeaponProfile(item, abilities, weaponProficiencies);
            var armorRaw = J.GetObj(item, "armor");
            var shieldRaw = J.GetObj(item, "shield");
            var equipmentEntry = new JsonObject
            {
                ["slot"] = slot,
                ["itemId"] = J.Str(item, "id"),
                ["name"] = J.Str(item, "name"),
                ["hands"] = equip is not null && equip.ContainsKey("hands") && equip["hands"] is not null ? J.Int(equip, "hands") : 0,
                ["armor"] = armorRaw is null ? null : new JsonObject
                {
                    ["baseAc"] = J.Int(armorRaw, "baseAc"),
                    ["dexCap"] = armorRaw.ContainsKey("dexCap") && armorRaw["dexCap"] is not null ? J.Int(armorRaw, "dexCap") : null,
                    ["category"] = J.Str(armorRaw, "category"),
                },
                ["shield"] = shieldRaw is null ? null : new JsonObject { ["bonus"] = J.Int(shieldRaw, "bonus") },
                ["weapon"] = weapon,
                ["modifiers"] = new JsonArray(J.ArrAt(item, "modifiers").Select(modifier => modifier?.DeepClone()).ToArray()),
            };
            equipment.Add(equipmentEntry);
            if (weapon is not null)
            {
                actions.Add(new JsonObject
                {
                    ["id"] = $"action.{J.Str(item, "id")}",
                    ["name"] = J.Str(item, "name"),
                    ["kind"] = "weapon",
                    ["attack"] = weapon.DeepClone(),
                    ["uses"] = null,
                });
                var itemWeapon = J.GetObj(item, "weapon");
                var thrown = itemWeapon is null ? null : J.GetObj(itemWeapon, "thrown");
                if (thrown is not null)
                {
                    var thrownAttack = (JsonObject)weapon.DeepClone();
                    thrownAttack["method"] = "thrown";
                    thrownAttack["rangeFt"] = J.Int(thrown, "normalFt");
                    actions.Add(new JsonObject
                    {
                        ["id"] = $"action.{J.Str(item, "id")}.thrown",
                        ["name"] = $"{J.Str(item, "name")} (Thrown)",
                        ["kind"] = "weapon",
                        ["attack"] = thrownAttack,
                        ["uses"] = null,
                    });
                }
            }
        }
        return (equipment, actions, equipmentSlots);
    }

    private static JsonObject FullEconomy(JsonObject speed)
    {
        return new JsonObject
        {
            ["action"] = true,
            ["bonusAction"] = true,
            ["reaction"] = true,
            ["movementFt"] = J.Int(speed, "walk"),
            ["spellSlotUsed"] = false,
        };
    }

    private static JsonObject? InstantiateSpellcasting(JsonObject? template)
    {
        if (template is null) return null;
        var sources = new JsonArray();
        foreach (var source in J.ArrAt(template, "sources").OfType<JsonObject>())
        {
            sources.Add(new JsonObject
            {
                ["classId"] = J.Str(source, "classId"),
                ["ability"] = J.Str(source, "ability"),
                ["known"] = new JsonArray(J.ArrAt(source, "known").Select(item => item?.DeepClone()).ToArray()),
                ["prepared"] = new JsonArray(J.ArrAt(source, "prepared").Select(item => item?.DeepClone()).ToArray()),
            });
        }
        var slots = new JsonArray();
        foreach (var pool in J.ArrAt(template, "slots").OfType<JsonObject>().OrderBy(pool => J.Str(pool, "id"), StringComparer.Ordinal))
        {
            var levels = new JsonArray();
            foreach (var entry in J.ArrAt(pool, "levels").OfType<JsonObject>().OrderBy(entry => J.Int(entry, "level")))
            {
                levels.Add(new JsonObject { ["level"] = J.Int(entry, "level"), ["max"] = J.Int(entry, "max"), ["used"] = 0 });
            }
            slots.Add(new JsonObject
            {
                ["id"] = J.Str(pool, "id"),
                ["classId"] = pool.ContainsKey("classId") ? J.StrOrNull(pool, "classId") : null,
                ["recharge"] = J.Str(pool, "recharge"),
                ["levels"] = levels,
            });
        }
        return new JsonObject { ["sources"] = sources, ["slots"] = slots };
    }

    private static JsonArray CloneStringArray(JsonNode? node)
    {
        return new JsonArray(J.ArrAt(node, "x").Count == 0 && node is JsonArray arr ? arr.Select(item => item?.DeepClone()).ToArray() : Array.Empty<JsonNode?>());
    }

    private static JsonArray CloneArray(JsonNode? node)
    {
        return node is JsonArray arr ? new JsonArray(arr.Select(item => item?.DeepClone()).ToArray()) : new JsonArray();
    }

    private static JsonObject CloneObject(JsonNode? node)
    {
        return node is JsonObject obj ? (JsonObject)obj.DeepClone() : new JsonObject();
    }

    public static JsonObject InstantiateUnit(JsonObject definition, JsonObject placement, PackContent content)
    {
        var abilities = J.GetObj(definition, "abilities") ?? new JsonObject();
        var weaponProficiencies = J.ArrAt(definition, "weaponProficiencies");
        var resolved = ResolveEquipment(J.ArrAt(definition, "equipment"), abilities, weaponProficiencies, content);
        var defenses = CloneObject(definition["defenses"]);
        defenses["resistances"] = CloneArray(defenses["resistances"]);
        defenses["immunities"] = CloneArray(defenses["immunities"]);
        defenses["vulnerabilities"] = CloneArray(defenses["vulnerabilities"]);
        var speed = CloneObject(definition["speed"]);
        var skillProficiencies = new JsonArray((definition["skillProficiencies"] as JsonArray ?? new JsonArray()).Select(entry => entry?.DeepClone()).ToArray());
        var senses = new JsonArray((definition["senses"] as JsonArray ?? new JsonArray()).Select(entry => entry?.DeepClone()).ToArray());
        return new JsonObject
        {
            ["tier"] = "entity",
            ["id"] = J.Str(placement, "id"),
            ["contentId"] = J.Str(definition, "id"),
            ["contentVersion"] = J.Int(definition, "version"),
            ["name"] = J.Str(definition, "name"),
            ["faction"] = J.Str(placement, "faction"),
            ["control"] = J.GetObj(placement, "control")?.DeepClone() ?? new JsonObject(),
            ["position"] = J.GetObj(placement, "position")?.DeepClone() ?? new JsonObject(),
            ["size"] = J.Str(definition, "size"),
            ["status"] = "active",
            ["hp"] = J.Int(definition, "baseMaxHp"),
            ["baseMaxHp"] = J.Int(definition, "baseMaxHp"),
            ["tempHp"] = 0,
            ["defenses"] = defenses,
            ["effects"] = new JsonArray(),
            ["tags"] = CloneArray(definition["tags"]),
            ["creatureType"] = J.Str(definition, "creatureType"),
            ["abilities"] = CloneObject(definition["abilities"]),
            ["challenge"] = definition["challenge"] is JsonObject challenge ? challenge.DeepClone() : null,
            ["proficiencyOverride"] = definition.ContainsKey("proficiencyOverride") && definition["proficiencyOverride"] is not null ? definition["proficiencyOverride"]!.DeepClone() : null,
            ["speed"] = speed,
            ["senses"] = senses,
            ["languages"] = CloneArray(definition["languages"]),
            ["saveProficiencies"] = CloneArray(definition["saveProficiencies"]),
            ["skillProficiencies"] = skillProficiencies,
            ["armorProficiencies"] = CloneArray(definition["armorProficiencies"]),
            ["weaponProficiencies"] = CloneArray(definition["weaponProficiencies"]),
            ["equipment"] = resolved.Equipment,
            ["actions"] = resolved.Actions,
            ["spellcasting"] = null,
            ["conditions"] = new JsonArray(),
            ["economy"] = FullEconomy(J.GetObj(definition, "speed") ?? new JsonObject()),
        };
    }

    public static JsonObject InstantiateCharacter(JsonObject definition, JsonObject placement, PackContent content)
    {
        var unitId = J.Str(definition, "unitId");
        var unit = content.Units.Get(unitId) ?? throw new InvalidOperationException($"UNKNOWN_UNIT:{unitId}");

        JsonNode? Pick(JsonObject primary, JsonObject fallback, string key)
        {
            if (primary.ContainsKey(key) && primary[key] is not null) return primary[key];
            return fallback[key];
        }
        JsonNode? PickIncludingNull(JsonObject primary, JsonObject fallback, string key)
        {
            return primary.ContainsKey(key) ? primary[key] : fallback[key];
        }
        var size = J.StrOrNull(definition, "size") ?? J.Str(unit, "size");
        var creatureType = J.StrOrNull(definition, "creatureType") ?? J.Str(unit, "creatureType");
        var tags = CloneArray(Pick(definition, unit, "tags"));
        var abilities = CloneObject(Pick(definition, unit, "abilities"));
        var challengeNode = PickIncludingNull(definition, unit, "challenge");
        var proficiencyNode = PickIncludingNull(definition, unit, "proficiencyOverride");
        var baseMaxHp = definition.ContainsKey("baseMaxHp") && definition["baseMaxHp"] is not null ? J.Int(definition, "baseMaxHp") : J.Int(unit, "baseMaxHp");
        var defenseSource = J.AsObj(Pick(definition, unit, "defenses")) ?? new JsonObject();
        var defenses = (JsonObject)defenseSource.DeepClone();
        defenses["resistances"] = CloneArray(defenseSource["resistances"]);
        defenses["immunities"] = CloneArray(defenseSource["immunities"]);
        defenses["vulnerabilities"] = CloneArray(defenseSource["vulnerabilities"]);
        var speed = CloneObject(Pick(definition, unit, "speed"));
        var senses = CloneArray(Pick(definition, unit, "senses"));
        var languages = CloneArray(Pick(definition, unit, "languages"));
        var saveProficiencies = CloneArray(Pick(definition, unit, "saveProficiencies"));
        var skillProficiencies = CloneArray(Pick(definition, unit, "skillProficiencies"));
        var armorProficiencies = CloneArray(Pick(definition, unit, "armorProficiencies"));
        var weaponProficiencies = CloneArray(Pick(definition, unit, "weaponProficiencies"));
        var equipmentEntries = CloneArray(Pick(definition, unit, "equipment"));
        var resolved = ResolveEquipment(equipmentEntries, abilities, weaponProficiencies, content);

        return new JsonObject
        {
            ["tier"] = "character",
            ["id"] = J.Str(placement, "id"),
            ["contentId"] = J.Str(definition, "id"),
            ["contentVersion"] = J.Int(definition, "version"),
            ["name"] = J.Str(definition, "name"),
            ["faction"] = J.Str(placement, "faction"),
            ["control"] = J.GetObj(placement, "control")?.DeepClone() ?? new JsonObject(),
            ["position"] = J.GetObj(placement, "position")?.DeepClone() ?? new JsonObject(),
            ["size"] = size,
            ["status"] = "active",
            ["hp"] = baseMaxHp,
            ["baseMaxHp"] = baseMaxHp,
            ["tempHp"] = 0,
            ["defenses"] = defenses,
            ["effects"] = new JsonArray(),
            ["tags"] = tags,
            ["creatureType"] = creatureType,
            ["abilities"] = abilities,
            ["challenge"] = challengeNode?.DeepClone(),
            ["proficiencyOverride"] = proficiencyNode?.DeepClone(),
            ["speed"] = speed,
            ["senses"] = senses,
            ["languages"] = languages,
            ["saveProficiencies"] = saveProficiencies,
            ["skillProficiencies"] = skillProficiencies,
            ["armorProficiencies"] = armorProficiencies,
            ["weaponProficiencies"] = weaponProficiencies,
            ["equipment"] = resolved.Equipment,
            ["actions"] = resolved.Actions,
            ["spellcasting"] = InstantiateSpellcasting(J.GetObj(definition, "spellcasting")),
            ["conditions"] = new JsonArray(),
            ["economy"] = FullEconomy(J.AsObj(Pick(definition, unit, "speed")) ?? new JsonObject()),
            ["speciesId"] = J.Str(definition, "speciesId"),
            ["backgroundId"] = J.Str(definition, "backgroundId"),
            ["classes"] = CloneArray(definition["classes"]),
            ["feats"] = CloneArray(definition["feats"]),
            ["expertise"] = CloneArray(definition["expertise"]),
            ["equipmentSlots"] = resolved.EquipmentSlots,
            ["resources"] = new JsonArray(),
            ["xp"] = 0,
        };
    }
}
