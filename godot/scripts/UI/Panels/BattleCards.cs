using System;
using System.Collections.Generic;
using Godot;
using TacticsDnd.Logic;
using TacticsDnd.Models;
using TacticsDnd.UI;
using TacticsDnd.UI.Components;

namespace TacticsDnd.UI.Panels;

/// <summary>
/// 旧版卡片表面（WeaponCard / SpellCard / EquipmentCard 共用）：
/// 深木底 + 1px #4a3a28 边 + 3px 金色左强调条；悬停时边/强调条变亮金、底色变为 #2d2218。
/// </summary>
public partial class CardSurface : PanelContainer
{
    private static readonly Color NormalBg = ThemeTokens.WoodDark;
    private static readonly Color HoverBg = Color.FromHtml("#2d2218");
    private static readonly Color NormalBorder = Color.FromHtml("#4a3a28");
    private static readonly Color NormalAccent = ThemeTokens.GoldDark;
    private static readonly Color FoggedBg = Color.FromHtml("#1c1a16");
    private static readonly Color FoggedBorder = Color.FromHtml("#3e3830");
    private static readonly Color FoggedAccent = Color.FromHtml("#5d5444");

    private ColorRect? _accent;
    private bool _fogged;
    private bool _hovered;

    public void Initialize(Control content, bool fogged = false)
    {
        _fogged = fogged;
        SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        var row = new HBoxContainer
        {
            SizeFlagsHorizontal = Control.SizeFlags.ExpandFill,
            MouseFilter = MouseFilterEnum.Ignore,
        };
        row.AddThemeConstantOverride("separation", 0);
        _accent = new ColorRect
        {
            CustomMinimumSize = new Vector2(3, 0),
            MouseFilter = MouseFilterEnum.Ignore,
        };
        row.AddChild(_accent);
        var margin = PixelUi.Margin(8, 7, 8, 7);
        margin.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        margin.MouseFilter = MouseFilterEnum.Ignore;
        content.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        margin.AddChild(content);
        row.AddChild(margin);
        MouseFilter = MouseFilterEnum.Ignore;
        AddChild(row);
        ApplyStyle();
    }

    public void SetHovered(bool hovered)
    {
        if (_hovered == hovered) return;
        _hovered = hovered;
        ApplyStyle();
    }

    private void ApplyStyle()
    {
        var bg = _fogged ? FoggedBg : _hovered ? HoverBg : NormalBg;
        var border = _fogged ? FoggedBorder : _hovered ? ThemeTokens.Gold : NormalBorder;
        AddThemeStyleboxOverride("panel", TacticsTheme.Box(bg, border, 1, 0));
        if (_accent != null)
        {
            _accent.Color = _fogged ? FoggedAccent : _hovered ? ThemeTokens.Gold : NormalAccent;
        }
    }
}

/// <summary>可点击的卡片选项：透明底座 + 卡片 + 可选禁用原因；悬停高亮卡片，禁用时整体 48% 透明。</summary>
public partial class ChoiceCardControl : PanelContainer
{
    public Action? Activated;
    public bool Disabled { get; private set; }
    private CardSurface? _card;

    public void Initialize(CardSurface card, bool disabled, Action onPressed, Control? footer = null)
    {
        _card = card;
        Disabled = disabled;
        Activated = onPressed;
        AddThemeStyleboxOverride("panel", new StyleBoxEmpty());
        SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        MouseFilter = MouseFilterEnum.Stop;
        MouseDefaultCursorShape = disabled ? Control.CursorShape.Arrow : Control.CursorShape.PointingHand;
        FocusMode = Control.FocusModeEnum.None;
        var box = PixelUi.VBox(3);
        box.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        box.MouseFilter = MouseFilterEnum.Ignore;
        card.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        box.AddChild(card);
        if (footer != null)
        {
            footer.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
            box.AddChild(footer);
        }
        AddChild(box);
        MakeMouseTransparent(card);
        if (footer != null) MakeMouseTransparent(footer);
        if (disabled)
        {
            Modulate = new Color(1, 1, 1, 0.48f);
        }
        MouseEntered += () =>
        {
            if (!Disabled) _card?.SetHovered(true);
        };
        MouseExited += () =>
        {
            if (!Disabled) _card.SetHovered(false);
        };
    }

    public override void _GuiInput(InputEvent @event)
    {
        if (Disabled) return;
        if (@event is InputEventMouseButton { Pressed: true, ButtonIndex: MouseButton.Left })
        {
            Activated?.Invoke();
            AcceptEvent();
        }
    }

    internal static void MakeMouseTransparent(Node node)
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

/// <summary>紧凑物品行：左单色图标、名称、右端持有数量；不可用时灰色且不响应点击。</summary>
public partial class ItemRowControl : PanelContainer
{
    private static readonly Color NormalBg = ThemeTokens.WoodDark;
    private static readonly Color HoverBg = Color.FromHtml("#2d2218");
    private static readonly Color NormalBorder = Color.FromHtml("#4a3a28");
    public bool Disabled { get; private set; }
    private Action? _onPressed;
    private bool _hovered;

    public void Initialize(Control icon, string name, int quantity, bool disabled, Action onPressed, string? tooltip)
    {
        Disabled = disabled;
        _onPressed = onPressed;
        SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        MouseFilter = MouseFilterEnum.Stop;
        MouseDefaultCursorShape = disabled ? Control.CursorShape.Arrow : Control.CursorShape.PointingHand;
        FocusMode = Control.FocusModeEnum.None;
        if (!string.IsNullOrEmpty(tooltip)) TooltipText = tooltip;
        var row = new HBoxContainer { SizeFlagsHorizontal = Control.SizeFlags.ExpandFill };
        row.AddThemeConstantOverride("separation", 8);
        row.MouseFilter = MouseFilterEnum.Ignore;
        icon.MouseFilter = MouseFilterEnum.Ignore;
        icon.SizeFlagsVertical = Control.SizeFlags.ShrinkCenter;
        row.AddChild(icon);
        var label = PixelUi.Label(name, 11, ThemeTokens.Parchment, wrap: true);
        label.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        label.SizeFlagsVertical = Control.SizeFlags.ShrinkCenter;
        label.MouseFilter = MouseFilterEnum.Ignore;
        row.AddChild(label);
        var qty = PixelUi.Label($"×{quantity}", 10, ThemeTokens.GoldLight, pixel: true);
        qty.SizeFlagsVertical = Control.SizeFlags.ShrinkCenter;
        qty.MouseFilter = MouseFilterEnum.Ignore;
        row.AddChild(qty);
        AddChild(row);
        ApplyStyle();
        if (disabled) Modulate = new Color(1, 1, 1, 0.48f);
        MouseEntered += () =>
        {
            if (Disabled) return;
            _hovered = true;
            ApplyStyle();
        };
        MouseExited += () =>
        {
            if (Disabled) return;
            _hovered = false;
            ApplyStyle();
        };
    }

    private void ApplyStyle()
    {
        var sb = TacticsTheme.Box(_hovered ? HoverBg : NormalBg, _hovered ? ThemeTokens.Gold : NormalBorder, 1, 0);
        sb.ContentMarginLeft = 8;
        sb.ContentMarginRight = 8;
        sb.ContentMarginTop = 6;
        sb.ContentMarginBottom = 6;
        AddThemeStyleboxOverride("panel", sb);
    }

    public override void _GuiInput(InputEvent @event)
    {
        if (Disabled) return;
        if (@event is InputEventMouseButton { Pressed: true, ButtonIndex: MouseButton.Left })
        {
            _onPressed?.Invoke();
            AcceptEvent();
        }
    }
}

/// <summary>旧版战斗卡片的共享构建器（WeaponCard / SpellCard / EquipmentCard 与像素标签）。</summary>
public static class BattleCards
{
    private static readonly Color CardBorder = Color.FromHtml("#4a3a28");
    private static readonly Color StatLabelColor = Color.FromHtml("#a89573");
    private static readonly Color DetailColor = Color.FromHtml("#c4b594");
    private static readonly Color WeaponStatLabel = Color.FromHtml("#8f816a");
    private static readonly Color AttackBonusColor = Color.FromHtml("#f0c75e");
    private static readonly Color DisabledReasonColor = Color.FromHtml("#e08a7a");
    private static readonly Color SpellSubColor = Color.FromHtml("#a89573");
    private static readonly Color SpellDescColor = Color.FromHtml("#c4b594");

    private static readonly Dictionary<string, string> SlotLabels = new()
    {
        ["armor"] = "护甲", ["shield"] = "盾牌", ["mainHand"] = "主手", ["offHand"] = "副手",
        ["ring1"] = "戒指 1", ["ring2"] = "戒指 2", ["amulet"] = "护符", ["other"] = "其它",
    };

    public static string SlotLabel(string slot) => SlotLabels.TryGetValue(slot, out var label) ? label : slot;

    private static string ShortId(string id)
    {
        var idx = id.LastIndexOf('.');
        return idx >= 0 ? id[(idx + 1)..] : id;
    }

    public static CardSurface Wrap(Control content, bool fogged = false)
    {
        var surface = new CardSurface();
        surface.Initialize(content, fogged);
        return surface;
    }

    public static Control BuildMonochromeItemIcon(PackAssetResolver? assets, string? iconKey, string? category, int size = 26)
    {
        var tint = Color.FromHtml("#ead7a7");
        var texture = assets?.Resolve(iconKey);
        if (texture != null)
        {
            return new TextureRect
            {
                Texture = texture,
                CustomMinimumSize = new Vector2(size, size),
                ExpandMode = TextureRect.ExpandModeEnum.IgnoreSize,
                StretchMode = TextureRect.StretchModeEnum.KeepAspectCentered,
                TextureFilter = CanvasItem.TextureFilterEnum.Nearest,
                Modulate = tint,
                MouseFilter = Control.MouseFilterEnum.Ignore,
            };
        }
        var glyph = category switch
        {
            "consumable" => "药",
            "weapon" => "刃",
            "armor" or "shield" => "甲",
            _ => "物",
        };
        var label = PixelUi.Label(glyph, size >= 24 ? 14 : 11, tint, pixel: true);
        label.CustomMinimumSize = new Vector2(size, size);
        label.HorizontalAlignment = HorizontalAlignment.Center;
        label.VerticalAlignment = VerticalAlignment.Center;
        label.MouseFilter = Control.MouseFilterEnum.Ignore;
        return label;
    }

    public static ChoiceCardControl BuildChoiceCard(
        CardSurface card,
        bool disabled,
        Action onPressed,
        string? disabledReason = null)
    {
        Control? footer = null;
        if (disabled && !string.IsNullOrEmpty(disabledReason))
        {
            footer = PixelUi.Label(disabledReason, 9, DisabledReasonColor, pixel: true, wrap: true);
            footer.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        }
        var choice = new ChoiceCardControl();
        choice.Initialize(card, disabled, onPressed, footer);
        return choice;
    }

    public static Control BuildDisabledReason(string text)
    {
        var label = PixelUi.Label(text, 9, DisabledReasonColor, pixel: true, wrap: true);
        label.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        return label;
    }

    public static Control BuildTag(string text, Color? color = null)
    {
        var panel = new PanelContainer { SizeFlagsHorizontal = Control.SizeFlags.ShrinkBegin };
        var sb = TacticsTheme.Box(ThemeTokens.Ink, CardBorder, 1, 0);
        sb.ContentMarginLeft = 6;
        sb.ContentMarginRight = 6;
        sb.ContentMarginTop = 2;
        sb.ContentMarginBottom = 2;
        panel.AddThemeStyleboxOverride("panel", sb);
        panel.AddChild(PixelUi.Label(text, 10, color ?? ThemeTokens.ParchmentDim, pixel: true));
        return panel;
    }

    public static HFlowContainer Flow(int separation)
    {
        var flow = new HFlowContainer { SizeFlagsHorizontal = Control.SizeFlags.ExpandFill };
        flow.AddThemeConstantOverride("h_separation", separation);
        flow.AddThemeConstantOverride("v_separation", separation);
        return flow;
    }

    // ---------------- 武器卡片 ----------------

    public static CardSurface BuildWeaponCard(DerivedWeaponBase weapon, string mode = "detailed")
    {
        var content = PixelUi.VBox(4);
        content.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;

        var head = PixelUi.HBox(8);
        head.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        var name = PixelUi.Label(weapon.Name, 11, ThemeTokens.GoldLight, pixel: true, wrap: true);
        name.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        head.AddChild(name);
        var bonus = PixelUi.Label($"攻击 {CombatText.FormatSigned(weapon.AttackBonus.Final)}", 10, AttackBonusColor, pixel: true);
        bonus.SizeFlagsVertical = Control.SizeFlags.ShrinkBegin;
        bonus.TooltipText = "攻击加值";
        head.AddChild(bonus);
        content.AddChild(head);

        var statsMargin = PixelUi.Margin(0, 5, 0, 4);
        statsMargin.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        var stats = new GridContainer
        {
            Columns = 2,
            SizeFlagsHorizontal = Control.SizeFlags.ExpandFill,
        };
        stats.AddThemeConstantOverride("h_separation", 8);
        stats.AddThemeConstantOverride("v_separation", 4);
        stats.AddChild(BuildWeaponStat("伤害", CombatText.FormatDamage(weapon)));
        stats.AddChild(BuildWeaponStat("范围", $"{CombatText.FormatRange(weapon)} · {CombatText.WeaponKindLabel(weapon.Kind, weapon.Method)}"));
        statsMargin.AddChild(stats);
        content.AddChild(statsMargin);

        if (weapon.Properties.Count > 0 || !string.IsNullOrEmpty(weapon.Mastery))
        {
            var traitsMargin = PixelUi.Margin(0, 4, 0, 4);
            traitsMargin.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
            var traits = Flow(4);
            foreach (var property in weapon.Properties)
            {
                traits.AddChild(BuildTag(CombatText.WeaponPropertyLabel(property)));
            }
            if (!string.IsNullOrEmpty(weapon.Mastery))
            {
                traits.AddChild(BuildTag($"精通：{weapon.Mastery}", ThemeTokens.GoldLight));
            }
            traitsMargin.AddChild(traits);
            content.AddChild(traitsMargin);
        }

        if (weapon.Effects.Count > 0)
        {
            var entries = new List<(string Name, string? Detail)>();
            foreach (var effect in weapon.Effects)
            {
                entries.Add((string.IsNullOrEmpty(effect.Name) ? ShortId(effect.Id) : effect.Name, effect.Description));
            }
            var effectsMargin = PixelUi.Margin(0, 5, 0, 0);
            effectsMargin.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
            effectsMargin.AddChild(mode == "detailed" ? BuildDetailedEntries(entries) : BuildEntryTags(entries));
            content.AddChild(effectsMargin);
        }
        return Wrap(content);
    }

    private static Control BuildWeaponStat(string labelText, string valueText)
    {
        var box = PixelUi.VBox(1);
        box.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        box.AddChild(PixelUi.Label(labelText, 8, WeaponStatLabel, pixel: true));
        var value = PixelUi.Label(valueText, 11, ThemeTokens.Parchment, wrap: true);
        value.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        box.AddChild(value);
        return box;
    }

    // ---------------- 法术卡片 ----------------

    public static CardSurface BuildSpellCard(
        SpellOption spell,
        string? title = null,
        Control? right = null,
        string? subtitle = null,
        bool showDescription = false,
        bool headingH4 = false)
    {
        var content = PixelUi.VBox(0);
        content.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;

        var head = PixelUi.HBox(8);
        head.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        var titleLabel = PixelUi.Label(title ?? spell.Name, headingH4 ? 12 : 11, ThemeTokens.GoldLight, pixel: true, wrap: true);
        titleLabel.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        head.AddChild(titleLabel);
        if (right != null)
        {
            right.SizeFlagsVertical = Control.SizeFlags.ShrinkBegin;
            ChoiceCardControl.MakeMouseTransparent(right);
            head.AddChild(right);
        }
        content.AddChild(head);

        var subtitleText = subtitle ?? $"{CombatText.SpellSchoolLabel(spell.School)} · 施法时间 {CombatText.CastingTimeLabel(spell)}";
        if (!string.IsNullOrEmpty(subtitleText))
        {
            var subMargin = PixelUi.Margin(0, 2, 0, 0);
            subMargin.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
            var sub = PixelUi.Label(subtitleText, 10, SpellSubColor, wrap: true);
            sub.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
            subMargin.AddChild(sub);
            content.AddChild(subMargin);
        }
        if (showDescription && !string.IsNullOrEmpty(spell.Description))
        {
            var descMargin = PixelUi.Margin(0, 3, 0, 0);
            descMargin.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
            var desc = PixelUi.Label(spell.Description!, 11, SpellDescColor, wrap: true);
            desc.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
            descMargin.AddChild(desc);
            content.AddChild(descMargin);
        }

        var statsMargin = PixelUi.Margin(0, 5, 0, 4);
        statsMargin.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        var stats = new GridContainer
        {
            Columns = 3,
            SizeFlagsHorizontal = Control.SizeFlags.ExpandFill,
        };
        stats.AddThemeConstantOverride("h_separation", 8);
        stats.AddThemeConstantOverride("v_separation", 4);
        stats.AddChild(BuildSpellStat("目标", CombatText.SpellTargetLabel(spell)));
        stats.AddChild(BuildSpellStat("约束", CombatText.SpellConstraintLabel(spell)));
        stats.AddChild(BuildSpellStat("持续", CombatText.SpellDurationLabel(spell)));
        statsMargin.AddChild(stats);
        content.AddChild(statsMargin);

        return Wrap(content);
    }

    private static Control BuildSpellStat(string labelText, string valueText)
    {
        var box = PixelUi.VBox(1);
        box.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        box.AddChild(PixelUi.Label(labelText, 8, WeaponStatLabel, pixel: true));
        var value = PixelUi.Label(valueText, 11, ThemeTokens.Parchment, wrap: true);
        value.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        box.AddChild(value);
        return box;
    }

    // ---------------- 装备卡片 ----------------

    public static CardSurface BuildEquipmentCard(DerivedEquipment item, string mode = "detailed")
    {
        var content = PixelUi.VBox(4);
        content.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;

        var head = PixelUi.HBox(8);
        head.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        var name = PixelUi.Label(item.Name, 11, ThemeTokens.GoldLight, pixel: true, wrap: true);
        name.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        head.AddChild(name);
        var slot = PixelUi.Label(SlotLabel(item.Slot), 9, StatLabelColor, pixel: true);
        slot.SizeFlagsVertical = Control.SizeFlags.ShrinkBegin;
        head.AddChild(slot);
        content.AddChild(head);

        var entries = new List<(string Name, string? Detail)>();
        foreach (var effect in item.Effects)
        {
            entries.Add((string.IsNullOrEmpty(effect.Name) ? ShortId(effect.Id) : effect.Name, effect.Description));
        }
        foreach (var modifier in item.Modifiers)
        {
            var summary = CombatText.ModifierSummary(modifier);
            entries.Add((summary.Name, summary.Detail));
        }
        if (entries.Count > 0)
        {
            content.AddChild(mode == "detailed" ? BuildDetailedEntries(entries) : BuildEntryTags(entries));
        }
        return Wrap(content);
    }

    public static CardSurface BuildFoggedEquipmentCard(string itemName, string slot)
    {
        var content = PixelUi.VBox(4);
        content.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        var head = PixelUi.HBox(8);
        head.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        var name = PixelUi.Label(itemName, 11, Color.FromHtml("#a9a391"), pixel: true, wrap: true);
        name.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        name.Modulate = new Color(1, 1, 1, 0.82f);
        head.AddChild(name);
        var slotLabel = PixelUi.Label(SlotLabel(slot), 9, StatLabelColor, pixel: true);
        slotLabel.SizeFlagsVertical = Control.SizeFlags.ShrinkBegin;
        head.AddChild(slotLabel);
        content.AddChild(head);
        content.AddChild(PixelUi.Muted("细节无法辨认", 11));
        return Wrap(content, fogged: true);
    }

    public static Control BuildDetailedEntries(IReadOnlyList<(string Name, string? Detail)> entries)
    {
        var list = PixelUi.VBox(4);
        list.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        foreach (var (nameText, detailText) in entries)
        {
            var row = new PanelContainer { SizeFlagsHorizontal = Control.SizeFlags.ExpandFill };
            var sb = TacticsTheme.Box(new Color(0, 0, 0, 0.18f), ThemeTokens.GoldDark, 0, 0);
            sb.BorderWidthLeft = 2;
            sb.ContentMarginLeft = 5;
            sb.ContentMarginRight = 5;
            sb.ContentMarginTop = 3;
            sb.ContentMarginBottom = 3;
            row.AddThemeStyleboxOverride("panel", sb);
            var box = PixelUi.VBox(1);
            box.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
            var nameLabel = PixelUi.Label(nameText, 10, ThemeTokens.Parchment, pixel: true, wrap: true);
            nameLabel.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
            box.AddChild(nameLabel);
            if (!string.IsNullOrEmpty(detailText))
            {
                var detailLabel = PixelUi.Label(detailText!, 11, DetailColor, wrap: true);
                detailLabel.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
                box.AddChild(detailLabel);
            }
            row.AddChild(box);
            list.AddChild(row);
        }
        return list;
    }

    public static Control BuildEntryTags(IReadOnlyList<(string Name, string? Detail)> entries)
    {
        var flow = Flow(4);
        foreach (var (nameText, _) in entries)
        {
            flow.AddChild(BuildTag(nameText));
        }
        return flow;
    }
}
