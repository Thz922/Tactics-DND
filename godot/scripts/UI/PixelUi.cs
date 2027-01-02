using System;
using Godot;

namespace TacticsDnd.UI;

public enum ButtonVariant
{
    Normal,
    Primary,
    Danger,
}

/// <summary>像素风 UI 构建助手：硬边框面板、按钮、文本与滚动容器。</summary>
public static class PixelUi
{
    public static void Fill(Control control)
    {
        control.SetAnchorsAndOffsetsPreset(Control.LayoutPreset.FullRect);
    }

    public static ColorRect Backdrop()
    {
        var rect = new ColorRect
        {
            Color = ThemeTokens.InkDeep,
            MouseFilter = Control.MouseFilterEnum.Ignore,
        };
        Fill(rect);
        return rect;
    }

    public static MarginContainer Margin(int left, int top, int right, int bottom)
    {
        var margin = new MarginContainer();
        margin.AddThemeConstantOverride("margin_left", left);
        margin.AddThemeConstantOverride("margin_top", top);
        margin.AddThemeConstantOverride("margin_right", right);
        margin.AddThemeConstantOverride("margin_bottom", bottom);
        return margin;
    }

    public static VBoxContainer VBox(int separation = 8)
    {
        var box = new VBoxContainer();
        box.AddThemeConstantOverride("separation", separation);
        return box;
    }

    public static HBoxContainer HBox(int separation = 8)
    {
        var box = new HBoxContainer();
        box.AddThemeConstantOverride("separation", separation);
        return box;
    }

    public static Label Label(string text, int size = 16, Color? color = null, bool pixel = false, bool wrap = false)
    {
        var label = new Label
        {
            Text = text,
            AutowrapMode = wrap ? TextServer.AutowrapMode.WordSmart : TextServer.AutowrapMode.Off,
        };
        label.AddThemeFontOverride("font", pixel ? TacticsTheme.PixelFont : TacticsTheme.BodyFont);
        label.AddThemeFontSizeOverride("font_size", size);
        label.AddThemeColorOverride("font_color", color ?? ThemeTokens.Parchment);
        return label;
    }

    public static Label Title(string text, int size = 28, Color? color = null)
    {
        var label = Label(text, size, color ?? ThemeTokens.Parchment, pixel: true);
        label.AddThemeColorOverride("font_shadow_color", ThemeTokens.BurgundyDark);
        label.AddThemeConstantOverride("shadow_offset_x", 2);
        label.AddThemeConstantOverride("shadow_offset_y", 2);
        label.AddThemeConstantOverride("shadow_outline_size", 0);
        return label;
    }

    public static Label Muted(string text, int size = 13, bool wrap = false)
    {
        return Label(text, size, ThemeTokens.ParchmentDim, wrap: wrap);
    }

    public static Button MakeButton(string text, ButtonVariant variant = ButtonVariant.Normal, int minHeight = 0)
    {
        var button = new Button
        {
            Text = text,
            CustomMinimumSize = new Vector2(0, minHeight),
        };
        button.AddThemeFontOverride("font", TacticsTheme.PixelFont);
        button.AddThemeFontSizeOverride("font_size", 14);
        if (variant == ButtonVariant.Normal)
        {
            return button;
        }

        var normalBg = variant == ButtonVariant.Primary ? ThemeTokens.Gold : ThemeTokens.Burgundy;
        var normalBorder = variant == ButtonVariant.Primary ? ThemeTokens.GoldLight : Color.FromHtml("#c26a5f");
        var hoverBg = variant == ButtonVariant.Primary ? ThemeTokens.GoldLight : Color.FromHtml("#933a3a");
        var pressedBg = variant == ButtonVariant.Primary ? ThemeTokens.Gold.Darkened(0.18f) : ThemeTokens.BurgundyDark;
        var normalText = variant == ButtonVariant.Primary ? ThemeTokens.InkDeep : ThemeTokens.Parchment;
        var hoverText = variant == ButtonVariant.Primary ? ThemeTokens.InkDeep : ThemeTokens.Parchment;
        button.AddThemeStyleboxOverride("normal", TacticsTheme.Box(normalBg, normalBorder, 2, 8, 3));
        button.AddThemeStyleboxOverride("hover", TacticsTheme.Box(hoverBg, normalBorder, 2, 8, 4));
        button.AddThemeStyleboxOverride("pressed", TacticsTheme.Box(pressedBg, ThemeTokens.GoldLight, 2, 8, 1));
        button.AddThemeStyleboxOverride("disabled", TacticsTheme.Box(ThemeTokens.StoneDark, ThemeTokens.Stone, 2, 8));
        button.AddThemeStyleboxOverride("focus", TacticsTheme.Box(new Color(0, 0, 0, 0), ThemeTokens.GoldLight, 1, 8));
        button.AddThemeColorOverride("font_color", normalText);
        button.AddThemeColorOverride("font_hover_color", hoverText);
        button.AddThemeColorOverride("font_pressed_color", normalText);
        button.AddThemeColorOverride("font_focus_color", normalText);
        button.AddThemeColorOverride("font_disabled_color", ThemeTokens.Steel);
        return button;
    }

    public static Components.PixelCheckBox MakeCheckBox(string text, bool value)
    {
        var box = new Components.PixelCheckBox
        {
            ButtonPressed = value,
        };
        if (!string.IsNullOrEmpty(text))
        {
            box.TooltipText = text;
        }
        return box;
    }

    public static OptionButton MakeOptionButton(string[] values, string[] labels, string selected)
    {
        var option = new OptionButton();
        for (var i = 0; i < values.Length; i++)
        {
            option.AddItem(labels[i], i);
            if (values[i] == selected)
            {
                option.Selected = i;
            }
        }
        return option;
    }

    public static LineEdit MakeLineEdit(string placeholder, int maxLength = 0)
    {
        var edit = new LineEdit
        {
            PlaceholderText = placeholder,
        };
        if (maxLength > 0)
        {
            edit.MaxLength = maxLength;
        }
        return edit;
    }

    public static PanelContainer MakePanel(Control content)
    {
        var panel = new PanelContainer();
        panel.AddChild(content);
        return panel;
    }

    public static Components.PixelScrollArea MakeScroll()
    {
        return new Components.PixelScrollArea
        {
            SizeFlagsHorizontal = Control.SizeFlags.ExpandFill,
            SizeFlagsVertical = Control.SizeFlags.ExpandFill,
        };
    }

    public static ColorRect HLine(Color? color = null)
    {
        return new ColorRect
        {
            Color = color ?? ThemeTokens.GoldDark,
            CustomMinimumSize = new Vector2(0, 1),
            MouseFilter = Control.MouseFilterEnum.Ignore,
        };
    }

    public static Control ExpandSpacer(bool vertical = false)
    {
        return new Control
        {
            SizeFlagsHorizontal = vertical ? Control.SizeFlags.Fill : Control.SizeFlags.ExpandFill,
            SizeFlagsVertical = vertical ? Control.SizeFlags.ExpandFill : Control.SizeFlags.Fill,
            MouseFilter = Control.MouseFilterEnum.Ignore,
        };
    }

    public static Label StatLine(string label, string value)
    {
        var text = Label($"{label}：{value}", 15, ThemeTokens.Parchment, wrap: true);
        text.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        return text;
    }
}
