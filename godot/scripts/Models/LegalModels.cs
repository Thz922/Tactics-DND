using System.Collections.Generic;

namespace TacticsDnd.Models;

public sealed class LegalActions
{
    public string? ActorId { get; set; }
    public List<CellPos> MoveCells { get; set; } = new();
    public List<string> AttackTargets { get; set; } = new();
    public List<AttackOption> AttackOptions { get; set; } = new();
    public List<SpellOption> SpellOptions { get; set; } = new();
    public List<ItemOption> ItemOptions { get; set; } = new();
    public bool CanEndTurn { get; set; }
}

public sealed class AttackOption : DerivedWeaponBase
{
    public bool Available { get; set; }
    public string? DisabledReason { get; set; }
    public List<CellPos> RangeCells { get; set; } = new();
    public List<string> Targets { get; set; } = new();
    public List<AimOption> Aims { get; set; } = new();
}

public sealed class SpellOptionTargeting
{
    public string Kind { get; set; } = "unit";
    public int? MaxTargets { get; set; }
    public int? RangeFt { get; set; }
}

public sealed class SpellOptionComponents
{
    public bool Verbal { get; set; }
    public bool Somatic { get; set; }
    public string? MaterialText { get; set; }
    public int? MaterialCostGp { get; set; }
}

public sealed class SpellOptionDuration
{
    public string Kind { get; set; } = "instant";
    public int? Amount { get; set; }
    public string? Unit { get; set; }
}

public sealed class SpellOptionArea
{
    public string Shape { get; set; } = "point";
    public int? RadiusFt { get; set; }
    public int? SizeFt { get; set; }
    public int? LengthFt { get; set; }
    public int? WidthFt { get; set; }
    public int? HeightFt { get; set; }
    public string Affects { get; set; } = "all";
    public string OriginKind { get; set; } = "selected";
    public string? Direction { get; set; }
    public string? DirectionMode { get; set; }
    public int? AxisDeg { get; set; }
    public string? AxisMode { get; set; }
    public int? ElevationDeg { get; set; }
    public int? SpreadDeg { get; set; }
    public bool IncludeOrigin { get; set; }
    public string? Metric { get; set; }
}

public sealed class SpellOptionResolution
{
    public string Kind { get; set; } = "attack";
    public string? Ability { get; set; }
    public string? OnSuccess { get; set; }
}

public sealed class SpellSlotOption
{
    public string? PoolId { get; set; }
    public int SlotLevel { get; set; }
    public int Upcast { get; set; }
    public int Remaining { get; set; }
    public bool Available { get; set; }
    public string? DisabledReason { get; set; }
}

public sealed class SpellOption
{
    public string SpellId { get; set; } = "";
    public string Name { get; set; } = "";
    public string? Description { get; set; }
    public string School { get; set; } = "";
    public int BaseLevel { get; set; }
    public string CastingTime { get; set; } = "action";
    public string? SourceId { get; set; }
    public bool Available { get; set; }
    public string? DisabledReason { get; set; }
    public SpellOptionComponents Components { get; set; } = new();
    public SpellOptionDuration Duration { get; set; } = new();
    public bool Concentration { get; set; }
    public bool Ritual { get; set; }
    public SpellOptionTargeting Targeting { get; set; } = new();
    public SpellOptionArea? Area { get; set; }
    public SpellOptionResolution? Resolution { get; set; }
    public string EffectKind { get; set; } = "other";
    public List<SpellSlotOption> SlotOptions { get; set; } = new();
    public List<CellPos> RangeCells { get; set; } = new();
    public List<string> Targets { get; set; } = new();
    public List<CellPos> AreaOrigins { get; set; } = new();
    public List<string> AreaCandidates { get; set; } = new();
    public List<AimOption> Aims { get; set; } = new();
}

public sealed class ItemOptionTargeting
{
    public string Kind { get; set; } = "";
    public int? MaxTargets { get; set; }
    public int? RangeFt { get; set; }
}

public sealed class ItemOption
{
    public string ItemId { get; set; } = "";
    public string Name { get; set; } = "";
    public string? Description { get; set; }
    public string? Icon { get; set; }
    public string? Category { get; set; }
    public List<int> EntryPath { get; set; } = new();
    public int Quantity { get; set; }
    public int? UsesRemaining { get; set; }
    public int? Durability { get; set; }
    public int? MaxDurability { get; set; }
    public string? Economy { get; set; }
    public bool Available { get; set; }
    public string? DisabledReason { get; set; }
    public ItemOptionTargeting Targeting { get; set; } = new();
    public SpellOptionArea? Area { get; set; }
    public string? EffectKind { get; set; }
    public List<CellPos> RangeCells { get; set; } = new();
    public List<string> Targets { get; set; } = new();
    public List<CellPos> AreaOrigins { get; set; } = new();
    public List<string> AreaCandidates { get; set; } = new();
    public List<AimOption> Aims { get; set; } = new();
}

public sealed class PromptState
{
    public string Id { get; set; } = "";
    public string Kind { get; set; } = "OpportunityAttack";
    public string Seat { get; set; } = "";
    public string ReactorId { get; set; } = "";
    public string TargetId { get; set; } = "";
    public List<string> Options { get; set; } = new();
}
