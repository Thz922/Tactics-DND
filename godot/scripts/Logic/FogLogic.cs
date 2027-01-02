using System;
using System.Collections.Generic;
using TacticsDnd.Content;
using TacticsDnd.Models;

namespace TacticsDnd.Logic;

public enum UnitKnowledge
{
    Own,
    EnemyVisible,
    EnemyRemembered,
    EnemyHidden,
}

public static class FogLogic
{
    public const string FullMapVisionOption = "full_map_vision";
    public const string ShowAllInitiativeOption = "show_all_initiative";

    public static (bool FullVision, bool ShowAllInitiative) ReadRules(PlayerStateStore state, string ruleset = "2024")
    {
        return (
            state.GetRuleBool(ruleset, FullMapVisionOption, true),
            state.GetRuleBool(ruleset, ShowAllInitiativeOption, false));
    }

    public static FogCellView? CellAt(FogView? fog, double x, double y, double? z = null)
    {
        if (fog is null || fog.Cells.Count == 0) return null;
        var cx = (int)Math.Floor(x + 0.5 + 1e-12);
        var cy = (int)Math.Floor(y + 0.5 + 1e-12);
        var pz = z ?? 1;
        int? layerZ = null;
        foreach (var cell in fog.Cells)
        {
            if (cell.Z <= pz + 1e-9 && (layerZ is null || cell.Z > layerZ))
            {
                layerZ = cell.Z;
            }
        }
        var zz = layerZ ?? MinZ(fog);
        foreach (var cell in fog.Cells)
        {
            if (cell.X == cx && cell.Y == cy && cell.Z == zz)
            {
                return cell;
            }
        }
        return null;
    }

    private static int MinZ(FogView fog)
    {
        var min = int.MaxValue;
        foreach (var cell in fog.Cells)
        {
            if (cell.Z < min) min = cell.Z;
        }
        return min;
    }

    public static double Coverage(FogView? fog, CellPos position)
    {
        return CellAt(fog, position.X, position.Y, position.Z)?.Coverage ?? 0;
    }

    public static bool CellFullyVisible(FogView? fog, CellPos position)
    {
        return Coverage(fog, position) >= 1 - 1e-9;
    }

    public static bool AttackAimUncertain(AimOption aim, FogView? fog, bool fullVision)
    {
        var corrected =
            aim.BlockedBy is not null ||
            aim.ImpactEdge is not null ||
            Math.Abs(aim.Impact.X - aim.Requested.X) > 1e-9 ||
            Math.Abs(aim.Impact.Y - aim.Requested.Y) > 1e-9 ||
            Math.Abs(aim.Impact.Z - aim.Requested.Z) > 1e-9;
        if (corrected) return true;
        var requested = aim.Requested.ToCell();
        return !fullVision && !CellFullyVisible(fog, requested);
    }

    public static UnitKnowledge KnowledgeOf(UnitState unit, FogView? fog, bool fullVision)
    {
        if (unit.Faction == "party") return UnitKnowledge.Own;
        if (fullVision || fog is null) return UnitKnowledge.EnemyVisible;
        foreach (var entry in fog.Units)
        {
            if (entry.UnitId == unit.Id)
            {
                return entry.Knowledge == "remembered" ? UnitKnowledge.EnemyRemembered : UnitKnowledge.EnemyVisible;
            }
        }
        return UnitKnowledge.EnemyHidden;
    }

    public static HashSet<string>? VisibleUnitIds(FogView? fog, bool fullVision)
    {
        if (fullVision || fog is null) return null;
        var set = new HashSet<string>();
        foreach (var unit in fog.Units)
        {
            if (unit.Knowledge == "visible") set.Add(unit.UnitId);
        }
        return set;
    }

    public static bool ActorVisible(string? actorId, FogView? fog, bool fullVision)
    {
        if (string.IsNullOrEmpty(actorId)) return false;
        if (fullVision || fog is null) return true;
        foreach (var unit in fog.Units)
        {
            if (unit.UnitId == actorId && unit.Knowledge == "visible") return true;
        }
        return false;
    }

    public static FogUnitView? FogUnitEntry(FogView? fog, string unitId)
    {
        if (fog is null) return null;
        foreach (var unit in fog.Units)
        {
            if (unit.UnitId == unitId) return unit;
        }
        return null;
    }

    public static FogCellView? CellAt(FogView? fog, CellPos position) =>
        CellAt(fog, position.X, position.Y, position.Z);
}
