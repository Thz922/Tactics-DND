namespace TacticsDnd.UI;

/// <summary>屏幕级过场时长（毫秒），数值与 src/app/transitionTiming.ts 一致。</summary>
public readonly record struct TransitionTimings(
    int CardFade,
    int CurtainOpen,
    int ResultSettle,
    int CurtainClose,
    int ResultCovered,
    int CurtainFadeOut,
    int ResultContentFade)
{
    public static TransitionTimings For(bool reducedMotion)
    {
        return reducedMotion
            ? new TransitionTimings(60, 160, 120, 160, 40, 80, 120)
            : new TransitionTimings(180, 560, 420, 520, 100, 260, 460);
    }
}
