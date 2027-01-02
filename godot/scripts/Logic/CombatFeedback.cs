using System;
using System.Collections.Generic;
using Godot;

namespace TacticsDnd.Logic;

public readonly record struct PopupRun(string Text, Color Color);

public sealed class PopupMotionConfig
{
    public float Bounce1End { get; init; } = 0.28f;
    public float Bounce2End { get; init; } = 0.54f;
    public float SlideEnd { get; init; } = 0.78f;
    public float Bounce1Px { get; init; } = 10f;
    public float Bounce2Px { get; init; } = 6f;
    public float Bounce1LiftPx { get; init; } = 10f;
    public float Bounce2LiftPx { get; init; } = 6f;
    public float SlideSpeedPxPerSec { get; init; } = 24f;
    public float SlideReferenceMs { get; init; } = 168f;
    public float PopScaleFrom { get; init; } = 0.45f;
    public float PopScaleOvershoot { get; init; } = 1.16f;
    public float PopLiftPx { get; init; } = 6f;
}

public readonly record struct PopupMotionSample(float OffsetX, float OffsetY, float Scale, float Alpha);

/// <summary>战斗反馈文本与运动纯规则（移植 src/render/combatFeedback.ts）。</summary>
public static class CombatFeedback
{
    public static readonly Color Crit = Color.FromHtml("#f0c75e");
    public static readonly Color Miss = Color.FromHtml("#9c9890");
    public static readonly Color SaveSuccess = Color.FromHtml("#8fd08a");
    public static readonly Color SaveFailed = Color.FromHtml("#e08a7a");
    public static readonly Color Heal = Color.FromHtml("#8fd08a");
    public static readonly Color Effect = Color.FromHtml("#c7b8ff");
    public static readonly Color Cast = Color.FromHtml("#e8d5a8");
    public static readonly Color FallbackDamage = Color.FromHtml("#ff7b7b");

    public static readonly PopupMotionConfig PopupMotion = new();

    private static readonly Dictionary<string, Color> DamageColors = new()
    {
        ["slashing"] = Color.FromHtml("#e6e2d6"),
        ["piercing"] = Color.FromHtml("#f2cf78"),
        ["bludgeoning"] = Color.FromHtml("#d9a777"),
        ["fire"] = Color.FromHtml("#ff8a3d"),
        ["cold"] = Color.FromHtml("#7fd6ff"),
        ["lightning"] = Color.FromHtml("#ffe65c"),
        ["acid"] = Color.FromHtml("#b9e35a"),
        ["poison"] = Color.FromHtml("#6fd67a"),
        ["necrotic"] = Color.FromHtml("#b07ad8"),
        ["radiant"] = Color.FromHtml("#fff0b8"),
        ["force"] = Color.FromHtml("#78a8ff"),
        ["psychic"] = Color.FromHtml("#ff7ad0"),
        ["thunder"] = Color.FromHtml("#9da8ff"),
    };

    public static Color DamageTypeColor(string? damageType)
    {
        if (string.IsNullOrEmpty(damageType)) return FallbackDamage;
        return DamageColors.TryGetValue(damageType, out var color) ? color : FallbackDamage;
    }

    public static List<PopupRun> DamagePopup(int amount, string? damageType, bool critical)
    {
        var runs = new List<PopupRun>();
        if (critical) runs.Add(new PopupRun("CRIT ", Crit));
        runs.Add(new PopupRun(amount.ToString(), DamageTypeColor(damageType)));
        return runs;
    }

    public static List<PopupRun> MissPopup() => new() { new PopupRun("MISS", Miss) };

    public static List<PopupRun> SavingThrowPopup(bool success) =>
        new() { new PopupRun(success ? "SV success" : "SV failed", success ? SaveSuccess : SaveFailed) };

    public static List<PopupRun> HealPopup(int amount) => new() { new PopupRun($"+{amount}", Heal) };

    public static List<PopupRun> SourceNamePopup(string name) => new() { new PopupRun(name, Cast) };

    public static List<PopupRun> EffectPopup(string label, Color? color = null) =>
        new() { new PopupRun(label, color ?? Effect) };

    public static int HorizontalBounceDirection(float sourceX, float targetX)
    {
        return sourceX <= targetX ? -1 : 1;
    }

    public static PopupMotionSample SamplePopupMotion(float t, int direction, PopupMotionConfig? motion = null)
    {
        motion ??= PopupMotion;
        var progress = Mathf.Clamp(t, 0f, 1f);
        var scale = 1f;
        if (progress < 0.06f)
        {
            scale = motion.PopScaleFrom + (motion.PopScaleOvershoot - motion.PopScaleFrom) * (progress / 0.06f);
        }
        else if (progress < 0.14f)
        {
            scale = motion.PopScaleOvershoot - (motion.PopScaleOvershoot - 1f) * ((progress - 0.06f) / 0.08f);
        }
        var pop = progress < 0.14f ? motion.PopLiftPx * (1f - Mathf.Pow(1f - progress / 0.14f, 3f)) : 0f;
        var slidePx = Mathf.Max(0f, motion.SlideSpeedPxPerSec) * (Mathf.Max(0f, motion.SlideReferenceMs) / 1000f);
        var offsetX = 0f;
        var offsetY = pop;
        var alpha = 1f;
        if (progress < motion.Bounce1End)
        {
            var u = progress / motion.Bounce1End;
            offsetX = direction * motion.Bounce1Px * u;
            offsetY += motion.Bounce1LiftPx * Mathf.Sin(Mathf.Pi * u);
        }
        else if (progress < motion.Bounce2End)
        {
            var u = (progress - motion.Bounce1End) / (motion.Bounce2End - motion.Bounce1End);
            offsetX = direction * (motion.Bounce1Px + motion.Bounce2Px * u);
            offsetY += motion.Bounce2LiftPx * Mathf.Sin(Mathf.Pi * u);
        }
        else if (progress < motion.SlideEnd)
        {
            var u = (progress - motion.Bounce2End) / (motion.SlideEnd - motion.Bounce2End);
            var eased = 1f - (1f - u) * (1f - u);
            offsetX = direction * (motion.Bounce1Px + motion.Bounce2Px + slidePx * eased);
            offsetY = 0f;
        }
        else
        {
            offsetX = direction * (motion.Bounce1Px + motion.Bounce2Px + slidePx);
            offsetY = 0f;
            alpha = 1f - Mathf.Min(1f, (progress - motion.SlideEnd) / Mathf.Max(0.0001f, 1f - motion.SlideEnd));
        }
        return new PopupMotionSample(offsetX, offsetY, scale, alpha);
    }
}
