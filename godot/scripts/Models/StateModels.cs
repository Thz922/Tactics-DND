using System.Collections.Generic;

namespace TacticsDnd.Models;

public sealed class GameState
{
    public int SchemaVersion { get; set; }
    public string Ruleset { get; set; } = "2024";
    public int Seed { get; set; }
    public string Phase { get; set; } = "initiative";
    public string? Outcome { get; set; }
    public int Round { get; set; } = 1;
    public List<string> Order { get; set; } = new();
    public int ActiveIndex { get; set; }
    public MapState Map { get; set; } = new();
    public List<UnitState> Units { get; set; } = new();
    public List<JsonObjectLike> Pending { get; set; } = new();

    public string? ActiveActorId => Order.Count > 0 && ActiveIndex >= 0 && ActiveIndex < Order.Count ? Order[ActiveIndex] : null;

    public UnitState? FindUnit(string? id)
    {
        if (string.IsNullOrEmpty(id))
        {
            return null;
        }
        foreach (var unit in Units)
        {
            if (unit.Id == id)
            {
                return unit;
            }
        }
        return null;
    }
}

/// <summary>仅用于忽略 pending 等未建模数组的占位类型。</summary>
public sealed class JsonObjectLike
{
}

public sealed class Abilities
{
    public int Str { get; set; }
    public int Dex { get; set; }
    public int Con { get; set; }
    public int Int { get; set; }
    public int Wis { get; set; }
    public int Cha { get; set; }

    public int Get(string key) => key switch
    {
        "str" => Str,
        "dex" => Dex,
        "con" => Con,
        "int" => Int,
        "wis" => Wis,
        "cha" => Cha,
        _ => 0,
    };

    public IReadOnlyList<(string Key, int Value)> Entries() => new[]
    {
        ("str", Str), ("dex", Dex), ("con", Con), ("int", Int), ("wis", Wis), ("cha", Cha),
    };
}

public sealed class ActionEconomy
{
    public bool Action { get; set; }
    public bool BonusAction { get; set; }
    public bool Reaction { get; set; }
    public int MovementFt { get; set; }
    public bool SpellSlotUsed { get; set; }
}

public sealed class SpeedState
{
    public int Walk { get; set; }
    public int Fly { get; set; }
    public int Swim { get; set; }
    public int Climb { get; set; }
    public int Burrow { get; set; }
    public bool Hover { get; set; }
}

public sealed class DefenseState
{
    public int? NaturalAc { get; set; }
    public List<string> Resistances { get; set; } = new();
    public List<string> Immunities { get; set; } = new();
    public List<string> Vulnerabilities { get; set; } = new();
    public int? DamageThreshold { get; set; }
}

public sealed class ConditionInstanceState
{
    public string Id { get; set; } = "";
    public string ConditionId { get; set; } = "";
    public string? SourceId { get; set; }
    public int Level { get; set; } = 1;
    public List<Modifier> Modifiers { get; set; } = new();
    public RuntimeDuration Duration { get; set; } = new();
}

public sealed class UnitEffectState
{
    public string Id { get; set; } = "";
    public string EffectId { get; set; } = "";
    public string? SourceId { get; set; }
    public List<Modifier> Modifiers { get; set; } = new();
}

public sealed class EquippedItemState
{
    public string Slot { get; set; } = "";
    public string ItemId { get; set; } = "";
    public string Name { get; set; } = "";
    public int Hands { get; set; }
    public List<Modifier> Modifiers { get; set; } = new();
    public object? Weapon { get; set; }
    public object? Armor { get; set; }
    public object? Shield { get; set; }
}

public sealed class SpellSlotLevelState
{
    public int Level { get; set; }
    public int Max { get; set; }
    public int Used { get; set; }
}

public sealed class SpellSlotPoolState
{
    public string Id { get; set; } = "";
    public string? ClassId { get; set; }
    public string Recharge { get; set; } = "longRest";
    public List<SpellSlotLevelState> Levels { get; set; } = new();
}

public sealed class SpellcastingSourceState
{
    public string ClassId { get; set; } = "";
    public string Ability { get; set; } = "int";
    public List<string> Known { get; set; } = new();
    public List<string> Prepared { get; set; } = new();
}

public sealed class ClassSpellcastingState
{
    public List<SpellcastingSourceState> Sources { get; set; } = new();
    public List<SpellSlotPoolState> Slots { get; set; } = new();
}

public sealed class UnitControlState
{
    public string? SeatId { get; set; }
    public string Controller { get; set; } = "";
}

/// <summary>兼容 entity / character / worldObject 三种 tier 的扁平单位状态。</summary>
public sealed class UnitState
{
    public string Tier { get; set; } = "entity";
    public string Id { get; set; } = "";
    public string ContentId { get; set; } = "";
    public int ContentVersion { get; set; }
    public string Name { get; set; } = "";
    public string Faction { get; set; } = "";
    public UnitControlState? Control { get; set; }
    public string Size { get; set; } = "medium";
    public string Status { get; set; } = "active";
    public int Hp { get; set; }
    public int BaseMaxHp { get; set; }
    public int TempHp { get; set; }
    public CellPos Position { get; set; } = new();
    public DefenseState Defenses { get; set; } = new();
    public List<ConditionInstanceState> Conditions { get; set; } = new();
    public List<UnitEffectState> Effects { get; set; } = new();
    public List<EquippedItemState> Equipment { get; set; } = new();
    public Abilities Abilities { get; set; } = new();
    public ActionEconomy Economy { get; set; } = new();
    public SpeedState Speed { get; set; } = new();
    public ClassSpellcastingState? Spellcasting { get; set; }
    public string CreatureType { get; set; } = "";
    public List<string> Tags { get; set; } = new();
    public List<string> SaveProficiencies { get; set; } = new();
    public List<object> Feats { get; set; } = new();
    public string? SpeciesId { get; set; }
    public string? BackgroundId { get; set; }
    public string? ObjectType { get; set; }
    public bool IsCreature => Tier is "entity" or "character";
}

public sealed class DerivedBreakdownEntry
{
    public string SourceId { get; set; } = "";
    public string Label { get; set; } = "";
    public string Op { get; set; } = "add";
    public int Value { get; set; }
    public string? BonusType { get; set; }
}

public sealed class DerivedValue
{
    public int Final { get; set; }
    public List<DerivedBreakdownEntry> Breakdown { get; set; } = new();
}

public sealed class DerivedEquipmentEffect
{
    public string Id { get; set; } = "";
    public string Name { get; set; } = "";
    public string? Description { get; set; }
}

public sealed class DerivedEquipment
{
    public string Slot { get; set; } = "";
    public string ItemId { get; set; } = "";
    public string Name { get; set; } = "";
    public string? Description { get; set; }
    public string? Category { get; set; }
    public string? Rarity { get; set; }
    public int Hands { get; set; }
    public List<DerivedEquipmentEffect> Effects { get; set; } = new();
    public List<Modifier> Modifiers { get; set; } = new();
}

public sealed class DiceSpec
{
    public int Count { get; set; } = 1;
    public int Faces { get; set; } = 6;
}

public sealed class DerivedWeaponDamage
{
    public DiceSpec Dice { get; set; } = new();
    public int Bonus { get; set; }
    public string? Type { get; set; }
}

public class DerivedWeaponBase
{
    public string ActionId { get; set; } = "";
    public string Name { get; set; } = "";
    public string? ItemId { get; set; }
    public string Kind { get; set; } = "melee";
    public string? Method { get; set; }
    public DerivedValue AttackBonus { get; set; } = new();
    public DerivedWeaponDamage Damage { get; set; } = new();
    public int RangeFt { get; set; }
    public int? LongRangeFt { get; set; }
    public List<string> Properties { get; set; } = new();
    public string? Mastery { get; set; }
    public List<DerivedEquipmentEffect> Effects { get; set; } = new();

    public string MethodOrKind => string.IsNullOrEmpty(Method) ? Kind : Method;
}

public sealed class DerivedWeapon : DerivedWeaponBase
{
}

public sealed class DerivedBackpackEntry
{
    public string ItemId { get; set; } = "";
    public string Name { get; set; } = "";
    public string? Description { get; set; }
    public string? Category { get; set; }
    public string? Icon { get; set; }
    public int Quantity { get; set; }
    public int Depth { get; set; }
    public int? UsesRemaining { get; set; }
    public int? Durability { get; set; }
    public int? MaxDurability { get; set; }
    public bool Broken { get; set; }
}

public sealed class DerivedCondition
{
    public string InstanceId { get; set; } = "";
    public string ConditionId { get; set; } = "";
    public string Name { get; set; } = "";
    public int Level { get; set; } = 1;
    public int MaxLevel { get; set; } = 1;
    public string? LevelName { get; set; }
    public string? Description { get; set; }
    public List<Modifier> Modifiers { get; set; } = new();
    public RuntimeDuration Duration { get; set; } = new();
    public string? Color { get; set; }
    public string? Icon { get; set; }
}

public sealed class DerivedSheet
{
    public string UnitId { get; set; } = "";
    public DerivedValue Ac { get; set; } = new();
    public DerivedValue MaxHp { get; set; } = new();
    public DerivedValue Initiative { get; set; } = new();
    public DerivedValue ProficiencyBonus { get; set; } = new();
    public Dictionary<string, DerivedValue> Speed { get; set; } = new();
    public Dictionary<string, DerivedValue> Attacks { get; set; } = new();
    public Dictionary<string, DerivedValue> Saves { get; set; } = new();
    public Dictionary<string, DerivedValue> Skills { get; set; } = new();
    public DerivedValue? SpellSaveDc { get; set; }
    public Dictionary<string, DerivedValue> AbilityMods { get; set; } = new();
    public List<DerivedEquipment> Equipment { get; set; } = new();
    public List<DerivedWeapon> Weapons { get; set; } = new();
    public List<DerivedBackpackEntry> Backpack { get; set; } = new();
    public List<DerivedCondition> Conditions { get; set; } = new();
}
