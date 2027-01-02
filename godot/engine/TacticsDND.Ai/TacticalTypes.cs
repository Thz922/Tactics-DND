namespace TacticsDND.Ai;

public readonly record struct AiCell(int X, int Y, int Z) : IComparable<AiCell>
{
    public int CompareTo(AiCell other)
    {
        var z = Z.CompareTo(other.Z);
        if (z != 0) return z;
        var y = Y.CompareTo(other.Y);
        return y != 0 ? y : X.CompareTo(other.X);
    }

    public override string ToString() => $"{X},{Y},{Z}";
}

public sealed record AiEdge(int To, int CostFt);

/// <summary>Full-map movement graph. Occupied nodes are valid field targets but cannot be entered.</summary>
public sealed class AiMovementGraph
{
    public IReadOnlyList<AiCell> Cells { get; }
    public IReadOnlyList<bool> Occupied { get; }
    private readonly IReadOnlyList<AiEdge>[] _forward;
    private readonly IReadOnlyList<AiEdge>[] _reverse;
    private readonly Dictionary<AiCell, int> _index;

    public AiMovementGraph(
        IReadOnlyList<AiCell> cells,
        IReadOnlyList<bool> occupied,
        IReadOnlyList<AiEdge>[] forward,
        IReadOnlyList<AiEdge>[] reverse)
    {
        Cells = cells;
        Occupied = occupied;
        _forward = forward;
        _reverse = reverse;
        _index = new Dictionary<AiCell, int>(cells.Count);
        for (var i = 0; i < cells.Count; i++) _index[cells[i]] = i;
    }

    public int Count => Cells.Count;
    public int IndexOf(AiCell cell) => _index.TryGetValue(cell, out var index) ? index : -1;
    public IReadOnlyList<AiEdge> Forward(int index) => _forward[index];
    public IReadOnlyList<AiEdge> Reverse(int index) => _reverse[index];
}

public sealed class AiDistanceField
{
    public const int Unreachable = int.MaxValue / 4;
    private readonly int[] _cost;
    public AiDistanceField(int[] cost) { _cost = cost; }
    public int this[int index] => _cost[index];
    public int CostAt(AiCell cell, AiMovementGraph graph)
    {
        var index = graph.IndexOf(cell);
        return index < 0 ? Unreachable : _cost[index];
    }

    // Dijkstra over integer costs with a deterministic ordinal tie-break.
    public static AiDistanceField Run(AiMovementGraph graph, IEnumerable<int> sources, bool reverse, int[]? blocked = null, int limit = int.MaxValue)
    {
        var cost = new int[graph.Count];
        Array.Fill(cost, AiDistanceField.Unreachable);
        var done = new bool[graph.Count];
        var queue = new PriorityQueue<int, (int Cost, int Index)>();
        foreach (var source in sources)
        {
            if (source < 0 || source >= graph.Count || cost[source] == 0) continue;
            cost[source] = 0;
            queue.Enqueue(source, (0, source));
        }
        while (queue.TryDequeue(out var index, out var priority))
        {
            if (done[index] || priority.Cost != cost[index]) continue;
            done[index] = true;
            if (priority.Cost > limit) continue;
            foreach (var edge in reverse ? graph.Reverse(index) : graph.Forward(index))
            {
                if (blocked is not null && blocked[edge.To] != 0) continue;
                var next = priority.Cost + edge.CostFt;
                if (next > limit || next >= cost[edge.To]) continue;
                cost[edge.To] = next;
                queue.Enqueue(edge.To, (next, edge.To));
            }
        }
        return new AiDistanceField(cost);
    }
}

public enum AiTargetGroup { Hostiles, Allies, Anchors }

public enum AiFieldKind { Anchor, RelationBand, Scoring }

public enum AiFieldAggregate { Max, Sum, Min }

/// <summary>
/// One field: an anchor field, a relation-band field, or a scoring field. Distance fields are
/// normalized to [-1000, 1000] before weighting; weight is milli-utility at full swing.
/// </summary>
public sealed class AiFieldDef
{
    public string Id { get; init; } = "";
    public AiFieldKind Kind { get; init; }
    public AiTargetGroup Targets { get; init; }
    public string Feature { get; init; } = "";
    public int Weight { get; init; }
    public int MinFt { get; init; }
    public int MaxFt { get; init; }
    /// <summary>Penalty in feet at which a distance term reaches -1000.</summary>
    public int FullScaleFt { get; init; } = 30;
    public AiFieldAggregate Aggregate { get; init; } = AiFieldAggregate.Max;
}

/// <summary>A reusable set of adopted position terms and action-feature weights.</summary>
public sealed class AiScoreTemplate
{
    public string Id { get; init; } = "";
    public IReadOnlyList<AiFieldDef> Fields { get; init; } = Array.Empty<AiFieldDef>();
    public IReadOnlyDictionary<string, int> ActionWeights { get; init; } = new Dictionary<string, int>();
}

public enum AiConditionKind { Always, HostileWithin, NoHostileWithin, HpAtMost, HpAtLeast }

/// <summary>Named predicate with a numeric threshold. Conditions in a strategy are combined with AND.</summary>
public sealed class AiCondition
{
    public AiConditionKind Kind { get; init; }
    public int Value { get; init; }
    public static AiCondition Always() => new() { Kind = AiConditionKind.Always };
    public static AiCondition HostileWithin(int feet) => new() { Kind = AiConditionKind.HostileWithin, Value = feet };
    public static AiCondition NoHostileWithin(int feet) => new() { Kind = AiConditionKind.NoHostileWithin, Value = feet };
    public static AiCondition HpAtMost(int permille) => new() { Kind = AiConditionKind.HpAtMost, Value = permille };
    public static AiCondition HpAtLeast(int permille) => new() { Kind = AiConditionKind.HpAtLeast, Value = permille };
}

public sealed class AiStrategyDef
{
    public string Id { get; init; } = "";
    public int Priority { get; init; }
    public string Template { get; init; } = "";
    public IReadOnlyList<AiCondition> When { get; init; } = Array.Empty<AiCondition>();
    /// <summary>Weight overrides by field id; the field must exist in the template.</summary>
    public IReadOnlyDictionary<string, int> FieldWeights { get; init; } = new Dictionary<string, int>();
    public IReadOnlyDictionary<string, int> ActionWeights { get; init; } = new Dictionary<string, int>();
    public bool AllowMove { get; init; } = true;
    public bool AllowAction { get; init; } = true;
}

/// <summary>Score templates plus the priority-ordered strategies that choose between them.</summary>
public sealed class AiBrainDef
{
    public IReadOnlyDictionary<string, AiScoreTemplate> Templates { get; init; } = new Dictionary<string, AiScoreTemplate>();
    public IReadOnlyList<AiStrategyDef> Strategies { get; init; } = Array.Empty<AiStrategyDef>();
    /// <summary>Active area tags that a soft hazard position term treats as harmful.</summary>
    public IReadOnlyList<string> HazardAreaTags { get; init; } = Array.Empty<string>();
    /// <summary>Active area tags that may be crossed but not used as a landing cell (tier 1). Empty disables the hard tier.</summary>
    public IReadOnlyList<string> ForbiddenAreaTags { get; init; } = Array.Empty<string>();
    /// <summary>Only strictly better positions are worth a move; ties stay.</summary>
    public int MoveGainThreshold { get; init; } = 1;
}

/// <summary>A selected strategy with template weights and overrides applied.</summary>
public sealed class AiResolvedStrategy
{
    public string Id { get; init; } = "";
    public IReadOnlyList<AiFieldDef> Fields { get; init; } = Array.Empty<AiFieldDef>();
    public IReadOnlyDictionary<string, int> ActionWeights { get; init; } = new Dictionary<string, int>();
    public bool AllowMove { get; init; }
    public bool AllowAction { get; init; }
}

public sealed class AiAction
{
    public string Key { get; init; } = "";
    public string Kind { get; init; } = "";
    public string? TargetUnitId { get; init; }
    public object? Payload { get; init; }
}

/// <summary>Expected feature values times 1000. No dice are rolled.</summary>
public sealed class AiActionForecast
{
    public IReadOnlyDictionary<string, int> Features { get; init; } = new Dictionary<string, int>();
    public int RemainingMovementFt { get; init; }
    public AiCell PositionAfter { get; init; }
}

public interface IPositionFeatures
{
    /// <summary>Normalized feature value in [-1000, 1000].</summary>
    int Feature(string name, AiCell cell);
    /// <summary>0 = legal landing; higher tiers are tried only when no lower tier is available.</summary>
    int Tier(AiCell cell);
}

public sealed class AiObservation
{
    public string ActorId { get; init; } = "";
    public AiCell Position { get; init; }
    public int MovementFt { get; init; }
    public AiMovementGraph Graph { get; init; } = null!;
    public IReadOnlyList<AiCell> Hostiles { get; init; } = Array.Empty<AiCell>();
    public IReadOnlyList<AiCell> Allies { get; init; } = Array.Empty<AiCell>();
    public IReadOnlyList<AiCell> Anchors { get; init; } = Array.Empty<AiCell>();
    public IPositionFeatures Features { get; set; } = null!;
    /// <summary>Actor current HP as a 0..1000 fraction of maximum HP.</summary>
    public int ActorHpPermille { get; init; } = 1000;
    /// <summary>Cost from the current cell under the observed world; only cells in this window are destinations.</summary>
    public AiDistanceField Reach { get; init; } = null!;
}

public interface ITacticalOracle
{
    AiObservation Observe();
    IReadOnlyList<AiAction> ActionsAt(AiCell at);
    AiActionForecast Forecast(AiAction action, AiCell at);
}

/// <summary>One weighted action feature: raw normalized feature value and its utility contribution (both milli-units).</summary>
public sealed record AiAttackFactorTrace(string Id, int FeatureValue, int Contribution);

/// <summary>The best attack action considered at one candidate cell, with its decision factors.</summary>
public sealed class AiCellAttackTrace
{
    public string ActionKey { get; init; } = "";
    public string TargetUnitId { get; init; } = "";
    public long ActionGain { get; init; }
    public IReadOnlyList<AiAttackFactorTrace> Factors { get; init; } = Array.Empty<AiAttackFactorTrace>();
}

/// <summary>A candidate cell scored during planning; BestAttack is set when a positive-gain attack was compared there.</summary>
public sealed record AiCellFieldScore(int X, int Y, int Z, long Score)
{
    public AiCellAttackTrace? BestAttack { get; init; }
}

/// <summary>Decision plus per-cell position field totals q_field(c) for participating candidate cells.</summary>
public sealed class AiPlanTrace
{
    public string ActorId { get; init; } = "";
    public string StrategyId { get; init; } = "";
    public IReadOnlyList<AiCellFieldScore> Cells { get; init; } = Array.Empty<AiCellFieldScore>();
    public AiDecision Decision { get; init; } = null!;
}

public enum AiDecisionKind { EndTurn, Move, Action }

public sealed class AiDecision
{
    public AiDecisionKind Kind { get; init; }
    public AiCell Destination { get; init; }
    public AiAction? Action { get; init; }
    public long Score { get; init; }
    public long Baseline { get; init; }
    public int Tier { get; init; }
    public int PathCostFt { get; init; }
    public string StrategyId { get; init; } = "";
    public string Reason { get; init; } = "";
}
