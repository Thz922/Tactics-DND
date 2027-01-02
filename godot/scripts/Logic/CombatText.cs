using System;
using System.Collections.Generic;
using System.Globalization;
using TacticsDnd.Models;

namespace TacticsDnd.Logic;

public static class CombatText
{
    private static readonly Dictionary<string, string> DamageTypeLabels = new()
    {
        ["slashing"] = "挥砍", ["piercing"] = "穿刺", ["bludgeoning"] = "钝击", ["fire"] = "火焰",
        ["cold"] = "寒冷", ["lightning"] = "闪电", ["acid"] = "强酸", ["poison"] = "毒素",
        ["necrotic"] = "黯蚀", ["radiant"] = "光耀", ["force"] = "力场", ["psychic"] = "心灵",
        ["thunder"] = "雷鸣",
    };

    private static readonly Dictionary<string, string> WeaponPropertyLabels = new()
    {
        ["finesse"] = "灵巧", ["light"] = "轻型", ["heavy"] = "重型", ["two-handed"] = "双手",
        ["reach"] = "触及", ["thrown"] = "投掷", ["ammunition"] = "弹药", ["loading"] = "装填",
        ["versatile"] = "多用", ["special"] = "特殊",
    };

    private static readonly Dictionary<string, string> SchoolLabels = new()
    {
        ["abjuration"] = "防护", ["conjuration"] = "咒法", ["divination"] = "预言",
        ["enchantment"] = "惑控", ["evocation"] = "塑能", ["illusion"] = "幻术",
        ["necromancy"] = "死灵", ["transmutation"] = "变化",
    };

    private static readonly Dictionary<string, string> CastingTimeLabels = new()
    {
        ["action"] = "动作", ["bonusAction"] = "附赠动作", ["reaction"] = "反应",
    };

    private static readonly Dictionary<string, string> AbilityLabels = new()
    {
        ["str"] = "力量", ["dex"] = "敏捷", ["con"] = "体质", ["int"] = "智力", ["wis"] = "感知", ["cha"] = "魅力",
    };

    private static readonly Dictionary<string, string> DurationKindLabels = new()
    {
        ["instant"] = "立即", ["timed"] = "持续时间", ["untilDispelled"] = "直至被解除",
        ["untilRest"] = "直至休息", ["permanent"] = "永久",
    };

    private static readonly Dictionary<string, string> DurationUnitLabels = new()
    {
        ["round"] = "轮", ["turn"] = "回合", ["minute"] = "分钟", ["hour"] = "小时", ["day"] = "天",
    };

    private static readonly Dictionary<string, string> AreaShapeLabels = new()
    {
        ["point"] = "点", ["sphere"] = "球体", ["cube"] = "立方体", ["cone"] = "锥形",
        ["line"] = "直线", ["cylinder"] = "圆柱", ["emanation"] = "发散",
    };

    private static readonly Dictionary<string, string> DisabledReasonLabels = new()
    {
        ["NO_ACTION"] = "本回合已使用动作",
        ["NO_BONUS_ACTION"] = "本回合已使用附赠动作",
        ["NO_VALID_TARGET"] = "范围内没有合法目标",
        ["NO_VALID_AIM"] = "范围内没有可选落点",
        ["NO_VALID_ORIGIN"] = "范围内没有可选落点",
        ["ITEM_NOT_USABLE"] = "该物品无法直接使用",
        ["ITEM_EXHAUSTED"] = "次数或耐久已耗尽",
        ["ITEM_BROKEN"] = "物品已损坏",
        ["ITEM_NOT_FOUND"] = "背包中没有该物品",
        ["ITEM_UNKNOWN"] = "未知物品",
        ["INVALID_TARGETING_ARGS"] = "使用目标形式不合法",
        ["OUT_OF_RANGE"] = "超出使用射程",
        ["LINE_OF_EFFECT_BLOCKED"] = "被墙壁阻挡",
        ["NO_SLOT"] = "没有可用环位",
        ["SPELL_SLOT_USED_THIS_TURN"] = "本回合已使用过法术位",
        ["SPELL_DURATION_UNSUPPORTED"] = "暂不支持非瞬发法术",
        ["SPELL_CASTING_TIME_UNSUPPORTED"] = "暂不支持该施法时间",
        ["VSM_FAILED"] = "施法成分不满足",
    };

    private static readonly Dictionary<string, string> ModifierTargetLabels = new()
    {
        ["ac"] = "AC", ["attack"] = "攻击", ["damage"] = "伤害", ["save"] = "豁免",
        ["check"] = "检定", ["speed"] = "速度", ["maxHp"] = "最大生命",
        ["initiative"] = "先攻", ["spellSaveDc"] = "法术 DC",
    };

    private static readonly Dictionary<string, string> BonusTypeLabels = new()
    {
        ["untyped"] = "无类型", ["armor"] = "护甲", ["shield"] = "盾牌",
        ["natural"] = "天生", ["deflection"] = "偏斜", ["circumstance"] = "环境",
        ["morale"] = "士气",
    };

    public static string AbilityLabel(string key) => AbilityLabels.TryGetValue(key, out var label) ? label : key;

    public static string ModifierTargetLabel(string target) =>
        ModifierTargetLabels.TryGetValue(target, out var label) ? label : target;

    public static string BonusTypeLabel(string? bonusType)
    {
        var key = bonusType ?? "untyped";
        return BonusTypeLabels.TryGetValue(key, out var label) ? label : key;
    }

    /// <summary>被动修正条目摘要（目标/数值 + 类型），用于装备与状态描述。</summary>
    public static (string Name, string Detail) ModifierSummary(Modifier modifier)
    {
        var target = ModifierTargetLabel(modifier.Target);
        var scope = string.IsNullOrEmpty(modifier.AppliesTo) ? "" : $"（{modifier.AppliesTo.ToUpperInvariant()}）";
        var value = modifier.Op switch
        {
            "set" => $"={modifier.Value}",
            "min" => $"≥{modifier.Value}",
            "max" => $"≤{modifier.Value}",
            "multiply" => $"×{modifier.Value}",
            _ => FormatSigned(modifier.Value),
        };
        return ($"{target}{scope} {value}", $"被动修正 · {BonusTypeLabel(modifier.BonusType)}");
    }

    public static string FormatPointSpaced(CellPos point) =>
        $"({point.X}, {point.Y}, {(point.Z == 0 ? 1 : point.Z)})";

    public static string DamageTypeLabel(string? type)
    {
        if (string.IsNullOrEmpty(type)) return "未标注类型";
        return DamageTypeLabels.TryGetValue(type, out var label) ? label : type;
    }

    public static string WeaponPropertyLabel(string property) =>
        WeaponPropertyLabels.TryGetValue(property, out var label) ? label : property;

    public static string FormatSigned(int value) => value >= 0 ? $"+{value}" : value.ToString();

    public static string FormatDamage(DerivedWeaponBase weapon)
    {
        var dice = weapon.Damage.Dice;
        return $"{dice.Count}d{dice.Faces}{FormatSigned(weapon.Damage.Bonus)} {DamageTypeLabel(weapon.Damage.Type)}";
    }

    public static string FormatRange(DerivedWeaponBase weapon)
    {
        var baseText = $"{weapon.RangeFt} 尺";
        if (weapon.LongRangeFt is not null && weapon.LongRangeFt != weapon.RangeFt)
        {
            return $"{baseText}/{weapon.LongRangeFt} 尺";
        }
        return baseText;
    }

    public static string WeaponKindLabel(string kind, string? method)
    {
        var resolved = string.IsNullOrEmpty(method) ? kind : method;
        return resolved switch
        {
            "thrown" => "投掷",
            "ranged" => "远程",
            _ => "近战",
        };
    }

    public static string AimBlockerLabel(AimBlocker? blocker)
    {
        if (blocker is null) return "";
        return blocker.Kind switch
        {
            "wall" => "墙体阻挡",
            "terrain" => "地形阻挡",
            "object" => "物件阻挡",
            "boundary" => "边界阻挡",
            "path" => "路径受阻",
            _ => blocker.Kind,
        };
    }

    public static string SpellSchoolLabel(string school) => SchoolLabels.TryGetValue(school, out var label) ? label : school;

    public static string CastingTimeLabel(SpellOption option) =>
        CastingTimeLabels.TryGetValue(option.CastingTime, out var label) ? label : option.CastingTime;

    public static string ComponentsLabel(SpellOption option)
    {
        var parts = new List<string>();
        if (option.Components.Verbal) parts.Add("V");
        if (option.Components.Somatic) parts.Add("S");
        if (!string.IsNullOrEmpty(option.Components.MaterialText))
        {
            var cost = option.Components.MaterialCostGp is > 0 ? $"（{option.Components.MaterialCostGp} gp）" : "";
            parts.Add($"M：{option.Components.MaterialText}{cost}");
        }
        return parts.Count > 0 ? string.Join(" / ", parts) : "无";
    }

    public static string DurationLabel(SpellOption option)
    {
        var duration = option.Duration;
        if (duration.Kind == "timed" && duration.Amount is not null && duration.Unit is not null)
        {
            var unit = DurationUnitLabels.TryGetValue(duration.Unit, out var u) ? u : duration.Unit;
            return $"{duration.Amount} {unit}";
        }
        return DurationKindLabels.TryGetValue(duration.Kind, out var label) ? label : duration.Kind;
    }

    private static string AreaShapeDescription(SpellOptionArea area)
    {
        var shape = AreaShapeLabels.TryGetValue(area.Shape, out var s) ? s : area.Shape;
        var parameters = new List<string>();
        if (area.RadiusFt is not null) parameters.Add($"半径 {area.RadiusFt} 尺");
        if (area.SizeFt is not null) parameters.Add($"边长 {area.SizeFt} 尺");
        if (area.LengthFt is not null) parameters.Add($"长度 {area.LengthFt} 尺");
        if (area.WidthFt is not null) parameters.Add($"宽度 {area.WidthFt} 尺");
        if (area.HeightFt is not null) parameters.Add($"高度 {area.HeightFt} 尺");
        if (area.SpreadDeg is not null) parameters.Add($"张角 {area.SpreadDeg}°");
        return parameters.Count > 0 ? $"{shape}（{string.Join("，", parameters)}）" : shape;
    }

    public static string SpellTargetLabel(SpellOption option)
    {
        var range = option.Targeting.RangeFt is not null ? $" · 射程 {option.Targeting.RangeFt} 尺" : "";
        return option.Targeting.Kind switch
        {
            "self" => "自身",
            "unit" => $"1个目标{range}",
            "units" => $"≤{option.Targeting.MaxTargets ?? 1}个目标{range}",
            _ => option.Area is not null ? $"{AreaShapeDescription(option.Area)}{range}" : $"区域{range}",
        };
    }

    public static string SpellResolutionLabel(SpellOption option)
    {
        var resolution = option.Resolution;
        if (resolution is null) return "无需攻击检定或豁免";
        if (resolution.Kind == "attack") return "法术攻击检定";
        var ability = resolution.Ability is not null && AbilityLabels.TryGetValue(resolution.Ability, out var a)
            ? a
            : resolution.Ability ?? "";
        var onSuccess = resolution.OnSuccess == "half" ? "（成功减半）" : "（成功无效）";
        return $"{ability}豁免{onSuccess}";
    }

    public static string SpellConstraintLabel(SpellOption option) =>
        option.Resolution is not null ? SpellResolutionLabel(option) : "无";

    public static string SpellDurationLabel(SpellOption option)
    {
        var parts = new List<string> { DurationLabel(option) };
        if (option.Concentration) parts.Add("专注");
        if (option.Ritual) parts.Add("仪式");
        return string.Join(" · ", parts);
    }

    public static string DisabledReasonLabel(string? reason)
    {
        if (string.IsNullOrEmpty(reason)) return "不可用";
        return DisabledReasonLabels.TryGetValue(reason, out var label) ? label : reason;
    }

    public static string FormatAimNumber(double value)
    {
        var rounded = Math.Round(value * 100) / 100;
        if (rounded == 0) rounded = 0;
        return rounded.ToString("0.##", CultureInfo.InvariantCulture);
    }

    public static string FormatAimPoint(AimPoint point) =>
        $"({FormatAimNumber(point.X)}, {FormatAimNumber(point.Y)}, {FormatAimNumber(point.Z)})";

    public static string FormatPoint(CellPos point) => $"({point.X}, {point.Y}, {point.Z})";

    public static string FormatRuntimeDuration(RuntimeDuration duration)
    {
        return duration.Kind switch
        {
            "rounds" => duration.Remaining is null ? "直到解除" : $"{duration.Remaining} 轮",
            "turns" => duration.Remaining is null ? "直到解除" : $"{duration.Remaining} 回合",
            "untilDispelled" => "直到解除",
            _ => "永久",
        };
    }
}

public static class Objectives
{
    private static readonly Dictionary<string, string> Templates = new()
    {
        ["defeat_all"] = "击败所有敌人",
        ["survive"] = "在遭遇中存活",
        ["custom"] = "完成战役目标",
    };

    public static string Describe(Content.VictoryObjective? objective)
    {
        if (objective is null) return "—";
        if (!string.IsNullOrWhiteSpace(objective.Text)) return objective.Text.Trim();
        return Templates.TryGetValue(objective.Kind, out var text) ? text : "完成战役目标";
    }
}
