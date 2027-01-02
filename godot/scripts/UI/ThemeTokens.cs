using Godot;

namespace TacticsDnd.UI;

/// <summary>迁移自 src/styles/tokens.css 的中世纪欧式像素色板与间距。</summary>
public static class ThemeTokens
{
    public static readonly Color Ink = Color.FromHtml("#241a12");
    public static readonly Color InkDeep = Color.FromHtml("#120d09");
    public static readonly Color WoodDark = Color.FromHtml("#1b140f");
    public static readonly Color Wood = Color.FromHtml("#2d2118");
    public static readonly Color WoodLight = Color.FromHtml("#3e2e21");
    public static readonly Color Parchment = Color.FromHtml("#e8d5a8");
    public static readonly Color ParchmentDim = Color.FromHtml("#c9b37e");
    public static readonly Color Gold = Color.FromHtml("#c9a23a");
    public static readonly Color GoldLight = Color.FromHtml("#f0d98a");
    public static readonly Color GoldDark = Color.FromHtml("#7c6524");
    public static readonly Color Burgundy = Color.FromHtml("#7a2e2e");
    public static readonly Color BurgundyDark = Color.FromHtml("#4a1a1a");
    public static readonly Color Forest = Color.FromHtml("#3f5b3a");
    public static readonly Color ForestLight = Color.FromHtml("#7fa05a");
    public static readonly Color Stone = Color.FromHtml("#4a4740");
    public static readonly Color StoneDark = Color.FromHtml("#2b2924");
    public static readonly Color Steel = Color.FromHtml("#8a8fa0");
    public static readonly Color Danger = Color.FromHtml("#d4695c");
    public static readonly Color Success = Color.FromHtml("#7fbf6a");

    public const int Space1 = 4;
    public const int Space2 = 8;
    public const int Space3 = 12;
    public const int Space4 = 16;
    public const int Space5 = 24;
}
