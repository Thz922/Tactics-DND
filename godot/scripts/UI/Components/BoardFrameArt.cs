using Godot;

namespace TacticsDnd.UI.Components;

/// <summary>棋盘外框：深色底 + 2px 金色外边框 + 2px 深木内嵌边；与右栏卡片下沿齐平并距窗口底 12px。</summary>
public partial class BoardFrameArt : Control
{
    public override void _Ready()
    {
        MouseFilter = MouseFilterEnum.Ignore;
        Resized += QueueRedraw;
    }

    public override void _Draw()
    {
        var w = Size.X;
        var h = Size.Y;
        if (w <= 2 || h <= 2) return;
        DrawRect(new Rect2(0, 0, w, h), Color.FromHtml("#120d09"));
        // 内侧深木 2px（在金色边框之内的 2px）
        DrawRect(new Rect2(2, 2, w - 4, h - 4), ThemeTokens.WoodDark, false, 2f);
        DrawRect(new Rect2(4, 4, w - 8, h - 8), Color.FromHtml("#1b140f"));
        // 外框金色 2px
        DrawRect(new Rect2(0, 0, w, h), ThemeTokens.GoldDark, false, 2f);
    }
}
