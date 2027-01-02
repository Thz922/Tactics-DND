namespace TacticsDND.Rulesets.Dnd2024;

/// <summary>Default weights in milli-units (1000 = baseline 1.0). Mirrored in docs/backend_logic/AI.md.</summary>
public static class DndAiWeights
{
    public const int Base = 1000;

    public const int Engage = Base;
    public const int Spacing = Base;
    public const int Elevation = Base;
    public const int Hazard = Base;

    public const int FullScaleEngageFt = 30;
    public const int FullScaleSpacingFt = 10;
    public const int ElevationFullScaleFt = 20;
    public const int FullScaleAnchorFt = 30;

    public const int DamageHostile = Base;
    public const int Kill = Base;
    public const int DamageAlly = -Base;

    public static readonly string[] HazardAreaTags = { "ground_fire" };
    public static readonly string[] ForbiddenAreaTags = System.Array.Empty<string>();
}
