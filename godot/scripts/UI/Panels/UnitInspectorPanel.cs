using System;
using System.Collections.Generic;
using System.Linq;
using Godot;
using TacticsDnd.Content;
using TacticsDnd.Logic;
using TacticsDnd.Models;
using TacticsDnd.Net;

namespace TacticsDnd.UI.Panels;

/// <summary>
/// 战斗右栏“选中单位”检查器：完整迁移旧版 UnitPanel 的己方/敌方知识布局
/// （标题+状态 chip、条纹 HP 条、属性统计、六维水晶格、行动 pips、装备/武器卡片与
/// 详细/粗略切换、法术环位格、背包、状态、效果及迷雾遮蔽面板）。
/// </summary>
public static class UnitInspectorPanel
{
    private static readonly (string Key, string Zh, string En)[] AbilityRows =
    {
        ("str", "力量", "STR"), ("dex", "敏捷", "DEX"), ("con", "体质", "CON"),
        ("int", "智力", "INT"), ("wis", "感知", "WIS"), ("cha", "魅力", "CHA"),
    };

    private static readonly Dictionary<string, string> SlotLabels = new()
    {
        ["armor"] = "护甲", ["shield"] = "盾牌", ["mainHand"] = "主手", ["offHand"] = "副手",
        ["ring1"] = "戒指 1", ["ring2"] = "戒指 2", ["amulet"] = "护符", ["other"] = "其它",
    };

    private static readonly Color BlockLineColor = Color.FromHtml("#3a2c20");
    private static readonly Color CardBorderColor = Color.FromHtml("#4a3a28");
    private static readonly Color StatLabelColor = Color.FromHtml("#a89573");
    private static readonly Color MutedChipColor = Color.FromHtml("#a89573");
    private static readonly Color MutedChipBorder = Color.FromHtml("#4a3c2c");
    private static readonly Color BarStripeA = Color.FromHtml("#6fbf5a");
    private static readonly Color BarStripeB = Color.FromHtml("#5da94a");
    private static readonly Color BarEdge = Color.FromHtml("#1c2a18");
    private static readonly Color CardDetailColor = Color.FromHtml("#c4b594");
    private static readonly Color MutedLight = Color.FromHtml("#b8b6ac");
    private static readonly Color BackpackBorder = Color.FromHtml("#6f5a3a");

    public static Control Build(
        GameSession session,
        GameState snapshot,
        UnitState unit,
        BattleCallbacks callbacks,
        PackAssetResolver? assets,
        string equipmentMode)
    {
        var knowledge = FogLogic.KnowledgeOf(unit, session.Fog, session.FullVision);
        var fogEntry = FogLogic.FogUnitEntry(session.Fog, unit.Id);
        if (knowledge == UnitKnowledge.EnemyHidden)
        {
            return BuildHidden();
        }
        if (knowledge != UnitKnowledge.Own)
        {
            return BuildEnemy(unit, knowledge == UnitKnowledge.EnemyRemembered, fogEntry);
        }
        var sheet = session.SheetOf(unit.Id);
        return BuildOwn(unit, sheet, callbacks, assets, NormalizeMode(equipmentMode));
    }

    private static string NormalizeMode(string? mode) => mode == "brief" ? "brief" : "detailed";

    private static string ShortId(string id)
    {
        var idx = id.LastIndexOf('.');
        return idx >= 0 ? id[(idx + 1)..] : id;
    }

    private static string SlotLabel(string slot) => SlotLabels.TryGetValue(slot, out var label) ? label : slot;

    private static Control BuildHidden()
    {
        var wrap = new CenterContainer
        {
            SizeFlagsHorizontal = Control.SizeFlags.ExpandFill,
            CustomMinimumSize = new Vector2(0, 96),
        };
        wrap.AddChild(PixelUi.Muted("该单位当前不在视野内。", 13));
        return wrap;
    }

    private static Control BuildOwn(
        UnitState unit,
        DerivedSheet? sheet,
        BattleCallbacks callbacks,
        PackAssetResolver? assets,
        string mode)
    {
        var root = PixelUi.VBox(0);
        var maxHp = sheet?.MaxHp.Final ?? unit.BaseMaxHp;
        var ratio = maxHp > 0 ? Mathf.Clamp(unit.Hp / (float)maxHp, 0f, 1f) : 0f;
        var hpText = $"HP {unit.Hp}/{maxHp}" + (unit.TempHp > 0 ? $" (+{unit.TempHp})" : "");

        root.AddChild(BuildHeading(
            unit.Name,
            unit.Faction == "party" ? "队伍" : "敌方",
            unit.Status,
            unit.Status != "active"));
        AddWithMargins(root, new InspectorHpBar { Ratio = ratio, Text = hpText }, 10, 6);

        var stats = new List<(string Label, string Value)>
        {
            ("AC", sheet != null ? sheet.Ac.Final.ToString() : "—"),
            ("先攻", sheet != null ? CombatText.FormatSigned(sheet.Initiative.Final) : "—"),
            ("速度", sheet != null && sheet.Speed.TryGetValue("walk", out var walk) ? $"{walk.Final} 尺" : "— 尺"),
            ("位置", CombatText.FormatPointSpaced(unit.Position.Normalized())),
        };
        if (sheet?.SpellSaveDc != null)
        {
            stats.Add(("施法 DC", sheet.SpellSaveDc.Final.ToString()));
        }
        AddWithMargins(root, BuildStatsGrid(stats), 10, 4);

        if (!unit.IsCreature)
        {
            return root;
        }

        AddSection(root, "核心属性", null, BuildAbilityGrid(unit, sheet, enemy: false));
        AddWithMargins(root, BuildPips(unit), 8, 8);

        var equipment = sheet != null ? sheet.Equipment : FallbackEquipment(unit);
        if (equipment.Count > 0)
        {
            var list = PixelUi.VBox(6);
            list.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
            foreach (var item in equipment)
            {
                list.AddChild(BattleCards.BuildEquipmentCard(item, mode));
            }
            AddSection(root, "装备", BuildModeToggle(callbacks, mode), list);
        }

        var weapons = sheet?.Weapons ?? new List<DerivedWeapon>();
        if (weapons.Count > 0)
        {
            var list = PixelUi.VBox(6);
            list.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
            foreach (var weapon in weapons)
            {
                list.AddChild(BattleCards.BuildWeaponCard(weapon, mode));
            }
            AddSection(root, "武器", BuildModeToggle(callbacks, mode), list);
        }

        if (unit.Tier == "character" && unit.Spellcasting != null)
        {
            AddSection(root, "法术", null, BuildSpellSection(unit.Spellcasting));
        }

        if (sheet != null && sheet.Backpack.Count > 0)
        {
            AddSection(root, "背包", null, BuildBackpackSection(sheet.Backpack));
        }

        if (sheet != null && sheet.Conditions.Count > 0)
        {
            AddSection(root, "状态", null, BuildConditionsSection(sheet.Conditions, assets));
        }

        if (unit.Effects.Count > 0)
        {
            var tags = FlowContainer(4);
            foreach (var effect in unit.Effects)
            {
                tags.AddChild(BattleCards.BuildTag(ShortId(effect.EffectId), ThemeTokens.ParchmentDim));
            }
            AddSection(root, "效果", null, tags);
        }

        return root;
    }

    private static Control BuildEnemy(UnitState unit, bool remembered, FogUnitView? fogEntry)
    {
        var root = PixelUi.VBox(0);
        var profile = fogEntry?.Profile;
        var name = profile?.Name ?? unit.Name;
        var position = (profile?.Position ?? unit.Position).Normalized();

        root.AddChild(BuildHeading(
            name,
            "敌方" + (remembered ? " · 最后目击" : ""),
            remembered ? "影像" : "可见",
            remembered));
        AddWithMargins(root, new InspectorHpBar { Ratio = 0f, Text = "HP ?" }, 10, 6);

        var stats = new List<(string Label, string Value)>
        {
            ("AC", "?"),
            ("先攻", "?"),
            ("速度", "?"),
            ("位置", CombatText.FormatPointSpaced(position)),
        };
        AddWithMargins(root, BuildStatsGrid(stats), 10, 4);
        AddSection(root, "核心属性", null, BuildAbilityGrid(unit, null, enemy: true));

        var equipment = new List<(string Slot, string Name)>();
        if (profile != null)
        {
            foreach (var item in profile.Equipment)
            {
                equipment.Add((item.Slot, item.Name));
            }
        }
        else if (unit.IsCreature)
        {
            foreach (var item in unit.Equipment)
            {
                equipment.Add((item.Slot, item.Name));
            }
        }
        var equipmentBody = PixelUi.VBox(6);
        equipmentBody.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        if (equipment.Count > 0)
        {
            foreach (var (slot, itemName) in equipment)
            {
                equipmentBody.AddChild(BattleCards.BuildFoggedEquipmentCard(itemName, slot));
            }
        }
        else
        {
            equipmentBody.AddChild(PixelUi.Muted("没有可辨认的装备。", 12));
        }
        AddSection(root, "装备（模糊）", null, equipmentBody);

        var reserved = PixelUi.VBox(0);
        var note = PixelUi.Muted("敌人属性、装备特性、武器数值、技能与法术详情均不可见。", 12, wrap: true);
        reserved.AddChild(note);
        AddSection(root, "", null, reserved, reserved: true);
        return root;
    }

    internal static Control BuildHeading(string name, string subtitle, string chipText, bool chipMuted)
    {
        var row = PixelUi.HBox(8);
        row.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        var left = PixelUi.VBox(1);
        left.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        left.AddChild(PixelUi.Label(name, 15, ThemeTokens.GoldLight, pixel: true, wrap: true));
        left.AddChild(PixelUi.Muted(subtitle, 12));
        row.AddChild(left);
        var chip = BuildChip(chipText, chipMuted);
        chip.SizeFlagsVertical = Control.SizeFlags.ShrinkBegin;
        row.AddChild(chip);
        return row;
    }

    internal static void AddWithMargins(Control parent, Control child, int top, int bottom)
    {
        var margin = PixelUi.Margin(0, top, 0, bottom);
        margin.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        child.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        margin.AddChild(child);
        parent.AddChild(margin);
    }

    internal static void AddSection(
        Control parent,
        string title,
        Control? trailing,
        Control body,
        bool reserved = false)
    {
        var outer = PixelUi.Margin(0, 12, 0, 0);
        outer.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        var inner = PixelUi.VBox(0);
        inner.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        var line = PixelUi.HLine(BlockLineColor);
        inner.AddChild(line);
        var padded = PixelUi.Margin(0, 8, 0, 0);
        padded.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        var content = PixelUi.VBox(6);
        content.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        if (!string.IsNullOrEmpty(title) || trailing != null)
        {
            var header = PixelUi.HBox(8);
            header.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
            var titleLabel = PixelUi.Label(title, 11, ThemeTokens.ParchmentDim, pixel: true);
            titleLabel.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
            header.AddChild(titleLabel);
            if (trailing != null)
            {
                trailing.SizeFlagsVertical = Control.SizeFlags.ShrinkCenter;
                header.AddChild(trailing);
            }
            content.AddChild(header);
        }
        body.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        content.AddChild(body);
        padded.AddChild(content);
        inner.AddChild(padded);
        outer.AddChild(inner);
        if (reserved)
        {
            outer.Modulate = new Color(1, 1, 1, 0.8f);
        }
        parent.AddChild(outer);
    }

    internal static Control BuildChip(string text, bool muted)
    {
        var panel = new PanelContainer();
        var sb = TacticsTheme.Box(
            ThemeTokens.WoodLight,
            muted ? MutedChipBorder : ThemeTokens.GoldDark,
            1,
            0);
        sb.ContentMarginLeft = 8;
        sb.ContentMarginRight = 8;
        sb.ContentMarginTop = 3;
        sb.ContentMarginBottom = 3;
        panel.AddThemeStyleboxOverride("panel", sb);
        panel.AddChild(PixelUi.Label(text, 11, muted ? MutedChipColor : ThemeTokens.GoldLight, pixel: true));
        return panel;
    }

    internal static Control BuildStatsGrid(IReadOnlyList<(string Label, string Value)> stats)
    {
        var grid = new GridContainer
        {
            Columns = 2,
            SizeFlagsHorizontal = Control.SizeFlags.ExpandFill,
        };
        grid.AddThemeConstantOverride("h_separation", 10);
        grid.AddThemeConstantOverride("v_separation", 6);
        foreach (var (labelText, valueText) in stats)
        {
            var cell = new PanelContainer { SizeFlagsHorizontal = Control.SizeFlags.ExpandFill };
            var sb = TacticsTheme.Box(ThemeTokens.WoodDark, CardBorderColor, 1, 0);
            sb.ContentMarginLeft = 8;
            sb.ContentMarginRight = 8;
            sb.ContentMarginTop = 5;
            sb.ContentMarginBottom = 5;
            cell.AddThemeStyleboxOverride("panel", sb);
            var row = PixelUi.HBox(8);
            var label = PixelUi.Label(labelText, 11, StatLabelColor, pixel: true);
            row.AddChild(label);
            var value = PixelUi.Label(valueText, 11, ThemeTokens.Parchment, pixel: true);
            value.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
            value.HorizontalAlignment = HorizontalAlignment.Right;
            row.AddChild(value);
            cell.AddChild(row);
            grid.AddChild(cell);
        }
        return grid;
    }

    private static Control BuildAbilityGrid(UnitState unit, DerivedSheet? sheet, bool enemy)
    {
        var grid = new GridContainer
        {
            Columns = 3,
            SizeFlagsHorizontal = Control.SizeFlags.ExpandFill,
        };
        grid.AddThemeConstantOverride("h_separation", 6);
        grid.AddThemeConstantOverride("v_separation", 6);
        foreach (var (key, zh, en) in AbilityRows)
        {
            string modText;
            string saveText;
            string scoreText;
            var proficient = false;
            string? tooltip = null;
            if (enemy)
            {
                modText = "?";
                saveText = "?";
                scoreText = "?";
            }
            else
            {
                modText = sheet != null && sheet.AbilityMods.TryGetValue(key, out var mod) ? CombatText.FormatSigned(mod.Final) : "—";
                proficient = unit.SaveProficiencies.Contains(key);
                saveText = "save";
                scoreText = unit.Abilities.Get(key).ToString();
                if (sheet != null && sheet.Saves.TryGetValue(key, out var save))
                {
                    tooltip = $"豁免加值 {CombatText.FormatSigned(save.Final)}";
                }
            }
            grid.AddChild(BuildAbilityCell(zh, en, modText, saveText, scoreText, proficient, enemy, tooltip));
        }
        return grid;
    }

    private static Control BuildAbilityCell(
        string zh,
        string en,
        string modText,
        string saveText,
        string scoreText,
        bool proficient,
        bool enemy,
        string? tooltip)
    {
        var cell = new PanelContainer
        {
            SizeFlagsHorizontal = Control.SizeFlags.ExpandFill,
            TooltipText = tooltip ?? "",
        };
        var sb = TacticsTheme.Box(Color.FromHtml("#1f1711"), CardBorderColor, 2, 0);
        sb.ContentMarginLeft = 4;
        sb.ContentMarginRight = 4;
        sb.ContentMarginTop = 6;
        sb.ContentMarginBottom = 5;
        cell.AddThemeStyleboxOverride("panel", sb);
        var box = PixelUi.VBox(0);
        box.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;

        var nameRow = PixelUi.HBox(4);
        nameRow.Alignment = BoxContainer.AlignmentMode.Center;
        nameRow.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        nameRow.AddChild(PixelUi.Label(zh, 10, ThemeTokens.ParchmentDim, pixel: true));
        nameRow.AddChild(PixelUi.Label(en, 8, StatLabelColor, pixel: true));
        box.AddChild(nameRow);

        var crystal = new AbilityCrystal
        {
            ModText = modText,
            SaveText = saveText,
            Proficient = proficient,
            Enemy = enemy,
            SizeFlagsHorizontal = Control.SizeFlags.ExpandFill,
        };
        var crystalMargin = PixelUi.Margin(0, 5, 0, 4);
        crystalMargin.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        crystalMargin.AddChild(crystal);
        box.AddChild(crystalMargin);

        var score = PixelUi.Label(scoreText, 20, enemy ? ThemeTokens.GoldLight : Color.FromHtml("#fff5df"), pixel: true);
        score.HorizontalAlignment = HorizontalAlignment.Center;
        score.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        score.AddThemeColorOverride("font_shadow_color", Colors.Black);
        score.AddThemeConstantOverride("shadow_offset_x", 1);
        score.AddThemeConstantOverride("shadow_offset_y", 1);
        score.AddThemeConstantOverride("shadow_outline_size", 0);
        box.AddChild(score);

        cell.AddChild(box);
        return cell;
    }

    private static Control BuildPips(UnitState unit)
    {
        var flow = FlowContainer(4);
        var economy = unit.Economy;
        flow.AddChild(BuildPip("动作", economy.Action));
        flow.AddChild(BuildPip("附赠", economy.BonusAction));
        flow.AddChild(BuildPip("反应", economy.Reaction));
        flow.AddChild(BuildPip($"移动 {economy.MovementFt}ft", false));
        if (economy.SpellSlotUsed)
        {
            flow.AddChild(BuildPip("已用环位", false));
        }
        return flow;
    }

    private static HFlowContainer FlowContainer(int separation)
    {
        var flow = new HFlowContainer { SizeFlagsHorizontal = Control.SizeFlags.ExpandFill };
        flow.AddThemeConstantOverride("h_separation", separation);
        flow.AddThemeConstantOverride("v_separation", separation);
        return flow;
    }

    private static Control BuildPip(string text, bool on)
    {
        var panel = new PanelContainer();
        var sb = TacticsTheme.Box(
            on ? Color.FromHtml("#3a2f1c") : ThemeTokens.WoodDark,
            on ? ThemeTokens.GoldDark : CardBorderColor,
            1,
            0);
        sb.ContentMarginLeft = 7;
        sb.ContentMarginRight = 7;
        sb.ContentMarginTop = 2;
        sb.ContentMarginBottom = 2;
        panel.AddThemeStyleboxOverride("panel", sb);
        panel.AddChild(PixelUi.Label(text, 10, on ? ThemeTokens.GoldLight : Color.FromHtml("#7f7058"), pixel: true));
        return panel;
    }

    private static Control BuildModeToggle(BattleCallbacks callbacks, string mode)
    {
        var row = PixelUi.HBox(3);
        row.AddChild(BuildToggleButton("详细", mode == "detailed", () => callbacks.SetEquipmentMode?.Invoke("detailed")));
        row.AddChild(BuildToggleButton("粗略", mode == "brief", () => callbacks.SetEquipmentMode?.Invoke("brief")));
        return row;
    }

    private static Button BuildToggleButton(string text, bool active, Action onPressed)
    {
        var button = new Button
        {
            Text = text,
            FocusMode = Control.FocusModeEnum.None,
        };
        button.AddThemeFontOverride("font", TacticsTheme.PixelFont);
        button.AddThemeFontSizeOverride("font_size", 10);
        StyleBoxFlat Box(Color bg, Color border, int shadow)
        {
            var sb = TacticsTheme.Box(bg, border, 2, 3, shadow);
            sb.ContentMarginLeft = 7;
            sb.ContentMarginRight = 7;
            sb.ContentMarginTop = 3;
            sb.ContentMarginBottom = 3;
            return sb;
        }
        if (active)
        {
            button.AddThemeStyleboxOverride("normal", Box(ThemeTokens.Forest, ThemeTokens.ForestLight, 2));
            button.AddThemeStyleboxOverride("hover", Box(ThemeTokens.Forest, ThemeTokens.ForestLight, 2));
            button.AddThemeStyleboxOverride("pressed", Box(ThemeTokens.Forest, ThemeTokens.GoldLight, 1));
            button.AddThemeColorOverride("font_color", Color.FromHtml("#f4f0da"));
            button.AddThemeColorOverride("font_hover_color", Color.FromHtml("#f4f0da"));
            button.AddThemeColorOverride("font_pressed_color", Color.FromHtml("#f4f0da"));
        }
        else
        {
            button.AddThemeStyleboxOverride("normal", Box(ThemeTokens.WoodLight, ThemeTokens.GoldDark, 2));
            button.AddThemeStyleboxOverride("hover", Box(Color.FromHtml("#4b3827"), ThemeTokens.GoldDark, 2));
            button.AddThemeStyleboxOverride("pressed", Box(ThemeTokens.WoodLight, ThemeTokens.GoldLight, 1));
            button.AddThemeColorOverride("font_color", ThemeTokens.Parchment);
            button.AddThemeColorOverride("font_hover_color", ThemeTokens.GoldLight);
            button.AddThemeColorOverride("font_pressed_color", ThemeTokens.GoldLight);
        }
        button.AddThemeStyleboxOverride("focus", new StyleBoxEmpty());
        button.Pressed += onPressed;
        return button;
    }

    private static List<DerivedEquipment> FallbackEquipment(UnitState unit)
    {
        var equipment = new List<DerivedEquipment>();
        foreach (var item in unit.Equipment)
        {
            equipment.Add(new DerivedEquipment
            {
                Slot = item.Slot,
                ItemId = item.ItemId,
                Name = item.Name,
                Description = null,
                Category = null,
                Rarity = null,
                Hands = item.Hands,
                Effects = new List<DerivedEquipmentEffect>(),
                Modifiers = item.Modifiers,
            });
        }
        return equipment;
    }

    private static (int Level, int Remaining, int Max)[] RemainingSpellSlots(ClassSpellcastingState spellcasting)
    {
        var byLevel = new SortedDictionary<int, (int Remaining, int Max)>();
        foreach (var pool in spellcasting.Slots)
        {
            foreach (var entry in pool.Levels)
            {
                byLevel.TryGetValue(entry.Level, out var current);
                current.Remaining += Math.Max(0, entry.Max - entry.Used);
                current.Max += entry.Max;
                byLevel[entry.Level] = current;
            }
        }
        return byLevel
            .Where(pair => pair.Value.Remaining > 0)
            .Select(pair => (pair.Key, pair.Value.Remaining, pair.Value.Max))
            .Take(10)
            .ToArray();
    }

    private static Control BuildSpellSection(ClassSpellcastingState spellcasting)
    {
        var box = PixelUi.VBox(6);
        box.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        var summary = string.Join("，", spellcasting.Sources.Select(source => $"{ShortId(source.ClassId)} / {source.Ability}"));
        if (summary.Length > 0)
        {
            box.AddChild(PixelUi.Muted(summary, 12, wrap: true));
        }
        var slots = RemainingSpellSlots(spellcasting);
        if (slots.Length > 0)
        {
            var grid = new GridContainer
            {
                Columns = 5,
                SizeFlagsHorizontal = Control.SizeFlags.ExpandFill,
            };
            grid.AddThemeConstantOverride("h_separation", 5);
            grid.AddThemeConstantOverride("v_separation", 5);
            foreach (var (level, remaining, max) in slots)
            {
                var cell = new PanelContainer
                {
                    SizeFlagsHorizontal = Control.SizeFlags.ExpandFill,
                    TooltipText = $"{level} 环环位：剩余 {remaining}/{max}",
                };
                var sb = TacticsTheme.Box(Color.FromHtml("#1f1711"), CardBorderColor, 2, 0);
                sb.ContentMarginLeft = 2;
                sb.ContentMarginRight = 2;
                sb.ContentMarginTop = 5;
                sb.ContentMarginBottom = 4;
                cell.AddThemeStyleboxOverride("panel", sb);
                var cellBox = PixelUi.VBox(2);
                cellBox.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
                var levelLabel = PixelUi.Label($"{level}环", 9, StatLabelColor, pixel: true);
                levelLabel.HorizontalAlignment = HorizontalAlignment.Center;
                cellBox.AddChild(levelLabel);
                var remainingLabel = PixelUi.Label(remaining.ToString(), 16, ThemeTokens.GoldLight, pixel: true);
                remainingLabel.HorizontalAlignment = HorizontalAlignment.Center;
                cellBox.AddChild(remainingLabel);
                cell.AddChild(cellBox);
                grid.AddChild(cell);
            }
            box.AddChild(grid);
        }
        return box;
    }

    private static Control BuildBackpackSection(IReadOnlyList<DerivedBackpackEntry> backpack)
    {
        var list = PixelUi.VBox(4);
        list.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        foreach (var entry in backpack)
        {
            var row = new PanelContainer { SizeFlagsHorizontal = Control.SizeFlags.ExpandFill };
            var sb = TacticsTheme.Box(ThemeTokens.WoodDark, BackpackBorder, 0, 0);
            sb.BorderWidthLeft = 2;
            sb.ContentMarginLeft = 8 + Math.Max(0, entry.Depth) * 14;
            sb.ContentMarginRight = 8;
            sb.ContentMarginTop = 4;
            sb.ContentMarginBottom = 4;
            row.AddThemeStyleboxOverride("panel", sb);
            row.TooltipText = entry.Description ?? "";
            var line = PixelUi.HBox(8);
            line.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
            var name = PixelUi.Label(entry.Name, 11, ThemeTokens.Parchment, wrap: true);
            name.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
            line.AddChild(name);
            var stateParts = new List<string>();
            if (entry.Durability is not null && entry.MaxDurability is not null) stateParts.Add($"耐久 {entry.Durability}/{entry.MaxDurability}");
            if (entry.UsesRemaining is not null) stateParts.Add($"次数 {entry.UsesRemaining}");
            if (entry.Broken) stateParts.Add("已损坏");
            if (stateParts.Count > 0)
            {
                var stateLabel = PixelUi.Label(string.Join(" · ", stateParts), 9, entry.Broken ? ThemeTokens.Danger : ThemeTokens.ParchmentDim, pixel: true);
                stateLabel.SizeFlagsVertical = Control.SizeFlags.ShrinkBegin;
                line.AddChild(stateLabel);
            }
            var quantity = PixelUi.Label($"×{entry.Quantity}", 10, ThemeTokens.GoldLight, pixel: true);
            quantity.SizeFlagsVertical = Control.SizeFlags.ShrinkBegin;
            line.AddChild(quantity);
            row.AddChild(line);
            list.AddChild(row);
        }
        return list;
    }

    private static Control BuildConditionsSection(IReadOnlyList<DerivedCondition> conditions, PackAssetResolver? assets)
    {
        var list = PixelUi.VBox(6);
        list.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        foreach (var condition in conditions)
        {
            var row = new PanelContainer { SizeFlagsHorizontal = Control.SizeFlags.ExpandFill };
            var sb = TacticsTheme.Box(new Color(0, 0, 0, 0.16f), new Color(1, 1, 1, 0.08f), 1, 0);
            sb.ContentMarginLeft = 6;
            sb.ContentMarginRight = 6;
            sb.ContentMarginTop = 5;
            sb.ContentMarginBottom = 5;
            row.AddThemeStyleboxOverride("panel", sb);
            row.TooltipText = condition.Description ?? "";
            var line = PixelUi.HBox(8);
            line.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;

            var texture = assets?.Resolve(condition.Icon);
            if (texture != null)
            {
                line.AddChild(new TextureRect
                {
                    Texture = texture,
                    CustomMinimumSize = new Vector2(20, 20),
                    ExpandMode = TextureRect.ExpandModeEnum.IgnoreSize,
                    StretchMode = TextureRect.StretchModeEnum.KeepAspectCentered,
                    TextureFilter = CanvasItem.TextureFilterEnum.Nearest,
                    SizeFlagsVertical = Control.SizeFlags.ShrinkBegin,
                    MouseFilter = Control.MouseFilterEnum.Ignore,
                });
            }
            else
            {
                var dotMargin = PixelUi.Margin(0, 4, 0, 0);
                dotMargin.SizeFlagsVertical = Control.SizeFlags.ShrinkBegin;
                dotMargin.AddChild(new ColorRect
                {
                    Color = ParseColor(condition.Color, Color.FromHtml("#999999")),
                    CustomMinimumSize = new Vector2(12, 12),
                    MouseFilter = Control.MouseFilterEnum.Ignore,
                });
                line.AddChild(dotMargin);
            }

            var body = PixelUi.VBox(2);
            body.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
            var levelSuffix = condition.MaxLevel > 1 &&
                !string.IsNullOrEmpty(condition.LevelName) &&
                condition.LevelName != condition.Name
                ? $" · {condition.LevelName}"
                : "";
            var nameLabel = PixelUi.Label(condition.Name + levelSuffix, 13, ThemeTokens.Parchment, wrap: true);
            body.AddChild(nameLabel);

            var metaParts = new List<string>();
            if (condition.MaxLevel > 1)
            {
                metaParts.Add($"Lv.{condition.Level}/{condition.MaxLevel}");
            }
            metaParts.Add(CombatText.FormatRuntimeDuration(condition.Duration));
            if (!string.IsNullOrEmpty(condition.Description))
            {
                metaParts.Add(condition.Description);
            }
            body.AddChild(PixelUi.Label(string.Join(" · ", metaParts), 11, MutedLight, wrap: true));

            if (condition.Modifiers.Count > 0)
            {
                var modifierTexts = condition.Modifiers.Select(modifier =>
                {
                    var summary = CombatText.ModifierSummary(modifier);
                    return $"{summary.Name}（{summary.Detail}）";
                });
                body.AddChild(PixelUi.Label(string.Join("；", modifierTexts), 11, MutedLight, wrap: true));
            }
            line.AddChild(body);
            row.AddChild(line);
            list.AddChild(row);
        }
        return list;
    }

    private static Color ParseColor(string? value, Color fallback)
    {
        if (string.IsNullOrWhiteSpace(value)) return fallback;
        try
        {
            return Color.FromHtml(value);
        }
        catch
        {
            return fallback;
        }
    }
}

/// <summary>20px 高的大号像素 HP 条：深色底、绿色条纹填充、白色像素文字覆盖。</summary>
public partial class InspectorHpBar : Control
{
    public float Ratio { get; set; }
    public string Text { get; set; } = "";

    public InspectorHpBar()
    {
        CustomMinimumSize = new Vector2(0, 20);
        SizeFlagsHorizontal = SizeFlags.ExpandFill;
        MouseFilter = MouseFilterEnum.Ignore;
    }

    public override void _Draw()
    {
        var width = Size.X;
        var height = Size.Y;
        if (width <= 0 || height <= 0) return;
        DrawRect(new Rect2(0, 0, width, height), Color.FromHtml("#150e0a"));
        var inner = new Rect2(2, 2, Mathf.Max(0, width - 4), Mathf.Max(0, height - 4));
        var ratio = Mathf.Clamp(Ratio, 0f, 1f);
        var fillWidth = Mathf.Round(inner.Size.X * ratio);
        if (fillWidth > 0)
        {
            var x = inner.Position.X;
            var end = inner.Position.X + fillWidth;
            while (x < end)
            {
                var greenEnd = Mathf.Min(end, x + 8);
                DrawRect(new Rect2(x, inner.Position.Y, greenEnd - x, inner.Size.Y), Color.FromHtml("#6fbf5a"));
                x = greenEnd;
                if (x >= end) break;
                var darkEnd = Mathf.Min(end, x + 2);
                DrawRect(new Rect2(x, inner.Position.Y, darkEnd - x, inner.Size.Y), Color.FromHtml("#5da94a"));
                x = darkEnd;
            }
            DrawRect(new Rect2(Mathf.Max(inner.Position.X, end - 2), inner.Position.Y, 2, inner.Size.Y), Color.FromHtml("#1c2a18"));
        }
        DrawRect(new Rect2(0, 0, width, height), ThemeTokens.WoodDark, false, 2);
        if (!string.IsNullOrEmpty(Text))
        {
            var font = TacticsTheme.PixelFont;
            var size = font.GetStringSize(Text, HorizontalAlignment.Left, -1, 10);
            var baseline = new Vector2(8, height / 2f + size.Y / 4f);
            DrawString(font, baseline + new Vector2(1, 1), Text, HorizontalAlignment.Left, -1, 10, Colors.Black);
            DrawString(font, baseline, Text, HorizontalAlignment.Left, -1, 10, Color.FromHtml("#fff5df"));
        }
    }
}

/// <summary>六维格中的水晶形调整值/豁免标识，含贯通分隔线。</summary>
public partial class AbilityCrystal : Control
{
    public string ModText { get; set; } = "";
    public string SaveText { get; set; } = "";
    public bool Proficient { get; set; }
    public bool Enemy { get; set; }

    public AbilityCrystal()
    {
        CustomMinimumSize = new Vector2(0, 16);
        SizeFlagsHorizontal = SizeFlags.ExpandFill;
        MouseFilter = MouseFilterEnum.Ignore;
    }

    public override void _Draw()
    {
        var width = Size.X;
        var height = Size.Y;
        if (width <= 4 || height <= 0) return;
        var mid = height / 2f;
        DrawLine(new Vector2(2, mid), new Vector2(width - 2, mid), new Color(ThemeTokens.GoldDark, 0.6f), 1f);

        var font = TacticsTheme.PixelFont;
        const int fontSize = 8;
        var modSize = font.GetStringSize(ModText, HorizontalAlignment.Left, -1, fontSize);
        var sepSize = font.GetStringSize("|", HorizontalAlignment.Left, -1, fontSize);
        var saveSize = font.GetStringSize(SaveText, HorizontalAlignment.Left, -1, fontSize);
        const float gap = 3f;
        var contentWidth = modSize.X + sepSize.X + saveSize.X + gap * 2f;
        var hexWidth = Mathf.Min(width - 2f, contentWidth + 22f);
        var hexHeight = Mathf.Min(16f, height);
        var centerX = width / 2f;
        var left = centerX - hexWidth / 2f;
        var right = centerX + hexWidth / 2f;
        var notch = hexWidth * 0.1f;
        var points = new[]
        {
            new Vector2(left, mid),
            new Vector2(left + notch, mid - hexHeight / 2f),
            new Vector2(right - notch, mid - hexHeight / 2f),
            new Vector2(right, mid),
            new Vector2(right - notch, mid + hexHeight / 2f),
            new Vector2(left + notch, mid + hexHeight / 2f),
        };
        DrawColoredPolygon(points, Color.FromHtml("#201710"));
        var outline = new Vector2[points.Length + 1];
        Array.Copy(points, outline, points.Length);
        outline[^1] = points[0];
        DrawPolyline(outline, new Color(ThemeTokens.GoldDark, 0.85f), 1f);

        var baseline = mid + modSize.Y / 4f - 1f;
        var x = centerX - contentWidth / 2f;
        var modColor = ThemeTokens.GoldLight;
        DrawString(font, new Vector2(x, baseline), ModText, HorizontalAlignment.Left, -1, fontSize, modColor);
        x += modSize.X + gap;
        DrawString(font, new Vector2(x, baseline), "|", HorizontalAlignment.Left, -1, fontSize, Color.FromHtml("#7c6a4e"));
        x += sepSize.X + gap;
        var saveColor = Proficient ? Color.FromHtml("#a8df9e") : Enemy ? ThemeTokens.GoldLight : Color.FromHtml("#8f816a");
        DrawString(font, new Vector2(x, baseline), SaveText, HorizontalAlignment.Left, -1, fontSize, saveColor);
    }
}
