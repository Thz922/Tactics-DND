using Godot;

namespace TacticsDnd.UI;

/// <summary>Godot Theme 构建：硬边框、无圆角、硬偏移阴影；字体使用系统字体回退，不打包外部字体。</summary>
public static class TacticsTheme
{
    public static SystemFont PixelFont { get; } = new()
    {
        FontNames = new[] { "Cascadia Mono", "Consolas", "Courier New", "Microsoft YaHei", "SimSun" },
    };

    public static SystemFont BodyFont { get; } = new()
    {
        FontNames = new[] { "Georgia", "Palatino Linotype", "SimSun", "Microsoft YaHei", "Noto Serif CJK SC" },
    };

    public static StyleBoxFlat Box(
        Color background,
        Color border,
        int borderWidth = 2,
        int padding = 12,
        int shadowSize = 0)
    {
        var box = new StyleBoxFlat
        {
            BgColor = background,
            BorderColor = border,
            BorderWidthLeft = borderWidth,
            BorderWidthTop = borderWidth,
            BorderWidthRight = borderWidth,
            BorderWidthBottom = borderWidth,
            ContentMarginLeft = padding,
            ContentMarginTop = padding,
            ContentMarginRight = padding,
            ContentMarginBottom = padding,
            CornerRadiusTopLeft = 0,
            CornerRadiusTopRight = 0,
            CornerRadiusBottomLeft = 0,
            CornerRadiusBottomRight = 0,
        };
        if (shadowSize > 0)
        {
            // 硬偏移阴影：不扩张形状，只按偏移复制一块深色矩形（CSS box-shadow: Npx Npx 0）。
            box.ShadowColor = new Color(0, 0, 0, 0.5f);
            box.ShadowSize = 0;
            box.ShadowOffset = new Vector2(shadowSize, shadowSize);
        }
        return box;
    }

    public static StyleBoxFlat ButtonBox(Color background, Color border, Color? text = null)
    {
        return Box(background, border, 2, 8);
    }

    public static StyleBoxFlat PanelHeadBox()
    {
        var box = Box(ThemeTokens.WoodLight, ThemeTokens.WoodDark, 0, 0);
        box.BorderWidthBottom = 2;
        box.ContentMarginLeft = 12;
        box.ContentMarginRight = 12;
        box.ContentMarginTop = 8;
        box.ContentMarginBottom = 8;
        return box;
    }

    public static Theme Create()
    {
        var theme = new Theme
        {
            DefaultFont = BodyFont,
            DefaultFontSize = 16,
        };

        theme.SetFont("font", "Label", BodyFont);
        theme.SetColor("font_color", "Label", ThemeTokens.Parchment);
        theme.SetFontSize("font_size", "Label", 16);

        theme.SetFont("font", "Button", PixelFont);
        theme.SetFontSize("font_size", "Button", 16);
        theme.SetColor("font_color", "Button", ThemeTokens.Parchment);
        theme.SetColor("font_hover_color", "Button", ThemeTokens.GoldLight);
        theme.SetColor("font_pressed_color", "Button", ThemeTokens.Gold);
        theme.SetColor("font_focus_color", "Button", ThemeTokens.GoldLight);
        theme.SetColor("font_disabled_color", "Button", ThemeTokens.Steel);
        theme.SetStylebox("normal", "Button", Box(ThemeTokens.WoodLight, ThemeTokens.GoldDark, 2, 8, 3));
        theme.SetStylebox("hover", "Button", Box(Color.FromHtml("#4b3827"), ThemeTokens.GoldDark, 2, 8, 4));
        theme.SetStylebox("pressed", "Button", Box(ThemeTokens.WoodLight, ThemeTokens.GoldLight, 2, 8, 1));
        theme.SetStylebox("disabled", "Button", Box(ThemeTokens.StoneDark, ThemeTokens.Stone, 2, 8));
        theme.SetStylebox("focus", "Button", Box(new Color(0, 0, 0, 0), ThemeTokens.GoldLight, 1, 8));
        theme.SetConstant("h_separation", "Button", 6);
        theme.SetConstant("outline_size", "Button", 0);

        theme.SetFont("font", "OptionButton", PixelFont);
        theme.SetFontSize("font_size", "OptionButton", 16);
        theme.SetColor("font_color", "OptionButton", ThemeTokens.Parchment);
        theme.SetColor("font_hover_color", "OptionButton", ThemeTokens.GoldLight);
        theme.SetColor("font_pressed_color", "OptionButton", ThemeTokens.Gold);
        theme.SetColor("font_focus_color", "OptionButton", ThemeTokens.GoldLight);
        theme.SetStylebox("normal", "OptionButton", Box(ThemeTokens.WoodLight, ThemeTokens.GoldDark, 2, 8, 3));
        theme.SetStylebox("hover", "OptionButton", Box(Color.FromHtml("#4b3827"), ThemeTokens.GoldDark, 2, 8, 4));
        theme.SetStylebox("pressed", "OptionButton", Box(ThemeTokens.WoodLight, ThemeTokens.GoldLight, 2, 8, 1));
        theme.SetStylebox("disabled", "OptionButton", Box(ThemeTokens.StoneDark, ThemeTokens.Stone, 2, 8));
        theme.SetStylebox("focus", "OptionButton", Box(new Color(0, 0, 0, 0), ThemeTokens.GoldLight, 1, 8));

        theme.SetFont("font", "LineEdit", PixelFont);
        theme.SetFontSize("font_size", "LineEdit", 16);
        theme.SetColor("font_color", "LineEdit", ThemeTokens.Parchment);
        theme.SetColor("font_placeholder_color", "LineEdit", ThemeTokens.Steel);
        theme.SetColor("caret_color", "LineEdit", ThemeTokens.GoldLight);
        theme.SetColor("selection_color", "LineEdit", new Color(ThemeTokens.Gold, 0.35f));
        theme.SetStylebox("normal", "LineEdit", Box(ThemeTokens.InkDeep, ThemeTokens.WoodDark, 2, 8));
        theme.SetStylebox("focus", "LineEdit", Box(ThemeTokens.InkDeep, ThemeTokens.Gold, 2, 8));
        theme.SetStylebox("read_only", "LineEdit", Box(ThemeTokens.WoodDark, ThemeTokens.Stone, 2, 8));

        theme.SetFont("font", "CheckBox", BodyFont);
        theme.SetFontSize("font_size", "CheckBox", 16);
        theme.SetColor("font_color", "CheckBox", ThemeTokens.Parchment);
        theme.SetColor("font_hover_color", "CheckBox", ThemeTokens.GoldLight);
        theme.SetColor("font_pressed_color", "CheckBox", ThemeTokens.GoldLight);
        theme.SetColor("font_focus_color", "CheckBox", ThemeTokens.GoldLight);

        theme.SetStylebox("panel", "PanelContainer", Box(ThemeTokens.Wood, ThemeTokens.GoldDark, 2, 12, 3));

        theme.SetFont("normal_font", "RichTextLabel", BodyFont);
        theme.SetFont("mono_font", "RichTextLabel", PixelFont);
        theme.SetColor("default_color", "RichTextLabel", ThemeTokens.Parchment);
        theme.SetFontSize("normal_font_size", "RichTextLabel", 16);

        theme.SetStylebox("panel", "PopupMenu", Box(ThemeTokens.WoodDark, ThemeTokens.Gold, 2, 6, 3));
        theme.SetFont("font", "PopupMenu", BodyFont);
        theme.SetFontSize("font_size", "PopupMenu", 15);
        theme.SetColor("font_color", "PopupMenu", ThemeTokens.Parchment);
        theme.SetColor("font_hover_color", "PopupMenu", ThemeTokens.GoldLight);

        return theme;
    }
}
