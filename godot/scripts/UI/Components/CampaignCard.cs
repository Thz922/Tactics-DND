using System;
using Godot;
using TacticsDnd.Content;

namespace TacticsDnd.UI.Components;

/// <summary>
/// 战役卡片（旧版 .campaign-card 移植）：渐变底 + 2px 硬边框 + 内嵌金线，
/// 全卡片可点击，悬停/选中切换边框与底色；右上角预留通关奖章位。
/// </summary>
public partial class CampaignCardControl : PanelContainer
{
    private CampaignCardBackground? _background;

    public void Initialize(CampaignSummary campaign, bool selected, bool completed, Action onSelected)
    {
        SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        AddThemeStyleboxOverride("panel", new StyleBoxEmpty());
        MouseFilter = MouseFilterEnum.Stop;
        MouseDefaultCursorShape = Control.CursorShape.PointingHand;
        FocusMode = FocusModeEnum.None;

        _background = new CampaignCardBackground
        {
            Selected = selected,
            MouseFilter = MouseFilterEnum.Ignore,
        };
        AddChild(_background);

        var margin = PixelUi.Margin(12, 12, 42, 12);
        margin.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        margin.MouseFilter = MouseFilterEnum.Ignore;
        var box = PixelUi.VBox(5);
        box.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        box.MouseFilter = MouseFilterEnum.Ignore;

        var name = PixelUi.Label(campaign.Name, 14, ThemeTokens.GoldLight, pixel: true, wrap: true);
        name.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        box.AddChild(name);

        var description = PixelUi.Label(
            string.IsNullOrEmpty(campaign.Description) ? "---" : campaign.Description,
            13,
            Color.FromHtml("#f4f0e4"),
            wrap: true);
        description.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        box.AddChild(description);

        var meta = PixelUi.Label($"{campaign.Author} · 5E-{campaign.Ruleset}", 10, Color.FromHtml("#9c9384"), pixel: true, wrap: true);
        meta.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        box.AddChild(meta);

        margin.AddChild(box);
        AddChild(margin);

        var overlay = new Control
        {
            SizeFlagsHorizontal = Control.SizeFlags.ExpandFill,
            MouseFilter = MouseFilterEnum.Ignore,
        };
        if (completed)
        {
            var medal = new CompletionMedalArt
            {
                AnchorLeft = 1f,
                AnchorTop = 0f,
                AnchorRight = 1f,
                AnchorBottom = 0f,
                OffsetLeft = -30,
                OffsetRight = -8,
                OffsetTop = 7,
                OffsetBottom = 33,
                MouseFilter = MouseFilterEnum.Ignore,
                TooltipText = "已通关",
            };
            overlay.AddChild(medal);
        }
        overlay.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect);
        AddChild(overlay);

        MakeMouseTransparent(margin);
        MakeMouseTransparent(overlay);

        MouseEntered += () =>
        {
            if (_background != null)
            {
                _background.Hovered = true;
                _background.QueueRedraw();
            }
        };
        MouseExited += () =>
        {
            if (_background != null)
            {
                _background.Hovered = false;
                _background.QueueRedraw();
            }
        };
        GuiInput += @event =>
        {
            if (@event is InputEventMouseButton { Pressed: true, ButtonIndex: MouseButton.Left })
            {
                onSelected();
                AcceptEvent();
            }
        };
    }

    private static void MakeMouseTransparent(Node node)
    {
        if (node is Control control)
        {
            control.MouseFilter = Control.MouseFilterEnum.Ignore;
        }
        foreach (var child in node.GetChildren())
        {
            MakeMouseTransparent(child);
        }
    }
}

/// <summary>战役卡片背景绘制：渐变底、2px 边框、内嵌金线；硬边无圆角。</summary>
public sealed partial class CampaignCardBackground : Control
{
    private static readonly Color NormalTop = Color.FromHtml("#261c14");
    private static readonly Color NormalBottom = Color.FromHtml("#1d1510");
    private static readonly Color SelectedTop = Color.FromHtml("#33261a");
    private static readonly Color SelectedBottom = Color.FromHtml("#261c14");
    private static readonly Color BorderNormal = ThemeTokens.WoodDark;
    private static readonly Color BorderHover = ThemeTokens.GoldDark;
    private static readonly Color BorderSelected = ThemeTokens.Gold;

    public bool Selected { get; set; }
    public bool Hovered { get; set; }

    public override void _Draw()
    {
        var w = Size.X;
        var h = Size.Y;
        if (w <= 0f || h <= 0f) return;

        var top = Selected ? SelectedTop : NormalTop;
        var bottom = Selected ? SelectedBottom : NormalBottom;
        const int bands = 32;
        for (var i = 0; i < bands; i++)
        {
            var t = (i + 0.5f) / bands;
            var y0 = h * i / bands;
            var y1 = h * (i + 1) / bands;
            DrawRect(new Rect2(0, y0, w, y1 - y0 + 1f), top.Lerp(bottom, t));
        }

        var border = Hovered && !Selected ? BorderHover : Selected ? BorderSelected : BorderNormal;
        DrawRect(new Rect2(0, 0, w, 2), border);
        DrawRect(new Rect2(0, h - 2, w, 2), border);
        DrawRect(new Rect2(0, 0, 2, h), border);
        DrawRect(new Rect2(w - 2, 0, 2, h), border);

        if (Selected)
        {
            var inset = new Color(ThemeTokens.Gold, 0.22f);
            DrawRect(new Rect2(2, 2, w - 4, 2), inset);
            DrawRect(new Rect2(2, h - 4, w - 4, 2), inset);
            DrawRect(new Rect2(2, 2, 2, h - 4), inset);
            DrawRect(new Rect2(w - 4, 2, 2, h - 4), inset);
        }
        else
        {
            var inset = new Color(ThemeTokens.Gold, 0.15f);
            DrawRect(new Rect2(2, 2, w - 4, 1), inset);
            DrawRect(new Rect2(2, h - 3, w - 4, 1), inset);
            DrawRect(new Rect2(2, 2, 1, h - 4), inset);
            DrawRect(new Rect2(w - 3, 2, 1, h - 4), inset);
        }
    }
}

/// <summary>通关奖章（旧 CompletionMedal SVG 的 22×26 像素矩形精确移植，含 2px 2px 硬阴影）。</summary>
public sealed partial class CompletionMedalArt : Control
{
    private static readonly (float X, float Y, float W, float H, string Color)[] Rects =
    {
        (7, 0, 2, 8, "#2f6b34"),
        (13, 0, 2, 8, "#244f28"),
        (4, 3, 14, 13, "#4f9a45"),
        (6, 5, 10, 9, "#3d7c38"),
        (10, 6, 2, 7, "#d9f0b0"),
        (8, 8, 6, 2, "#d9f0b0"),
        (4, 16, 14, 2, "#2f6b34"),
        (7, 18, 8, 2, "#244f28"),
    };

    public override void _Ready()
    {
        CustomMinimumSize = new Vector2(22, 26);
        MouseFilter = MouseFilterEnum.Ignore;
    }

    public override void _Draw()
    {
        var shadow = new Color(0, 0, 0, 0.45f);
        foreach (var rect in Rects)
        {
            DrawRect(new Rect2(rect.X + 2, rect.Y + 2, rect.W, rect.H), shadow);
        }
        foreach (var rect in Rects)
        {
            DrawRect(new Rect2(rect.X, rect.Y, rect.W, rect.H), Color.FromHtml(rect.Color));
        }
    }
}
