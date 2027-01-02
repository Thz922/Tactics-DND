using System;
using System.Collections.Generic;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Godot;
using TacticsDnd.Models;

namespace TacticsDnd.Board;

/// <summary>事件动画运行时：以累积 delta 驱动声明式动画与默认攻击；BoardView 在对应楼层 units→fog 之间调用 DrawForLayer。</summary>
public sealed class AnimationRuntime
{
    private sealed class VfxEntry
    {
        public AnimationDefinition? Definition;
        public bool DefaultRay;
        public Color Color;
        public AnimationContext Context = null!;
        public float TotalMs;
        public float ElapsedMs;
        public float ResultAt;
        public float Scale;
        public int LayerZ;
        public int Depth;
        public bool[] TriggerFired = Array.Empty<bool>();
        public bool ResultFired;
        public Func<Task>? OnResult;
        public readonly List<Task> Pending = new();
        public readonly TaskCompletionSource Tcs = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public bool Done;
    }

    private sealed class Waiter
    {
        public double RemainingMs;
        public readonly TaskCompletionSource Tcs = new(TaskCreationOptions.RunContinuationsAsynchronously);
    }

    private readonly List<VfxEntry> _active = new();
    private readonly List<Waiter> _waiters = new();

    public AnimationRegistry Registry { get; } = new();

    public bool HasActive => _active.Count > 0;
    public bool HasAny => _active.Count > 0 || _waiters.Count > 0;
    public int PlayedCount { get; private set; }

    public void SetDefinitions(List<JsonObject> rawDefinitions)
    {
        Registry.Load(rawDefinitions);
    }

    public void Clear()
    {
        foreach (var entry in _active)
        {
            entry.Done = true;
            entry.Tcs.TrySetResult();
        }
        _active.Clear();
        foreach (var waiter in _waiters)
        {
            waiter.Tcs.TrySetResult();
        }
        _waiters.Clear();
    }

    public Task WaitAsync(float scaledMs)
    {
        if (scaledMs <= 0f) return Task.CompletedTask;
        var waiter = new Waiter { RemainingMs = scaledMs };
        _waiters.Add(waiter);
        return waiter.Tcs.Task;
    }

    public Task PlayDefinition(string animationId, AnimationContext context, float scale, int depth = 0, Func<Task>? resultAt = null)
    {
        var definition = Registry.Get(animationId);
        if (definition == null || depth > 4)
        {
            return resultAt != null ? InvokeResult(resultAt) : Task.CompletedTask;
        }
        return PlayEntry(definition, context, scale, depth, resultAt);
    }

    private Task PlayEntry(AnimationDefinition definition, AnimationContext context, float scale, int depth, Func<Task>? resultAt)
    {
        var totalMs = Mathf.Round(definition.DurationMs * scale);
        if (totalMs <= 0f)
        {
            return resultAt != null ? InvokeResult(resultAt) : Task.CompletedTask;
        }
        var entry = new VfxEntry
        {
            Definition = definition,
            Context = context,
            TotalMs = totalMs,
            ResultAt = definition.ResultAt,
            Scale = scale,
            LayerZ = context.LayerZ ?? 1,
            Depth = depth,
            OnResult = resultAt,
            TriggerFired = new bool[definition.Triggers?.Count ?? 0],
        };
        PlayedCount++;
        _active.Add(entry);
        return entry.Tcs.Task;
    }

    public Task PlayDefaultAttack(AnimationContext context, Color color, float scale, Func<Task>? resultAt = null)
    {
        var totalMs = Mathf.Round(DefaultAttack.DurationMs * scale);
        if (totalMs <= 0f)
        {
            return resultAt != null ? InvokeResult(resultAt) : Task.CompletedTask;
        }
        var entry = new VfxEntry
        {
            DefaultRay = true,
            Color = color,
            Context = context,
            TotalMs = totalMs,
            ResultAt = DefaultAttack.ResultAt,
            Scale = scale,
            LayerZ = context.LayerZ ?? 1,
            OnResult = resultAt,
        };
        PlayedCount++;
        _active.Add(entry);
        return entry.Tcs.Task;
    }

    private static async Task InvokeResult(Func<Task> callback)
    {
        await Task.Yield();
        await callback();
    }

    public void Tick(double delta)
    {
        var deltaMs = delta * 1000.0;
        if (_waiters.Count > 0)
        {
            for (var i = _waiters.Count - 1; i >= 0; i--)
            {
                var waiter = _waiters[i];
                waiter.RemainingMs -= deltaMs;
                if (waiter.RemainingMs <= 0)
                {
                    _waiters.RemoveAt(i);
                    waiter.Tcs.TrySetResult();
                }
            }
        }
        if (_active.Count == 0) return;
        var current = _active.ToArray();
        foreach (var entry in current)
        {
            if (entry.Done) continue;
            entry.ElapsedMs += (float)deltaMs;
            var t = entry.TotalMs > 0f ? Mathf.Clamp(entry.ElapsedMs / entry.TotalMs, 0f, 1f) : 1f;
            FireTriggers(entry, t);
            if (!entry.ResultFired && t >= entry.ResultAt)
            {
                entry.ResultFired = true;
                if (entry.OnResult != null) entry.Pending.Add(InvokeResult(entry.OnResult));
            }
            if (t >= 1f)
            {
                entry.Done = true;
                _active.Remove(entry);
                _ = FinishEntryAsync(entry);
            }
        }
    }

    private static async Task FinishEntryAsync(VfxEntry entry)
    {
        try
        {
            if (entry.Pending.Count > 0)
            {
                await Task.WhenAll(entry.Pending);
            }
            entry.Tcs.TrySetResult();
        }
        catch (Exception error)
        {
            entry.Tcs.TrySetException(error);
        }
    }

    private void FireTriggers(VfxEntry entry, float t)
    {
        var definition = entry.Definition;
        if (definition?.Triggers == null || definition.Triggers.Count == 0) return;
        for (var index = 0; index < definition.Triggers.Count; index++)
        {
            var trigger = definition.Triggers[index];
            if (entry.TriggerFired[index] || t < trigger.At) continue;
            entry.TriggerFired[index] = true;
            var childDef = Registry.Get(trigger.Animation);
            if (childDef == null || entry.Depth + 1 > 4) continue;
            var childContext = entry.Context;
            if (trigger.Anchor != null)
            {
                var anchorPoint = AnimationGeometry.ResolveAnchorPrimary(trigger.Anchor, entry.Context);
                if (anchorPoint != null)
                {
                    childContext = CloneContext(entry.Context);
                    childContext.Poi = anchorPoint.Value;
                }
            }
            entry.Pending.Add(PlayEntry(childDef, childContext, entry.Scale, entry.Depth + 1, null));
        }
    }

    private static AnimationContext CloneContext(AnimationContext source)
    {
        return new AnimationContext
        {
            Source = source.Source,
            Aim = source.Aim,
            Targets = source.Targets,
            Poi = source.Poi,
            Cells = source.Cells,
            Objects = source.Objects,
            OrientationDeg = source.OrientationDeg,
            LayerZ = source.LayerZ,
            AreaShape = source.AreaShape,
            GridWidth = source.GridWidth,
            GridHeight = source.GridHeight,
            TileFt = source.TileFt,
            CellPx = source.CellPx,
        };
    }

    // ---------------- 绘制 ----------------

    public void DrawForLayer(CanvasItem canvas, int layerZ, Func<Vector2, Vector2> map, float zoom, int? focusLayerZ)
    {
        if (_active.Count == 0) return;
        foreach (var entry in _active.ToArray())
        {
            if (entry.Done) continue;
            var targetLayer = focusLayerZ ?? entry.LayerZ;
            if (layerZ != targetLayer) continue;
            var t = entry.TotalMs > 0f ? Mathf.Clamp(entry.ElapsedMs / entry.TotalMs, 0f, 1f) : 0f;
            if (entry.DefaultRay)
            {
                DrawDefaultRay(canvas, entry, t, map, zoom);
            }
            else if (entry.Definition != null)
            {
                DrawDefinition(canvas, entry.Definition, entry.Context, t, map, zoom);
            }
        }
    }

    private static void DrawDefaultRay(CanvasItem canvas, VfxEntry entry, float t, Func<Vector2, Vector2> map, float zoom)
    {
        var context = entry.Context;
        if (DefaultAttack.IsDefaultAreaAttack(context))
        {
            var size = Mathf.Max(4f, context.CellPx - 4f);
            var ratios = DefaultAttack.DefaultAreaAttackCellRatios(context);
            var radial = context.AreaShape == "cone";
            for (var i = 0; i < context.Cells.Count; i++)
            {
                var alpha = DefaultAttack.DefaultAreaAttackCellAlpha(t, ratios[i], radial);
                if (alpha <= 0f) continue;
                var center = map(context.Cells[i]);
                var half = size * zoom * 0.5f;
                canvas.DrawRect(new Rect2(center - new Vector2(half, half), new Vector2(size * zoom, size * zoom)),
                    new Color(entry.Color, alpha));
            }
            return;
        }
        var from = context.Source?.Pos;
        if (from == null) return;
        var targets = DefaultAttack.ResolveDefaultAttackTargets(context);
        foreach (var to in targets)
        {
            var segment = DefaultAttack.RaySegment(from.Value, to, t);
            var dx = segment.Head.X - segment.Tail.X;
            var dy = segment.Head.Y - segment.Tail.Y;
            if (Mathf.Sqrt(dx * dx + dy * dy) <= 0.01f) continue;
            canvas.DrawLine(map(segment.Tail), map(segment.Head), new Color(entry.Color, 0.95f),
                Mathf.Max(1f, DefaultAttack.RayWidthPx * zoom), false);
        }
    }

    private static void DrawDefinition(CanvasItem canvas, AnimationDefinition definition, AnimationContext context, float t, Func<Vector2, Vector2> map, float zoom)
    {
        foreach (var layer in definition.Layers)
        {
            switch (layer)
            {
                case AnimationProjectileLayer projectile:
                    DrawProjectile(canvas, definition, context, projectile, t, map, zoom);
                    break;
                case AnimationBurstLayer burst:
                {
                    var progress = LayerProgress(burst, t);
                    if (progress != null) DrawBurst(canvas, definition, context, burst, t, map, zoom);
                    break;
                }
                case AnimationRingLayer ring:
                {
                    var progress = LayerProgress(ring, t);
                    if (progress != null) DrawRing(canvas, context, ring, progress.Value, map, zoom);
                    break;
                }
                case AnimationFlashLayer flash:
                {
                    var progress = LayerProgress(flash, t);
                    if (progress != null) DrawFlash(canvas, context, flash, progress.Value, map, zoom);
                    break;
                }
            }
        }
    }

    private static float? LayerProgress(AnimationLayer layer, float t)
    {
        if (t < layer.Start || t > layer.End) return null;
        return Mathf.Clamp((t - layer.Start) / Mathf.Max(1e-6f, layer.End - layer.Start), 0f, 1f);
    }

    private static float Fract(float value) => value - Mathf.Floor(value);

    private static Color HexColor(string? hex, Color? fallback = null)
    {
        if (string.IsNullOrWhiteSpace(hex)) return fallback ?? Colors.White;
        var raw = hex.Trim();
        if (!raw.StartsWith('#')) raw = "#" + raw;
        try
        {
            return Color.FromHtml(raw);
        }
        catch
        {
            return fallback ?? Colors.White;
        }
    }

    private static void DrawProjectile(CanvasItem canvas, AnimationDefinition definition, AnimationContext context, AnimationProjectileLayer layer, float t, Func<Vector2, Vector2> map, float zoom)
    {
        if (t < layer.Start) return;
        var progress = Mathf.Clamp((t - layer.Start) / Mathf.Max(1e-6f, layer.End - layer.Start), 0f, 1f);
        var visible = t <= layer.End;
        var fromPoints = AnimationGeometry.ResolveAnchorPoints(layer.From, context);
        if (fromPoints.Count == 0) return;
        var from = fromPoints[0];
        var targets = AnimationGeometry.ResolveAnchorPoints(layer.To, context);
        if (targets.Count == 0) return;
        var baseColor = HexColor(layer.Color);
        var glowColor = HexColor(layer.GlowColor ?? layer.Color, baseColor);
        var eased = AnimationGeometry.ApplyEasing(layer.Easing, progress);
        foreach (var to in targets)
        {
            var dx = to.X - from.X;
            var dy = to.Y - from.Y;
            var pathLength = Mathf.Sqrt(dx * dx + dy * dy) + Mathf.Abs(layer.CurvePx) * 1.6f;
            var current = AnimationGeometry.QuadraticCurvePoint(from, to, layer.CurvePx, eased);
            if (visible && layer.Trail != null && progress > 0f)
            {
                var trailAlpha = layer.Trail.Alpha ?? 0.55f;
                var trailColor = HexColor(layer.Trail.Color ?? layer.GlowColor ?? layer.Color, glowColor);
                var trailFrac = Mathf.Min(0.9f, layer.Trail.LengthPx / Mathf.Max(24f, pathLength));
                const int steps = 10;
                for (var step = steps; step >= 1; step--)
                {
                    var behind = Mathf.Clamp(progress - trailFrac * ((float)step / steps), 0f, 1f);
                    var behindEased = AnimationGeometry.ApplyEasing(layer.Easing, behind);
                    var point = AnimationGeometry.QuadraticCurvePoint(from, to, layer.CurvePx, behindEased);
                    var ratio = 1f - (float)step / (steps + 1);
                    var radius = Mathf.Max(0.5f, (layer.Trail.WidthPx * 0.5f) * ratio);
                    canvas.DrawCircle(map(point), radius * zoom, new Color(trailColor, Mathf.Clamp(trailAlpha * ratio, 0f, 1f)));
                }
            }
            if (visible)
            {
                var center = map(current);
                canvas.DrawCircle(center, layer.RadiusPx * 1.9f * zoom, new Color(glowColor, 0.22f));
                canvas.DrawCircle(center, layer.RadiusPx * 1.35f * zoom, new Color(glowColor, 0.42f));
                canvas.DrawCircle(center, layer.RadiusPx * zoom, baseColor);
                canvas.DrawCircle(center, layer.RadiusPx * 0.45f * zoom, new Color(1f, 1f, 1f, 0.92f));
            }
            if (layer.Shards != null)
            {
                var shards = layer.Shards;
                var layerBaseStart = layer.Start * definition.DurationMs;
                var layerBaseDuration = (layer.End - layer.Start) * definition.DurationMs;
                for (var index = 0; index < shards.Count; index++)
                {
                    var emitProgress = 0.05f + 0.82f * ((index + 0.5f) / shards.Count);
                    var birthMs = layerBaseStart + layerBaseDuration * emitProgress;
                    var ageMs = t * definition.DurationMs - birthMs;
                    if (ageMs < 0f || ageMs > shards.LifeMs) continue;
                    var birthPoint = AnimationGeometry.QuadraticCurvePoint(from, to, layer.CurvePx,
                        AnimationGeometry.ApplyEasing(layer.Easing, emitProgress));
                    var angle = index * 2.3999632f + Fract(index * 0.61803398875f + 0.17f) * 0.8f;
                    var lifeRatio = ageMs / shards.LifeMs;
                    var spread = shards.SpreadPx * (0.35f + 0.5f * Fract(index * 0.754877666f + 0.31f)) +
                                 shards.SpreadPx * 0.45f * lifeRatio;
                    var center = new Vector2(birthPoint.X + Mathf.Cos(angle) * spread, birthPoint.Y + Mathf.Sin(angle) * spread);
                    var colorHex = shards.Colors.Count > 0 ? shards.Colors[index % shards.Colors.Count] : layer.Color;
                    var color = HexColor(colorHex);
                    var alpha = (1f - lifeRatio) * 0.9f;
                    var size = shards.SizePx * (1f - 0.35f * lifeRatio);
                    DrawTriangle(canvas, map(center), Mathf.Max(0.5f, size) * zoom, angle + lifeRatio * 2.4f, color, alpha);
                }
            }
        }
    }

    private static void DrawTriangle(CanvasItem canvas, Vector2 center, float radius, float rotationRad, Color color, float alpha)
    {
        var points = new Vector2[3];
        for (var index = 0; index < 3; index++)
        {
            var angle = rotationRad + index * Mathf.Pi * 2f / 3f;
            points[index] = center + new Vector2(Mathf.Cos(angle) * radius, Mathf.Sin(angle) * radius);
        }
        canvas.DrawColoredPolygon(points, new Color(color, Mathf.Clamp(alpha, 0f, 1f)));
    }

    private static void DrawParticleShape(CanvasItem canvas, string shape, Vector2 center, float size, float rotationRad, Color color, float alpha)
    {
        var clamped = Mathf.Clamp(alpha, 0f, 1f);
        if (shape == "triangle")
        {
            DrawTriangle(canvas, center, size * 0.62f, rotationRad, color, clamped);
            return;
        }
        if (shape == "square")
        {
            var half = size * 0.45f;
            canvas.DrawRect(new Rect2(center - new Vector2(half, half), new Vector2(half * 2f, half * 2f)), new Color(color, clamped));
        }
        else
        {
            canvas.DrawCircle(center, size * 0.45f, new Color(color, clamped));
        }
    }

    private static void DrawBurst(CanvasItem canvas, AnimationDefinition definition, AnimationContext context, AnimationBurstLayer layer, float t, Func<Vector2, Vector2> map, float zoom)
    {
        var anchors = AnimationGeometry.ResolveAnchorPoints(layer.At, context);
        if (anchors.Count == 0) return;
        var elapsedMs = (t - layer.Start) * definition.DurationMs;
        if (elapsedMs < 0f) return;
        var gravity = layer.GravityPx ?? 0f;
        foreach (var anchor in anchors)
        {
            for (var index = 0; index < layer.Count; index++)
            {
                var seed = Fract((index + 1) * 0.61803398875f + 0.23f);
                var delayMs = seed * layer.LifeMs * 0.12f;
                var ageMs = elapsedMs - delayMs;
                if (ageMs < 0f || ageMs > layer.LifeMs) continue;
                var lifeRatio = ageMs / layer.LifeMs;
                var seconds = ageMs / 1000f;
                float baseAngle;
                if (layer.SpreadDeg >= 360f)
                {
                    baseAngle = (float)index / layer.Count * Mathf.Pi * 2f + seed * 0.4f;
                }
                else
                {
                    baseAngle = (layer.DirectionDeg ?? 0f) * Mathf.Pi / 180f +
                                ((float)index / Mathf.Max(1, layer.Count - 1) - 0.5f) * (layer.SpreadDeg * Mathf.Pi) / 180f;
                }
                var speed = layer.SpeedPx * (0.68f + 0.32f * seed);
                var distance = speed * seconds;
                var center = new Vector2(
                    anchor.X + Mathf.Cos(baseAngle) * distance,
                    anchor.Y + Mathf.Sin(baseAngle) * distance + 0.5f * gravity * seconds * seconds);
                var colorHex = layer.Colors.Count > 0 ? layer.Colors[index % layer.Colors.Count] : "#ffffff";
                var color = HexColor(colorHex);
                var alpha = (1f - lifeRatio) * 0.95f;
                var size = layer.SizePx * (1f - 0.45f * lifeRatio);
                DrawParticleShape(canvas, layer.Shape, map(center), size * zoom, baseAngle + seconds * 6f, color, alpha);
            }
        }
    }

    private static void DrawRing(CanvasItem canvas, AnimationContext context, AnimationRingLayer layer, float progress, Func<Vector2, Vector2> map, float zoom)
    {
        var anchors = AnimationGeometry.ResolveAnchorPoints(layer.At, context);
        if (anchors.Count == 0) return;
        var eased = 1f - Mathf.Pow(1f - progress, 2f);
        var radius = layer.RadiusFromPx + (layer.RadiusToPx - layer.RadiusFromPx) * eased;
        var alpha = Mathf.Clamp((layer.Alpha ?? 1f) * (1f - progress * 0.75f), 0f, 1f);
        var color = HexColor(layer.Color);
        foreach (var anchor in anchors)
        {
            canvas.DrawArc(map(anchor), Mathf.Max(0.5f, radius) * zoom, 0f, Mathf.Tau, 32,
                new Color(color, alpha), Mathf.Max(0.5f, layer.WidthPx * zoom), false);
        }
    }

    private static void DrawFlash(CanvasItem canvas, AnimationContext context, AnimationFlashLayer layer, float progress, Func<Vector2, Vector2> map, float zoom)
    {
        var anchors = AnimationGeometry.ResolveAnchorPoints(layer.At, context);
        if (anchors.Count == 0) return;
        var eased = 1f - Mathf.Pow(1f - progress, 2f);
        var radius = layer.RadiusPx * (0.55f + 0.45f * eased);
        var alpha = Mathf.Clamp((layer.Alpha ?? 0.7f) * (1f - progress), 0f, 1f);
        var color = HexColor(layer.Color);
        foreach (var anchor in anchors)
        {
            canvas.DrawCircle(map(anchor), Mathf.Max(0.5f, radius) * zoom, new Color(color, alpha));
        }
    }
}
