using System;
using System.Collections.Generic;
using Godot;
using TacticsDnd.Board;
using TacticsDnd.Models;
using TacticsDnd.UI;

namespace TacticsDnd.UI.Components;

public static class PixelPanelFactory
{
    public static PanelContainer Build(string? title, Control content, bool scrollable = true, Control? actions = null, int padding = 12, bool showScrollTrack = true, Control? titleControl = null)
    {
        var panel = new PanelContainer();
        panel.AddThemeStyleboxOverride("panel", TacticsTheme.Box(ThemeTokens.Wood, ThemeTokens.GoldDark, 2, 0, 3));
        panel.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        var root = PixelUi.VBox(0);
        root.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        root.SizeFlagsVertical = Control.SizeFlags.ExpandFill;
        panel.AddChild(root);
        if (!string.IsNullOrEmpty(title) || actions != null || titleControl != null)
        {
            var headPanel = new PanelContainer();
            headPanel.AddThemeStyleboxOverride("panel", TacticsTheme.PanelHeadBox());
            headPanel.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
            var header = PixelUi.HBox(8);
            if (titleControl != null)
            {
                titleControl.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
                header.AddChild(titleControl);
            }
            else
            {
                var titleLabel = PixelUi.Label(title ?? "", 13, ThemeTokens.GoldLight, pixel: true);
                titleLabel.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
                header.AddChild(titleLabel);
            }
            if (actions != null)
            {
                actions.SizeFlagsVertical = Control.SizeFlags.ShrinkCenter;
                header.AddChild(actions);
            }
            headPanel.AddChild(header);
            root.AddChild(headPanel);
        }
        var bodyMargin = PixelUi.Margin(padding, padding, padding, padding);
        bodyMargin.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        bodyMargin.SizeFlagsVertical = Control.SizeFlags.ExpandFill;
        content.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        if (scrollable)
        {
            var scroll = PixelUi.MakeScroll();
            scroll.ShowTrack = showScrollTrack;
            scroll.SizeFlagsVertical = Control.SizeFlags.ExpandFill;
            scroll.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
            var contentWrap = PixelUi.VBox(0);
            contentWrap.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
            contentWrap.AddChild(content);
            scroll.AddContent(contentWrap);
            bodyMargin.AddChild(scroll);
        }
        else
        {
            bodyMargin.AddChild(content);
        }
        root.AddChild(bodyMargin);
        return panel;
    }

    public static void ClearChildren(Node node)
    {
        foreach (var child in node.GetChildren())
        {
            node.RemoveChild(child);
            child.QueueFree();
        }
    }
}

/// <summary>通用像素弹窗：半透明遮罩 + 居中面板 + 标题/正文/底部按钮。</summary>
public partial class PixelModalControl : Control
{
    private Action? _onClose;
    private Control? _body;
    private PanelContainer? _panel;

    public void Initialize(string title, Control body, Control? footer, Action? onClose = null, bool backdropClose = true, Vector2? minSize = null)
    {
        PixelUi.Fill(this);
        MouseFilter = MouseFilterEnum.Stop;
        _onClose = onClose;
        var backdrop = new ColorRect
        {
            Color = new Color(0, 0, 0, 0.62f),
            MouseFilter = MouseFilterEnum.Stop,
        };
        PixelUi.Fill(backdrop);
        AddChild(backdrop);
        if (backdropClose)
        {
            backdrop.GuiInput += @event =>
            {
                if (@event is InputEventMouseButton { Pressed: true, ButtonIndex: MouseButton.Left })
                {
                    _onClose?.Invoke();
                    AcceptEvent();
                }
            };
        }
        var center = new CenterContainer();
        PixelUi.Fill(center);
        center.MouseFilter = MouseFilterEnum.Ignore;
        AddChild(center);
        _panel = new PanelContainer
        {
            CustomMinimumSize = minSize ?? new Vector2(520, 0),
            MouseFilter = MouseFilterEnum.Stop,
        };
        center.AddChild(_panel);
        var box = PixelUi.VBox(10);
        _panel.AddChild(box);
        var header = PixelUi.HBox(8);
        header.AddChild(PixelUi.Label("◆", 12, ThemeTokens.Gold, pixel: true));
        var titleLabel = PixelUi.Label(title, 18, ThemeTokens.GoldLight, pixel: true);
        titleLabel.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        header.AddChild(titleLabel);
        header.AddChild(PixelUi.Label("◆", 12, ThemeTokens.Gold, pixel: true));
        box.AddChild(header);
        box.AddChild(PixelUi.HLine(ThemeTokens.WoodLight));
        var scroll = PixelUi.MakeScroll();
        scroll.CustomMinimumSize = new Vector2(0, Mathf.Min(420, Mathf.Max(120, body.GetCombinedMinimumSize().Y + 24)));
        body.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        var wrap = PixelUi.VBox(0);
        wrap.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        wrap.AddChild(body);
        scroll.AddContent(wrap);
        box.AddChild(scroll);
        _body = wrap;
        if (footer != null)
        {
            box.AddChild(PixelUi.HLine(ThemeTokens.WoodLight));
            footer.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
            box.AddChild(footer);
        }
    }

    public void SetBody(Control body)
    {
        if (_body == null) return;
        PixelPanelFactory.ClearChildren(_body);
        body.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        _body.AddChild(body);
    }
}

/// <summary>地图左上角楼层选择条：点击节点聚焦该层，再次点击取消；选中单位所在层高亮。</summary>
public partial class LayerSelectorControl : Control
{
    private VBoxContainer? _rail;
    private readonly Dictionary<int, Button> _buttons = new();
    private readonly List<MapViewLayer> _layers = new();
    private int? _unitZ;
    private int? _focusZ;

    public event Action<int?>? FocusRequested;

    public override void _Ready()
    {
        PixelUi.Fill(this);
        MouseFilter = MouseFilterEnum.Ignore;
        var box = PixelUi.VBox(4);
        box.SizeFlagsHorizontal = Control.SizeFlags.ShrinkBegin;
        AddChild(box);
        var title = PixelUi.Label("层", 10, ThemeTokens.GoldLight, pixel: true);
        title.SizeFlagsHorizontal = Control.SizeFlags.ShrinkBegin;
        box.AddChild(title);
        _rail = PixelUi.VBox(4);
        _rail.SizeFlagsHorizontal = Control.SizeFlags.ShrinkBegin;
        box.AddChild(_rail);
    }

    public void Update(MapView? map, int? selectedUnitZ, int? focusZ)
    {
        _unitZ = selectedUnitZ;
        _focusZ = focusZ;
        if (map == null || map.Layers.Count <= 1)
        {
            Visible = false;
            return;
        }
        Visible = true;
        if (_rail == null) return;
        var key = string.Join(",", map.Layers.ConvertAll(l => l.Z));
        if (_layers.Count != map.Layers.Count || !SameLayers(map))
        {
            _layers.Clear();
            _layers.AddRange(map.Layers);
            _layers.Sort((a, b) => b.Z.CompareTo(a.Z));
            PixelPanelFactory.ClearChildren(_rail);
            _buttons.Clear();
            foreach (var layer in _layers)
            {
                var z = layer.Z;
                var label = layer.Name != null ? $"z{z}\n{layer.Name}" : $"z{z}";
                var button = new Button
                {
                    Text = label,
                    CustomMinimumSize = new Vector2(54, 0),
                    TooltipText = $"z={layer.Z}{(layer.Name != null ? " · " + layer.Name : "")} · 地面高程 {layer.ElevationFt} 尺 · 层高 {layer.HeightFt} 尺",
                };
                button.AddThemeFontOverride("font", TacticsTheme.PixelFont);
                button.AddThemeFontSizeOverride("font_size", 9);
                button.Pressed += () =>
                {
                    FocusRequested?.Invoke(_focusZ == z ? null : z);
                };
                _buttons[z] = button;
                _rail.AddChild(button);
            }
        }
        foreach (var (z, button) in _buttons)
        {
            var focused = _focusZ == z;
            var unitLayer = _unitZ == z;
            button.AddThemeStyleboxOverride("normal",
                TacticsTheme.Box(focused ? ThemeTokens.GoldDark : new Color(0.18f, 0.13f, 0.09f, 0.9f),
                    focused ? ThemeTokens.GoldLight : unitLayer ? Color.FromHtml("#7fb3ff") : ThemeTokens.WoodLight, 2, 4));
            button.AddThemeStyleboxOverride("hover",
                TacticsTheme.Box(focused ? ThemeTokens.GoldDark : ThemeTokens.WoodLight, ThemeTokens.Gold, 2, 4));
            button.AddThemeStyleboxOverride("pressed",
                TacticsTheme.Box(ThemeTokens.GoldDark, ThemeTokens.GoldLight, 2, 4));
            button.AddThemeColorOverride("font_color", focused ? ThemeTokens.InkDeep : ThemeTokens.ParchmentDim);
            button.AddThemeColorOverride("font_hover_color", ThemeTokens.GoldLight);
        }
    }

    private bool SameLayers(MapView map)
    {
        if (_layers.Count != map.Layers.Count) return false;
        for (var i = 0; i < _layers.Count; i++)
        {
            if (_layers[i].Z != map.Layers[i].Z) return false;
        }
        return true;
    }
}

/// <summary>
/// 旧版 .pixel-checkbox（18×18，accent-color: var(--gold)）的像素自绘勾选框。
/// 保留 BaseButton 的 ToggleMode / ButtonPressed / Toggled 接口。
/// </summary>
public partial class PixelCheckBox : BaseButton
{
    private bool _hovered;

    public PixelCheckBox()
    {
        ToggleMode = true;
        CustomMinimumSize = new Vector2(18, 18);
        FocusMode = FocusModeEnum.All;
        MouseDefaultCursorShape = CursorShape.PointingHand;
        Toggled += _ => QueueRedraw();
        MouseEntered += () =>
        {
            _hovered = true;
            QueueRedraw();
        };
        MouseExited += () =>
        {
            _hovered = false;
            QueueRedraw();
        };
        FocusEntered += QueueRedraw;
        FocusExited += QueueRedraw;
    }

    public override void _Draw()
    {
        var origin = new Vector2(
            Mathf.Floor((Size.X - 18f) * 0.5f),
            Mathf.Floor((Size.Y - 18f) * 0.5f));
        var checkedState = ButtonPressed;
        var disabled = Disabled;
        var alpha = disabled ? 0.42f : 1f;
        var focus = HasFocus();

        var border = checkedState
            ? (_hovered ? ThemeTokens.GoldLight : ThemeTokens.Gold)
            : (_hovered || focus ? ThemeTokens.Gold : ThemeTokens.GoldDark);
        var background = checkedState ? ThemeTokens.Gold : ThemeTokens.InkDeep;

        if (focus)
        {
            DrawRect(new Rect2(origin.X - 1, origin.Y - 1, 20, 20), new Color(ThemeTokens.GoldLight, 0.9f * alpha), false, 1f);
        }

        DrawRect(new Rect2(origin, new Vector2(18, 18)), new Color(background.R, background.G, background.B, alpha));
        var borderColor = new Color(border.R, border.G, border.B, alpha);
        DrawRect(new Rect2(origin.X, origin.Y, 18, 2), borderColor);
        DrawRect(new Rect2(origin.X, origin.Y + 16, 18, 2), borderColor);
        DrawRect(new Rect2(origin.X, origin.Y, 2, 18), borderColor);
        DrawRect(new Rect2(origin.X + 16, origin.Y, 2, 18), borderColor);

        if (!checkedState) return;
        var mark = new Color(ThemeTokens.InkDeep.R, ThemeTokens.InkDeep.G, ThemeTokens.InkDeep.B, alpha);
        var blocks = new (float X, float Y)[]
        {
            (4, 8), (5, 9), (6, 10), (7, 11), (8, 10), (9, 9), (10, 8), (11, 7), (12, 6),
        };
        foreach (var block in blocks)
        {
            DrawRect(new Rect2(origin.X + block.X, origin.Y + block.Y, 2, 2), mark);
        }
    }
}
