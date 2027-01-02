using System.Collections.Generic;

namespace TacticsDnd.Models;

public sealed class FogCellView
{
    public int X { get; set; }
    public int Y { get; set; }
    public int Z { get; set; } = 1;
    public string State { get; set; } = "unseen";
    public double Coverage { get; set; }
}

public sealed class FogEquipmentName
{
    public string Slot { get; set; } = "";
    public string Name { get; set; } = "";
}

public sealed class FogUnitProfile
{
    public string UnitId { get; set; } = "";
    public string Name { get; set; } = "";
    public string Faction { get; set; } = "";
    public string Tier { get; set; } = "entity";
    public string Size { get; set; } = "medium";
    public string ContentId { get; set; } = "";
    public string Status { get; set; } = "active";
    public CellPos Position { get; set; } = new();
    public List<FogEquipmentName> Equipment { get; set; } = new();
}

public sealed class FogUnitView
{
    public string UnitId { get; set; } = "";
    public string Knowledge { get; set; } = "visible";
    public FogUnitProfile Profile { get; set; } = new();
}

public sealed class FogObjectSnapshot
{
    public string Id { get; set; } = "";
    public string ObjectId { get; set; } = "";
    public int ContentVersion { get; set; }
    public int X { get; set; }
    public int Y { get; set; }
    public int Z { get; set; } = 1;
    public string? Edge { get; set; }
    public string Status { get; set; } = "active";
    public bool? Open { get; set; }
    public bool? Locked { get; set; }
}

public sealed class FogAreaView
{
    public string AreaInstanceId { get; set; } = "";
    public string AreaId { get; set; } = "";
    public List<CellPos> Cells { get; set; } = new();
}

public sealed class BackpackEntryView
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

public sealed class ObjectBackpackView
{
    public string ObjectId { get; set; } = "";
    public List<BackpackEntryView> Entries { get; set; } = new();
}

public sealed class FogView
{
    public List<FogCellView> Cells { get; set; } = new();
    public List<FogUnitView> Units { get; set; } = new();
    public List<FogObjectSnapshot> Objects { get; set; } = new();
    public List<FogAreaView> Areas { get; set; } = new();
    public List<string> KnownInitiative { get; set; } = new();
    public List<string> RevealedInitiative { get; set; } = new();
    public List<ObjectBackpackView> ObjectBackpacks { get; set; } = new();
}

public sealed class ConditionViewData
{
    public string Id { get; set; } = "";
    public string Name { get; set; } = "";
    public string? Description { get; set; }
    public string? Color { get; set; }
    public string? Icon { get; set; }
    public int MaxLevel { get; set; } = 1;
    public List<string?> LevelNames { get; set; } = new();
}

public sealed class AreaEffectVisionData
{
    public string? Lighting { get; set; }
    public bool? BlocksSight { get; set; }
    public int? Priority { get; set; }
}

public sealed class AreaEffectPresentationData
{
    public string? Label { get; set; }
    public string? Color { get; set; }
    public string? Accent { get; set; }
    public double? Alpha { get; set; }
    public string? Pattern { get; set; }
    public string? Icon { get; set; }
    public string? Texture { get; set; }
}

public sealed class AreaEffectViewData
{
    public string Id { get; set; } = "";
    public string Name { get; set; } = "";
    public string? Description { get; set; }
    public List<string> Tags { get; set; } = new();
    public AreaEffectVisionData? Vision { get; set; }
    public AreaEffectPresentationData? Presentation { get; set; }
}

public sealed class ReplayMeta
{
    public int Seed { get; set; }
    public string Ruleset { get; set; } = "2024";
    public string CampaignId { get; set; } = "";
    public string RoomCode { get; set; } = "";
    public string ContentHash { get; set; } = "";
}

public sealed class ReplayStep
{
    public int Index { get; set; }
    public string CommandId { get; set; } = "";
    public string SeatId { get; set; } = "";
    public List<JsonObjectLike> Events { get; set; } = new();
    public string SnapshotHash { get; set; } = "";
}

public sealed class ReplayFileData
{
    public int FormatVersion { get; set; }
    public ReplayMeta Meta { get; set; } = new();
    public List<JsonObjectLike> Events { get; set; } = new();
    public List<ReplayStep> Steps { get; set; } = new();
}
