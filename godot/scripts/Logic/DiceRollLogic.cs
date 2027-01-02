using System;
using System.Collections.Generic;
using System.Text.Json.Nodes;
using Godot;
using TacticsDnd.Net;

namespace TacticsDnd.Logic;

public readonly record struct DiceBonusWindow(int StartMs, int FadeEndMs, int EndMs);

public sealed class DiceRollSchedule
{
    public int BoxMs { get; init; }
    public int ScrambleStartMs { get; init; }
    public int SettleMs { get; init; }
    public int BonusStartMs { get; init; }
    public List<DiceBonusWindow> Bonuses { get; init; } = new();
    public int BonusesDoneMs { get; init; }
    public int ResultMs { get; init; }
    public int HoldEndMs { get; init; }
}

public sealed class DiceRollBonus
{
    public string SourceId { get; init; } = "";
    public string Label { get; init; } = "";
    public int Value { get; init; }
    public string SignedText { get; init; } = "";
}

public sealed class DiceRollPresentation
{
    public string Kind { get; init; } = "";
    public string RollerId { get; init; } = "";
    public string? OtherId { get; init; }
    public string Title { get; init; } = "";
    public string RequiredLabel { get; init; } = "AC";
    public int? RequiredValue { get; init; }
    public string RequiredText { get; init; } = "?";
    public int D20 { get; init; }
    public string D20Text { get; init; } = "";
    public int Total { get; init; }
    public string TotalText { get; init; } = "";
    public int Modifier { get; init; }
    public List<DiceRollBonus> Bonuses { get; init; } = new();
    public string Result { get; init; } = "failure";
    public string ResultText { get; init; } = "FAILURE";
    public Color ResultColor { get; init; }
    public Color RollColor { get; init; }
}

public readonly record struct DicePanelRect(float X, float Y, float Width, float Height);

public readonly record struct DicePanelPlacement(float X, float Y);

public readonly record struct DiceFloatPlacement(float X, float Y, float Scale, float Width, float Height);

/// <summary>骰点交互动画纯逻辑（移植 src/render/diceRoll.ts）。</summary>
public static class DiceRollLogic
{
    public const int BoxDelayMs = 600;
    public const int ScrambleDelayMs = 800;
    public const int SettleDelayMs = 2500;
    public const int BonusStartDelayMs = 500;
    public const int BonusFadeMs = 160;
    public const int BonusMergeMs = 360;
    public const int ResultDelayMs = 800;
    public const int ResultSettleMs = 200;
    public const int HoldDelayMs = 2000;
    public const int FadeOutMs = 160;

    public const float FloatBaseWidth = 280f;
    public const float FloatBaseHeight = 184f;
    public const float FloatTagStartY = 18f;
    public const float FloatMainY = 82f;
    public const float FloatCaptionY = 134f;
    public const float FloatResultY = 164f;

    public const int PanelWidth = 344;
    public const int PanelHeight = 104;

    public const string NeutralHex = "#ffffff";
    public const string SuccessHex = "#8fd08a";
    public const string FailureHex = "#e08a7a";
    public const string CriticalSuccessHex = "#f0c75e";
    public const string CriticalFailureHex = "#e0443e";
    public const string BonusPositiveHex = "#f0c75e";
    public const string BonusNegativeHex = "#e08a7a";
    public const string BonusLabelHex = "#f1e3c6";

    public static DiceRollSchedule RollSchedule(int bonusCount)
    {
        var count = Math.Max(0, bonusCount);
        var boxMs = BoxDelayMs;
        var scrambleStartMs = boxMs + ScrambleDelayMs;
        var settleMs = scrambleStartMs + SettleDelayMs;
        var bonusStartMs = settleMs + BonusStartDelayMs;
        var perBonus = BonusFadeMs + BonusMergeMs;
        var bonuses = new List<DiceBonusWindow>();
        for (var index = 0; index < count; index++)
        {
            var startMs = bonusStartMs + index * perBonus;
            bonuses.Add(new DiceBonusWindow(startMs, startMs + BonusFadeMs, startMs + perBonus));
        }
        var bonusesDoneMs = bonusStartMs + count * perBonus;
        var resultMs = bonusesDoneMs + ResultDelayMs;
        var holdEndMs = resultMs + ResultSettleMs + HoldDelayMs;
        return new DiceRollSchedule
        {
            BoxMs = boxMs,
            ScrambleStartMs = scrambleStartMs,
            SettleMs = settleMs,
            BonusStartMs = bonusStartMs,
            Bonuses = bonuses,
            BonusesDoneMs = bonusesDoneMs,
            ResultMs = resultMs,
            HoldEndMs = holdEndMs,
        };
    }

    public static string DiceRollValueText(int value)
    {
        return value.ToString().PadLeft(2, '0');
    }

    private static string SignedNumberText(int value)
    {
        return value > 0 ? $"+{value}" : value.ToString();
    }

    public static List<DiceRollBonus> NormalizeBonuses(List<DiceRollBonus>? raw, int modifier)
    {
        var bonuses = new List<DiceRollBonus>();
        var source = raw != null && raw.Count > 0
            ? raw
            : modifier != 0
                ? new List<DiceRollBonus> { new() { SourceId = "bonus.total", Label = "调整值", Value = modifier } }
                : new List<DiceRollBonus>();
        var listed = 0;
        foreach (var entry in source)
        {
            if (entry.Value == 0) continue;
            var label = string.IsNullOrWhiteSpace(entry.Label)
                ? (string.IsNullOrWhiteSpace(entry.SourceId) ? "调整值" : entry.SourceId.Trim())
                : entry.Label.Trim();
            bonuses.Add(new DiceRollBonus
            {
                SourceId = entry.SourceId,
                Label = label,
                Value = entry.Value,
                SignedText = SignedNumberText(entry.Value),
            });
            listed += entry.Value;
        }
        var remainder = modifier - listed;
        if (remainder != 0)
        {
            bonuses.Add(new DiceRollBonus
            {
                SourceId = "bonus.other",
                Label = bonuses.Count == 0 ? "调整值" : "其他修正",
                Value = remainder,
                SignedText = SignedNumberText(remainder),
            });
        }
        return bonuses;
    }

    public static bool IsDiceRollEvent(JsonObject ev)
    {
        var kind = JsonUtil.GetString(ev, "kind");
        return kind is "AttackRolled" or "SpellAttackRolled" or "SavingThrowRolled";
    }

    public static List<JsonObject> RollEventsOf(IReadOnlyList<JsonObject> events)
    {
        var list = new List<JsonObject>();
        foreach (var ev in events)
        {
            if (IsDiceRollEvent(ev)) list.Add(ev);
        }
        return list;
    }

    public static Color ResultColor(string result)
    {
        return Color.FromHtml(result switch
        {
            "criticalSuccess" => CriticalSuccessHex,
            "criticalFailure" => CriticalFailureHex,
            "success" => SuccessHex,
            _ => FailureHex,
        });
    }

    public static string ResultText(string result)
    {
        return result switch
        {
            "criticalSuccess" => "CRITICAL SUCCESS",
            "criticalFailure" => "CRITICAL FAILURE",
            "success" => "SUCCESS",
            _ => "FAILURE",
        };
    }

    private static List<DiceRollBonus> ParseBonusBreakdown(JsonObject ev)
    {
        var list = new List<DiceRollBonus>();
        if (ev["bonusBreakdown"] is JsonArray array)
        {
            foreach (var node in array)
            {
                if (node is not JsonObject item) continue;
                list.Add(new DiceRollBonus
                {
                    SourceId = JsonUtil.GetString(item, "sourceId") ?? "",
                    Label = JsonUtil.GetString(item, "label") ?? "",
                    Value = JsonUtil.GetInt(item, "value") ?? 0,
                });
            }
        }
        return list;
    }

    /// <summary>生成骰点展示投影；factionLookup 返回单位阵营（"party"/其他），找不到返回 null。</summary>
    public static DiceRollPresentation Presentation(JsonObject ev, Func<string, string?> factionLookup)
    {
        var kind = JsonUtil.GetString(ev, "kind") ?? "AttackRolled";
        string rollerId;
        string? otherId;
        string title;
        string requiredLabel;
        int? requiredValue;
        var d20 = JsonUtil.GetInt(ev, "d20") ?? 0;
        var total = JsonUtil.GetInt(ev, "total") ?? 0;
        string result;
        bool IsParty(string? unitId) => !string.IsNullOrEmpty(unitId) && factionLookup(unitId) == "party";
        if (kind == "AttackRolled")
        {
            rollerId = JsonUtil.GetString(ev, "attackerId") ?? "";
            otherId = JsonUtil.GetString(ev, "targetId");
            title = "ATTACK ROLL";
            requiredLabel = "AC";
            requiredValue = IsParty(otherId) ? JsonUtil.GetInt(ev, "ac") : null;
            var critical = JsonUtil.GetBool(ev, "critical", false);
            var hit = JsonUtil.GetBool(ev, "hit", false);
            result = d20 == 1 ? "criticalFailure" : d20 == 20 || critical ? "criticalSuccess" : hit ? "success" : "failure";
        }
        else if (kind == "SpellAttackRolled")
        {
            rollerId = JsonUtil.GetString(ev, "casterId") ?? "";
            otherId = JsonUtil.GetString(ev, "targetId");
            title = JsonUtil.GetString(ev, "itemId") != null ? "ITEM ATTACK" : "SPELL ATTACK";
            requiredLabel = "AC";
            requiredValue = IsParty(otherId) ? JsonUtil.GetInt(ev, "ac") : null;
            var critical = JsonUtil.GetBool(ev, "critical", false);
            var hit = JsonUtil.GetBool(ev, "hit", false);
            result = d20 == 1 ? "criticalFailure" : d20 == 20 || critical ? "criticalSuccess" : hit ? "success" : "failure";
        }
        else
        {
            rollerId = JsonUtil.GetString(ev, "targetId") ?? "";
            otherId = JsonUtil.GetString(ev, "casterId");
            var ability = JsonUtil.GetString(ev, "ability") ?? "";
            title = $"{ability.ToUpperInvariant()} SAVE";
            requiredLabel = "DC";
            requiredValue = IsParty(otherId) ? JsonUtil.GetInt(ev, "dc") : null;
            var success = JsonUtil.GetBool(ev, "success", false);
            result = d20 == 1 ? "criticalFailure" : success ? "success" : "failure";
        }
        var modifier = total - d20;
        var resultColor = ResultColor(result);
        var resultText = ResultText(result);
        var rollColor = result is "criticalSuccess" or "criticalFailure"
            ? resultColor
            : Color.FromHtml(NeutralHex);
        return new DiceRollPresentation
        {
            Kind = kind,
            RollerId = rollerId,
            OtherId = otherId,
            Title = title,
            RequiredLabel = requiredLabel,
            RequiredValue = requiredValue,
            RequiredText = requiredValue == null ? "?" : requiredValue.Value.ToString(),
            D20 = d20,
            D20Text = DiceRollValueText(d20),
            Total = total,
            TotalText = DiceRollValueText(total),
            Modifier = modifier,
            Bonuses = NormalizeBonuses(ParseBonusBreakdown(ev), modifier),
            Result = result,
            ResultText = resultText,
            ResultColor = resultColor,
            RollColor = rollColor,
        };
    }

    public static Vector2 GetDicePanelSize(float viewportWidth)
    {
        return new Vector2(Mathf.Min(PanelWidth, Mathf.Max(240f, viewportWidth - 24f)), PanelHeight);
    }

    private static float OverlapArea(DicePanelRect a, DicePanelRect b)
    {
        var w = Math.Min(a.X + a.Width, b.X + b.Width) - Math.Max(a.X, b.X);
        var h = Math.Min(a.Y + a.Height, b.Y + b.Height) - Math.Max(a.Y, b.Y);
        return w > 0 && h > 0 ? w * h : 0f;
    }

    public static DicePanelPlacement ChooseDicePanelPlacement(
        Vector2 viewport,
        Vector2 panelSize,
        IReadOnlyList<DicePanelRect>? blockedRects = null,
        float margin = 12f,
        float topMargin = 56f,
        float gap = 8f)
    {
        blockedRects ??= Array.Empty<DicePanelRect>();
        var width = Math.Min(panelSize.X, Math.Max(1f, viewport.X - margin * 2f));
        var height = Math.Min(panelSize.Y, Math.Max(1f, viewport.Y - margin * 2f));
        var minX = margin;
        var maxX = Math.Max(minX, viewport.X - width - margin);
        var minY = Math.Min(topMargin, Math.Max(margin, viewport.Y - height - margin));
        var maxY = Math.Max(minY, viewport.Y - height - margin);
        var centerX = (viewport.X - width) / 2f;
        var lowerBound = viewport.Y * 0.6f - height;

        var xs = new HashSet<float> { centerX, minX, maxX };
        foreach (var rect in blockedRects)
        {
            xs.Add(Mathf.Clamp(rect.X - gap - width, minX, maxX));
            xs.Add(Mathf.Clamp(rect.X + rect.Width + gap, minX, maxX));
        }
        var candidates = new List<DicePanelPlacement>();
        foreach (var x in xs)
        {
            candidates.Add(new DicePanelPlacement(Mathf.Clamp(x, minX, maxX), minY));
        }
        var belowYs = new HashSet<float>();
        foreach (var rect in blockedRects)
        {
            var below = rect.Y + rect.Height + gap;
            if (below <= lowerBound)
            {
                belowYs.Add(Mathf.Clamp(below, minY, maxY));
            }
        }
        foreach (var y in belowYs)
        {
            candidates.Add(new DicePanelPlacement(Mathf.Clamp(centerX, minX, maxX), y));
            candidates.Add(new DicePanelPlacement(minX, y));
            candidates.Add(new DicePanelPlacement(maxX, y));
        }
        if (candidates.Count == 0)
        {
            candidates.Add(new DicePanelPlacement(Mathf.Clamp(centerX, minX, maxX), minY));
        }
        var best = candidates[0];
        var bestOverlap = float.PositiveInfinity;
        var bestScore = float.PositiveInfinity;
        foreach (var candidate in candidates)
        {
            var panel = new DicePanelRect(candidate.X, candidate.Y, width, height);
            var overlap = 0f;
            foreach (var rect in blockedRects)
            {
                overlap += OverlapArea(panel, rect);
            }
            var centerDistance = Mathf.Abs(candidate.X - centerX);
            var score = candidate.Y * 4f + centerDistance;
            if (overlap < bestOverlap - 1e-6f || (Mathf.Abs(overlap - bestOverlap) <= 1e-6f && score < bestScore))
            {
                best = candidate;
                bestOverlap = overlap;
                bestScore = score;
            }
        }
        return best;
    }

    public static DiceFloatPlacement ChooseDiceFloatPlacement(
        DicePanelRect? rollerRect,
        Vector2 viewport,
        float margin = 12f,
        float topMargin = 56f,
        float gap = 14f)
    {
        var safeTop = Math.Min(topMargin, Math.Max(margin, viewport.Y - FloatBaseHeight * 0.5f));
        var centerX = rollerRect != null ? rollerRect.Value.X + rollerRect.Value.Width / 2f : viewport.X / 2f;
        var unitTop = rollerRect != null ? rollerRect.Value.Y : Math.Max(safeTop, viewport.Y * 0.75f - 24f);
        var maxWidth = Math.Max(1f, viewport.X - margin * 2f);
        var availableHeight = Math.Max(40f, unitTop - gap - safeTop);
        var scale = Math.Min(1f, Math.Min(maxWidth / FloatBaseWidth, availableHeight / FloatBaseHeight));
        var width = FloatBaseWidth * scale;
        var height = FloatBaseHeight * scale;
        var maxX = Math.Max(margin, viewport.X - width - margin);
        var maxY = Math.Max(safeTop, viewport.Y - height - margin);
        return new DiceFloatPlacement(
            Mathf.Clamp(centerX - width / 2f, margin, maxX),
            Mathf.Clamp(unitTop - gap - height, safeTop, maxY),
            scale,
            width,
            height);
    }
}
