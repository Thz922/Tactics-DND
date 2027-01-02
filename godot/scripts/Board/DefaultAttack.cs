using System;
using System.Collections.Generic;
using System.Text.Json.Nodes;
using Godot;
using TacticsDnd.Logic;
using TacticsDnd.Net;

namespace TacticsDnd.Board;

public readonly record struct DefaultAttackRaySegment(Vector2 Tail, Vector2 Head);

/// <summary>未绑定专属动画时的默认攻击射线/范围覆盖模板（移植 src/animations/defaultAttack.ts）。</summary>
public static class DefaultAttack
{
    public const float PhaseMs = 500f;
    public const float DurationMs = PhaseMs * 2f;
    public const float ResultAt = 0.5f;
    public const float RayWidthPx = 16f / 3f;
    public const float AreaAlpha = 0.42f;
    private const float RadialWaveOverscan = 1.25f;
    private const float RadialEdge = 0.2f;

    public static float RayProgress(float t)
    {
        var progress = Mathf.Clamp(t, 0f, 1f);
        if (progress <= ResultAt)
        {
            var u = progress / ResultAt;
            return u * u;
        }
        var v = (1f - progress) / (1f - ResultAt);
        return v * v;
    }

    public static DefaultAttackRaySegment RaySegment(Vector2 source, Vector2 target, float t)
    {
        var progress = RayProgress(t);
        var clamped = Mathf.Clamp(t, 0f, 1f);
        if (clamped <= ResultAt)
        {
            return new DefaultAttackRaySegment(
                source,
                new Vector2(source.X + (target.X - source.X) * progress, source.Y + (target.Y - source.Y) * progress));
        }
        return new DefaultAttackRaySegment(
            new Vector2(target.X + (source.X - target.X) * progress, target.Y + (source.Y - target.Y) * progress),
            target);
    }

    public static Color DefaultAttackColor(IReadOnlyList<JsonObject> results)
    {
        var hasHeal = false;
        foreach (var ev in results)
        {
            var kind = JsonUtil.GetString(ev, "kind");
            if (kind == "DamageDealt")
            {
                return CombatFeedback.DamageTypeColor(JsonUtil.GetString(ev, "damageType"));
            }
            if (kind == "HealingDone")
            {
                hasHeal = true;
            }
        }
        return hasHeal ? CombatFeedback.Heal : CombatFeedback.Miss;
    }

    public static Vector2? ResolveDefaultAttackTarget(AnimationContext context)
    {
        if (context.Targets.Count > 0) return context.Targets[0].Pos;
        if (context.Poi != null) return context.Poi.Value;
        var center = AnimationGeometry.Centroid(context.Cells);
        if (center != null) return center.Value;
        if (context.Aim != null) return context.Aim.Impact;
        return context.Source?.Pos;
    }

    public static List<Vector2> ResolveDefaultAttackTargets(AnimationContext context)
    {
        if (context.Targets.Count > 0)
        {
            var list = new List<Vector2>(context.Targets.Count);
            foreach (var target in context.Targets) list.Add(target.Pos);
            return list;
        }
        var picked = ResolveDefaultAttackTarget(context);
        return picked != null ? new List<Vector2> { picked.Value } : new List<Vector2>();
    }

    public static bool IsDefaultAreaAttack(AnimationContext context)
    {
        return !string.IsNullOrEmpty(context.AreaShape) && context.AreaShape != "point" && context.Cells.Count > 0;
    }

    public static float[] DefaultAreaAttackCellRatios(AnimationContext context)
    {
        var cells = context.Cells;
        if (cells.Count == 0) return Array.Empty<float>();
        var origin = context.Poi;
        if (context.AreaShape != "cone" || origin == null)
        {
            return new float[cells.Count];
        }
        var distances = new float[cells.Count];
        var max = 0f;
        for (var i = 0; i < cells.Count; i++)
        {
            var dx = cells[i].X - origin.Value.X;
            var dy = cells[i].Y - origin.Value.Y;
            var distance = Mathf.Sqrt(dx * dx + dy * dy);
            distances[i] = distance;
            if (distance > max) max = distance;
        }
        if (max <= 1e-6f) return new float[cells.Count];
        var ratios = new float[cells.Count];
        for (var i = 0; i < cells.Count; i++)
        {
            ratios[i] = Mathf.Clamp(distances[i] / max, 0f, 1f);
        }
        return ratios;
    }

    public static float DefaultAreaAttackCellAlpha(float t, float distanceRatio, bool radial)
    {
        var progress = Mathf.Clamp(t, 0f, 1f);
        if (progress <= 0f) return 0f;
        if (radial)
        {
            if (progress <= ResultAt)
            {
                var wave = progress / ResultAt * RadialWaveOverscan;
                var local = Mathf.Clamp((wave - distanceRatio) / RadialEdge, 0f, 1f);
                return AreaAlpha * local;
            }
            var fade = Mathf.Max(0f, 1f - (progress - ResultAt) / (1f - ResultAt));
            return AreaAlpha * fade;
        }
        var envelope = 1f;
        const float fadeInEnd = 0.12f;
        if (progress < fadeInEnd)
        {
            envelope = progress / fadeInEnd;
        }
        else if (progress > ResultAt)
        {
            envelope = Mathf.Max(0f, 1f - (progress - ResultAt) / (1f - ResultAt));
        }
        return AreaAlpha * envelope;
    }
}
