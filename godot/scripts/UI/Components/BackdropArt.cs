using Godot;

namespace TacticsDnd.UI.Components;

/// <summary>按原 CSS 绘制屏幕背景：渐变、竖纹、顶部金色径向光、扫描线与右下酒红径向。静态绘制，缩放/尺寸变化时重绘。</summary>
public partial class BackdropArt : Control
{
    [Export]
    public string Variant { get; set; } = "menu";

    private string _lastVariant = "";

    public override void _Ready()
    {
        MouseFilter = MouseFilterEnum.Ignore;
        Resized += QueueRedraw;
        SetProcess(false);
    }

    public void SetVariant(string variant)
    {
        if (Variant == variant) return;
        Variant = variant;
        QueueRedraw();
    }

    public override void _Draw()
    {
        var w = Size.X;
        var h = Size.Y;
        if (w <= 0 || h <= 0) return;
        switch (Variant)
        {
            case "battle":
                DrawVerticalGradient(w, h, Color.FromHtml("#241a12"), Color.FromHtml("#140f0b"), 1f);
                DrawVerticalStripes(w, h, 10f, 2f, new Color(0, 0, 0, 0.14f));
                break;
            case "result":
                DrawVerticalGradient(w, h, Color.FromHtml("#2a1f16"), Color.FromHtml("#14100c"), 0.75f);
                DrawRadialGlow(new Vector2(w * 0.5f, 0f), Mathf.Max(w, h) * 0.75f, new Color(0.788f, 0.635f, 0.227f, 0.20f));
                DrawHorizontalScanlines(w, h, 4f, 1f, new Color(0.91f, 0.835f, 0.66f, 0.02f));
                break;
            case "result_defeat":
                DrawVerticalGradient(w, h, Color.FromHtml("#231514"), Color.FromHtml("#100c0a"), 0.75f);
                DrawRadialGlow(new Vector2(w * 0.5f, 0f), Mathf.Max(w, h) * 0.75f, new Color(0.478f, 0.18f, 0.18f, 0.28f));
                DrawHorizontalScanlines(w, h, 4f, 1f, new Color(0.91f, 0.835f, 0.66f, 0.02f));
                break;
            default:
                // menu：linear-gradient(180deg,#2a1f16,#17110c 70%) + 竖纹 + 顶部金光 + 扫描线 + 右下酒红
                DrawVerticalGradient(w, h, Color.FromHtml("#2a1f16"), Color.FromHtml("#17110c"), 0.70f);
                DrawVerticalStripes(w, h, 9f, 2f, new Color(0, 0, 0, 0.12f));
                DrawRadialGlow(new Vector2(w * 0.5f, 0f), Mathf.Sqrt(w * w * 0.25f + h * h) * 0.55f, new Color(0.788f, 0.635f, 0.227f, 0.16f));
                DrawHorizontalScanlines(w, h, 3f, 1f, new Color(0.91f, 0.835f, 0.66f, 0.025f));
                DrawRadialGlow(new Vector2(w * 0.8f, h * 0.9f), Mathf.Sqrt(w * w * 0.04f + h * h * 0.01f) * 2.4f, new Color(0.478f, 0.18f, 0.18f, 0.22f));
                break;
        }
    }

    private void DrawVerticalGradient(float w, float h, Color top, Color bottom, float stop)
    {
        var steps = Mathf.Max(2, (int)Mathf.Ceil(h / 3f));
        for (var i = 0; i < steps; i++)
        {
            var t0 = (float)i / steps;
            var t1 = (float)(i + 1) / steps;
            var u0 = Mathf.Clamp(t0 / Mathf.Max(0.001f, stop), 0f, 1f);
            var u1 = Mathf.Clamp(t1 / Mathf.Max(0.001f, stop), 0f, 1f);
            // 用上下两段取中点颜色减小色带感
            var mid = top.Lerp(bottom, (u0 + u1) * 0.5f);
            DrawRect(new Rect2(0, t0 * h, w, Mathf.Ceil(t1 * h) - Mathf.Floor(t0 * h) + 0.5f), mid);
        }
    }

    private void DrawVerticalStripes(float w, float h, float period, float stripeWidth, Color color)
    {
        for (var x = 0f; x < w; x += period)
        {
            DrawRect(new Rect2(x, 0, stripeWidth, h), color);
        }
    }

    private void DrawHorizontalScanlines(float w, float h, float period, float lineHeight, Color color)
    {
        for (var y = 0f; y < h; y += period)
        {
            DrawRect(new Rect2(0, y, w, lineHeight), color);
        }
    }

    private void DrawRadialGlow(Vector2 center, float radius, Color color)
    {
        if (radius <= 0.5f || color.A <= 0f) return;
        // 从外向内叠画同心圆，累计 alpha 从中心 color.A 平滑衰减到外缘 0。
        const int rings = 24;
        for (var i = rings; i >= 1; i--)
        {
            var t = (float)i / rings; // 1 = 外缘
            var alpha = color.A * (2f * i - 1f) / (rings * rings);
            var c = new Color(color.R, color.G, color.B, alpha);
            DrawCircle(center, radius * t, c);
        }
    }
}
