using System.Collections.Generic;
using System.Text.Json.Serialization;

namespace TacticsDnd.Models;

public sealed class AnimationDefinition
{
    public int FormatVersion { get; set; }
    public string Id { get; set; } = "";
    public string? Name { get; set; }
    public int DurationMs { get; set; } = 1000;
    public float ResultAt { get; set; } = 0.65f;
    public List<AnimationBinding>? Bindings { get; set; }
    public List<AnimationLayer> Layers { get; set; } = new();
    public List<AnimationTrigger>? Triggers { get; set; }
}

public sealed class AnimationBinding
{
    public string Kind { get; set; } = "";
    public string Id { get; set; } = "";
}

public sealed class AnimationAnchor
{
    public string At { get; set; } = "caster";
    public int? Index { get; set; }
    public float? OffsetX { get; set; }
    public float? OffsetY { get; set; }
}

public sealed class AnimationTrigger
{
    public float At { get; set; }
    public string Animation { get; set; } = "";
    public AnimationAnchor? Anchor { get; set; }
}

[JsonPolymorphic(TypeDiscriminatorPropertyName = "type")]
[JsonDerivedType(typeof(AnimationProjectileLayer), "projectile")]
[JsonDerivedType(typeof(AnimationBurstLayer), "burst")]
[JsonDerivedType(typeof(AnimationRingLayer), "ring")]
[JsonDerivedType(typeof(AnimationFlashLayer), "flash")]
public class AnimationLayer
{
    public float Start { get; set; }
    public float End { get; set; }
}

public sealed class ProjectileTrail
{
    public float LengthPx { get; set; }
    public float WidthPx { get; set; }
    public string? Color { get; set; }
    public float? Alpha { get; set; }
}

public sealed class ProjectileShards
{
    public int Count { get; set; }
    public List<string> Colors { get; set; } = new();
    public float SizePx { get; set; }
    public int LifeMs { get; set; }
    public float SpreadPx { get; set; }
}

public sealed class AnimationProjectileLayer : AnimationLayer
{
    public AnimationAnchor From { get; set; } = new();
    public AnimationAnchor To { get; set; } = new();
    public float CurvePx { get; set; }
    public string Easing { get; set; } = "easeIn";
    public string Color { get; set; } = "#ffffff";
    public string? GlowColor { get; set; }
    public float RadiusPx { get; set; } = 4;
    public ProjectileTrail? Trail { get; set; }
    public ProjectileShards? Shards { get; set; }
}

public sealed class AnimationBurstLayer : AnimationLayer
{
    public AnimationAnchor At { get; set; } = new();
    public string Shape { get; set; } = "triangle";
    public int Count { get; set; } = 1;
    public List<string> Colors { get; set; } = new();
    public float SizePx { get; set; } = 4;
    public float SpeedPx { get; set; } = 100;
    public int LifeMs { get; set; } = 300;
    public float? GravityPx { get; set; }
    public float SpreadDeg { get; set; } = 360;
    public float? DirectionDeg { get; set; }
}

public sealed class AnimationRingLayer : AnimationLayer
{
    public AnimationAnchor At { get; set; } = new();
    public float RadiusFromPx { get; set; }
    public float RadiusToPx { get; set; }
    public string Color { get; set; } = "#ffffff";
    public float WidthPx { get; set; } = 2;
    public float? Alpha { get; set; }
}

public sealed class AnimationFlashLayer : AnimationLayer
{
    public AnimationAnchor At { get; set; } = new();
    public float RadiusPx { get; set; } = 10;
    public string Color { get; set; } = "#ffffff";
    public float? Alpha { get; set; }
}
