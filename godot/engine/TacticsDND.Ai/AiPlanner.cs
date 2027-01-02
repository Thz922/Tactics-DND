namespace TacticsDND.Ai;

/// <summary>
/// Chooses one command. Candidates are compared by landing tier, then utility, then path cost,
/// cell order and action key. A move and the action it enables are scored together, but only the
/// winning command is emitted; the caller re-plans after the authoritative result.
/// </summary>
public static class AiPlanner
{
    private sealed class Candidate
    {
        public AiDecision Decision { get; init; } = null!;
    }

    public static AiDecision Decide(AiObservation view, AiBrainDef brain, ITacticalOracle oracle)
    {
        return DecideCore(view, brain, oracle, null, out _);
    }

    /// <summary>
    /// 与 Decide 同一决策路径，同时返回参与评分比较的候选格及 q_field(c)，
    /// 并为含正增益攻击动作的候选格记录最佳攻击动作的权重化因子。
    /// </summary>
    public static AiPlanTrace DecideWithTrace(AiObservation view, AiBrainDef brain, ITacticalOracle oracle)
    {
        var cells = new List<AiCellFieldScore>();
        var decision = DecideCore(view, brain, oracle, cells, out var strategyId);
        return new AiPlanTrace
        {
            ActorId = view.ActorId,
            StrategyId = strategyId,
            Cells = cells,
            Decision = decision,
        };
    }

    private static AiDecision DecideCore(
        AiObservation view,
        AiBrainDef brain,
        ITacticalOracle oracle,
        List<AiCellFieldScore>? traceCells,
        out string strategyId)
    {
        var resolved = AiStrategyResolver.Resolve(view, brain);
        strategyId = resolved?.Id ?? "";
        if (resolved is null)
        {
            return new AiDecision
            {
                Kind = AiDecisionKind.EndTurn,
                Destination = view.Position,
                Tier = view.Features.Tier(view.Position),
                PathCostFt = 0,
                Reason = "no strategy matched",
            };
        }
        var scorer = new AiFieldScorer(view, resolved.Fields);
        var baseline = scorer.Score(view.Position);
        var currentTier = view.Features.Tier(view.Position);
        var best = new Candidate
        {
            Decision = new AiDecision
            {
                Kind = AiDecisionKind.EndTurn,
                Destination = view.Position,
                Score = baseline,
                Baseline = baseline,
                Tier = currentTier,
                PathCostFt = 0,
                StrategyId = resolved.Id,
                Reason = "no positive move or action",
            },
        };
        if (!resolved.AllowMove && !resolved.AllowAction) return best.Decision;
        var blocked = new int[view.Graph.Count];
        for (var i = 0; i < blocked.Length; i++) blocked[i] = view.Graph.Occupied[i] ? 1 : 0;
        var reach = AiDistanceField.Run(view.Graph, new[] { RequireIndex(view.Graph, view.Position) }, reverse: false, blocked, view.MovementFt);
        var cells = view.Graph.Cells.OrderBy(cell => cell).ToArray();

        void Consider(AiDecision decision, string actionKey)
        {
            var current = best.Decision;
            if (decision.Tier != current.Tier)
            {
                if (decision.Tier < current.Tier) best = new Candidate { Decision = decision };
                return;
            }
            if (decision.Score != current.Score)
            {
                if (decision.Score > current.Score) best = new Candidate { Decision = decision };
                return;
            }
            if (decision.PathCostFt != current.PathCostFt)
            {
                if (decision.PathCostFt < current.PathCostFt) best = new Candidate { Decision = decision };
                return;
            }
            var cellOrder = decision.Destination.CompareTo(current.Destination);
            if (cellOrder < 0)
            {
                best = new Candidate { Decision = decision };
                return;
            }
            if (cellOrder > 0) return;
            if (string.CompareOrdinal(actionKey, ActionKey(current)) < 0) best = new Candidate { Decision = decision };
        }

        foreach (var cell in cells)
        {
            if (!resolved.AllowMove && cell != view.Position) continue;
            var index = view.Graph.IndexOf(cell);
            var cost = reach[index];
            if (cost >= AiDistanceField.Unreachable || cost > view.MovementFt) continue;
            var held = scorer.Score(cell);
            var cellTier = view.Features.Tier(cell);
            if (resolved.AllowMove && cell != view.Position && (cellTier < currentTier || (cellTier == currentTier && held > baseline + brain.MoveGainThreshold)))
            {
                var decision = new AiDecision
                {
                    Kind = AiDecisionKind.Move,
                    Destination = cell,
                    Score = held,
                    Baseline = baseline,
                    Tier = cellTier,
                    PathCostFt = cost,
                    StrategyId = resolved.Id,
                    Reason = "better position",
                };
                Consider(decision, "");
            }

            var traceThisCell = traceCells is not null && cellTier == 0;
            AiAction? bestAttackAction = null;
            AiActionForecast? bestAttackForecast = null;
            long bestAttackGain = 0;
            long bestAttackTotal = long.MinValue;
            var bestAttackTier = 0;
            if (resolved.AllowAction)
            {
                var actions = oracle.ActionsAt(cell).OrderBy(action => action.Key, StringComparer.Ordinal).ToList();
                foreach (var action in actions)
                {
                    var forecast = oracle.Forecast(action, cell);
                    var gain = ActionScore(forecast, resolved.ActionWeights);
                    if (gain <= 0) continue;
                    var postBest = BestPosition(scorer, view, forecast.PositionAfter, forecast.RemainingMovementFt, blocked);
                    var total = gain + postBest.Score;
                    var immediateTier = cell == view.Position ? postBest.Tier : cellTier;
                    if (traceThisCell &&
                        (bestAttackAction is null || immediateTier < bestAttackTier ||
                         (immediateTier == bestAttackTier &&
                          (total > bestAttackTotal ||
                           (total == bestAttackTotal && string.CompareOrdinal(action.Key, bestAttackAction.Key) < 0)))))
                    {
                        bestAttackAction = action;
                        bestAttackForecast = forecast;
                        bestAttackGain = gain;
                        bestAttackTotal = total;
                        bestAttackTier = immediateTier;
                    }
                    var decision = cell == view.Position
                        ? new AiDecision
                        {
                            Kind = AiDecisionKind.Action,
                            Destination = cell,
                            Action = action,
                            Score = total,
                            Baseline = baseline,
                            Tier = immediateTier,
                            PathCostFt = 0,
                            StrategyId = resolved.Id,
                            Reason = "positive action" + (postBest.Score > held ? " followed by a better position" : ""),
                        }
                        : new AiDecision
                        {
                            Kind = AiDecisionKind.Move,
                            Destination = cell,
                            Score = total,
                            Baseline = baseline,
                            Tier = immediateTier,
                            PathCostFt = cost,
                            StrategyId = resolved.Id,
                            Reason = "move to an action position",
                        };
                    Consider(decision, action.Key);
                }
            }
            if (traceThisCell)
            {
                AiCellAttackTrace? bestAttack = null;
                if (bestAttackAction is not null && bestAttackForecast is not null)
                {
                    var factors = new List<AiAttackFactorTrace>();
                    foreach (var feature in bestAttackForecast.Features.OrderBy(pair => pair.Key, StringComparer.Ordinal))
                    {
                        if (!resolved.ActionWeights.TryGetValue(feature.Key, out var weight)) continue;
                        factors.Add(new AiAttackFactorTrace(feature.Key, feature.Value, AiScore.Contribution(feature.Value, weight)));
                    }
                    bestAttack = new AiCellAttackTrace
                    {
                        ActionKey = bestAttackAction.Key,
                        TargetUnitId = bestAttackAction.TargetUnitId ?? "",
                        ActionGain = bestAttackGain,
                        Factors = factors,
                    };
                }
                traceCells!.Add(new AiCellFieldScore(cell.X, cell.Y, cell.Z, held) { BestAttack = bestAttack });
            }
        }
        return best.Decision;
    }

    private static string ActionKey(AiDecision decision) => decision.Action?.Key ?? "";

    private static long ActionScore(AiActionForecast forecast, IReadOnlyDictionary<string, int> weights)
    {
        long total = 0;
        foreach (var feature in forecast.Features.OrderBy(pair => pair.Key, StringComparer.Ordinal))
        {
            if (!weights.TryGetValue(feature.Key, out var weight)) continue;
            // Features and weights are both milli-units; the result is milli-utility.
            total += AiScore.Contribution(feature.Value, weight);
        }
        return total;
    }

    private static (int Tier, long Score) BestPosition(AiFieldScorer scorer, AiObservation view, AiCell start, int budgetFt, int[] blocked)
    {
        var graph = view.Graph;
        var index = graph.IndexOf(start);
        if (index < 0) return (view.Features.Tier(start), scorer.Score(start));
        var reach = AiDistanceField.Run(graph, new[] { index }, reverse: false, blocked, Math.Max(0, budgetFt));
        var bestTier = view.Features.Tier(start);
        long bestScore = scorer.Score(start);
        AiCell? bestCell = start;
        foreach (var cell in graph.Cells.OrderBy(cell => cell))
        {
            var cellIndex = graph.IndexOf(cell);
            if (blocked[cellIndex] != 0 && cell != start) continue;
            if (reach[cellIndex] > Math.Max(0, budgetFt)) continue;
            var tier = view.Features.Tier(cell);
            var score = scorer.Score(cell);
            if (tier < bestTier
                || (tier == bestTier && (score > bestScore || (score == bestScore && bestCell is not null && cell.CompareTo(bestCell.Value) < 0))))
            {
                bestTier = tier;
                bestScore = score;
                bestCell = cell;
            }
        }
        return (bestTier, bestScore);
    }

    private static int RequireIndex(AiMovementGraph graph, AiCell cell)
    {
        var index = graph.IndexOf(cell);
        if (index < 0) throw new InvalidOperationException($"AI actor cell {cell} is not on the movement graph");
        return index;
    }
}
