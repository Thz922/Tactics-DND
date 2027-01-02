using System.Collections.Generic;

namespace TacticsDnd.Models;

/// <summary>一格最佳攻击动作的单项决策因子（特征值与效用贡献均为毫单位）。</summary>
public sealed class AiAttackFactorModel
{
    public string Id { get; init; } = "";
    public int FeatureValue { get; init; }
    public int Contribution { get; init; }
}

/// <summary>AI 参与计算候选格的位置场数据（毫效用整数，q_field）及其最佳攻击动作因子。</summary>
public sealed class AiWeightCell
{
    public int X { get; init; }
    public int Y { get; init; }
    public int Z { get; init; }
    public long Score { get; init; }
    public List<AiAttackFactorModel> Factors { get; init; } = new();
}

/// <summary>当前 AI 单位参与计算候选格的叠加数据、每格最佳攻击因子与最终决策点。</summary>
public sealed class AiWeightOverlay
{
    public string ActorId { get; init; } = "";
    public string StrategyId { get; init; } = "";
    public List<AiWeightCell> Cells { get; init; } = new();
    public int? DecisionX { get; init; }
    public int? DecisionY { get; init; }
    public int? DecisionZ { get; init; }
    public string DecisionKind { get; init; } = "";
}
