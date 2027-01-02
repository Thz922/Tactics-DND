namespace TacticsDND.Ai;

/// <summary>Selects the highest-priority strategy whose conditions hold and applies its template overrides.</summary>
public static class AiStrategyResolver
{
    public static AiResolvedStrategy? Resolve(AiObservation view, AiBrainDef brain)
    {
        var ordered = brain.Strategies
            .OrderByDescending(strategy => strategy.Priority)
            .ThenBy(strategy => strategy.Id, StringComparer.Ordinal);
        var nearest = int.MaxValue;
        var nearestComputed = false;
        foreach (var strategy in ordered)
        {
            if (!Matches(strategy, view, ref nearest, ref nearestComputed)) continue;
            if (!brain.Templates.TryGetValue(strategy.Template, out var template))
                throw new InvalidOperationException($"AI strategy {strategy.Id} references unknown template {strategy.Template}");
            var fields = template.Fields.Select(field =>
                strategy.FieldWeights.TryGetValue(field.Id, out var weight)
                    ? CloneWithWeight(field, weight)
                    : field).ToArray();
            var actions = new Dictionary<string, int>(template.ActionWeights, StringComparer.Ordinal);
            foreach (var pair in strategy.ActionWeights) actions[pair.Key] = pair.Value;
            return new AiResolvedStrategy
            {
                Id = strategy.Id,
                Fields = fields,
                ActionWeights = actions,
                AllowMove = strategy.AllowMove,
                AllowAction = strategy.AllowAction,
            };
        }
        return null;
    }

    private static AiFieldDef CloneWithWeight(AiFieldDef field, int weight) => new()
    {
        Id = field.Id,
        Kind = field.Kind,
        Targets = field.Targets,
        Feature = field.Feature,
        Weight = weight,
        MinFt = field.MinFt,
        MaxFt = field.MaxFt,
        FullScaleFt = field.FullScaleFt,
        Aggregate = field.Aggregate,
    };

    private static bool Matches(AiStrategyDef strategy, AiObservation view, ref int nearest, ref bool computed)
    {
        foreach (var condition in strategy.When)
        {
            switch (condition.Kind)
            {
                case AiConditionKind.Always:
                    continue;
                case AiConditionKind.HostileWithin:
                    if (!computed) { nearest = NearestHostileFt(view); computed = true; }
                    if (nearest == int.MaxValue || nearest > condition.Value) return false;
                    continue;
                case AiConditionKind.NoHostileWithin:
                    if (!computed) { nearest = NearestHostileFt(view); computed = true; }
                    if (nearest != int.MaxValue && nearest <= condition.Value) return false;
                    continue;
                case AiConditionKind.HpAtMost:
                    if (view.ActorHpPermille > condition.Value) return false;
                    continue;
                case AiConditionKind.HpAtLeast:
                    if (view.ActorHpPermille < condition.Value) return false;
                    continue;
            }
        }
        return true;
    }

    /// <summary>Graph distance to the closest visible hostile; int.MaxValue when none is reachable.</summary>
    public static int NearestHostileFt(AiObservation view)
    {
        if (view.Hostiles.Count == 0) return int.MaxValue;
        var start = view.Graph.IndexOf(view.Position);
        if (start < 0) return int.MaxValue;
        var field = AiDistanceField.Run(view.Graph, new[] { start }, reverse: false);
        var best = int.MaxValue;
        foreach (var hostile in view.Hostiles)
        {
            var cost = field.CostAt(hostile, view.Graph);
            if (cost < best) best = cost;
        }
        return best;
    }
}
