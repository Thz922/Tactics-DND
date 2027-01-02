namespace TacticsDND.Ai;

/// <summary>Fixed-point utility. 1000 units = one utility point; no floating point enters a decision.</summary>
public static class AiScore
{
    public const int Unit = 1000;
    public const int MinTerm = -1000;
    public const int MaxTerm = 1000;

    public static int ClampTerm(long value) => (int)Math.Clamp(value, MinTerm, MaxTerm);

    /// <summary>Normalized [-1000, 1000] term times a weight in milli-utility at full scale.</summary>
    public static int Apply(int normalized, int weight) => (int)((long)normalized * weight / Unit);

    public static int Contribution(int featureValue, int weight) => (int)((long)featureValue * weight / Unit);

    /// <summary>Negative distance penalty normalized so that a penalty of fullScaleFt reaches -1000.</summary>
    public static int Penalty(int penaltyFt, int fullScaleFt)
    {
        if (penaltyFt <= 0) return 0;
        if (fullScaleFt <= 0) return MinTerm;
        return ClampTerm(-((long)penaltyFt * Unit / fullScaleFt));
    }

    public static int Scale(int value, int fullScale)
    {
        if (fullScale <= 0) return 0;
        return ClampTerm((long)value * Unit / fullScale);
    }
}
