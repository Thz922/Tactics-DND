using System;
using System.Collections.Generic;
using Godot;
using TacticsDnd.Models;

namespace TacticsDnd.Board;

public sealed record AnimatedUnit(string UnitId, Vector2 Pos);

public sealed record AnimatedObject(string Id, string ObjectId, Vector2 Pos);

public sealed class AnimationAimContext
{
    public string Method { get; set; } = "ray";
    public Vector2 Requested { get; set; }
    public Vector2 Impact { get; set; }
    public string? ImpactEdgeAxis { get; set; }
    public float? ImpactEdgeX { get; set; }
    public float? ImpactEdgeY { get; set; }
    public string? BlockedBy { get; set; }
    public List<Vector2> Trajectory { get; set; } = new();
}

public sealed class AnimationContext
{
    public AnimatedUnit? Source { get; set; }
    public AnimationAimContext? Aim { get; set; }
    public List<AnimatedUnit> Targets { get; set; } = new();
    public Vector2? Poi { get; set; }
    public List<Vector2> Cells { get; set; } = new();
    public List<AnimatedObject> Objects { get; set; } = new();
    public float? OrientationDeg { get; set; }
    public int? LayerZ { get; set; }
    /// <summary>区域形状（null 表示无区域快照；"point" 走射线模板）。</summary>
    public string? AreaShape { get; set; }
    public float GridWidth { get; set; }
    public float GridHeight { get; set; }
    public float TileFt { get; set; } = 5f;
    public float CellPx { get; set; } = 48f;
}

/// <summary>动画几何纯函数（移植 src/animations/geometry.ts）。坐标均为棋盘局部像素。</summary>
public static class AnimationGeometry
{
    public static Vector2? Centroid(IReadOnlyList<Vector2> points)
    {
        if (points.Count == 0) return null;
        var x = 0f;
        var y = 0f;
        foreach (var point in points)
        {
            x += point.X;
            y += point.Y;
        }
        return new Vector2(x / points.Count, y / points.Count);
    }

    private static List<Vector2> ApplyOffset(List<Vector2> points, AnimationAnchor anchor)
    {
        var ox = anchor.OffsetX ?? 0f;
        var oy = anchor.OffsetY ?? 0f;
        if (anchor.Index != null)
        {
            var index = anchor.Index.Value;
            if (index < 0 || index >= points.Count)
            {
                return new List<Vector2>();
            }
            return new List<Vector2> { points[index] + new Vector2(ox, oy) };
        }
        var result = new List<Vector2>(points.Count);
        foreach (var point in points)
        {
            result.Add(point + new Vector2(ox, oy));
        }
        return result;
    }

    public static List<Vector2> ResolveAnchorPoints(AnimationAnchor anchor, AnimationContext context)
    {
        var caster = context.Source != null ? (Vector2?)context.Source.Pos : null;
        var targets = new List<Vector2>();
        foreach (var target in context.Targets) targets.Add(target.Pos);
        List<Vector2> points;
        switch (anchor.At)
        {
            case "caster":
                points = caster != null ? new List<Vector2> { caster.Value } : new List<Vector2>();
                break;
            case "target":
            case "targets":
                if (targets.Count > 0) points = targets;
                else if (context.Poi != null) points = new List<Vector2> { context.Poi.Value };
                else if (caster != null) points = new List<Vector2> { caster.Value };
                else points = new List<Vector2>();
                break;
            case "impact":
            {
                var picked = context.Aim != null ? (Vector2?)context.Aim.Impact
                    : targets.Count > 0 ? (Vector2?)targets[0]
                    : context.Poi ?? caster;
                points = picked != null ? new List<Vector2> { picked.Value } : new List<Vector2>();
                break;
            }
            case "requested":
            {
                var picked = context.Aim != null ? (Vector2?)context.Aim.Requested
                    : null;
                picked ??= targets.Count > 0 ? (Vector2?)targets[0] : context.Poi ?? caster;
                points = picked != null ? new List<Vector2> { picked.Value } : new List<Vector2>();
                break;
            }
            case "poi":
            {
                var picked = context.Poi ?? (targets.Count > 0 ? (Vector2?)targets[0] : null) ?? caster;
                points = picked != null ? new List<Vector2> { picked.Value } : new List<Vector2>();
                break;
            }
            case "cells":
                if (context.Cells.Count > 0) points = new List<Vector2>(context.Cells);
                else if (context.Poi != null) points = new List<Vector2> { context.Poi.Value };
                else points = new List<Vector2>();
                break;
            case "cellCenter":
            {
                var center = Centroid(context.Cells) ?? context.Poi;
                points = center != null ? new List<Vector2> { center.Value } : new List<Vector2>();
                break;
            }
            case "objects":
            {
                points = new List<Vector2>();
                foreach (var obj in context.Objects) points.Add(obj.Pos);
                break;
            }
            case "objectsCenter":
            {
                var list = new List<Vector2>();
                foreach (var obj in context.Objects) list.Add(obj.Pos);
                var center = Centroid(list);
                points = center != null ? new List<Vector2> { center.Value } : new List<Vector2>();
                break;
            }
            default:
                points = new List<Vector2>();
                break;
        }
        return ApplyOffset(points, anchor);
    }

    public static Vector2? ResolveAnchorPrimary(AnimationAnchor anchor, AnimationContext context)
    {
        var points = ResolveAnchorPoints(anchor, context);
        return points.Count > 0 ? points[0] : null;
    }

    public static float ApplyEasing(string? easing, float t)
    {
        var p = Mathf.Clamp(t, 0f, 1f);
        return easing switch
        {
            "linear" => p,
            "easeOut" => 1f - (1f - p) * (1f - p),
            "easeInOut" => p < 0.5f ? 2f * p * p : 1f - Mathf.Pow(-2f * p + 2f, 2f) / 2f,
            _ => p * p,
        };
    }

    public static Vector2 QuadraticCurvePoint(Vector2 from, Vector2 to, float curvePx, float progress)
    {
        var t = Mathf.Clamp(progress, 0f, 1f);
        var dx = to.X - from.X;
        var dy = to.Y - from.Y;
        var length = Mathf.Sqrt(dx * dx + dy * dy);
        if (length <= 0f) length = 1f;
        var nx = -dy / length;
        var ny = dx / length;
        var cx = (from.X + to.X) / 2f + nx * curvePx * 2f;
        var cy = (from.Y + to.Y) / 2f + ny * curvePx * 2f;
        var u = 1f - t;
        return new Vector2(
            u * u * from.X + 2f * u * t * cx + t * t * to.X,
            u * u * from.Y + 2f * u * t * cy + t * t * to.Y);
    }

    private static List<Vector2> DedupePathPoints(IReadOnlyList<Vector2> points)
    {
        var result = new List<Vector2>();
        foreach (var point in points)
        {
            if (result.Count == 0)
            {
                result.Add(point);
                continue;
            }
            var last = result[^1];
            if (Mathf.Sqrt(Mathf.Pow(point.X - last.X, 2f) + Mathf.Pow(point.Y - last.Y, 2f)) > 1e-6f)
            {
                result.Add(point);
            }
        }
        return result;
    }

    public static List<Vector2> SmoothPolyline(IReadOnlyList<Vector2> points, int segmentsPerSpan = 8)
    {
        var control = DedupePathPoints(points);
        if (control.Count <= 2) return control;
        var segments = Math.Max(2, segmentsPerSpan);
        var result = new List<Vector2>();
        for (var i = 0; i < control.Count - 1; i++)
        {
            var p0 = control[Math.Max(0, i - 1)];
            var p1 = control[i];
            var p2 = control[i + 1];
            var p3 = control[Math.Min(control.Count - 1, i + 2)];
            for (var step = 0; step <= segments; step++)
            {
                if (i > 0 && step == 0) continue;
                var t = (float)step / segments;
                var t2 = t * t;
                var t3 = t2 * t;
                result.Add(new Vector2(
                    0.5f * (2f * p1.X + (-p0.X + p2.X) * t + (2f * p0.X - 5f * p1.X + 4f * p2.X - p3.X) * t2 + (-p0.X + 3f * p1.X - 3f * p2.X + p3.X) * t3),
                    0.5f * (2f * p1.Y + (-p0.Y + p2.Y) * t + (2f * p0.Y - 5f * p1.Y + 4f * p2.Y - p3.Y) * t2 + (-p0.Y + 3f * p1.Y - 3f * p2.Y + p3.Y) * t3)));
            }
        }
        result[^1] = control[^1];
        return result;
    }

    public static Vector2? PolylinePointAt(IReadOnlyList<Vector2> points, float progress)
    {
        if (points.Count == 0) return null;
        var first = points[0];
        var t = Mathf.Clamp(progress, 0f, 1f);
        if (points.Count == 1 || t <= 0f) return first;
        var last = points[^1];
        if (t >= 1f) return last;
        var total = 0f;
        var lengths = new List<float>();
        for (var i = 1; i < points.Count; i++)
        {
            var a = points[i - 1];
            var b = points[i];
            var length = Mathf.Sqrt(Mathf.Pow(b.X - a.X, 2f) + Mathf.Pow(b.Y - a.Y, 2f));
            lengths.Add(length);
            total += length;
        }
        if (total <= 0f) return last;
        var remaining = total * t;
        for (var i = 1; i < points.Count; i++)
        {
            var length = lengths[i - 1];
            var a = points[i - 1];
            var b = points[i];
            if (remaining <= length || i == points.Count - 1)
            {
                var ratio = length > 0f ? Mathf.Min(1f, remaining / length) : 1f;
                return new Vector2(a.X + (b.X - a.X) * ratio, a.Y + (b.Y - a.Y) * ratio);
            }
            remaining -= length;
        }
        return last;
    }

    public static Vector2 SampleProjectilePoint(Vector2 from, Vector2 to, float curvePx, string? easing, float progress)
    {
        return QuadraticCurvePoint(from, to, curvePx, ApplyEasing(easing, progress));
    }
}
