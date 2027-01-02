using System;
using System.Collections.Generic;
using Godot;
using TacticsDnd.Content;

namespace TacticsDnd.UI.Components;

public enum PrepCardMode
{
    Campaign,
    Room,
    Announce,
}

public sealed class PrepCardData
{
    public CampaignSummary? Campaign { get; init; }
    public long? Seed { get; init; }
    public string SeedInput { get; init; } = "";
    public string SeedError { get; init; } = "";
    public bool Completed { get; init; }
    public bool Waiting { get; init; }
}

/// <summary>准备卡片：完整移植 ExpeditionPrepCard（横幅美术、统计、信息、资源详情、种子、房间/宣告模式）。</summary>
public partial class PrepCard : PanelContainer
{
    private readonly PrepCardMode _mode;
    private readonly List<(DecodeLabel Label, Func<PrepCardData, string> Text)> _decodeBindings = new();
    private readonly List<(TypewriterLabel Label, Func<PrepCardData, string> Text)> _typedBindings = new();

    private PrepCardData _data = new();
    private bool _built;
    private bool _resourcesExpanded;
    private bool _syncing;
    private bool _reducedMotion;

    private DecodeLabel? _titleLabel;
    private TypewriterLabel? _descriptionLabel;
    private VBoxContainer? _resourceList;
    private Button? _resourceButton;
    private VBoxContainer? _campaignExtras;
    private VBoxContainer? _footerSlot;
    private LineEdit? _seedInput;
    private Label? _seedError;
    private Button? _randomSeedButton;
    private Button? _resetButton;
    private VBoxContainer? _roomExtras;
    private DecodeLabel? _roomSeedLabel;
    private AnnouncePanel? _announcePanel;
    private Label? _announceSubtitle;
    private Label? _announceStatus;
    private bool _announceVisible;

    public Action<string>? SeedTextChanged { get; set; }
    public Action? RandomSeedRequested { get; set; }
    public Action? ResetCompletionRequested { get; set; }

    public PrepCard(PrepCardMode mode)
    {
        _mode = mode;
        SizeFlagsHorizontal = SizeFlags.ExpandFill;
        AddThemeStyleboxOverride("panel", TacticsTheme.Box(Color.FromHtml("#1a130d"), ThemeTokens.GoldDark, 2, 0, 3));
        Build();
    }

    public void SetReducedMotion(bool reduced)
    {
        _reducedMotion = reduced;
        foreach (var label in _decodeBindings) label.Label.ReducedMotion = reduced;
        foreach (var label in _typedBindings) label.Label.ReducedMotion = reduced;
        if (_announcePanel != null) _announcePanel.Animate = !reduced;
    }

    public void SetContent(PrepCardData data, bool animate)
    {
        _data = data;
        if (!_built) Build();
        var campaign = data.Campaign;
        if (_titleLabel != null)
        {
            _titleLabel.SetTarget(campaign?.Name ?? "---", animate && campaign != null);
        }
        if (_descriptionLabel != null)
        {
            _descriptionLabel.SetTarget(campaign != null ? (string.IsNullOrEmpty(campaign.Description) ? "---" : campaign.Description) : "---", animate && campaign != null);
        }
        foreach (var (label, text) in _decodeBindings)
        {
            label.SetTarget(text(data), animate && campaign != null);
        }
        foreach (var (label, text) in _typedBindings)
        {
            label.SetTarget(text(data), animate && campaign != null);
        }
        UpdateResourceList();
        UpdateSeed(campaign != null);
        UpdateResetButton();
        if (_roomSeedLabel != null)
        {
            _roomSeedLabel.SetTarget(data.Seed != null ? data.Seed.Value.ToString() : "---", animate && campaign != null);
        }
        if (_announceSubtitle != null)
        {
            _announceSubtitle.Text = campaign?.Name ?? "---";
        }
        UpdateAnnounceStatus(data.Waiting);
    }

    public void SetFooter(Control footer)
    {
        if (_footerSlot == null) return;
        foreach (var child in _footerSlot.GetChildren())
        {
            _footerSlot.RemoveChild(child);
            child.QueueFree();
        }
        footer.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        _footerSlot.AddChild(footer);
    }

    public void SetAnnouncing(bool announcing, bool reducedMotion)
    {
        if (_announcePanel == null) return;
        _announceVisible = announcing;
        if (reducedMotion)
        {
            _announcePanel.Visible = announcing;
            _announcePanel.Modulate = Colors.White;
            return;
        }
        if (announcing)
        {
            _announcePanel.Visible = true;
            _announcePanel.Modulate = new Color(1, 1, 1, 0);
            // 仅淡入，不修改容器管理的 Position（避免与 VBox 布局冲突）。
            var tween = CreateTween();
            tween.SetTrans(Tween.TransitionType.Linear).SetEase(Tween.EaseType.Out);
            tween.TweenProperty(_announcePanel, "modulate:a", 1f, 0.22);
        }
        else
        {
            _announcePanel.Visible = false;
        }
    }

    private void UpdateAnnounceStatus(bool waiting)
    {
        if (_announceStatus != null)
        {
            _announceStatus.Text = waiting ? "正在部署战场…" : "正在进入战场…";
        }
    }

    private void Build()
    {
        if (_built) return;
        _built = true;
        var root = PixelUi.VBox(0);
        root.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        AddChild(root);

        // ---- 横幅：自身 _Draw 绘制插画背景，标题等内容为子节点绘制在其上方 ----
        var banner = new PrepBanner
        {
            CustomMinimumSize = new Vector2(0, 132),
            ClipContents = true,
            SizeFlagsHorizontal = SizeFlags.ExpandFill,
        };
        var bannerPad = PixelUi.Margin(16, 16, 16, 14);
        bannerPad.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect);
        bannerPad.MouseFilter = MouseFilterEnum.Ignore;
        var bannerBox = PixelUi.VBox(2);
        bannerBox.Alignment = BoxContainer.AlignmentMode.End;
        bannerBox.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        var kicker = PixelUi.Label(_mode == PrepCardMode.Room ? "出征准备 · ROOM BRIEFING" : "出征准备 · EXPEDITION", 10, Color.FromHtml("#f2dfad"), pixel: true);
        kicker.AddThemeColorOverride("font_shadow_color", new Color(0, 0, 0, 0.55f));
        kicker.AddThemeConstantOverride("shadow_offset_x", 1);
        kicker.AddThemeConstantOverride("shadow_offset_y", 1);
        bannerBox.AddChild(kicker);
        _titleLabel = new DecodeLabel();
        _titleLabel.AddThemeFontOverride("font", TacticsTheme.PixelFont);
        _titleLabel.AddThemeFontSizeOverride("font_size", 22);
        _titleLabel.AddThemeColorOverride("font_color", Color.FromHtml("#fff3c4"));
        _titleLabel.AddThemeColorOverride("font_shadow_color", Color.FromHtml("#3a1a1a"));
        _titleLabel.AddThemeConstantOverride("shadow_offset_x", 3);
        _titleLabel.AddThemeConstantOverride("shadow_offset_y", 3);
        _titleLabel.AutowrapMode = TextServer.AutowrapMode.WordSmart;
        _titleLabel.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        _titleLabel.Text = "---";
        _titleLabel.TargetTextFallback("---");
        bannerBox.AddChild(_titleLabel);
        bannerPad.AddChild(bannerBox);
        banner.AddChild(bannerPad);
        root.AddChild(banner);

        var divider = new PrepDividerArt
        {
            CustomMinimumSize = new Vector2(0, 14),
            SizeFlagsHorizontal = SizeFlags.ExpandFill,
            MouseFilter = MouseFilterEnum.Ignore,
        };
        root.AddChild(divider);

        // ---- 正文 ----
        var bodyPad = PixelUi.Margin(14, 13, 14, 14);
        bodyPad.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        var body = PixelUi.VBox(11);
        body.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        bodyPad.AddChild(body);
        root.AddChild(bodyPad);

        _descriptionLabel = MakeTyped("description", 13, Color.FromHtml("#f4f0e4"));
        _descriptionLabel.CustomMinimumSize = new Vector2(0, 24);
        body.AddChild(_descriptionLabel);

        // 2×2 统计
        var stats = new GridContainer { Columns = 2, SizeFlagsHorizontal = SizeFlags.ExpandFill };
        stats.AddThemeConstantOverride("h_separation", 6);
        stats.AddThemeConstantOverride("v_separation", 6);
        stats.AddChild(BuildStat("地图尺寸", ThemeTokens.Parchment, d => d.Campaign != null ? $"{d.Campaign.Map.Width}×{d.Campaign.Map.Height}" : "---"));
        stats.AddChild(BuildStat("格距", ThemeTokens.Parchment, d => d.Campaign != null ? $"{d.Campaign.Map.TileFt} ft/block" : "---"));
        stats.AddChild(BuildStat("玩家数", Color.FromHtml("#a8df9e"), d => d.Campaign != null ? $"{d.Campaign.PlayerCount} {(d.Campaign.PlayerCount == 1 ? "player" : "players")}" : "---"));
        stats.AddChild(BuildStat("敌人数", Color.FromHtml("#e67368"), d => d.Campaign != null ? (d.Campaign.HideEnemyCount ? "?" : $"{d.Campaign.EnemyCount} {(d.Campaign.EnemyCount == 1 ? "enemy" : "enemies")}") : "---"));
        body.AddChild(stats);

        // 对局信息
        var section = PixelUi.VBox(7);
        section.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        section.AddChild(SectionTitle("对局信息"));
        var infoList = PixelUi.VBox(5);
        infoList.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        infoList.AddChild(BuildInfoRow("使用规则", MakeTyped("ruleset", 12, ThemeTokens.Parchment), d => d.Campaign != null ? $"5E-{d.Campaign.Ruleset}" : "---", out _));
        infoList.AddChild(BuildInfoRow("战役作者", MakeTyped("author", 12, ThemeTokens.Parchment), d => d.Campaign != null ? d.Campaign.Author : "---", out _));
        var resourceRow = BuildInfoRow("必要资源包", MakeTyped("resources", 12, ThemeTokens.Parchment), d => d.Campaign == null ? "---" : d.Campaign.Resources.AllLoaded ? $"已加载（{d.Campaign.Resources.Packs.Count} 个）" : "存在缺失项", out var ddWrap);
        _resourceButton = PixelUi.MakeButton("展开详情");
        _resourceButton.AddThemeFontSizeOverride("font_size", 10);
        _resourceButton.CustomMinimumSize = new Vector2(0, 24);
        _resourceButton.SizeFlagsVertical = SizeFlags.ShrinkCenter;
        _resourceButton.SizeFlagsHorizontal = SizeFlags.ShrinkEnd;
        _resourceButton.AddThemeStyleboxOverride("normal", TacticsTheme.Box(ThemeTokens.WoodLight, ThemeTokens.GoldDark, 2, 4, 2));
        _resourceButton.AddThemeStyleboxOverride("hover", TacticsTheme.Box(Color.FromHtml("#4b3827"), ThemeTokens.Gold, 2, 4, 2));
        _resourceButton.AddThemeStyleboxOverride("pressed", TacticsTheme.Box(ThemeTokens.WoodDark, ThemeTokens.GoldLight, 2, 4, 1));
        _resourceButton.Pressed += () =>
        {
            _resourcesExpanded = !_resourcesExpanded;
            _resourceButton!.Text = _resourcesExpanded ? "收起详情" : "展开详情";
            UpdateResourceList();
        };
        ddWrap.AddChild(_resourceButton);
        infoList.AddChild(resourceRow);
        section.AddChild(infoList);
        _resourceList = PixelUi.VBox(4);
        _resourceList.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        _resourceList.Visible = false;
        section.AddChild(_resourceList);
        body.AddChild(section);

        // 战役模式：种子 + 重置
        if (_mode == PrepCardMode.Campaign)
        {
            var seedField = PixelUi.VBox(5);
            seedField.AddChild(PixelUi.Label("随机种子", 11, ThemeTokens.ParchmentDim, pixel: true));
            var seedRow = PixelUi.HBox(6);
            _seedInput = PixelUi.MakeLineEdit("例如 20261212");
            _seedInput.SizeFlagsHorizontal = SizeFlags.ExpandFill;
            _seedInput.TextChanged += OnSeedTextChanged;
            seedRow.AddChild(_seedInput);
            _randomSeedButton = PixelUi.MakeButton("掷骰");
            _randomSeedButton.Pressed += () => RandomSeedRequested?.Invoke();
            seedRow.AddChild(_randomSeedButton);
            seedField.AddChild(seedRow);
            _seedError = PixelUi.Label("", 12, Color.FromHtml("#f0a197"), wrap: true);
            _seedError.Visible = false;
            seedField.AddChild(_seedError);
            body.AddChild(seedField);

            _campaignExtras = PixelUi.VBox(8);
            _footerSlot = PixelUi.VBox(8);
            _footerSlot.SizeFlagsHorizontal = SizeFlags.ExpandFill;
            _campaignExtras.AddChild(_footerSlot);
            _resetButton = PixelUi.MakeButton("重置通关状态", ButtonVariant.Normal, 32);
            _resetButton.SizeFlagsHorizontal = SizeFlags.ExpandFill;
            _resetButton.AddThemeFontSizeOverride("font_size", 11);
            _resetButton.Pressed += () => ResetCompletionRequested?.Invoke();
            _campaignExtras.AddChild(_resetButton);
            body.AddChild(_campaignExtras);
        }
        else if (_mode == PrepCardMode.Room)
        {
            _roomExtras = PixelUi.VBox(8);
            _roomExtras.SizeFlagsHorizontal = SizeFlags.ExpandFill;
            var roomSeedRow = BuildRoomSeedRow();
            _roomExtras.AddChild(roomSeedRow);
            _footerSlot = PixelUi.VBox(8);
            _footerSlot.SizeFlagsHorizontal = SizeFlags.ExpandFill;
            _roomExtras.AddChild(_footerSlot);
            body.AddChild(_roomExtras);
        }
        else
        {
            _announcePanel = new AnnouncePanel();
            _announcePanel.Visible = false;
            _announcePanel.SizeFlagsHorizontal = SizeFlags.ExpandFill;
            var announceBox = PixelUi.VBox(5);
            announceBox.Alignment = BoxContainer.AlignmentMode.Center;
            var ak = PixelUi.Label("THE BATTLE BEGINS", 10, Color.FromHtml("#c9b37e"), pixel: true);
            ak.HorizontalAlignment = HorizontalAlignment.Center;
            announceBox.AddChild(ak);
            _announcePanel.TitleLabel = PixelUi.Label("战役开始", 28, ThemeTokens.GoldLight, pixel: true);
            _announcePanel.TitleLabel.HorizontalAlignment = HorizontalAlignment.Center;
            announceBox.AddChild(_announcePanel.TitleLabel);
            _announceSubtitle = PixelUi.Label("---", 12, ThemeTokens.Parchment, pixel: true);
            _announceSubtitle.HorizontalAlignment = HorizontalAlignment.Center;
            announceBox.AddChild(_announceSubtitle);
            _announceStatus = PixelUi.Label("正在部署战场…", 10, Color.FromHtml("#e0c997"), pixel: true);
            _announceStatus.HorizontalAlignment = HorizontalAlignment.Center;
            announceBox.AddChild(_announceStatus);
            _announcePanel.AddChild(announceBox);
            body.AddChild(_announcePanel);
        }
    }

    private Label SectionTitle(string text)
    {
        return PixelUi.Label(text, 11, ThemeTokens.GoldLight, pixel: true);
    }

    private Control BuildStat(string label, Color valueColor, Func<PrepCardData, string> text)
    {
        var panel = new PanelContainer { SizeFlagsHorizontal = SizeFlags.ExpandFill };
        panel.AddThemeStyleboxOverride("panel", TacticsTheme.Box(ThemeTokens.WoodDark, Color.FromHtml("#4a3a28"), 1, 8));
        var box = PixelUi.VBox(2);
        box.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        box.AddChild(PixelUi.Label(label, 10, Color.FromHtml("#a89573"), pixel: true));
        var value = new DecodeLabel();
        value.AddThemeFontOverride("font", TacticsTheme.PixelFont);
        value.AddThemeFontSizeOverride("font_size", 13);
        value.AddThemeColorOverride("font_color", valueColor);
        value.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        value.Text = "---";
        value.TargetTextFallback("---");
        _decodeBindings.Add((value, text));
        box.AddChild(value);
        panel.AddChild(box);
        return panel;
    }

    private TypewriterLabel MakeTyped(string key, int size, Color color)
    {
        var label = new TypewriterLabel
        {
            TextColor = color,
        };
        label.SetTextSize(size);
        _ = key;
        return label;
    }

    private Control BuildInfoRow(string label, TypewriterLabel value, Func<PrepCardData, string> text, out HBoxContainer valueWrap)
    {
        _typedBindings.Add((value, text));
        var row = new PanelContainer { SizeFlagsHorizontal = SizeFlags.ExpandFill };
        row.AddThemeStyleboxOverride("panel", TacticsTheme.Box(new Color(0.106f, 0.078f, 0.059f, 0.72f), Color.FromHtml("#3a2c20"), 1, 6));
        var line = PixelUi.HBox(10);
        line.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        var dt = PixelUi.Label(label, 10, Color.FromHtml("#a89573"), pixel: true);
        dt.SizeFlagsVertical = SizeFlags.ShrinkCenter;
        line.AddChild(dt);
        valueWrap = PixelUi.HBox(6);
        valueWrap.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        valueWrap.Alignment = BoxContainer.AlignmentMode.End;
        value.SizeFlagsVertical = SizeFlags.ShrinkCenter;
        value.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        valueWrap.AddChild(value);
        line.AddChild(valueWrap);
        row.AddChild(line);
        return row;
    }

    private Control BuildRoomSeedRow()
    {
        var row = new PanelContainer { SizeFlagsHorizontal = SizeFlags.ExpandFill };
        row.AddThemeStyleboxOverride("panel", TacticsTheme.Box(new Color(0.106f, 0.078f, 0.059f, 0.72f), Color.FromHtml("#3a2c20"), 1, 6));
        var line = PixelUi.HBox(10);
        line.AddChild(PixelUi.Label("随机种子", 10, Color.FromHtml("#a89573"), pixel: true));
        _roomSeedLabel = new DecodeLabel();
        _roomSeedLabel.AddThemeFontOverride("font", TacticsTheme.PixelFont);
        _roomSeedLabel.AddThemeFontSizeOverride("font_size", 12);
        _roomSeedLabel.AddThemeColorOverride("font_color", ThemeTokens.Parchment);
        _roomSeedLabel.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        _roomSeedLabel.HorizontalAlignment = HorizontalAlignment.Right;
        _roomSeedLabel.Text = "---";
        _roomSeedLabel.TargetTextFallback("---");
        line.AddChild(_roomSeedLabel);
        row.AddChild(line);
        return row;
    }

    private void OnSeedTextChanged(string value)
    {
        if (_syncing) return;
        var digits = new System.Text.StringBuilder();
        foreach (var ch in value)
        {
            if (ch >= '0' && ch <= '9') digits.Append(ch);
        }
        var filtered = digits.ToString();
        if (filtered != value)
        {
            _syncing = true;
            _seedInput!.Text = filtered;
            _seedInput.CaretColumn = filtered.Length;
            _syncing = false;
        }
        SeedTextChanged?.Invoke(filtered);
    }

    private void UpdateSeed(bool hasCampaign)
    {
        if (_seedInput == null) return;
        _syncing = true;
        if (_seedInput.Text != _data.SeedInput)
        {
            _seedInput.Text = _data.SeedInput;
            _seedInput.CaretColumn = _data.SeedInput.Length;
        }
        _seedInput.Editable = hasCampaign && _mode == PrepCardMode.Campaign;
        _syncing = false;
        if (_seedError != null)
        {
            _seedError.Text = _data.SeedError;
            _seedError.Visible = !string.IsNullOrEmpty(_data.SeedError);
        }
    }

    private void UpdateResetButton()
    {
        if (_resetButton == null) return;
        var completed = _data.Completed;
        _resetButton.Text = completed ? "重置通关状态" : "重置通关状态（未通关）";
        _resetButton.Disabled = !completed;
        _resetButton.TooltipText = completed ? "仅重置当前选中战役的通关状态" : "当前战役尚未通关，无需重置";
    }

    private void UpdateResourceList()
    {
        if (_resourceList == null) return;
        PixelPanelFactory.ClearChildren(_resourceList);
        var campaign = _data.Campaign;
        _resourceList.Visible = _resourcesExpanded && campaign != null;
        if (_resourceButton != null)
        {
            _resourceButton.Visible = campaign != null;
        }
        if (!_resourcesExpanded || campaign == null) return;
        foreach (var pack in campaign.Resources.Packs)
        {
            var item = new PanelContainer { SizeFlagsHorizontal = SizeFlags.ExpandFill };
            var style = TacticsTheme.Box(ThemeTokens.WoodDark, ThemeTokens.WoodDark, 0, 0);
            style.BorderWidthLeft = 2;
            style.BorderColor = ThemeTokens.ForestLight;
            style.ContentMarginLeft = 8;
            style.ContentMarginRight = 8;
            style.ContentMarginTop = 6;
            style.ContentMarginBottom = 6;
            item.AddThemeStyleboxOverride("panel", style);
            var box = PixelUi.VBox(2);
            box.AddChild(PixelUi.Label(pack.Name ?? pack.Id, 11, ThemeTokens.Parchment, pixel: true, wrap: true));
            var status = pack.Status == "loaded" ? "已加载" : pack.Status == "version_mismatch" ? "版本不匹配" : "缺失";
            var source = pack.Source == "builtin" ? "内置" : "依赖";
            box.AddChild(PixelUi.Label($"{pack.Id}@{pack.Version} · {source} · {status}", 9, Color.FromHtml("#a89573"), pixel: true, wrap: true));
            item.AddChild(box);
            _resourceList.AddChild(item);
        }
    }

    /// <summary>准备卡横幅：背景插画在自身 _Draw 中绘制，标题/副标题子节点始终绘制在插画之上。</summary>
    private sealed partial class PrepBanner : Control
    {
        public override void _Draw()
        {
            var w = Size.X;
            var h = Size.Y;
            if (w <= 0 || h <= 0) return;
            // 天空渐变：#2b1b2e 0% → #593126 34% → #9a5e35 60% → #c9924a 80% → #e7c46c 100%
            var stops = new[]
            {
                (0f, Color.FromHtml("#2b1b2e")), (0.34f, Color.FromHtml("#593126")),
                (0.60f, Color.FromHtml("#9a5e35")), (0.80f, Color.FromHtml("#c9924a")),
                (1f, Color.FromHtml("#e7c46c")),
            };
            const int bands = 48;
            for (var i = 0; i < bands; i++)
            {
                var t = (i + 0.5f) / bands;
                Color c = stops[^1].Item2;
                for (var k = 0; k < stops.Length - 1; k++)
                {
                    if (t >= stops[k].Item1 && t <= stops[k + 1].Item1)
                    {
                        var u = (t - stops[k].Item1) / (stops[k + 1].Item1 - stops[k].Item1);
                        c = stops[k].Item2.Lerp(stops[k + 1].Item2, u);
                        break;
                    }
                }
                DrawRect(new Rect2(0, h * i / bands, w, h / bands + 1f), c);
            }
            // 竖纹
            for (var x = 0f; x < w; x += 8f)
            {
                DrawRect(new Rect2(x, 0, 2, h), new Color(0, 0, 0, 0.1f));
            }
            // 太阳与光晕
            var sun = new Rect2(w - 26 - 44, 18, 44, 44);
            DrawRect(sun.Grow(12), new Color(0.957f, 0.867f, 0.553f, 0.10f));
            DrawRect(sun.Grow(6), new Color(0.957f, 0.867f, 0.553f, 0.22f));
            DrawRect(sun, new Color(0.957f, 0.867f, 0.553f, 0.85f));
            // 山脊（后方 +8px 下移）
            DrawRidge(w, h, 0.65f, 8f, Color.FromHtml("#4c2a2b"));
            DrawRidge(w, h, 0.82f, 0f, Color.FromHtml("#2a1b1a"));
            // 斜向高光
            for (var x = -h; x < w + 40; x += 32f)
            {
                var pts = new[]
                {
                    new Vector2(x, h), new Vector2(x + 26, 0), new Vector2(x + 32, 0), new Vector2(x + 6, h),
                };
                DrawColoredPolygon(pts, new Color(1f, 0.925f, 0.706f, 0.05f));
            }
        }

        private void DrawRidge(float w, float h, float alpha, float yShift, Color color)
        {
            // 对应旧 CSS clip-path 的 (x%, y%) 顶点；y 为距山脊元素顶部（高 68px）的比例
            var pct = new[]
            {
                0f, 0.62f, 0.09f, 0.48f, 0.17f, 0.64f, 0.26f, 0.34f, 0.35f, 0.58f, 0.46f, 0.28f,
                0.56f, 0.55f, 0.66f, 0.38f, 0.78f, 0.64f, 0.88f, 0.44f, 1f, 0.66f,
            };
            const float ridgeH = 68f;
            var pts = new List<Vector2> { new(0, h) };
            for (var i = 0; i < pct.Length; i += 2)
            {
                var x = pct[i] * w;
                var top = h - (1f - pct[i + 1]) * ridgeH + yShift;
                pts.Add(new Vector2(x, Mathf.Min(h, top)));
            }
            pts.Add(new Vector2(w, h));
            DrawColoredPolygon(pts.ToArray(), new Color(color.R, color.G, color.B, alpha));
        }
    }

    private sealed partial class PrepDividerArt : Control
    {
        public override void _Draw()
        {
            var w = Size.X;
            if (w <= 0) return;
            const float y = 4f;
            DrawRect(new Rect2(0, y + 4, w, 2), new Color(0, 0, 0, 0.5f));
            var steps = 24;
            for (var i = 0; i < steps; i++)
            {
                var t = (float)i / (steps - 1);
                var c = t < 0.5f
                    ? ThemeTokens.GoldDark.Lerp(ThemeTokens.GoldLight, t * 2f)
                    : ThemeTokens.GoldLight.Lerp(ThemeTokens.GoldDark, (t - 0.5f) * 2f);
                var x0 = w * i / steps;
                var x1 = w * (i + 1) / steps;
                DrawRect(new Rect2(x0, y, x1 - x0 + 0.5f, 4), c);
            }
            var cx = w / 2f;
            var cy = y + 2f;
            var diamondOuter = new[]
            {
                new Vector2(cx, cy - 7), new Vector2(cx + 7, cy), new Vector2(cx, cy + 7), new Vector2(cx - 7, cy),
            };
            DrawColoredPolygon(diamondOuter, ThemeTokens.WoodDark);
            var diamond = new[]
            {
                new Vector2(cx, cy - 5), new Vector2(cx + 5, cy), new Vector2(cx, cy + 5), new Vector2(cx - 5, cy),
            };
            DrawColoredPolygon(diamond, ThemeTokens.GoldLight);
        }
    }

    private sealed partial class AnnouncePanel : PanelContainer
    {
        public Label? TitleLabel { get; set; }
        public bool Animate { get; set; } = true;
        private ulong _startedMs;

        public AnnouncePanel()
        {
            AddThemeStyleboxOverride("panel", AnnounceStyle());
            MouseFilter = MouseFilterEnum.Ignore;
            SetProcess(true);
        }

        private static StyleBoxFlat AnnounceStyle()
        {
            var box = TacticsTheme.Box(Color.FromHtml("#2e2117"), ThemeTokens.Gold, 2, 10);
            return box;
        }

        public override void _Ready()
        {
            _startedMs = Time.GetTicksMsec();
        }

        public override void _Process(double delta)
        {
            if (!Visible) return;
            var now = Time.GetTicksMsec();
            if (TitleLabel != null)
            {
                var pulse = Animate ? (((now / 450) % 2) == 0 ? 1f : 0.78f) : 1f;
                TitleLabel.Modulate = new Color(1, 1, 1, pulse);
            }
            QueueRedraw();
        }

        public override void _Draw()
        {
            var w = Size.X;
            var h = Size.Y;
            if (w <= 0 || h <= 0) return;
            // 竖纹
            for (var x = 0f; x < w; x += 8f)
            {
                DrawRect(new Rect2(x, 0, 2, h), new Color(0.941f, 0.851f, 0.541f, 0.08f));
            }
            // 扫光：1600ms / 18 步，从左 -120% 扫到 +120%
            if (Animate)
            {
                var elapsed = (double)(Time.GetTicksMsec() - _startedMs);
                var phase = (elapsed % 1600.0) / 1600.0;
                var stepped = Math.Floor(phase * 18.0) / 18.0;
                var bandCenter = -1.2f + 2.4f * (float)stepped;
                var bw = w * 0.22f;
                var cx = bandCenter * w;
                var pts = new[]
                {
                    new Vector2(cx - bw, h), new Vector2(cx - bw + w * 0.18f, 0),
                    new Vector2(cx + bw + w * 0.18f, 0), new Vector2(cx + bw, h),
                };
                DrawColoredPolygon(pts, new Color(1f, 0.953f, 0.769f, 0.14f));
            }
        }
    }
}

internal static class DecodeLabelExtensions
{
    /// <summary>初始化占位文本（首次 SetTarget 相同文本时仍可正常显示）。</summary>
    public static void TargetTextFallback(this DecodeLabel label, string text)
    {
        label.Text = text;
    }
}
