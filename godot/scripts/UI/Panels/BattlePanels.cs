using System;
using System.Collections.Generic;
using System.Linq;
using Godot;
using TacticsDnd.Board;
using TacticsDnd.Logic;
using TacticsDnd.Models;
using TacticsDnd.Net;
using TacticsDnd.UI;
using TacticsDnd.UI.Components;

namespace TacticsDnd.UI.Panels;

public sealed class BattleCallbacks
{
    public Action<string>? SelectUnit { get; init; }
    public Action<string>? SelectAttackOption { get; init; }
    public Action<int>? SelectItemOption { get; init; }
    public Action<int>? SelectSpellOption { get; init; }
    public Action<int>? SelectSpellSlot { get; init; }
    public Action<int>? SetAxisDeg { get; init; }
    public Action<CellPos>? ToggleSpellAim { get; init; }
    public Action? ConfirmAttack { get; init; }
    public Action? ConfirmSpell { get; init; }
    public Action? ConfirmItem { get; init; }
    public Action? ConfirmMove { get; init; }
    public Action? EnterAttack { get; init; }
    public Action? EnterSpell { get; init; }
    public Action? EnterItem { get; init; }
    public Action<CellPos>? ToggleItemAim { get; init; }
    public Action<int>? SetItemAxisDeg { get; init; }
    public Action? EndTurn { get; init; }
    public Action? Resync { get; init; }
    public Action? Cancel { get; init; }
    public Action<ChoicePreview?>? HoverPreview { get; init; }
    public Action<string>? Respond { get; init; }
    public Action? BackToMenu { get; init; }
    public Action<string>? SetEquipmentMode { get; init; }
}

public static class BattlePanels
{
    private readonly record struct FactionPalette(Color Bg, Color Border, Color Text, Color Accent);

    private static readonly FactionPalette PartyPalette = new(
        Color.FromHtml("#1d2b1a"), Color.FromHtml("#4f6d43"), Color.FromHtml("#c5e2b1"), Color.FromHtml("#9fd08a"));
    private static readonly FactionPalette EnemyPalette = new(
        Color.FromHtml("#321b1b"), Color.FromHtml("#7a3a3a"), Color.FromHtml("#edb3a7"), Color.FromHtml("#e8887d"));
    private static readonly FactionPalette[] FactionTones =
    {
        new(Color.FromHtml("#1f2633"), Color.FromHtml("#465b7c"), Color.FromHtml("#bdd4ee"), Color.FromHtml("#92b7e8")),
        new(Color.FromHtml("#2b2416"), Color.FromHtml("#6c5a31"), Color.FromHtml("#e5d19e"), Color.FromHtml("#d7bb71")),
        new(Color.FromHtml("#241f33"), Color.FromHtml("#55477c"), Color.FromHtml("#d2c3f0"), Color.FromHtml("#b49de8")),
        new(Color.FromHtml("#1b2a28"), Color.FromHtml("#3f6f68"), Color.FromHtml("#b7e0d8"), Color.FromHtml("#8ccfc3")),
    };

    private static readonly Color HintTextColor = Color.FromHtml("#a89573");
    private static readonly Color MutedSmallColor = Color.FromHtml("#b5a483");
    private static readonly Color PixelErrorColor = Color.FromHtml("#f0a197");
    private static readonly Color SpellRingColor = Color.FromHtml("#f0c75e");
    private static readonly Color ChoiceBorderColor = Color.FromHtml("#4a3a28");
    private static readonly Color ChoiceHoverBg = Color.FromHtml("#33291a");

    private static FactionPalette PaletteFor(string faction)
    {
        if (faction == "party") return PartyPalette;
        if (faction == "enemy") return EnemyPalette;
        uint hash = 0;
        for (var i = 0; i < faction.Length; i++)
        {
            var codePoint = char.ConvertToUtf32(faction, i);
            if (char.IsHighSurrogate(faction[i]) && i + 1 < faction.Length) i += 1;
            hash = unchecked(hash * 31u + (uint)codePoint);
        }
        return FactionTones[hash % 4u];
    }

    private static Button ActionButton(string text, bool primary, bool danger, bool disabled, Action onPressed)
    {
        var variant = primary ? ButtonVariant.Primary : danger ? ButtonVariant.Danger : ButtonVariant.Normal;
        var button = PixelUi.MakeButton(text, variant, 34);
        button.Disabled = disabled;
        button.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        button.Pressed += onPressed;
        return button;
    }

    public static Control VictoryObjectiveCard(TacticsDnd.Content.VictoryObjective? objective)
    {
        var row = PixelUi.HBox(6);
        row.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        var mark = PixelUi.Label("◆", 10, ThemeTokens.GoldLight, pixel: true);
        mark.SizeFlagsVertical = Control.SizeFlags.ShrinkBegin;
        row.AddChild(mark);
        var text = PixelUi.Label(Objectives.Describe(objective), 12, ThemeTokens.Parchment, pixel: true, wrap: true);
        text.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        row.AddChild(text);
        var body = PixelUi.Margin(10, 8, 10, 8);
        body.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        body.AddChild(row);
        return PixelPanelFactory.Build("胜利目标", body, scrollable: false, padding: 0);
    }

    public static Control BuildInitiative(GameSession session, BattleCallbacks c)
    {
        var snapshot = session.Snapshot;
        var activeId = snapshot?.ActiveActorId;
        var box = PixelUi.VBox(4);
        if (snapshot == null)
        {
            box.AddChild(PixelUi.Muted("等待先攻快照…", 13));
            return PixelPanelFactory.Build("先攻进度", box, scrollable: false, padding: 8);
        }
        var known = new HashSet<string>();
        if (session.Fog != null)
        {
            foreach (var id in session.Fog.KnownInitiative) known.Add(id);
        }
        else
        {
            foreach (var id in snapshot.Order) known.Add(id);
        }
        var sheets = new Dictionary<string, DerivedSheet>();
        foreach (var sheet in session.Sheets) sheets[sheet.UnitId] = sheet;
        var index = 0;
        foreach (var unitId in snapshot.Order)
        {
            var unit = snapshot.FindUnit(unitId);
            if (unit == null) continue;
            if (!session.ShowAllInitiative && !known.Contains(unitId)) continue;
            index++;
            var fogEntry = FogLogic.FogUnitEntry(session.Fog, unitId);
            var isParty = unit.Faction == "party";
            var remembered = !session.FullVision && !isParty && (fogEntry == null || fogEntry.Knowledge == "remembered");
            var name = fogEntry != null && fogEntry.Knowledge == "remembered" ? fogEntry.Profile.Name : unit.Name;
            var maxHp = sheets.TryGetValue(unitId, out var sheet) ? sheet.MaxHp.Final : unit.BaseMaxHp;
            var ratio = isParty && maxHp > 0 ? Mathf.Clamp(unit.Hp / (float)maxHp, 0f, 1f) : 0f;
            var status = fogEntry?.Profile?.Status ?? unit.Status;
            var palette = PaletteFor(unit.Faction);
            var row = new InitiativeRowControl();
            row.Initialize(
                index,
                name,
                isParty,
                unitId == activeId,
                status != "active",
                remembered,
                ratio,
                unit.Hp,
                maxHp,
                palette.Bg,
                palette.Border,
                palette.Text,
                palette.Accent,
                remembered ? "最后目击 · 点击查看" : "点击选中",
                () => c.SelectUnit?.Invoke(unitId));
            box.AddChild(row);
        }
        if (box.GetChildCount() == 0)
        {
            box.AddChild(PixelUi.Muted("当前视野内无已知单位。", 12));
        }
        var titleRow = PixelUi.HBox(5);
        titleRow.AddChild(PixelUi.Label("先攻进度", 12, ThemeTokens.GoldLight, pixel: true));
        titleRow.AddChild(PixelUi.Label($"第 {snapshot.Round} 轮", 12, MutedSmallColor, pixel: true));
        return PixelPanelFactory.Build("先攻进度", box, scrollable: false, padding: 8, titleControl: titleRow);
    }

    public static Control BuildActionBar(GameSession session, BattleCallbacks c, bool showHints)
    {
        var legal = session.Legal;
        var actorAvailable = FogLogic.ActorVisible(legal?.ActorId, session.Fog, session.FullVision);
        var locked = session.Prompt != null;
        var busy = session.Busy;
        var disabled = busy || locked;
        var canMove = actorAvailable && !string.IsNullOrEmpty(legal?.ActorId) && legal!.MoveCells.Count > 0;
        var movePending = session.InteractionMode == InteractionMode.Inspect && session.MovePreview != null;
        var canAttack = false;
        var canCast = false;
        var canItems = false;
        var canEnd = actorAvailable && legal?.CanEndTurn == true;
        if (legal != null)
        {
            canItems = actorAvailable && legal.ItemOptions.Count > 0;
            foreach (var option in legal.AttackOptions)
            {
                if (option.Available && option.Aims.Count > 0) { canAttack = true; break; }
            }
            canAttack = actorAvailable && !string.IsNullOrEmpty(legal.ActorId) && canAttack;
            foreach (var option in legal.SpellOptions)
            {
                if (option.Available) { canCast = true; break; }
            }
            canCast = actorAvailable && canCast;
        }
        var hints = showHints;
        var box = PixelUi.VBox(8);
        var row1 = PixelUi.HBox(6);
        row1.AddChild(ActionButton($"移动{(hints ? " [M]" : "")}", false, false, disabled || !canMove || !movePending, () => c.ConfirmMove?.Invoke()));
        row1.AddChild(ActionButton($"攻击{(hints ? " [A]" : "")}", false, false, disabled || !canAttack, () => c.EnterAttack?.Invoke()));
        row1.AddChild(ActionButton($"施法{(hints ? " [C]" : "")}", false, false, disabled || !canCast, () => c.EnterSpell?.Invoke()));
        row1.AddChild(ActionButton($"物品{(hints ? " [I]" : "")}", false, false, disabled || !canItems, () => c.EnterItem?.Invoke()));
        box.AddChild(row1);
        var row2 = PixelUi.HBox(6);
        row2.AddChild(ActionButton($"结束回合{(hints ? " [E]" : "")}", true, false, disabled || !canEnd, () => c.EndTurn?.Invoke()));
        row2.AddChild(ActionButton("重同步", false, false, busy, () => c.Resync?.Invoke()));
        if (session.InteractionMode != InteractionMode.Inspect || movePending)
        {
            row2.AddChild(ActionButton("取消", false, true, busy, () => c.Cancel?.Invoke()));
        }
        box.AddChild(row2);
        if (!string.IsNullOrEmpty(session.Notice))
        {
            box.AddChild(PixelUi.Label(session.Notice, 13, ThemeTokens.Danger, wrap: true));
        }
        return box;
    }

    private static Control WrapSpellDetail(Control content)
    {
        var root = PixelUi.VBox(0);
        root.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        root.AddChild(PixelUi.HLine(Color.FromHtml("#3a2c20")));
        var margin = PixelUi.Margin(0, 8, 0, 0);
        margin.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        content.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        margin.AddChild(content);
        root.AddChild(margin);
        return root;
    }

    private static Control ButtonRow(params Control[] buttons)
    {
        var row = PixelUi.HBox(8);
        row.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        foreach (var button in buttons)
        {
            row.AddChild(button);
        }
        var margin = PixelUi.Margin(0, 10, 0, 0);
        margin.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        margin.AddChild(row);
        return margin;
    }

    private static Button SlotOptionButton(string text, bool selected, bool disabled, string? tooltip, Action onPressed)
    {
        var button = new Button
        {
            Text = text,
            FocusMode = Control.FocusModeEnum.None,
            Disabled = disabled,
        };
        button.AddThemeFontOverride("font", TacticsTheme.PixelFont);
        button.AddThemeFontSizeOverride("font_size", 9);
        StyleBoxFlat Box(Color bg, Color border)
        {
            var sb = TacticsTheme.Box(bg, border, 1, 0);
            sb.ContentMarginLeft = 7;
            sb.ContentMarginRight = 7;
            sb.ContentMarginTop = 4;
            sb.ContentMarginBottom = 4;
            return sb;
        }
        if (selected)
        {
            var selectedBg = Color.FromHtml("#33291a");
            button.AddThemeStyleboxOverride("normal", Box(selectedBg, ThemeTokens.Gold));
            button.AddThemeStyleboxOverride("hover", Box(selectedBg, ThemeTokens.Gold));
            button.AddThemeStyleboxOverride("pressed", Box(selectedBg, ThemeTokens.GoldLight));
            button.AddThemeStyleboxOverride("disabled", Box(selectedBg, ThemeTokens.Gold));
            button.AddThemeColorOverride("font_color", ThemeTokens.GoldLight);
            button.AddThemeColorOverride("font_hover_color", ThemeTokens.GoldLight);
            button.AddThemeColorOverride("font_pressed_color", ThemeTokens.GoldLight);
        }
        else
        {
            button.AddThemeStyleboxOverride("normal", Box(ThemeTokens.Ink, ChoiceBorderColor));
            button.AddThemeStyleboxOverride("hover", Box(ThemeTokens.Ink, ThemeTokens.GoldDark));
            button.AddThemeStyleboxOverride("pressed", Box(ChoiceHoverBg, ThemeTokens.Gold));
            button.AddThemeStyleboxOverride("disabled", Box(ThemeTokens.Ink, ChoiceBorderColor));
            button.AddThemeColorOverride("font_color", ThemeTokens.ParchmentDim);
            button.AddThemeColorOverride("font_hover_color", ThemeTokens.GoldLight);
            button.AddThemeColorOverride("font_pressed_color", ThemeTokens.GoldLight);
        }
        button.AddThemeColorOverride("font_disabled_color", ThemeTokens.ParchmentDim);
        button.AddThemeColorOverride("font_focus_color", selected ? ThemeTokens.GoldLight : ThemeTokens.ParchmentDim);
        button.AddThemeStyleboxOverride("focus", new StyleBoxEmpty());
        if (disabled)
        {
            button.Modulate = new Color(1, 1, 1, 0.45f);
        }
        if (!string.IsNullOrEmpty(tooltip))
        {
            button.TooltipText = tooltip;
        }
        button.Pressed += onPressed;
        return button;
    }

    private static Button TargetChipButton(string text, Action onPressed)
    {
        var button = new Button
        {
            Text = text,
            AutowrapMode = TextServer.AutowrapMode.WordSmart,
            SizeFlagsHorizontal = Control.SizeFlags.ExpandFill,
            FocusMode = Control.FocusModeEnum.None,
        };
        button.AddThemeFontOverride("font", TacticsTheme.PixelFont);
        button.AddThemeFontSizeOverride("font_size", 10);
        StyleBoxFlat Box(Color border)
        {
            var sb = TacticsTheme.Box(Color.FromHtml("#33291a"), border, 1, 0);
            sb.ContentMarginLeft = 7;
            sb.ContentMarginRight = 7;
            sb.ContentMarginTop = 4;
            sb.ContentMarginBottom = 4;
            return sb;
        }
        button.AddThemeStyleboxOverride("normal", Box(ThemeTokens.Gold));
        button.AddThemeStyleboxOverride("hover", Box(ThemeTokens.GoldLight));
        button.AddThemeStyleboxOverride("pressed", Box(ThemeTokens.GoldLight));
        button.AddThemeStyleboxOverride("focus", new StyleBoxEmpty());
        button.AddThemeColorOverride("font_color", ThemeTokens.GoldLight);
        button.AddThemeColorOverride("font_hover_color", ThemeTokens.GoldLight);
        button.AddThemeColorOverride("font_pressed_color", ThemeTokens.GoldLight);
        button.Pressed += onPressed;
        return button;
    }

    private static string RingLabel(SpellOption option) =>
        option.BaseLevel == 0 ? "戏法" : $"{option.BaseLevel} 环";

    private static string? AvailableLevelsLabel(SpellOption option)
    {
        var levels = new SortedSet<int>();
        foreach (var slot in option.SlotOptions)
        {
            if (slot.Available && slot.SlotLevel > 0) levels.Add(slot.SlotLevel);
        }
        if (levels.Count == 0) return null;
        return "可选 " + string.Join(" / ", levels.Select(level => $"{level} 环"));
    }

    private static string CastLevelLabel(SpellSlotOption? slot)
    {
        if (slot == null) return "未选择环位";
        if (slot.SlotLevel == 0) return "戏法";
        return slot.Upcast > 0 ? $"{slot.SlotLevel} 环（升环 +{slot.Upcast}）" : $"{slot.SlotLevel} 环";
    }

    public static Control BuildWeaponSelect(GameSession session, BattleCallbacks c)
    {
        var box = PixelUi.VBox(8);
        box.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        box.AddChild(PixelUi.Label(
            "选择本次攻击使用的武器；确认后返回“选中对象”，在棋盘淡黄范围内点击任意格点作为请求落点（Esc 取消）。",
            11, HintTextColor, wrap: true));
        var legal = session.Legal;
        if (legal == null || legal.AttackOptions.Count == 0)
        {
            box.AddChild(PixelUi.Muted("当前没有可用的攻击动作。", 12));
            return box;
        }
        var list = PixelUi.VBox(6);
        list.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        foreach (var option in legal.AttackOptions)
        {
            var usable = option.Available && option.Aims.Count > 0;
            var actionId = option.ActionId;
            var preview = new ChoicePreview { Kind = "attack", ActionId = actionId };
            var card = BattleCards.BuildWeaponCard(option);
            var reason = usable ? null : CombatText.DisabledReasonLabel(option.DisabledReason);
            var choice = BattleCards.BuildChoiceCard(card, !usable, () => c.SelectAttackOption?.Invoke(actionId), reason);
            if (usable)
            {
                choice.MouseEntered += () => c.HoverPreview?.Invoke(preview);
                choice.MouseExited += () => c.HoverPreview?.Invoke(null);
            }
            list.AddChild(choice);
        }
        box.AddChild(list);
        return box;
    }

    public static Control BuildSpellSelect(GameSession session, BattleCallbacks c)
    {
        var box = PixelUi.VBox(8);
        box.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        box.AddChild(PixelUi.Label(
            "选择要施放的法术；确认后返回“选中对象”，在棋盘范围内点击任意请求目标点或落点（Esc 取消）。",
            11, HintTextColor, wrap: true));
        var legal = session.Legal;
        if (legal == null || legal.SpellOptions.Count == 0)
        {
            box.AddChild(PixelUi.Muted("当前没有可用的施法选项。", 12));
            return box;
        }
        var list = PixelUi.VBox(6);
        list.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        for (var i = 0; i < legal.SpellOptions.Count; i++)
        {
            var index = i;
            var option = legal.SpellOptions[i];
            var usable = option.Available;
            var preview = new ChoicePreview { Kind = "spell", OptionIndex = index };
            var ring = RingLabel(option);
            var levels = AvailableLevelsLabel(option);
            if (levels != null) ring += $" · {levels}";
            var right = PixelUi.Label(ring, 9, SpellRingColor, pixel: true);
            var card = BattleCards.BuildSpellCard(option, right: right, showDescription: true);
            var reason = usable ? null : CombatText.DisabledReasonLabel(option.DisabledReason);
            var choice = BattleCards.BuildChoiceCard(card, !usable, () => c.SelectSpellOption?.Invoke(index), reason);
            if (usable)
            {
                choice.MouseEntered += () => c.HoverPreview?.Invoke(preview);
                choice.MouseExited += () => c.HoverPreview?.Invoke(null);
            }
            list.AddChild(choice);
        }
        box.AddChild(list);
        return box;
    }

    public static Control BuildAttackPanel(GameSession session, BattleCallbacks c)
    {
        AttackOption? option = null;
        var legal = session.Legal;
        if (legal != null && session.AttackOptionId != null)
        {
            foreach (var entry in legal.AttackOptions)
            {
                if (entry.ActionId == session.AttackOptionId) { option = entry; break; }
            }
        }
        if (option == null)
        {
            var empty = PixelUi.VBox(8);
            empty.AddChild(PixelUi.Muted("请先在右栏“选择武器”。", 12));
            return empty;
        }
        AimOption? aim = null;
        if (session.AttackTarget != null)
        {
            foreach (var entry in option.Aims)
            {
                if (entry.Requested.ToCell().Same(session.AttackTarget)) { aim = entry; break; }
            }
        }
        var box = PixelUi.VBox(8);
        box.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        box.AddChild(PixelUi.Label($"{option.Name} · {CombatText.WeaponKindLabel(option.Kind, option.Method)}攻击", 12, ThemeTokens.GoldLight, pixel: true, wrap: true));
        box.AddChild(PixelUi.Label("点击任意淡黄色实线/虚线方格选取目标点", 11, HintTextColor, wrap: true));
        if (aim != null)
        {
            box.AddChild(PixelUi.Label($"目标点 {CombatText.FormatAimPoint(aim.Requested)}", 12, MutedSmallColor));
        }
        if (!option.Available)
        {
            box.AddChild(PixelUi.Label($"不可用：{CombatText.DisabledReasonLabel(option.DisabledReason)}", 13, PixelErrorColor, wrap: true));
        }
        box.AddChild(BattleCards.BuildWeaponCard(option));
        var ready = aim != null && option.Available && !session.Busy;
        box.AddChild(ButtonRow(
            ActionButton("执行攻击", true, false, !ready, () => c.ConfirmAttack?.Invoke()),
            ActionButton("返回", false, true, false, () => c.Cancel?.Invoke())));
        return WrapSpellDetail(box);
    }

    private static string AimSummary(GameSession session, SpellOption option, AimOption aim)
    {
        var corrected =
            Math.Abs(aim.Impact.X - aim.Requested.X) > 1e-9 ||
            Math.Abs(aim.Impact.Y - aim.Requested.Y) > 1e-9 ||
            Math.Abs(aim.Impact.Z - aim.Requested.Z) > 1e-9 ||
            aim.BlockedBy != null;
        var impact = corrected
            ? $" → 实际落点 {CombatText.FormatAimPoint(aim.Impact)}（{(aim.BlockedBy != null ? CombatText.AimBlockerLabel(aim.BlockedBy) : "落点修正")}）"
            : "（可达）";
        if (option.Area != null)
        {
            return $"请求落点 {CombatText.FormatAimPoint(aim.Requested)}{impact}";
        }
        var names = aim.TargetIds.Count == 0
            ? "无目标"
            : string.Join("、", aim.TargetIds.Select(id => session.Snapshot?.FindUnit(id)?.Name ?? id));
        return $"请求目标点 {CombatText.FormatAimPoint(aim.Requested)}{impact} · 目标：{names}";
    }

    private static Control BuildSpellTargetChips(GameSession session, SpellOption option, BattleCallbacks c)
    {
        var list = PixelUi.VBox(4);
        list.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        foreach (var cell in session.SpellAims)
        {
            var cellCopy = cell;
            AimOption? aim = option.Aims.FirstOrDefault(entry => entry.Requested.ToCell().Same(cell.Normalized()));
            var summary = aim != null ? AimSummary(session, option, aim) : CombatText.FormatPoint(cell.Normalized());
            var button = TargetChipButton($"◉ {summary}（点击移除）", () => c.ToggleSpellAim?.Invoke(cellCopy));
            list.AddChild(button);
        }
        var margin = PixelUi.Margin(0, 6, 0, 0);
        margin.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        margin.AddChild(list);
        return margin;
    }

    public static Control BuildSpellPanel(GameSession session, BattleCallbacks c)
    {
        var legal = session.Legal;
        SpellOption? option = null;
        if (legal != null && session.SpellOptionIndex != null && session.SpellOptionIndex.Value >= 0 &&
            session.SpellOptionIndex.Value < legal.SpellOptions.Count)
        {
            option = legal.SpellOptions[session.SpellOptionIndex.Value];
        }
        if (option == null)
        {
            var empty = PixelUi.VBox(8);
            empty.AddChild(PixelUi.Muted("请先在右栏“选择法术”。", 12));
            return empty;
        }
        SpellSlotOption? slot = session.SpellSlotIndex != null && session.SpellSlotIndex.Value >= 0 &&
            session.SpellSlotIndex.Value < option.SlotOptions.Count
            ? option.SlotOptions[session.SpellSlotIndex.Value]
            : null;

        var box = PixelUi.VBox(8);
        box.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        box.AddChild(BattleCards.BuildSpellCard(
            option,
            title: $"{option.Name} · {CastLevelLabel(slot)}",
            headingH4: true));
        if (!option.Available || slot?.Available != true)
        {
            box.AddChild(PixelUi.Label(
                $"不可用：{CombatText.DisabledReasonLabel(option.DisabledReason ?? slot?.DisabledReason)}",
                13, PixelErrorColor, wrap: true));
        }

        var picker = PixelUi.VBox(4);
        picker.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        picker.AddChild(PixelUi.Label("环位 / 升环", 9, HintTextColor, pixel: true));
        var slotWrap = BattleCards.Flow(4);
        var multiplePools = new HashSet<string>();
        foreach (var s in option.SlotOptions)
        {
            if (s.SlotLevel > 0 && s.PoolId != null) multiplePools.Add(s.PoolId);
        }
        for (var i = 0; i < option.SlotOptions.Count; i++)
        {
            var index = i;
            var s = option.SlotOptions[i];
            var parts = new List<string>
            {
                s.SlotLevel == 0 ? "戏法" : $"{s.SlotLevel} 环",
            };
            if (s.Upcast > 0) parts.Add($"升环 +{s.Upcast}");
            if (s.Remaining > 0) parts.Add($"余 {s.Remaining}");
            if (multiplePools.Count > 1 && s.PoolId != null) parts.Add(s.PoolId.Replace("class.", ""));
            var label = string.Join(" · ", parts);
            var button = SlotOptionButton(
                label,
                i == session.SpellSlotIndex,
                !s.Available,
                s.Available ? label : CombatText.DisabledReasonLabel(s.DisabledReason),
                () => c.SelectSpellSlot?.Invoke(index));
            slotWrap.AddChild(button);
        }
        picker.AddChild(slotWrap);
        var pickerMargin = PixelUi.Margin(0, 6, 0, 8);
        pickerMargin.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        pickerMargin.AddChild(picker);
        box.AddChild(pickerMargin);

        if (option.Area?.AxisMode == "aimed")
        {
            var controls = PixelUi.VBox(4);
            controls.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
            controls.AddChild(PixelUi.Label("锥形/直线朝向 · 10° 步进（滚轮/按钮）", 9, HintTextColor, pixel: true));
            var stepper = PixelUi.HBox(6);
            var angle = session.SpellAreaAxisDeg ?? 0;
            stepper.AddChild(SlotOptionButton("−10°", false, false, "逆时针旋转 10°（滚轮向上）",
                () => c.SetAxisDeg?.Invoke((session.SpellAreaAxisDeg ?? 0) - 10)));
            var value = PixelUi.Label($"{((angle % 360) + 360) % 360}°", 10, ThemeTokens.GoldLight, pixel: true);
            value.CustomMinimumSize = new Vector2(44, 0);
            value.HorizontalAlignment = HorizontalAlignment.Center;
            value.VerticalAlignment = VerticalAlignment.Center;
            stepper.AddChild(value);
            stepper.AddChild(SlotOptionButton("+10°", false, false, "顺时针旋转 10°（滚轮向下）",
                () => c.SetAxisDeg?.Invoke((session.SpellAreaAxisDeg ?? 0) + 10)));
            controls.AddChild(stepper);
            var axisMargin = PixelUi.Margin(0, 0, 0, 6);
            axisMargin.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
            axisMargin.AddChild(controls);
            box.AddChild(axisMargin);
        }

        if (option.Targeting.Kind == "self")
        {
            box.AddChild(PixelUi.Label("目标：自身，可直接施放。", 12, MutedSmallColor, wrap: true));
        }
        else if (option.Targeting.Kind is "unit" or "units")
        {
            var max = option.Targeting.Kind == "unit" ? 1 : (option.Targeting.MaxTargets ?? 1);
            box.AddChild(PixelUi.Label(
                option.Targeting.Kind == "unit"
                    ? "点击任意淡黄色实线/虚线方格选取目标点；可选取 1 个目标"
                    : $"点击任意淡黄色实线/虚线方格选取目标点；至多选取 {max} 个目标",
                12, MutedSmallColor, wrap: true));
            if (session.SpellAims.Count > 0)
            {
                box.AddChild(BuildSpellTargetChips(session, option, c));
            }
        }
        else
        {
            var needs = option.Area?.OriginKind == "selected";
            box.AddChild(PixelUi.Label(
                needs
                    ? "点击任意淡黄色实线/虚线方格选取目标点"
                    : "点击任意淡黄色实线/虚线方格选取目标点（区域原点由法术决定）",
                12, MutedSmallColor, wrap: true));
        }

        var ready = false;
        if (option.Available && slot?.Available == true && !session.Busy)
        {
            if (option.Targeting.Kind == "self") ready = true;
            else if (option.Targeting.Kind == "unit")
                ready = session.SpellAims.Count == 1 && IsLegalAim(option, session.SpellAims[0]);
            else if (option.Targeting.Kind == "units")
            {
                var max = option.Targeting.MaxTargets ?? 1;
                ready = session.SpellAims.Count >= 1 && session.SpellAims.Count <= max && session.SpellAims.TrueForAll(a => IsLegalAim(option, a));
            }
            else if (option.Targeting.Kind == "area")
            {
                var needs = option.Area?.OriginKind == "selected";
                var originOk = !needs || (session.SpellAreaOrigin != null && ContainsCell(option.AreaOrigins, session.SpellAreaOrigin));
                var axisOk = option.Area?.AxisMode != "aimed" || session.SpellAreaAxisDeg != null;
                ready = originOk && axisOk;
            }
        }
        box.AddChild(ButtonRow(
            ActionButton("施放", true, false, !ready, () => c.ConfirmSpell?.Invoke()),
            ActionButton("返回", false, true, false, () => c.Cancel?.Invoke())));
        return WrapSpellDetail(box);
    }

    private static bool ContainsCell(List<CellPos> cells, CellPos? target)
    {
        if (target == null) return false;
        foreach (var cell in cells)
        {
            if (cell.Normalized().Same(target)) return true;
        }
        return false;
    }

    private static bool IsLegalAim(SpellOption option, CellPos target)
    {
        foreach (var aim in option.Aims)
        {
            if (aim.Requested.ToCell().Same(target)) return true;
        }
        return false;
    }

    private static string ItemEconomyLabel(string? economy) => economy switch
    {
        "action" => "动作",
        "bonusAction" => "附赠动作",
        "free" => "自由",
        _ => "动作",
    };

    private static string ItemUseModeLabel(ItemOption option) => option.Targeting.Kind switch
    {
        "self" => "自身",
        "unit" => "指定目标",
        "units" => $"指定至多 {option.Targeting.MaxTargets ?? 1} 个目标",
        "area" => "指定坐标",
        _ => "—",
    };

    private static string ItemRangeLabel(ItemOption option)
    {
        if (option.Targeting.RangeFt is not null) return $"{option.Targeting.RangeFt} 尺";
        return option.Targeting.Kind == "self" ? "自身" : "—";
    }

    private static string ItemAreaLabel(ItemOption option)
    {
        var area = option.Area;
        if (area is null) return option.Targeting.Kind is "unit" or "units" ? "单体" : "—";
        return area.Shape switch
        {
            "sphere" => $"半径 {area.RadiusFt ?? 0} 尺",
            "cylinder" => $"半径 {area.RadiusFt ?? 0} 尺 · 高 {area.HeightFt ?? 0} 尺",
            "emanation" => $"半径 {area.RadiusFt ?? 0} 尺",
            "cube" => $"边长 {area.SizeFt ?? 0} 尺",
            "cone" => $"锥形 {area.LengthFt ?? 0} 尺",
            "line" => $"直线 {area.LengthFt ?? 0} 尺 · 宽 {area.WidthFt ?? 5} 尺",
            "point" => "单点",
            _ => area.Shape,
        };
    }

    private static string ItemStockSummary(ItemOption option)
    {
        var parts = new List<string> { $"×{option.Quantity}" };
        if (option.Durability is not null && option.MaxDurability is not null)
        {
            parts.Add($"耐久 {option.Durability}/{option.MaxDurability}");
        }
        if (option.UsesRemaining is not null)
        {
            parts.Add($"次数 {option.UsesRemaining}");
        }
        return string.Join(" · ", parts);
    }

    public static Control BuildItemSelect(GameSession session, BattleCallbacks c, PackAssetResolver assets)
    {
        var box = PixelUi.VBox(8);
        box.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        box.AddChild(PixelUi.Label(
            "选择要使用的物品；点击可用物品后查看详情。无需目标的物品会立即使用，其余进入棋盘瞄准确认（Esc 取消）。",
            11, HintTextColor, wrap: true));
        var legal = session.Legal;
        if (legal == null || legal.ItemOptions.Count == 0)
        {
            box.AddChild(PixelUi.Muted("背包中没有物品。", 12));
            return box;
        }
        var list = PixelUi.VBox(6);
        list.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        for (var i = 0; i < legal.ItemOptions.Count; i++)
        {
            var index = i;
            var option = legal.ItemOptions[i];
            var icon = BattleCards.BuildMonochromeItemIcon(assets, option.Icon, option.Category);
            var row = new ItemRowControl();
            var reason = option.Available ? null : CombatText.DisabledReasonLabel(option.DisabledReason);
            row.Initialize(icon, option.Name, option.Quantity, !option.Available,
                () => c.SelectItemOption?.Invoke(index), reason);
            list.AddChild(row);
        }
        box.AddChild(list);
        return box;
    }

    private static bool ItemAimIsLegal(ItemOption option, CellPos target)
    {
        foreach (var aim in option.Aims)
        {
            if (aim.Requested.ToCell().Same(target)) return true;
        }
        return false;
    }

    private static Control BuildItemTargetChips(GameSession session, ItemOption option, BattleCallbacks c)
    {
        var list = PixelUi.VBox(4);
        list.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        foreach (var cell in session.ItemAims)
        {
            var cellCopy = cell;
            AimOption? aim = option.Aims.FirstOrDefault(entry => entry.Requested.ToCell().Same(cell.Normalized()));
            var summary = aim != null ? AimSummary(session, new SpellOption { Area = option.Area, EffectKind = option.EffectKind ?? "other" }, aim) : CombatText.FormatPoint(cell.Normalized());
            list.AddChild(TargetChipButton($"◉ {summary}（点击移除）", () => c.ToggleItemAim?.Invoke(cellCopy)));
        }
        var margin = PixelUi.Margin(0, 6, 0, 0);
        margin.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        margin.AddChild(list);
        return margin;
    }

    public static Control BuildItemPanel(GameSession session, BattleCallbacks c)
    {
        var legal = session.Legal;
        ItemOption? option = null;
        if (legal != null && session.ItemOptionIndex != null && session.ItemOptionIndex.Value >= 0 &&
            session.ItemOptionIndex.Value < legal.ItemOptions.Count)
        {
            option = legal.ItemOptions[session.ItemOptionIndex.Value];
        }
        if (option == null)
        {
            var empty = PixelUi.VBox(8);
            empty.AddChild(PixelUi.Muted("请先选择物品。", 12));
            return empty;
        }
        var box = PixelUi.VBox(8);
        box.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        box.AddChild(PixelUi.Label($"{option.Name} · 持有 {ItemStockSummary(option)}", 12, ThemeTokens.GoldLight, pixel: true, wrap: true));
        if (!string.IsNullOrEmpty(option.Description))
        {
            box.AddChild(PixelUi.Label(option.Description, 12, MutedSmallColor, wrap: true));
        }
        var stats = new List<(string Label, string Value)>
        {
            ("使用方式", ItemUseModeLabel(option)),
            ("射程", ItemRangeLabel(option)),
            ("范围", ItemAreaLabel(option)),
            ("消耗", ItemEconomyLabel(option.Economy)),
        };
        var statsMargin = PixelUi.Margin(0, 4, 0, 4);
        statsMargin.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        statsMargin.AddChild(UnitInspectorPanel.BuildStatsGrid(stats));
        box.AddChild(statsMargin);
        if (!option.Available)
        {
            box.AddChild(PixelUi.Label($"不可用：{CombatText.DisabledReasonLabel(option.DisabledReason)}", 13, PixelErrorColor, wrap: true));
        }
        if (option.Targeting.Kind == "self")
        {
            box.AddChild(PixelUi.Label(session.Busy ? "正在使用物品并结算…" : "目标：自身，无需额外选择。", 12, MutedSmallColor, wrap: true));
        }
        else if (option.Targeting.Kind is "unit" or "units")
        {
            var max = option.Targeting.Kind == "unit" ? 1 : (option.Targeting.MaxTargets ?? 1);
            box.AddChild(PixelUi.Label(
                option.Targeting.Kind == "unit"
                    ? "点击淡黄色范围内的目标格选取 1 个使用对象"
                    : $"点击淡黄色范围内的目标格选取使用对象（至多 {max} 个）",
                12, MutedSmallColor, wrap: true));
            if (session.ItemAims.Count > 0) box.AddChild(BuildItemTargetChips(session, option, c));
        }
        else
        {
            var needs = option.Area?.OriginKind == "selected";
            box.AddChild(PixelUi.Label(
                needs ? "点击淡黄色范围内的目标格选取使用坐标" : "点击淡黄色范围内的目标格确认使用位置",
                12, MutedSmallColor, wrap: true));
            if (session.ItemAreaOrigin != null)
            {
                box.AddChild(PixelUi.Label($"使用坐标 {CombatText.FormatPoint(session.ItemAreaOrigin)}", 11, MutedSmallColor));
            }
            if (option.Area?.AxisMode == "aimed")
            {
                box.AddChild(PixelUi.Label($"朝向 {session.ItemAreaAxisDeg ?? 0}°（滚轮/按钮以 10° 调整）", 11, MutedSmallColor));
            }
        }
        var ready = false;
        if (option.Available && !session.Busy)
        {
            if (option.Targeting.Kind == "self") ready = true;
            else if (option.Targeting.Kind == "unit")
                ready = session.ItemAims.Count == 1 && ItemAimIsLegal(option, session.ItemAims[0]);
            else if (option.Targeting.Kind == "units")
            {
                var max = option.Targeting.MaxTargets ?? 1;
                ready = session.ItemAims.Count >= 1 && session.ItemAims.Count <= max &&
                    session.ItemAims.TrueForAll(a => ItemAimIsLegal(option, a));
            }
            else if (option.Targeting.Kind == "area")
            {
                var needs = option.Area?.OriginKind == "selected";
                var originOk = !needs || (session.ItemAreaOrigin != null && ContainsCell(option.AreaOrigins, session.ItemAreaOrigin));
                var axisOk = option.Area?.AxisMode != "aimed" || session.ItemAreaAxisDeg != null;
                ready = originOk && axisOk;
            }
        }
        var buttons = new List<Control>();
        if (session.Busy)
        {
            buttons.Add(PixelUi.Label("正在使用物品…", 11, MutedSmallColor));
        }
        else
        {
            buttons.Add(ActionButton("使用物品", true, false, !ready, () => c.ConfirmItem?.Invoke()));
        }
        buttons.Add(ActionButton("返回", false, true, session.Busy, () => c.Cancel?.Invoke()));
        box.AddChild(ButtonRow(buttons.ToArray()));
        return WrapSpellDetail(box);
    }

    public static Control BuildSelected(GameSession session, BattleCallbacks c, PackAssetResolver assets, string equipmentMode)
    {
        var weaponChoosing = session.InteractionMode == InteractionMode.Attack && session.AttackOptionId == null;
        var spellChoosing = session.InteractionMode == InteractionMode.Spell && session.SpellOptionIndex == null;
        var itemChoosing = session.InteractionMode == InteractionMode.Item && session.ItemOptionIndex == null;
        if (weaponChoosing) return BuildWeaponSelect(session, c);
        if (spellChoosing) return BuildSpellSelect(session, c);
        if (itemChoosing) return BuildItemSelect(session, c, assets);
        var snapshot = session.Snapshot;
        if (snapshot == null) return PixelUi.Muted("等待快照…", 13);
        if (session.Selected?.Kind == "tile" && session.Selected.Position != null)
        {
            return BuildTilePanel(session, snapshot, session.Selected.Position, c);
        }
        if (session.Selected?.Kind == "unit" && session.Selected.UnitId != null)
        {
            var unit = snapshot.FindUnit(session.Selected.UnitId);
            if (unit == null) return PixelUi.Muted("未找到选中单位。", 13);
            return UnitInspectorPanel.Build(session, snapshot, unit, c, assets, equipmentMode);
        }
        var empty = PixelUi.VBox(6);
        empty.AddChild(PixelUi.Muted("点击地图上的单位或地块查看属性。", 13, wrap: true));
        empty.AddChild(PixelUi.Muted("M 移动 · A 攻击 · C 施法 · E 结束回合 · Esc 取消", 12, wrap: true));
        return empty;
    }

    private static string SlotLabel(string slot) => slot switch
    {
        "armor" => "护甲", "shield" => "盾牌", "mainHand" => "主手", "offHand" => "副手",
        "ring1" => "戒指 1", "ring2" => "戒指 2", "amulet" => "护符", _ => slot,
    };

    private static string ShortId(string id)
    {
        var idx = id.LastIndexOf('.');
        return idx >= 0 ? id[(idx + 1)..] : id;
    }

    private static Control BuildTilePanel(GameSession session, GameState snapshot, CellPos rawPosition, BattleCallbacks c)
    {
        var position = rawPosition.Normalized();
        var root = PixelUi.VBox(0);
        root.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        var fogActive = !session.FullVision && session.Fog != null;
        var fogCell = fogActive ? FogLogic.CellAt(session.Fog, position) : null;
        var cellState = fogActive ? fogCell?.State ?? "unseen" : "visible";
        if (fogActive && cellState == "unseen")
        {
            root.AddChild(UnitInspectorPanel.BuildHeading("未探索区域", "地块", "未知", chipMuted: true));
            var note = PixelUi.Margin(0, 6, 0, 0);
            note.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
            note.AddChild(PixelUi.Muted($"坐标 {CombatText.FormatPoint(position)}。进入视野前无法查看地形、物件或单位。", 12, wrap: true));
            root.AddChild(note);
            return root;
        }

        var map = session.Map;
        var layer = map?.LayerAt(position.Z);
        var tileIndex = map != null && layer != null && position.X >= 0 && position.Y >= 0 && position.X < map.Width && position.Y < map.Height
            ? (position.Y * map.Width + position.X < layer.Ground.Count ? layer.Ground[position.Y * map.Width + position.X] : -1)
            : -1;
        MapGroundTile? tile = map != null && tileIndex >= 0 && tileIndex < map.GroundTiles.Count ? map.GroundTiles[tileIndex] : null;
        var remembered = fogActive && cellState == "remembered";
        var chipText = remembered ? "记忆" : tile != null ? (tile.Walkable ? "可通行" : "阻挡") : "未知";
        root.AddChild(UnitInspectorPanel.BuildHeading(
            tile?.Id ?? "未知地形",
            $"地块{(remembered ? " · 最后目击" : "")}",
            chipText,
            chipMuted: remembered));

        var stats = new List<(string Label, string Value)>
        {
            ("地块坐标", CombatText.FormatPoint(position)),
            ("移动消耗", tile?.CostFt != null ? $"{tile.CostFt} 尺" : "—"),
            ("高度", tile?.HeightFt != null ? $"{tile.HeightFt} 尺" : "—"),
            ("视野", tile != null ? (tile.BlocksSight ? "阻挡视线" : "通透") : "—"),
        };
        var statsMargin = PixelUi.Margin(0, 10, 0, 10);
        statsMargin.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        statsMargin.AddChild(UnitInspectorPanel.BuildStatsGrid(stats));
        root.AddChild(statsMargin);

        if (tile?.Tags is { Count: > 0 })
        {
            var tags = BattleCards.Flow(4);
            foreach (var tag in tile.Tags)
            {
                tags.AddChild(BattleCards.BuildTag(tag));
            }
            root.AddChild(tags);
        }

        string? objectId = null;
        string? objectInstanceId = null;
        string? objectStatus = null;
        string? objectEdge = null;
        bool? objectLocked = null;
        bool? objectOpen = null;
        if (fogActive && session.Fog != null)
        {
            foreach (var entry in session.Fog.Objects)
            {
                if (entry.X != position.X || entry.Y != position.Y || entry.Z != position.Z || !string.IsNullOrEmpty(entry.Edge)) continue;
                objectId = entry.ObjectId;
                objectInstanceId = entry.Id;
                objectStatus = entry.Status;
                objectEdge = entry.Edge;
                objectLocked = entry.Locked;
                objectOpen = entry.Open;
                break;
            }
        }
        else if (snapshot.Map != null)
        {
            foreach (var entry in snapshot.Map.Objects)
            {
                if (entry.X != position.X || entry.Y != position.Y || entry.Z != position.Z || !string.IsNullOrEmpty(entry.Edge)) continue;
                objectId = entry.ObjectId;
                objectInstanceId = entry.Id;
                objectStatus = entry.Status;
                objectEdge = entry.Edge;
                objectLocked = entry.Locked;
                objectOpen = entry.Open;
                break;
            }
        }
        Control objectBody;
        if (objectId != null)
        {
            var meta = objectStatus ?? "";
            if (!string.IsNullOrEmpty(objectEdge)) meta += $" · 边 {objectEdge}";
            if (objectLocked == true) meta += " · 上锁";
            if (objectOpen == true) meta += " · 已打开";
            var rows = new List<(string Main, string Meta)> { (ShortId(objectId), meta) };
            ObjectBackpackView? backpackView = null;
            if (objectInstanceId != null && session.Fog?.ObjectBackpacks != null)
            {
                foreach (var view in session.Fog.ObjectBackpacks)
                {
                    if (view.ObjectId == objectInstanceId) { backpackView = view; break; }
                }
            }
            if (backpackView != null)
            {
                foreach (var item in backpackView.Entries)
                {
                    var itemMeta = new List<string> { $"×{item.Quantity}" };
                    if (item.Durability is not null && item.MaxDurability is not null) itemMeta.Add($"耐久 {item.Durability}/{item.MaxDurability}");
                    if (item.UsesRemaining is not null) itemMeta.Add($"次数 {item.UsesRemaining}");
                    if (item.Broken) itemMeta.Add("已损坏");
                    rows.Add((item.Name, string.Join(" · ", itemMeta)));
                }
            }
            objectBody = BuildTileList(rows);
        }
        else
        {
            objectBody = TileMutedNote(fogActive ? "没有已知物件。" : "此格没有放置物件。");
        }
        UnitInspectorPanel.AddSection(root, "物件", null, objectBody);

        var clouds = new List<(string Id, string AreaId, List<string> Tags, RuntimeDuration Duration)>();
        if (fogActive)
        {
            if (cellState == "visible" && session.Fog != null)
            {
                foreach (var entry in session.Fog.Areas)
                {
                    AreaEffectState? area = null;
                    if (snapshot.Map != null)
                    {
                        foreach (var candidate in snapshot.Map.Areas)
                        {
                            if (candidate.Id == entry.AreaInstanceId) { area = candidate; break; }
                        }
                    }
                    if (area == null || !entry.Cells.Exists(cell => cell.Normalized().Same(position))) continue;
                    clouds.Add((area.Id, area.AreaId, area.Tags ?? new List<string>(), area.Duration));
                }
            }
        }
        else if (snapshot.Map != null)
        {
            foreach (var area in snapshot.Map.Areas)
            {
                if (!area.Cells.Exists(cell => cell.Normalized().Same(position))) continue;
                clouds.Add((area.Id, area.AreaId, area.Tags ?? new List<string>(), area.Duration));
            }
        }
        Control areaBody;
        if (clouds.Count > 0)
        {
            var rows = new List<(string Main, string Meta)>();
            foreach (var cloud in clouds)
            {
                var view = session.AreaEffectViews.Find(candidate => candidate.Id == cloud.AreaId);
                var tags = view != null && view.Tags.Count > 0 ? view.Tags : cloud.Tags;
                var meta = (tags.Count > 0 ? string.Join(" / ", tags) + " · " : "") + CombatText.FormatRuntimeDuration(cloud.Duration);
                var name = view != null && !string.IsNullOrEmpty(view.Name) ? view.Name : ShortId(cloud.AreaId);
                rows.Add((name, meta));
            }
            areaBody = BuildTileList(rows);
        }
        else
        {
            areaBody = TileMutedNote("此格没有区域效果云。");
        }
        UnitInspectorPanel.AddSection(root, "区域效果", null, areaBody);

        string? unitId = null;
        string? unitName = null;
        if (fogActive && session.Fog != null)
        {
            foreach (var entry in session.Fog.Units)
            {
                if (!entry.Profile.Position.Normalized().Same(position)) continue;
                unitId = entry.UnitId;
                unitName = entry.Profile.Name;
                break;
            }
        }
        else
        {
            foreach (var unit in snapshot.Units)
            {
                if (!unit.Position.Normalized().Same(position)) continue;
                unitId = unit.Id;
                unitName = unit.Name;
                break;
            }
        }
        Control unitBody;
        if (!string.IsNullOrEmpty(unitId) && unitName != null)
        {
            var selectedId = unitId;
            unitBody = BuildTileUnitLink($"{unitName}（{unitId}）", () => c.SelectUnit?.Invoke(selectedId));
        }
        else
        {
            unitBody = TileMutedNote(fogActive ? "没有已知单位。" : "此格没有单位。");
        }
        UnitInspectorPanel.AddSection(root, "占位单位", null, unitBody);

        var layerText = layer != null
            ? $"层 z={layer.Z}{(!string.IsNullOrEmpty(layer.Name) ? $" · {layer.Name}" : "")} · 层高 {layer.HeightFt} 尺 · 地面高程 {layer.ElevationFt} 尺"
            : "该层不存在。";
        UnitInspectorPanel.AddSection(root, "层 / 高程", null, TileMutedNote(layerText), reserved: true);
        return root;
    }

    private static Control TileMutedNote(string text)
    {
        return PixelUi.Muted(text, 12, wrap: true);
    }

    private static Control BuildTileList(IReadOnlyList<(string Main, string Meta)> rows)
    {
        var list = PixelUi.VBox(4);
        list.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        foreach (var (mainText, metaText) in rows)
        {
            var panel = new PanelContainer { SizeFlagsHorizontal = Control.SizeFlags.ExpandFill };
            var sb = TacticsTheme.Box(ThemeTokens.WoodDark, ThemeTokens.GoldDark, 0, 0);
            sb.BorderWidthLeft = 2;
            sb.BorderColor = ThemeTokens.GoldDark;
            sb.ContentMarginLeft = 7;
            sb.ContentMarginRight = 7;
            sb.ContentMarginTop = 5;
            sb.ContentMarginBottom = 5;
            panel.AddThemeStyleboxOverride("panel", sb);
            var row = PixelUi.HBox(10);
            row.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
            var main = PixelUi.Label(mainText, 12, ThemeTokens.Parchment, wrap: true);
            main.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
            row.AddChild(main);
            if (!string.IsNullOrEmpty(metaText))
            {
                var meta = PixelUi.Label(metaText, 10, Color.FromHtml("#a89573"), pixel: true);
                meta.SizeFlagsHorizontal = Control.SizeFlags.ShrinkEnd;
                meta.SizeFlagsVertical = Control.SizeFlags.ShrinkCenter;
                meta.HorizontalAlignment = HorizontalAlignment.Right;
                row.AddChild(meta);
            }
            panel.AddChild(row);
            list.AddChild(panel);
        }
        return list;
    }

    private static Control BuildTileUnitLink(string text, Action onClick)
    {
        var escaped = text.Replace("[", "[lb]");
        var link = new RichTextLabel
        {
            BbcodeEnabled = true,
            FitContent = true,
            ScrollActive = false,
            SelectionEnabled = false,
            AutowrapMode = TextServer.AutowrapMode.Off,
            SizeFlagsHorizontal = Control.SizeFlags.ExpandFill,
            MouseFilter = Control.MouseFilterEnum.Stop,
            MouseDefaultCursorShape = Control.CursorShape.PointingHand,
            Text = $"[url=select][u]{escaped}[/u][/url]",
        };
        link.AddThemeFontOverride("normal_font", TacticsTheme.BodyFont);
        link.AddThemeFontSizeOverride("normal_font_size", 12);
        link.AddThemeColorOverride("default_color", ThemeTokens.GoldLight);
        link.MetaClicked += _ => onClick();
        return link;
    }

    public static Control BuildLog(GameSession session)
    {
        var box = PixelUi.VBox(2);
        if (session.Log.Count == 0)
        {
            box.AddChild(PixelUi.Muted("（暂无事件）", 12));
            return box;
        }
        var start = Math.Max(0, session.Log.Count - 120);
        for (var i = start; i < session.Log.Count; i++)
        {
            box.AddChild(PixelUi.Label($"› {session.Log[i].Text}", 12, ThemeTokens.ParchmentDim, wrap: true));
        }
        return box;
    }

    public static Control BuildHelpContent()
    {
        var box = PixelUi.VBox(8);
        foreach (var line in new[]
                 {
                     "检查模式：点击蓝色格预览移动，再按“移动”或 M 确认；点击单位或地块查看属性。",
                     "移动 [M]：先点击蓝色可移动格形成预览，再按“移动”或 M 确认（Esc 取消）。",
                     "攻击 [A]：在右栏选择武器后，点击淡黄色实线/虚线方格选取请求落点；被阻挡时落点会自动修正，确认卡片只显示目标点坐标。",
                     "施法 [C]：在右栏选择法术与环位，再按法术要求点击目标格/区域落点；cone/line 可用滚轮或按钮调整朝向。",
                     "结束回合 [E]：结束当前行动者回合；借机攻击等 Prompt 弹出时需先接受或放弃。",
                     "地图：长按拖动平移；滚轮以指针为锚缩放；左上角“层”条可聚焦楼层（再次点击取消）。",
                     "战争迷雾：开启时隐藏未暴露敌人与记忆信息；可在主菜单“规则”切换“显示全图视野”和“全部显示先攻状态”。",
                 })
        {
            box.AddChild(PixelUi.Label("◆ " + line, 14, ThemeTokens.Parchment, wrap: true));
        }
        return box;
    }

    public static void ShowPrompt(Control host, GameSession session, BattleCallbacks c)
    {
        PixelPanelFactory.ClearChildren(host);
        var prompt = session.Prompt;
        if (prompt == null || session.Snapshot == null)
        {
            host.Visible = false;
            return;
        }
        host.Visible = true;
        var reactor = session.UnitName(prompt.ReactorId);
        var target = session.UnitName(prompt.TargetId);
        var body = PixelUi.VBox(8);
        body.AddChild(PixelUi.Label($"{reactor} 可以用反应攻击离开触及的 {target}。", 16, ThemeTokens.Parchment, wrap: true));
        body.AddChild(PixelUi.Muted("消耗反应；拒绝不会消耗反应。", 12, wrap: true));
        var footer = PixelUi.HBox(8);
        var accept = PixelUi.MakeButton("接受", ButtonVariant.Primary, 36);
        accept.Disabled = session.Busy;
        accept.Pressed += () => c.Respond?.Invoke("accept");
        footer.AddChild(accept);
        var decline = PixelUi.MakeButton("放弃", ButtonVariant.Normal, 36);
        decline.Disabled = session.Busy;
        decline.Pressed += () => c.Respond?.Invoke("decline");
        footer.AddChild(decline);
        var modal = new PixelModalControl();
        host.AddChild(modal);
        modal.Initialize("借机攻击", body, footer, onClose: null, backdropClose: false, minSize: new Vector2(460, 0));
    }

    public static void ShowHelp(Control host, Action close)
    {
        PixelPanelFactory.ClearChildren(host);
        host.Visible = true;
        var body = BuildHelpContent();
        var footer = PixelUi.HBox(8);
        var closeBtn = PixelUi.MakeButton("关闭", ButtonVariant.Primary, 34);
        closeBtn.Pressed += () => close();
        footer.AddChild(closeBtn);
        var modal = new PixelModalControl();
        host.AddChild(modal);
        modal.Initialize("操作帮助", body, footer, onClose: close, backdropClose: true, minSize: new Vector2(620, 0));
    }
}

/// <summary>先攻行底部 HP 轨道：4px 绿色填充 + 1px #3a2c20 边框（对应旧 .initiative-hp-track/.initiative-hp-fill）。</summary>
public partial class InitiativeHpTrack : Control
{
    public float Ratio { get; set; }

    public override void _Ready()
    {
        CustomMinimumSize = new Vector2(0, 6);
        MouseFilter = MouseFilterEnum.Ignore;
    }

    public override void _Draw()
    {
        var w = Size.X;
        var h = Size.Y;
        if (w <= 0f || h <= 0f) return;
        DrawRect(new Rect2(0, 0, w, h), Color.FromHtml("#0d0906"));
        DrawRect(new Rect2(0, 0, w, h), Color.FromHtml("#3a2c20"), false, 1f);
        var innerW = Mathf.Max(0f, w - 2f);
        var innerH = Mathf.Max(0f, h - 2f);
        var ratio = Mathf.Clamp(Ratio, 0f, 1f);
        if (ratio > 0f && innerW > 0f && innerH > 0f)
        {
            DrawRect(new Rect2(1f, 1f, innerW * ratio, innerH), ThemeTokens.Success);
        }
    }
}

/// <summary>
/// 先攻行（旧版 InitiativePanel 的 .pixel-initiative-row 移植）：
/// 像素字体 11px、22px 序号列、阵营配色底/边/字、当前行动金边、选中蓝内框、HP 轨道与右侧 HP 文本。
/// </summary>
public partial class InitiativeRowControl : PanelContainer
{
    private Action? _activated;
    private bool _active;
    private Color _bg;
    private Color _border;
    private bool _hovered;

    public void Initialize(
        int order,
        string name,
        bool isParty,
        bool active,
        bool dead,
        bool remembered,
        float ratio,
        int hp,
        int maxHp,
        Color bg,
        Color border,
        Color text,
        Color accent,
        string tooltip,
        Action onActivate)
    {
        _activated = onActivate;
        _active = active;
        _bg = bg;
        _border = border;
        SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        MouseFilter = MouseFilterEnum.Stop;
        MouseDefaultCursorShape = Control.CursorShape.PointingHand;
        FocusMode = FocusModeEnum.None;
        TooltipText = tooltip;

        var row = PixelUi.HBox(7);
        row.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        row.MouseFilter = Control.MouseFilterEnum.Ignore;

        var orderLabel = PixelUi.Label(order.ToString(), 11, accent, pixel: true);
        orderLabel.CustomMinimumSize = new Vector2(22, 0);
        orderLabel.HorizontalAlignment = HorizontalAlignment.Center;
        orderLabel.VerticalAlignment = VerticalAlignment.Center;
        row.AddChild(orderLabel);

        var main = PixelUi.VBox(3);
        main.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        main.MouseFilter = Control.MouseFilterEnum.Ignore;
        var nameText = (active ? "▶ " : "") + name + (isParty ? "" : "（敌方）");
        var nameLabel = PixelUi.Label(nameText, 11, active ? Color.FromHtml("#fff3c4") : text, pixel: true);
        nameLabel.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        nameLabel.ClipText = true;
        nameLabel.TextOverrunBehavior = TextServer.OverrunBehavior.TrimEllipsis;
        nameLabel.MouseFilter = Control.MouseFilterEnum.Ignore;
        main.AddChild(nameLabel);
        if (isParty)
        {
            var track = new InitiativeHpTrack
            {
                Ratio = ratio,
                SizeFlagsHorizontal = Control.SizeFlags.ExpandFill,
                MouseFilter = Control.MouseFilterEnum.Ignore,
            };
            main.AddChild(track);
        }
        row.AddChild(main);

        var hpLabel = PixelUi.Label(isParty ? $"{hp}/{maxHp}" : "?", 10, Color.FromHtml("#b5a483"), pixel: true);
        hpLabel.SizeFlagsVertical = Control.SizeFlags.ShrinkCenter;
        hpLabel.MouseFilter = Control.MouseFilterEnum.Ignore;
        row.AddChild(hpLabel);

        AddChild(row);
        ChoiceCardControl.MakeMouseTransparent(row);
        Modulate = new Color(1, 1, 1, remembered ? 0.64f : dead ? 0.45f : 1f);

        MouseEntered += () =>
        {
            _hovered = true;
            ApplyStyle();
        };
        MouseExited += () =>
        {
            _hovered = false;
            ApplyStyle();
        };
        ApplyStyle();
    }

    private void ApplyStyle()
    {
        var borderColor = _active ? ThemeTokens.Gold : _hovered ? ThemeTokens.GoldDark : _border;
        var sb = TacticsTheme.Box(_bg, borderColor, 1, 0);
        sb.ContentMarginLeft = 7;
        sb.ContentMarginRight = 7;
        sb.ContentMarginTop = 6;
        sb.ContentMarginBottom = 6;
        AddThemeStyleboxOverride("panel", sb);
    }

    public override void _GuiInput(InputEvent @event)
    {
        if (@event is InputEventMouseButton { Pressed: true, ButtonIndex: MouseButton.Left })
        {
            _activated?.Invoke();
            AcceptEvent();
        }
    }
}
