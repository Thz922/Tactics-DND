namespace TacticsDND.Ai;

/// <summary>
/// Sums the three fields for one decision: anchor fields (distance to a goal),
/// relation-band fields (distance to a reference inside a preferred interval),
/// and scoring fields (normalized ruleset features). Distances live on the whole map.
/// </summary>
public sealed class AiFieldScorer
{
    private readonly AiObservation _view;
    private readonly IReadOnlyList<AiFieldDef> _fields;
    private readonly IPositionFeatures _features;
    private readonly Dictionary<AiCell, AiDistanceField> _toReference = new();
    private readonly Dictionary<AiCell, long> _cache = new();

    public AiFieldScorer(AiObservation view, IReadOnlyList<AiFieldDef> fields)
    {
        _view = view;
        _fields = fields;
        _features = view.Features;
    }

    public long Score(AiCell cell)
    {
        if (_cache.TryGetValue(cell, out var cached)) return cached;
        if (_view.Graph.IndexOf(cell) < 0)
        {
            _cache[cell] = long.MinValue / 4;
            return _cache[cell];
        }
        long total = 0;
        foreach (var field in _fields) total += FieldScore(field, cell);
        _cache[cell] = total;
        return total;
    }

    private IReadOnlyList<AiCell> Targets(AiTargetGroup group) => group switch
    {
        AiTargetGroup.Hostiles => _view.Hostiles,
        AiTargetGroup.Allies => _view.Allies,
        _ => _view.Anchors,
    };

    /// <summary>Distance from every cell to one reference, following directed edges (portals are one-way).</summary>
    private AiDistanceField DistanceTo(AiCell reference)
    {
        if (_toReference.TryGetValue(reference, out var field)) return field;
        var index = _view.Graph.IndexOf(reference);
        field = index < 0
            ? AiDistanceField.Run(_view.Graph, Array.Empty<int>(), reverse: true)
            : AiDistanceField.Run(_view.Graph, new[] { index }, reverse: true);
        _toReference[reference] = field;
        return field;
    }

    private long FieldScore(AiFieldDef field, AiCell cell)
    {
        if (field.Kind == AiFieldKind.Scoring)
        {
            var feature = AiScore.ClampTerm(_features.Feature(field.Feature, cell));
            return AiScore.Apply(feature, field.Weight);
        }
        var refs = Targets(field.Targets);
        if (refs.Count == 0) return 0;
        var cellIndex = _view.Graph.IndexOf(cell);
        long sum = 0;
        long? best = null;
        var usable = 0;
        foreach (var reference in refs)
        {
            var distance = DistanceTo(reference)[cellIndex];
            if (distance >= AiDistanceField.Unreachable) continue;
            var penalty = field.Kind == AiFieldKind.Anchor
                ? distance
                : distance < field.MinFt ? field.MinFt - distance : distance > field.MaxFt ? distance - field.MaxFt : 0;
            var normalized = AiScore.Penalty(penalty, field.FullScaleFt);
            usable++;
            sum += normalized;
            if (best is null || (field.Aggregate == AiFieldAggregate.Min ? normalized < best : normalized > best)) best = normalized;
        }
        if (usable == 0) return 0;
        var aggregated = field.Aggregate switch
        {
            AiFieldAggregate.Sum => AiScore.ClampTerm(sum),
            AiFieldAggregate.Min => best ?? 0,
            _ => best ?? 0,
        };
        return AiScore.Apply((int)aggregated, field.Weight);
    }
}
