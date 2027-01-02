using System.Text.Json.Nodes;
using TacticsDND.Ai;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

/// <summary>Default tactical profile. Values are tuning data; the solver and term meanings live elsewhere.</summary>
public static class DndAiBrain
{
    public static AiBrainDef Default(JsonObject actor)
    {
        var melee = true;
        var rangeFt = 5;
        var action = Derive.WeaponAction(actor);
        var attack = action is null ? null : J.GetObj(action, "attack");
        if (attack is not null)
        {
            var method = J.StrOrNull(attack, "method") ?? J.Str(attack, "kind");
            rangeFt = attack.ContainsKey("rangeFt") && attack["rangeFt"] is not null ? (int)Math.Round(J.Num(attack, "rangeFt")) : 5;
            melee = method == "melee";
        }
        var maxBand = melee ? 5 : Math.Max(5, rangeFt);
        var minBand = melee ? 5 : Math.Min(maxBand, Math.Max(5, rangeFt / 2));
        var engage = new AiScoreTemplate
        {
            Id = "engage",
            Fields = new[]
            {
                new AiFieldDef
                {
                    Id = "engage",
                    Kind = AiFieldKind.RelationBand,
                    Targets = AiTargetGroup.Hostiles,
                    Weight = DndAiWeights.Engage,
                    MinFt = minBand,
                    MaxFt = maxBand,
                    FullScaleFt = DndAiWeights.FullScaleEngageFt,
                    Aggregate = AiFieldAggregate.Max,
                },
                new AiFieldDef
                {
                    Id = "spacing",
                    Kind = AiFieldKind.RelationBand,
                    Targets = AiTargetGroup.Allies,
                    Weight = DndAiWeights.Spacing,
                    MinFt = 10,
                    MaxFt = 100000,
                    FullScaleFt = DndAiWeights.FullScaleSpacingFt,
                    Aggregate = AiFieldAggregate.Min,
                },
                new AiFieldDef
                {
                    Id = "elevation",
                    Kind = AiFieldKind.Scoring,
                    Feature = "elevation",
                    Weight = DndAiWeights.Elevation,
                },
                new AiFieldDef
                {
                    Id = "hazard",
                    Kind = AiFieldKind.Scoring,
                    Feature = "hazard",
                    Weight = DndAiWeights.Hazard,
                },
            },
            ActionWeights = new Dictionary<string, int>(StringComparer.Ordinal)
            {
                ["damage_hostile"] = DndAiWeights.DamageHostile,
                ["damage_ally"] = DndAiWeights.DamageAlly,
                ["kill"] = DndAiWeights.Kill,
            },
        };
        var hold = new AiScoreTemplate { Id = "hold" };
        // Example hold gate for profiles that want to stay when no hostile is within a radius:
        // new AiStrategyDef { Id = "hold_far", Priority = 10, Template = "hold",
        //   When = new[] { AiCondition.NoHostileWithin(30) }, AllowMove = false, AllowAction = false }
        return new AiBrainDef
        {
            Templates = new Dictionary<string, AiScoreTemplate>(StringComparer.Ordinal)
            {
                [engage.Id] = engage,
                [hold.Id] = hold,
            },
            Strategies = new[]
            {
                new AiStrategyDef { Id = "engage", Priority = 0, Template = engage.Id, When = new[] { AiCondition.Always() } },
            },
            HazardAreaTags = DndAiWeights.HazardAreaTags,
            ForbiddenAreaTags = DndAiWeights.ForbiddenAreaTags,
        };
    }
}
