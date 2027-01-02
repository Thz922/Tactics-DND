using System.Collections.Generic;

namespace TacticsDnd.Logic;

public sealed class RuleAdjustment
{
    public string Id { get; init; } = "";
    public string Label { get; init; } = "";
    public string Description { get; init; } = "";
    public string Kind { get; init; } = "toggle";
    public string? DefaultValue { get; init; }
    public string[] Options { get; init; } = System.Array.Empty<string>();
    public bool Implemented { get; init; }
}

public sealed class RulebookDefinition
{
    public string Id { get; init; } = "";
    public string Label { get; init; } = "";
    public string Title { get; init; } = "";
    public string Subtitle { get; init; } = "";
    public string Status { get; init; } = "active";
    public string StatusNote { get; init; } = "";
    public string Overview { get; init; } = "";
    public List<RuleAdjustment> Adjustments { get; init; } = new();
}

public static class Rulebooks
{
    public static readonly IReadOnlyList<RulebookDefinition> All = new[]
    {
        new RulebookDefinition
        {
            Id = "2024",
            Label = "5E-2024",
            Title = "D&D 5E 2024",
            Subtitle = "当前默认规则集 · SRD 5.2.1 子集",
            Status = "active",
            StatusNote = "当前战斗结算使用 2024 规则；已实装规则调整会即时影响战斗展示，其余项目仍为预留接口。",
            Overview = "以 2024 规则子集进行结算：对角移动 5 尺、自然 1 必定大失败（无论加值：攻击不命中、豁免失败）、自然 20 攻击暴击，每回合至多消耗一个法术位。",
            Adjustments = new List<RuleAdjustment>
            {
                new()
                {
                    Id = "full_map_vision", Label = "显示全图视野",
                    Description = "开启时忽略战争迷雾与视野限制，直接显示整张地图、实时单位与完整事件，便于在敌人 AI 接入前手动操作敌人。关闭后启用视线遮挡、探索记忆、最后目击与隐藏信息遮蔽。不影响敌人属性隐藏与先攻揭示。",
                    Kind = "toggle", Implemented = true,
                },
                new()
                {
                    Id = "show_all_initiative", Label = "全部显示先攻状态",
                    Description = "开启时左侧先攻栏列出全部单位、顺序与当前行动者；敌人 HP 仍显示为 ?。关闭时仅列出队伍成员与曾在实时视野内行动过的敌人。",
                    Kind = "toggle", Implemented = true,
                },
                new()
                {
                    Id = "initiative_tie", Label = "先攻平局处理（预留）",
                    Description = "预留给平局时的排序偏好；目前不会改变引擎先攻顺序。",
                    Kind = "select", DefaultValue = "dex",
                    Options = new[] { "dex", "seat", "roll" },
                },
            },
        },
        new RulebookDefinition
        {
            Id = "2014",
            Label = "5E-2014",
            Title = "D&D 5E 2014",
            Subtitle = "预留规则集 · 尚未实现",
            Status = "reserved",
            StatusNote = "2014 规则集尚未实现；本页仅展示预留卡片与本地选择状态，不会进入战斗结算。",
            Overview = "预留的 2014 规则集入口：尚未接入内容数据与战斗结算，当前仅展示预留卡片。",
            Adjustments = new List<RuleAdjustment>
            {
                new() { Id = "bonus_action_spell", Label = "附赠动作施法限制（预留）", Description = "预留给 2014 施法规则差异；当前不会影响施法判定。", Kind = "toggle" },
                new() { Id = "surprise_round", Label = "突袭轮（预留）", Description = "预留给突袭轮规则开关；当前没有突袭遭遇流程。", Kind = "toggle" },
                new() { Id = "grid_diagonal", Label = "对角移动成本（预留）", Description = "预留给 2014 常见对角移动计算方式；当前不生效。", Kind = "select", DefaultValue = "standard", Options = new[] { "standard", "alternating", "one_and_half" } },
            },
        },
    };
}
