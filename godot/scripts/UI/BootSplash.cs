using System;
using Godot;

namespace TacticsDnd.UI;

/// <summary>启动 Loading 遮罩：原创代码绘制像素纹章、标题与加载方块，就绪后淡出自释放。</summary>
public partial class BootSplash : Control
{
    public event Action? Dismissed;

    private bool _dismissed;
    private Label? _loadingLabel;

    public override void _Ready()
    {
        PixelUi.Fill(this);
        MouseFilter = MouseFilterEnum.Stop;
        BuildUi();
        QueueRedraw();
    }

    private void BuildUi()
    {
        var center = new CenterContainer();
        PixelUi.Fill(center);
        AddChild(center);

        var panel = new PanelContainer();
        panel.CustomMinimumSize = new Vector2(380, 0);
        panel.AddThemeStyleboxOverride(
            "panel",
            TacticsTheme.Box(new Color(0.094f, 0.067f, 0.047f, 0.96f), ThemeTokens.GoldDark, 2, 26, 6));
        center.AddChild(panel);

        var box = PixelUi.VBox(10);
        box.Alignment = BoxContainer.AlignmentMode.Center;
        panel.AddChild(box);

        var crest = new PixelCrest { CustomMinimumSize = new Vector2(68, 68) };
        crest.SizeFlagsHorizontal = SizeFlags.ShrinkCenter;
        box.AddChild(crest);

        var title = PixelUi.Title("TACTICS DND", 30);
        title.HorizontalAlignment = HorizontalAlignment.Center;
        box.AddChild(title);

        var subtitle = PixelUi.Label("DESKTOP COMBAT SIMULATION", 11, ThemeTokens.Gold, pixel: true);
        subtitle.HorizontalAlignment = HorizontalAlignment.Center;
        box.AddChild(subtitle);

        var blocks = new LoadingBlocks { CustomMinimumSize = new Vector2(120, 18) };
        blocks.SizeFlagsHorizontal = SizeFlags.ShrinkCenter;
        box.AddChild(blocks);

        _loadingLabel = PixelUi.Label("LOADING…", 11, ThemeTokens.ParchmentDim, pixel: true);
        _loadingLabel.HorizontalAlignment = HorizontalAlignment.Center;
        box.AddChild(_loadingLabel);
    }

    public override void _Draw()
    {
        var size = Size;
        DrawRect(new Rect2(Vector2.Zero, size), ThemeTokens.InkDeep);
        var band = new Color(0.72f, 0.55f, 0.20f, 0.05f);
        for (var y = 0; y < (int)size.Y; y += 4)
        {
            DrawRect(new Rect2(0, y, size.X, 1), band);
        }
        var edge = new Color(0.05f, 0.035f, 0.025f, 0.75f);
        for (var x = 0; x < (int)size.X; x += 9)
        {
            DrawRect(new Rect2(x, 0, 2, size.Y), edge);
        }
    }

    public void Dismiss(bool reducedMotion)
    {
        if (_dismissed)
        {
            return;
        }
        _dismissed = true;
        var duration = reducedMotion ? 0.06 : 0.22;
        var tween = CreateTween();
        tween.TweenProperty(this, "modulate:a", 0.0, duration);
        tween.TweenCallback(Callable.From(() =>
        {
            Dismissed?.Invoke();
            QueueFree();
        }));
    }
}

public partial class PixelCrest : Control
{
    private static readonly Color[] PatternColors =
    {
        ThemeTokens.Gold, ThemeTokens.GoldLight, ThemeTokens.Burgundy, ThemeTokens.Forest,
    };

    public override void _Draw()
    {
        const int cells = 11;
        var cell = Mathf.Floor(Mathf.Min(Size.X, Size.Y) / cells);
        var start = new Vector2(
            Mathf.Floor((Size.X - cell * cells) / 2f),
            Mathf.Floor((Size.Y - cell * cells) / 2f));
        // 原创像素盾徽：外框、十字与盾心。
        for (var y = 0; y < cells; y++)
        {
            for (var x = 0; x < cells; x++)
            {
                var inShield = y < 8 || (y == 8 && x >= 2 && x <= 8) || (y == 9 && x >= 3 && x <= 7) ||
                    (y == 10 && x >= 5 && x <= 5);
                var border = x is 1 or 9 || y == 1 || (y == 8 && x is 2 or 8) || (y == 9 && x is 3 or 7) ||
                    (y == 10 && x == 5);
                var crossV = x == 5 && y >= 2 && y <= 7;
                var crossH = y == 4 && x >= 2 && x <= 8;
                if (!inShield)
                {
                    continue;
                }
                var color = border
                    ? ThemeTokens.GoldDark
                    : crossV || crossH
                        ? ThemeTokens.Burgundy
                        : ThemeTokens.WoodLight;
                DrawRect(new Rect2(start + new Vector2(x * cell, y * cell), new Vector2(cell, cell)), color);
            }
        }
        DrawRect(new Rect2(start + new Vector2(5 * cell, 3 * cell), new Vector2(cell, cell)), ThemeTokens.GoldLight);
    }
}

public partial class LoadingBlocks : Control
{
    private double _time;

    public override void _Process(double delta)
    {
        _time += delta;
        QueueRedraw();
    }

    public override void _Draw()
    {
        const int count = 6;
        var block = 8f;
        var gap = 8f;
        var total = count * block + (count - 1) * gap;
        var startX = Mathf.Floor((Size.X - total) / 2f);
        var active = (int)(_time * 6.0) % count;
        for (var i = 0; i < count; i++)
        {
            var color = i == active ? ThemeTokens.GoldLight : i < active ? ThemeTokens.GoldDark : ThemeTokens.StoneDark;
            DrawRect(new Rect2(startX + i * (block + gap), 4, block, block), color);
        }
    }
}
