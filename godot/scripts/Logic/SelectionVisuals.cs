using System;
using System.Collections.Generic;
using TacticsDnd.Models;

namespace TacticsDnd.Logic;

public enum VisualCellTone
{
    Selectable,
    Poi,
    Affected,
    Uncertain,
}

public enum VisualUnitTone
{
    Hostile,
    Heal,
}

public sealed class VisualCellGroup
{
    public VisualCellTone Tone { get; init; }
    public List<CellPos> Cells { get; init; } = new();
}

public sealed class VisualUnitGroup
{
    public VisualUnitTone Tone { get; init; }
    public List<string> UnitIds { get; init; } = new();
}

public sealed class ConeOutlineVisual
{
    public CellPos Origin { get; init; } = new();
    public int AxisDeg { get; init; }
    public int ElevationDeg { get; init; }
    public int SpreadDeg { get; init; }
    public double LengthCells { get; init; }
}

public sealed class AimPreviewVisual
{
    public CellPos Requested { get; init; } = new();
    public AimPoint ImpactPoint { get; init; } = new();
    public CellPos ImpactCell => ImpactPoint.ToCell();
    public AimBlocker? BlockedBy { get; init; }
    public List<AimPoint> Trajectory { get; init; } = new();
    public bool Selected { get; set; }
    public bool Concealed { get; init; }
}

public sealed class SelectionVisualsData
{
    public List<VisualCellGroup> Cells { get; } = new();
    public List<VisualUnitGroup> Units { get; } = new();
    public ConeOutlineVisual? ConeOutline { get; set; }
    public List<AimPreviewVisual> Aims { get; } = new();
}

public sealed class SelectionVisualContext
{
    public MapView Map { get; init; } = new();
    public string? ActorId { get; init; }
    public IReadOnlyList<UnitState> Units { get; init; } = Array.Empty<UnitState>();
    public CellPos? HoveredCell { get; init; }
    public CellPos? SelectedOrigin { get; init; }
    public CellPos? SelectedAim { get; init; }
    public int? AxisDeg { get; init; }
    public FogView? Fog { get; init; }
    public bool FullVision { get; init; } = true;
}

/// <summary>可选中格/目标/瞄准预览纯函数，对应 src/selection/selectionVisuals.ts。</summary>
public static class SelectionVisuals
{
    private static bool Same(CellPos? a, CellPos? b) => a != null && b != null && a.Same(b);

    private static AimOption? FindAim(List<AimOption> aims, CellPos? position)
    {
        if (position is null) return null;
        foreach (var aim in aims)
        {
            if (aim.Requested.ToCell().Same(position)) return aim;
        }
        return null;
    }

    private static bool FogConceals(SelectionVisualContext context, CellPos position) =>
        !context.FullVision && context.Fog is not null && !FogLogic.CellFullyVisible(context.Fog, position);

    private static AimPreviewVisual ToPreview(AimOption aim, bool selected, SelectionVisualContext context)
    {
        var requested = aim.Requested.ToCell();
        if (FogConceals(context, requested))
        {
            return new AimPreviewVisual
            {
                Requested = requested,
                ImpactPoint = aim.Requested,
                Selected = selected,
                Concealed = true,
            };
        }
        return new AimPreviewVisual
        {
            Requested = requested,
            ImpactPoint = aim.Impact,
            BlockedBy = aim.BlockedBy,
            Trajectory = aim.Trajectory,
            Selected = selected,
        };
    }

    private static List<AimPreviewVisual> CollectAimPreviews(List<AimOption> aims, SelectionVisualContext context)
    {
        var previews = new List<AimPreviewVisual>();
        var hovered = FindAim(aims, context.HoveredCell);
        if (hovered != null)
        {
            previews.Add(ToPreview(hovered, false, context));
        }
        var selected = FindAim(aims, context.SelectedAim);
        if (selected != null)
        {
            var entry = previews.Find(p => p.Requested.Same(selected.Requested.ToCell()));
            if (entry != null) entry.Selected = true;
            else previews.Add(ToPreview(selected, true, context));
        }
        return previews;
    }

    public static SelectionVisualsData ForAttack(AttackOption option, SelectionVisualContext context)
    {
        var visuals = new SelectionVisualsData();
        var aimByKey = new Dictionary<string, AimOption>();
        foreach (var aim in option.Aims)
        {
            aimByKey[aim.Requested.ToCell().Key] = aim;
        }
        var certain = new List<CellPos>();
        var uncertain = new List<CellPos>();
        var seen = new HashSet<string>();
        foreach (var raw in option.RangeCells)
        {
            var cell = raw.Normalized();
            if (!seen.Add(cell.Key)) continue;
            if (!aimByKey.TryGetValue(cell.Key, out var aim) || FogLogic.AttackAimUncertain(aim, context.Fog, context.FullVision))
            {
                uncertain.Add(cell);
            }
            else
            {
                certain.Add(cell);
            }
        }
        if (certain.Count > 0) visuals.Cells.Add(new VisualCellGroup { Tone = VisualCellTone.Selectable, Cells = certain });
        if (uncertain.Count > 0) visuals.Cells.Add(new VisualCellGroup { Tone = VisualCellTone.Uncertain, Cells = uncertain });
        if (option.Targets.Count > 0)
        {
            var visible = FogLogic.VisibleUnitIds(context.Fog, context.FullVision);
            var targets = new List<string>();
            foreach (var id in option.Targets)
            {
                if (visible is null || visible.Contains(id)) targets.Add(id);
            }
            if (targets.Count > 0) visuals.Units.Add(new VisualUnitGroup { Tone = VisualUnitTone.Hostile, UnitIds = targets });
        }
        visuals.Aims.AddRange(CollectAimPreviews(option.Aims, context));
        return visuals;
    }

    public static SelectionVisualsData ForItem(ItemOption option, SelectionVisualContext context)
    {
        var spellLike = new SpellOption
        {
            Targeting = new SpellOptionTargeting
            {
                Kind = option.Targeting.Kind,
                MaxTargets = option.Targeting.MaxTargets,
                RangeFt = option.Targeting.RangeFt,
            },
            Area = option.Area,
            EffectKind = option.EffectKind ?? "other",
            RangeCells = option.RangeCells,
            Targets = option.Targets,
            AreaOrigins = option.AreaOrigins,
            AreaCandidates = option.AreaCandidates,
            Aims = option.Aims,
        };
        return ForSpell(spellLike, context);
    }

    public static SelectionVisualsData ForSpell(SpellOption option, SelectionVisualContext context)
    {
        var visuals = new SelectionVisualsData();
        if (option.Targeting.Kind == "self")
        {
            return visuals;
        }
        if (option.Targeting.Kind is "unit" or "units")
        {
            if (option.RangeCells.Count > 0)
            {
                var cells = new List<CellPos>();
                foreach (var cell in option.RangeCells) cells.Add(cell.Normalized());
                visuals.Cells.Add(new VisualCellGroup { Tone = VisualCellTone.Selectable, Cells = cells });
            }
            if (option.Targets.Count > 0)
            {
                var visible = FogLogic.VisibleUnitIds(context.Fog, context.FullVision);
                var targets = new List<string>();
                foreach (var id in option.Targets)
                {
                    if (visible is null || visible.Contains(id)) targets.Add(id);
                }
                if (targets.Count > 0)
                {
                    visuals.Units.Add(new VisualUnitGroup
                    {
                        Tone = option.EffectKind == "heal" ? VisualUnitTone.Heal : VisualUnitTone.Hostile,
                        UnitIds = targets,
                    });
                }
            }
            visuals.Aims.AddRange(CollectAimPreviews(option.Aims, context));
            return visuals;
        }

        if (option.AreaOrigins.Count > 0)
        {
            var pois = new List<CellPos>();
            foreach (var cell in option.AreaOrigins) pois.Add(cell.Normalized());
            visuals.Cells.Add(new VisualCellGroup { Tone = VisualCellTone.Poi, Cells = pois });
        }
        var area = option.Area;
        if (area is null) return visuals;

        var hoveredIsLegal = context.HoveredCell != null && Contains(option.AreaOrigins, context.HoveredCell);
        var selfUnit = area.OriginKind == "self" && context.ActorId != null ? FindUnit(context.Units, context.ActorId) : null;
        CellPos? requestedOrigin = null;
        if (hoveredIsLegal) requestedOrigin = context.HoveredCell!.Normalized();
        else if (context.SelectedOrigin != null && Contains(option.AreaOrigins, context.SelectedOrigin)) requestedOrigin = context.SelectedOrigin.Normalized();
        else if (selfUnit != null) requestedOrigin = selfUnit.Position.Normalized();
        if (requestedOrigin == null) return visuals;

        var aim = FindAim(option.Aims, requestedOrigin);
        var concealed = FogConceals(context, requestedOrigin);
        var effectiveOrigin = aim != null && !concealed ? aim.Impact.ToCell() : requestedOrigin;
        if (aim != null)
        {
            visuals.Aims.Add(ToPreview(aim, !hoveredIsLegal, context));
        }
        else if ((context.SelectedOrigin != null && Same(context.SelectedOrigin, requestedOrigin)) || area.OriginKind == "self")
        {
            visuals.Aims.Add(new AimPreviewVisual
            {
                Requested = requestedOrigin,
                ImpactPoint = new AimPoint { X = requestedOrigin.X, Y = requestedOrigin.Y, Z = requestedOrigin.Z },
                Selected = true,
            });
        }

        var affected = ResolveAffectedCells(option, area, effectiveOrigin, context.Map, context.AxisDeg);
        if (affected.Count > 0)
        {
            visuals.Cells.Add(new VisualCellGroup { Tone = VisualCellTone.Affected, Cells = affected });
        }
        var keys = new HashSet<string>();
        foreach (var cell in affected) keys.Add(cell.Key);
        var visibleArea = FogLogic.VisibleUnitIds(context.Fog, context.FullVision);
        var affectedUnits = new List<string>();
        foreach (var id in option.AreaCandidates)
        {
            if (visibleArea != null && !visibleArea.Contains(id)) continue;
            var unit = FindUnit(context.Units, id);
            if (unit != null && keys.Contains(unit.Position.Normalized().Key)) affectedUnits.Add(id);
        }
        if (affectedUnits.Count > 0)
        {
            visuals.Units.Add(new VisualUnitGroup
            {
                Tone = option.EffectKind == "heal" ? VisualUnitTone.Heal : VisualUnitTone.Hostile,
                UnitIds = affectedUnits,
            });
        }
        if (area.Shape == "cone" && area.LengthFt is not null && area.SpreadDeg is not null)
        {
            visuals.ConeOutline = new ConeOutlineVisual
            {
                Origin = effectiveOrigin,
                AxisDeg = area.AxisMode == "aimed" ? (context.AxisDeg ?? area.AxisDeg ?? 0) : (area.AxisDeg ?? 0),
                ElevationDeg = area.ElevationDeg ?? 0,
                SpreadDeg = area.SpreadDeg.Value,
                LengthCells = area.LengthFt.Value / (double)Math.Max(1, context.Map.TileFt),
            };
        }
        return visuals;
    }

    private static bool Contains(List<CellPos> cells, CellPos? cell) =>
        cell != null && cells.Exists(c => c.Same(cell));

    private static UnitState? FindUnit(IReadOnlyList<UnitState> units, string id)
    {
        foreach (var unit in units)
        {
            if (unit.Id == id) return unit;
        }
        return null;
    }

    /// <summary>近似区域覆盖格（同层）；引擎仍为最终判定，UI 仅作预览高亮。</summary>
    private static List<CellPos> ResolveAffectedCells(
        SpellOption option,
        SpellOptionArea area,
        CellPos origin,
        MapView map,
        int? axisOverride)
    {
        var result = new List<CellPos>();
        if (map.Width <= 0 || map.Height <= 0) return result;
        var tileFt = Math.Max(1, map.TileFt);
        var layer = map.LayerAt(origin.Z);
        var z = layer?.Z ?? origin.Z;
        var axisDeg = area.AxisMode == "aimed" ? (axisOverride ?? area.AxisDeg ?? 0) : (area.AxisDeg ?? 0);
        var rad = axisDeg * Math.PI / 180.0;
        // 与视野/棋盘约定一致：axisDeg=0 指向上方（-Y）。
        double dx = Math.Sin(rad), dy = -Math.Cos(rad);
        var includeOrigin = area.IncludeOrigin || area.Shape is "sphere" or "emanation" or "cylinder";
        var radiusCells = area.RadiusFt is int r ? r / (double)tileFt : 0;
        var lengthCells = area.LengthFt is int l ? l / (double)tileFt : area.SizeFt is int sz ? sz / (double)tileFt : 0;
        var widthCells = area.WidthFt is int w ? w / (double)tileFt : 1.0;
        var spreadRad = (area.SpreadDeg ?? 53) * Math.PI / 360.0;
        CellPos? dirStep = area.Direction switch
        {
            "N" => new CellPos(0, -1, 0),
            "S" => new CellPos(0, 1, 0),
            "E" => new CellPos(1, 0, 0),
            "W" => new CellPos(-1, 0, 0),
            _ => null,
        };

        for (var y = 0; y < map.Height; y++)
        {
            for (var x = 0; x < map.Width; x++)
            {
                var ox = x - origin.X;
                var oy = y - origin.Y;
                if (ox == 0 && oy == 0)
                {
                    if (includeOrigin || area.Shape is "point" or "cube" or "cone" or "line") result.Add(new CellPos(x, y, z));
                    continue;
                }
                var cell = new CellPos(x, y, z);
                var inside = area.Shape switch
                {
                    "point" => false,
                    "sphere" or "emanation" or "cylinder" =>
                        area.Metric == "chebyshev"
                            ? Math.Max(Math.Abs(ox), Math.Abs(oy)) <= radiusCells + 1e-9
                            : ox * ox + oy * oy <= radiusCells * radiusCells + 1e-9,
                    "cube" => InCube(ox, oy, dirStep, lengthCells, widthCells, area.Direction != null),
                    "line" => InLine(ox, oy, dx, dy, lengthCells, widthCells),
                    "cone" => InCone(ox, oy, dx, dy, lengthCells, spreadRad),
                    _ => false,
                };
                if (inside) result.Add(cell);
            }
        }
        return result;
    }

    private static bool InCube(int ox, int oy, CellPos? dir, double lengthCells, double widthCells, bool directional)
    {
        if (!directional || dir == null)
        {
            var half = Math.Max(0.5, lengthCells / 2.0);
            return Math.Abs(ox) <= half && Math.Abs(oy) <= half;
        }
        var along = ox * dir.X + oy * dir.Y;
        var side = dir.X != 0 ? oy : ox;
        return along >= 0 && along <= lengthCells + 1e-9 && Math.Abs(side) <= (widthCells - 1) / 2.0 + 0.5;
    }

    private static bool InLine(int ox, int oy, double dx, double dy, double lengthCells, double widthCells)
    {
        var along = ox * dx + oy * dy;
        var perp = Math.Abs(ox * -dy + oy * dx);
        return along > 0 && along <= lengthCells + 1e-9 && perp <= widthCells / 2.0;
    }

    private static bool InCone(int ox, int oy, double dx, double dy, double lengthCells, double halfSpreadRad)
    {
        var dist = Math.Sqrt(ox * ox + oy * oy);
        if (dist > lengthCells + 1e-9) return false;
        var dot = (ox * dx + oy * dy) / Math.Max(1e-9, dist);
        return dot >= Math.Cos(halfSpreadRad) - 1e-9;
    }
}
