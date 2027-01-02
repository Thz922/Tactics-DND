using System;
using System.Collections.Generic;
using System.Text.Json.Nodes;
using Godot;
using TacticsDnd.App;
using TacticsDnd.Content;
using TacticsDnd.Net;
using TacticsDnd.UI.Components;

namespace TacticsDnd.UI;

public partial class MainMenuScreen : Control
{
    private App.App _app = null!;
    private bool _syncing;
    private string _activeTab = "campaign";
    private string _selectedCampaignId = "";
    private readonly Dictionary<string, Button> _navButtons = new();
    private readonly Dictionary<string, Control> _tabs = new();
    private MarginContainer? _pageMargin;
    private MarginContainer? _shellCenter;
    private PixelScrollArea? _pageScroll;
    private PixelScrollArea? _campaignListScroll;
    private Control? _heroSlot;
    private Control? _navHost;
    private Control? _contentHost;
    private bool _transitioning;
    private Label? _bannerLabel;
    private Label? _noticeLabel;
    private Label? _catalogStatusLabel;
    private Button? _retryCatalogButton;
    private VBoxContainer? _campaignList;
    private PrepCard? _campaignPrep;
    private PrepCard? _roomPrep;
    private Button? _startSoloButton;
    private Button? _enterRoomButton;
    private Button? _copyRoomButton;
    private Button? _stopRoomButton;
    private Label? _roomHint;
    private Control? _joinPanel;
    private string _seedText = "";
    private bool _seedValid = true;

    private Label? _hostCampaignLabel;
    private Label? _hostSeedLabel;
    private Label? _hostCodeLabel;
    private Label? _hostLocalUrl;
    private Label? _hostLanUrl;
    private Label? _copyNotice;
    private Button? _createHostButton;
    private Button? _enterHostButton;
    private Button? _stopHostButton;
    private Button? _copyCodeButton;
    private LineEdit? _joinCodeInput;
    private LineEdit? _joinNameInput;
    private Button? _joinButton;

    private Label? _rulesVersionLabel;
    private Label? _rulesContentLabel;
    private PixelCheckBox? _fullVisionCheck;
    private PixelCheckBox? _showAllInitiativeCheck;
    private Button? _ruleTab2024;
    private Button? _ruleTab2014;
    private Control? _rulePane2024;
    private Control? _rulePane2014;
    private string _rulebookId = "2024";
    private Label? _pathsLabel;

    private OptionButton? _animationSpeedOption;
    private PixelCheckBox? _reducedMotionCheck;
    private PixelCheckBox? _showCoordinatesCheck;
    private PixelCheckBox? _showGridBoundaryCheck;
    private PixelCheckBox? _showHintsCheck;
    private PixelCheckBox? _showAttackPathCheck;
    private PixelCheckBox? _diceRollInteractionCheck;
    private PixelCheckBox? _playerControlsEnemiesCheck;
    private PixelCheckBox? _viewAiDecisionsCheck;
    private LineEdit? _playerNameInput;

    public void Initialize(App.App app)
    {
        _app = app;
        PixelUi.Fill(this);
        BuildLayout();
        Resized += UpdateResponsiveMargins;
        CallDeferred(nameof(UpdateResponsiveMargins));
        Refresh();
    }

    private void BuildLayout()
    {
        _pageScroll = GetNode<PixelScrollArea>("PageScroll");
        _pageMargin = GetNode<MarginContainer>("PageScroll/PageMargin");
        _shellCenter = GetNode<MarginContainer>("PageScroll/PageMargin/Root/ShellCenter");
        _heroSlot = GetNode<Control>("PageScroll/PageMargin/Root/HeroSlot");
        var hero = BuildHero();
        hero.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        _heroSlot.AddChild(hero);

        var navBox = GetNode<VBoxContainer>("PageScroll/PageMargin/Root/ShellCenter/Shell/NavSlot/NavBox");
        _navHost = navBox;
        BuildNavInto(navBox);

        _contentHost = GetNode<Control>("PageScroll/PageMargin/Root/ShellCenter/Shell/ContentBox");
        var bannerRow = GetNode<HBoxContainer>("PageScroll/PageMargin/Root/ShellCenter/Shell/ContentBox/BannerRow");
        _bannerLabel = PixelUi.Label("", 14, ThemeTokens.Danger, wrap: true);
        _bannerLabel.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        _bannerLabel.Visible = false;
        bannerRow.AddChild(_bannerLabel);
        _noticeLabel = PixelUi.Label("", 13, ThemeTokens.Gold, wrap: true);
        _noticeLabel.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        _noticeLabel.Visible = false;
        bannerRow.AddChild(_noticeLabel);

        var tabHost = GetNode<VBoxContainer>("PageScroll/PageMargin/Root/ShellCenter/Shell/ContentBox/TabHost");
        AddTab(tabHost, "campaign", BuildCampaignTab());
        AddTab(tabHost, "multiplayer", BuildMultiplayerTab());
        AddTab(tabHost, "rules", BuildRulesTab());
        AddTab(tabHost, "settings", BuildSettingsTab());
        SelectTab("campaign");
    }

    private void UpdateResponsiveMargins()
    {
        if (_pageMargin == null || _shellCenter == null)
        {
            return;
        }
        var width = Mathf.Max(1f, Size.X);
        var side = Mathf.Clamp(Mathf.Round(width * 0.04f), 18f, 56f);
        _pageMargin.AddThemeConstantOverride("margin_left", (int)side);
        _pageMargin.AddThemeConstantOverride("margin_right", (int)side);
        _pageMargin.AddThemeConstantOverride("margin_top", 28);
        _pageMargin.AddThemeConstantOverride("margin_bottom", 32);
        var innerWidth = Mathf.Max(1f, width - side * 2f);
        var extra = (int)Mathf.Max(0f, Mathf.Floor((innerWidth - LayoutSpec.MenuMaxShellWidth) / 2f));
        _shellCenter.AddThemeConstantOverride("margin_left", extra);
        _shellCenter.AddThemeConstantOverride("margin_right", extra);
    }

    private Control BuildHero()
    {
        var pad = PixelUi.Margin(0, 4, 0, 18);
        pad.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        var header = PixelUi.HBox(LayoutSpec.MenuHeroGap);
        header.SizeFlagsHorizontal = SizeFlags.ExpandFill;

        var crestWrap = new CenterContainer();
        crestWrap.AddChild(new PixelCrest { CustomMinimumSize = new Vector2(LayoutSpec.MenuCrestSize, LayoutSpec.MenuCrestSize) });
        header.AddChild(crestWrap);

        var titles = PixelUi.VBox(0);
        titles.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        var kicker = PixelUi.Label("DESKTOP COMBAT SIMULATION", 11, ThemeTokens.Gold, pixel: true);
        titles.AddChild(kicker);
        titles.AddChild(PixelUi.Title("Tactics DND", 40));
        titles.AddChild(PixelUi.Label("于战棋推演地城战斗", 14, Color.FromHtml("#bda983")));
        header.AddChild(titles);
        pad.AddChild(header);
        return pad;
    }

    private void BuildNavInto(VBoxContainer box)
    {
        var group = new ButtonGroup();
        foreach (var (id, label, hint) in new[]
                 {
                     ("campaign", "战役", "选择关卡与种子"),
                     ("multiplayer", "联机", "创建或加入本地房间"),
                     ("rules", "规则", "规则集与本地调整项"),
                     ("settings", "设置", "界面与动画偏好"),
                 })
        {
            var button = PixelUi.MakeButton($"◆  {label}", ButtonVariant.Normal, LayoutSpec.MenuNavItemHeight);
            button.Alignment = HorizontalAlignment.Left;
            button.TooltipText = hint;
            button.ToggleMode = true;
            button.ButtonGroup = group;
            button.SizeFlagsHorizontal = SizeFlags.ExpandFill;
            button.AddThemeFontSizeOverride("font_size", 13);
            button.AddThemeStyleboxOverride("normal", TacticsTheme.Box(ThemeTokens.WoodDark, ThemeTokens.WoodDark, 2, 8, 3));
            button.AddThemeStyleboxOverride("hover", TacticsTheme.Box(ThemeTokens.WoodDark, ThemeTokens.GoldDark, 2, 8, 3));
            button.AddThemeStyleboxOverride("pressed", TacticsTheme.Box(ThemeTokens.Burgundy, ThemeTokens.Gold, 2, 8, 3));
            button.AddThemeStyleboxOverride("focus", TacticsTheme.Box(new Color(0, 0, 0, 0), ThemeTokens.GoldLight, 1, 8));
            button.AddThemeColorOverride("font_color", ThemeTokens.ParchmentDim);
            button.AddThemeColorOverride("font_hover_color", ThemeTokens.GoldLight);
            button.AddThemeColorOverride("font_pressed_color", ThemeTokens.Parchment);
            button.AddThemeColorOverride("font_focus_color", ThemeTokens.Parchment);
            button.Toggled += pressed =>
            {
                if (pressed)
                {
                    SelectTab(id);
                }
            };
            _navButtons[id] = button;
            box.AddChild(button);
        }
        box.AddChild(PixelUi.ExpandSpacer(vertical: true));
        var footer = PixelUi.VBox(2);
        footer.AddChild(PixelUi.HLine(Color.FromHtml("#3f3022")));
        footer.AddChild(PixelUi.Label($"版本 {ContentHash.ClientVersion}", 12, ThemeTokens.ParchmentDim, pixel: true));
        _pathsLabel = PixelUi.Label("", 10, ThemeTokens.Steel, pixel: true, wrap: true);
        footer.AddChild(_pathsLabel);
        box.AddChild(footer);
    }

    private void AddTab(Control host, string id, Control tab)
    {
        tab.Visible = false;
        tab.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        tab.SizeFlagsVertical = SizeFlags.ExpandFill;
        host.AddChild(tab);
        _tabs[id] = tab;
    }

    private void SelectTab(string id)
    {
        _activeTab = id;
        foreach (var pair in _tabs)
        {
            pair.Value.Visible = pair.Key == id;
        }
        foreach (var pair in _navButtons)
        {
            pair.Value.SetPressedNoSignal(pair.Key == id);
        }
        if (_pageScroll != null)
        {
            CallDeferred(nameof(ScrollPageToTop));
        }
    }

    private void ScrollPageToTop()
    {
        _pageScroll?.ScrollToOffset(0f);
    }

    /// <summary>开局过场期间锁定页面滚动/交互并播放退场动画（原 .menu-screen.is-transitioning）。</summary>
    public void SetTransitioning(bool transitioning)
    {
        if (_transitioning == transitioning)
        {
            return;
        }
        _transitioning = transitioning;
        // 与原 .prep-card-slot.is-source-hidden 一致：保留占位，仅隐藏来源准备卡的视觉/交互，避免右栏列塌陷。
        HidePrepCardForTransition(_campaignPrep, transitioning);
        HidePrepCardForTransition(_roomPrep, transitioning);
        if (_pageScroll != null)
        {
            _pageScroll.Viewport.VerticalScrollMode = transitioning
                ? ScrollContainer.ScrollMode.Disabled
                : ScrollContainer.ScrollMode.ShowNever;
        }
        var duration = _app != null && _app.Settings.ReducedMotion ? 0.12 : 0.36;
        var tween = CreateTween().SetParallel(true).SetTrans(Tween.TransitionType.Cubic).SetEase(Tween.EaseType.Out);
        if (_heroSlot != null)
        {
            tween.TweenProperty(_heroSlot, "position:y", transitioning ? -_heroSlot.Size.Y * 1.3f : 0f, duration);
            tween.TweenProperty(_heroSlot, "modulate:a", transitioning ? 0f : 1f, duration * 0.85);
        }
        foreach (var target in new[] { _navHost, _contentHost })
        {
            if (target == null) continue;
            tween.TweenProperty(target, "position:x", transitioning ? -target.Size.X - 80f : 0f, duration);
            tween.TweenProperty(target, "modulate:a", transitioning ? 0f : 1f, duration * 0.8);
        }
    }

    private static void HidePrepCardForTransition(Control? card, bool hidden)
    {
        if (card == null)
        {
            return;
        }
        card.Modulate = hidden ? new Color(1, 1, 1, 0) : new Color(1, 1, 1, 1);
        card.MouseFilter = hidden ? MouseFilterEnum.Ignore : MouseFilterEnum.Stop;
        if (card is PrepCard prep)
        {
            prep.Visible = true;
        }
    }

    private Control BuildCampaignTab()
    {
        var row = PixelUi.HBox(LayoutSpec.MenuGridGap);
        row.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        row.SizeFlagsVertical = SizeFlags.ShrinkBegin;

        var leftBody = PixelUi.VBox(8);
        leftBody.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        _catalogStatusLabel = PixelUi.Muted("正在读取战役目录…", 13, wrap: true);
        leftBody.AddChild(_catalogStatusLabel);
        _retryCatalogButton = PixelUi.MakeButton("重试读取目录");
        _retryCatalogButton.Visible = false;
        _retryCatalogButton.Pressed += () => _app.ReloadCatalog();
        leftBody.AddChild(_retryCatalogButton);
        _campaignList = PixelUi.VBox(8);
        _campaignList.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        _campaignList.MinimumSizeChanged += () => CallDeferred(nameof(UpdateCampaignListHeight));
        var scroll = PixelUi.MakeScroll();
        scroll.SizeFlagsVertical = SizeFlags.ShrinkBegin;
        scroll.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        scroll.AddContent(_campaignList);
        _campaignListScroll = scroll;
        leftBody.AddChild(scroll);
        var leftPanel = PixelPanelFactory.Build("选择战役", leftBody, scrollable: false);
        leftPanel.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        leftPanel.SizeFlagsVertical = SizeFlags.ShrinkBegin;
        leftPanel.SizeFlagsStretchRatio = 1.2f;
        row.AddChild(leftPanel);

        _campaignPrep = new PrepCard(PrepCardMode.Campaign)
        {
            SizeFlagsStretchRatio = 0.8f,
            SizeFlagsVertical = SizeFlags.ShrinkBegin,
        };
        _campaignPrep.SeedTextChanged = text =>
        {
            _seedText = text;
            UpdateSeedState();
        };
        _campaignPrep.RandomSeedRequested = () =>
        {
            _seedText = Random.Shared.Next(0, 2147483647).ToString();
            _campaignPrep?.SetContent(BuildCampaignPrepData(), animate: false);
            UpdateSeedState();
        };
        _campaignPrep.ResetCompletionRequested = () =>
        {
            if (!string.IsNullOrEmpty(_selectedCampaignId))
            {
                _app.ResetCampaignCompletion(_selectedCampaignId);
            }
        };
        _startSoloButton = PixelUi.MakeButton("开始本地战斗", ButtonVariant.Primary, 46);
        _startSoloButton.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        _startSoloButton.Pressed += () => StartSoloFromUi();
        _campaignPrep.SetFooter(_startSoloButton);
        row.AddChild(_campaignPrep);
        return row;
    }

    private Control BuildMultiplayerTab()
    {
        var row = PixelUi.HBox(LayoutSpec.MenuGridGap);
        row.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        row.SizeFlagsVertical = SizeFlags.ShrinkBegin;

        var left = PixelUi.VBox(LayoutSpec.MenuGridGap);
        left.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        left.SizeFlagsVertical = SizeFlags.ShrinkBegin;
        left.SizeFlagsStretchRatio = 1.2f;

        var hostBox = PixelUi.VBox(8);
        hostBox.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        hostBox.AddChild(PixelUi.Label("使用当前选择的战役与种子启动 host 引擎；同机或局域网玩家可通过房间号加入。跨网络加入需要内网穿透，当前搁置。", 13, ThemeTokens.ParchmentDim, wrap: true));
        _hostCampaignLabel = PixelUi.StatLine("战役", "—");
        hostBox.AddChild(_hostCampaignLabel);
        _hostSeedLabel = PixelUi.StatLine("种子", "—");
        hostBox.AddChild(_hostSeedLabel);
        _createHostButton = PixelUi.MakeButton("创建主机房间", ButtonVariant.Primary, 42);
        _createHostButton.Pressed += () => CreateHostFromUi();
        hostBox.AddChild(_createHostButton);
        _hostCodeLabel = PixelUi.Label("", 24, ThemeTokens.GoldLight, pixel: true);
        hostBox.AddChild(_hostCodeLabel);
        _hostLocalUrl = PixelUi.Label("", 13, ThemeTokens.Parchment, wrap: true);
        hostBox.AddChild(_hostLocalUrl);
        _hostLanUrl = PixelUi.Label("", 13, ThemeTokens.Parchment, wrap: true);
        hostBox.AddChild(_hostLanUrl);
        var hostButtons = PixelUi.HBox(8);
        _copyCodeButton = PixelUi.MakeButton("复制房间码");
        _copyCodeButton.Pressed += () =>
        {
            var room = _app.HostRoom;
            if (room != null)
            {
                DisplayServer.ClipboardSet(room.RoomCode);
                if (_copyNotice != null)
                {
                    _copyNotice.Text = $"已复制房间码 {room.RoomCode}";
                    _copyNotice.Visible = true;
                }
            }
        };
        hostButtons.AddChild(_copyCodeButton);
        _enterHostButton = PixelUi.MakeButton("进入房间", ButtonVariant.Primary);
        _enterHostButton.Pressed += EnterHostFromUi;
        hostButtons.AddChild(_enterHostButton);
        _stopHostButton = PixelUi.MakeButton("停止房间", ButtonVariant.Danger);
        _stopHostButton.Pressed += () => _app.StopHostRoom();
        hostButtons.AddChild(_stopHostButton);
        hostBox.AddChild(hostButtons);
        _copyNotice = PixelUi.Label("", 13, ThemeTokens.Gold, wrap: true);
        _copyNotice.Visible = false;
        hostBox.AddChild(_copyNotice);
        hostBox.AddChild(PixelUi.Label("房间号通过 UDP 广播（47891）自动发现；若系统防火墙拦截，请允许本程序的局域网访问。", 12, ThemeTokens.ParchmentDim, wrap: true));
        left.AddChild(PixelPanelFactory.Build("创建房间", hostBox, scrollable: false));

        var joinBox = PixelUi.VBox(8);
        joinBox.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        joinBox.AddChild(PixelUi.Label("输入房主提供的 4 位房间号。仅支持本机 / 局域网自动发现；跨网络加入需要内网穿透，当前搁置。", 13, ThemeTokens.ParchmentDim, wrap: true));
        joinBox.AddChild(PixelUi.Label("房间号", 12, ThemeTokens.ParchmentDim, pixel: true));
        _joinCodeInput = PixelUi.MakeLineEdit("例如 A1B2", 4);
        _joinCodeInput.AddThemeFontSizeOverride("font_size", 20);
        _joinCodeInput.TextChanged += text =>
        {
            var normalized = RoomDiscovery.NormalizeRoomCode(text);
            if (_joinCodeInput!.Text != normalized)
            {
                _joinCodeInput.Text = normalized;
                _joinCodeInput.CaretColumn = normalized.Length;
            }
        };
        joinBox.AddChild(_joinCodeInput);
        joinBox.AddChild(PixelUi.Label("玩家名", 12, ThemeTokens.ParchmentDim, pixel: true));
        _joinNameInput = PixelUi.MakeLineEdit("Adventurer", 32);
        joinBox.AddChild(_joinNameInput);
        _joinButton = PixelUi.MakeButton("加入房间", ButtonVariant.Primary, 42);
        _joinButton.Pressed += () =>
        {
            var code = RoomDiscovery.NormalizeRoomCode(_joinCodeInput!.Text);
            _app.SetTransitionOrigin(_joinPanel?.GetGlobalRect());
            _ = _app.JoinRoom(code, _joinNameInput!.Text);
        };
        joinBox.AddChild(_joinButton);
        joinBox.AddChild(PixelUi.Label("提示：可在同一台机器上再启动一个 Godot 进程，输入房主房间码测试加入。", 12, ThemeTokens.ParchmentDim, wrap: true));
        _joinPanel = PixelPanelFactory.Build("加入房间", joinBox, scrollable: false);
        left.AddChild(_joinPanel);
        row.AddChild(left);

        _roomPrep = new PrepCard(PrepCardMode.Room)
        {
            SizeFlagsStretchRatio = 0.8f,
            SizeFlagsVertical = SizeFlags.ShrinkBegin,
        };
        var footer = PixelUi.VBox(8);
        footer.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        _roomHint = PixelUi.Label("创建房间后显示出征准备与进入按钮。", 13, ThemeTokens.ParchmentDim, wrap: true);
        footer.AddChild(_roomHint);
        _enterRoomButton = PixelUi.MakeButton("进入房间", ButtonVariant.Primary, 44);
        _enterRoomButton.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        _enterRoomButton.Pressed += EnterHostFromUi;
        footer.AddChild(_enterRoomButton);
        var row2 = PixelUi.HBox(8);
        row2.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        _copyRoomButton = PixelUi.MakeButton("复制房间码");
        _copyRoomButton.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        _copyRoomButton.Pressed += () =>
        {
            var room = _app.HostRoom;
            if (room != null)
            {
                DisplayServer.ClipboardSet(room.RoomCode);
                _app.SetMenuNotice($"已复制房间码 {room.RoomCode}");
            }
        };
        row2.AddChild(_copyRoomButton);
        _stopRoomButton = PixelUi.MakeButton("停止房间", ButtonVariant.Danger);
        _stopRoomButton.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        _stopRoomButton.Pressed += () => _app.StopHostRoom();
        row2.AddChild(_stopRoomButton);
        footer.AddChild(row2);
        _roomPrep.SetFooter(footer);
        row.AddChild(_roomPrep);
        return row;
    }

    private Control BuildRulesTab()
    {
        var box = PixelUi.VBox(10);
        box.SizeFlagsHorizontal = SizeFlags.ExpandFill;

        var tabRow = PixelUi.HBox(8);
        _ruleTab2024 = MakeRulebookTab("D&D 5E 2024", "当前默认规则集 · SRD 5.2.1 子集", "已启用", () => SelectRulebook("2024"));
        _ruleTab2014 = MakeRulebookTab("D&D 5E 2014", "预留规则集", "预留", () => SelectRulebook("2014"));
        tabRow.AddChild(_ruleTab2024);
        tabRow.AddChild(_ruleTab2014);
        box.AddChild(tabRow);
        box.AddChild(PixelUi.HLine(Color.FromHtml("#3f3022")));

        var pane2024 = PixelUi.VBox(10);
        pane2024.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        var grid = PixelUi.HBox(LayoutSpec.MenuGridGap);
        grid.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        grid.SizeFlagsVertical = SizeFlags.ShrinkBegin;

        var adjustList = PixelUi.VBox(8);
        adjustList.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        _fullVisionCheck = PixelUi.MakeCheckBox("", true);
        _fullVisionCheck.Toggled += pressed =>
        {
            if (_syncing) return;
            _app.SetRuleOption("2024", "full_map_vision", JsonValue.Create(pressed));
        };
        adjustList.AddChild(BuildRuleAdjustCard("显示全图视野",
            "开启时忽略战争迷雾与视野限制，直接显示整张地图、实时单位与完整事件；关闭后启用视线遮挡、探索记忆、最后目击与隐藏信息遮蔽。",
            _fullVisionCheck));
        _showAllInitiativeCheck = PixelUi.MakeCheckBox("", false);
        _showAllInitiativeCheck.Toggled += pressed =>
        {
            if (_syncing) return;
            _app.SetRuleOption("2024", "show_all_initiative", JsonValue.Create(pressed));
        };
        adjustList.AddChild(BuildRuleAdjustCard("全部显示先攻状态",
            "开启时左侧先攻栏列出全部单位、顺序与当前行动者；敌人 HP 仍显示为 ?。关闭时仅列出队伍成员与曾在实时视野内行动过的敌人。",
            _showAllInitiativeCheck));
        adjustList.AddChild(PixelUi.Label("已实装项即时影响战斗展示；预留项仅保存选择状态。状态由本机后端持久化。", 12, Color.FromHtml("#a89573"), wrap: true));
        var adjustPanel = PixelPanelFactory.Build("规则调整", adjustList, scrollable: false);
        adjustPanel.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        adjustPanel.SizeFlagsVertical = SizeFlags.ShrinkBegin;
        adjustPanel.SizeFlagsStretchRatio = 1.2f;
        grid.AddChild(adjustPanel);

        var overviewBox = PixelUi.VBox(10);
        overviewBox.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        _rulesContentLabel = PixelUi.Label(
            "以 2024 规则子集进行结算：对角移动 5 尺、自然 1 必定大失败（无论加值：攻击不命中、豁免失败）、自然 20 攻击暴击，每回合至多消耗一个法术位。",
            13, ThemeTokens.Parchment, wrap: true);
        overviewBox.AddChild(_rulesContentLabel);
        overviewBox.AddChild(PixelUi.HLine(ThemeTokens.WoodLight));
        _rulesVersionLabel = PixelUi.Label("", 12, ThemeTokens.ParchmentDim, pixel: true, wrap: true);
        overviewBox.AddChild(_rulesVersionLabel);
        var overviewPanel = PixelPanelFactory.Build("D&D 5E 2024 规则速览", overviewBox, scrollable: false);
        overviewPanel.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        overviewPanel.SizeFlagsVertical = SizeFlags.ShrinkBegin;
        overviewPanel.SizeFlagsStretchRatio = 0.8f;
        grid.AddChild(overviewPanel);
        pane2024.AddChild(grid);
        _rulePane2024 = pane2024;
        box.AddChild(pane2024);

        var pane2014 = PixelUi.VBox(10);
        pane2014.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        var reservedBox = PixelUi.VBox(8);
        reservedBox.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        reservedBox.AddChild(PixelUi.Label("2014 规则集尚未实现；本页仅展示预留卡片与本地选择状态，不会进入战斗结算。", 13, ThemeTokens.ParchmentDim, wrap: true));
        reservedBox.AddChild(PixelUi.Label("D&D 5E 2014 · 预留规则集", 18, ThemeTokens.ParchmentDim, pixel: true));
        pane2014.AddChild(PixelPanelFactory.Build("D&D 5E 2014（预留）", reservedBox, scrollable: false));
        pane2014.Visible = false;
        _rulePane2014 = pane2014;
        box.AddChild(pane2014);
        SelectRulebook("2024");
        return box;
    }

    private Button MakeRulebookTab(string label, string title, string status, Action onSelect)
    {
        var button = new Button
        {
            Text = $"{label}\n{title}\n{status}",
            Alignment = HorizontalAlignment.Left,
            CustomMinimumSize = new Vector2(240, 64),
            SizeFlagsHorizontal = SizeFlags.ExpandFill,
        };
        button.AddThemeFontOverride("font", TacticsTheme.PixelFont);
        button.AddThemeFontSizeOverride("font_size", 12);
        button.AddThemeColorOverride("font_color", ThemeTokens.ParchmentDim);
        button.AddThemeColorOverride("font_hover_color", ThemeTokens.GoldLight);
        button.AddThemeColorOverride("font_pressed_color", ThemeTokens.GoldLight);
        button.Pressed += onSelect;
        return button;
    }

    private void SelectRulebook(string id)
    {
        _rulebookId = id;
        if (_rulePane2024 != null) _rulePane2024.Visible = id == "2024";
        if (_rulePane2014 != null) _rulePane2014.Visible = id == "2014";
        StyleRulebookTab(_ruleTab2024, id == "2024");
        StyleRulebookTab(_ruleTab2014, id == "2014");
    }

    private static void StyleRulebookTab(Button? button, bool active)
    {
        if (button == null) return;
        var normal = active
            ? TacticsTheme.Box(Color.FromHtml("#3a2b1b"), ThemeTokens.Gold, 2, 10, 3)
            : TacticsTheme.Box(Color.FromHtml("#261c14"), ThemeTokens.WoodDark, 2, 10, 2);
        var hover = active
            ? TacticsTheme.Box(Color.FromHtml("#3a2b1b"), ThemeTokens.Gold, 2, 10, 3)
            : TacticsTheme.Box(Color.FromHtml("#261c14"), ThemeTokens.GoldDark, 2, 10, 2);
        button.AddThemeStyleboxOverride("normal", normal);
        button.AddThemeStyleboxOverride("hover", hover);
        button.AddThemeStyleboxOverride("pressed", TacticsTheme.Box(Color.FromHtml("#3a2b1b"), ThemeTokens.GoldLight, 2, 10, 2));
        button.AddThemeColorOverride("font_color", active ? ThemeTokens.GoldLight : ThemeTokens.ParchmentDim);
    }

    private static Control BuildRuleAdjustCard(string label, string description, PixelCheckBox toggle)
    {
        var card = new PanelContainer { SizeFlagsHorizontal = SizeFlags.ExpandFill };
        var style = TacticsTheme.Box(ThemeTokens.WoodDark, Color.FromHtml("#4a3a28"), 1, 9);
        style.BorderWidthLeft = 3;
        style.BorderColor = ThemeTokens.GoldDark;
        card.AddThemeStyleboxOverride("panel", style);
        var box = PixelUi.VBox(6);
        box.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        var header = PixelUi.HBox(8);
        var title = PixelUi.Label(label, 12, ThemeTokens.GoldLight, pixel: true);
        title.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        header.AddChild(title);
        header.AddChild(PixelUi.Label("已实装", 9, ThemeTokens.GoldLight, pixel: true));
        box.AddChild(header);
        box.AddChild(PixelUi.Label(description, 12, Color.FromHtml("#c4b594"), wrap: true));
        var row = PixelUi.HBox(10);
        var controlLabel = PixelUi.Label("启用偏好", 11, ThemeTokens.ParchmentDim, pixel: true);
        controlLabel.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        row.AddChild(controlLabel);
        toggle.SizeFlagsVertical = SizeFlags.ShrinkCenter;
        toggle.AddThemeFontSizeOverride("font_size", 12);
        row.AddChild(toggle);
        box.AddChild(row);
        card.AddChild(box);
        return card;
    }

    private Control BuildSettingsTab()
    {
        var box = PixelUi.VBox(10);
        box.SizeFlagsHorizontal = SizeFlags.ExpandFill;

        box.AddChild(PixelUi.HLine(ThemeTokens.WoodLight));
        var speedLabels = new[] { "缓慢", "标准", "快速", "即时" };
        var speedValues = new[] { "slow", "normal", "fast", "instant" };
        _animationSpeedOption = PixelUi.MakeOptionButton(speedValues, speedLabels, "normal");
        _animationSpeedOption.ItemSelected += index =>
        {
            if (_syncing) return;
            _app.UpdateSetting(s => s.AnimationSpeed = speedValues[index]);
        };
        box.AddChild(BuildSettingRow("动画速度", "控制战斗事件动画的播放快慢。", _animationSpeedOption));

        _reducedMotionCheck = AddCheckSetting(box, "减少动态效果", "缩短或跳过位移动画与弹跳飘字。", s => s.ReducedMotion);
        _showCoordinatesCheck = AddCheckSetting(box, "显示坐标", "在地图边缘显示列/行坐标。", s => s.ShowCoordinates);
        _showGridBoundaryCheck = AddCheckSetting(box, "显示网格边界", "使用与地块贴图融合的亮/暗遮罩描绘格子边界。", s => s.ShowGridBoundary);
        _showHintsCheck = AddCheckSetting(box, "显示按键提示", "显示 M/A/C/E/Esc 快捷键提示。", s => s.ShowHints);
        _showAttackPathCheck = AddCheckSetting(box, "攻击路径、落点、影响范围显示", "光标停留或选中目标点时，以红点标记实际落点及坐标，以白线显示攻击路径。", s => s.ShowAttackPath);
        _diceRollInteractionCheck = AddCheckSetting(box, "战斗骰点交互", "攻击/法术战斗动画前播放攻击检定与豁免骰点动画；建议仅在多人模式开启。", s => s.DiceRollInteraction);
        _playerControlsEnemiesCheck = AddCheckSetting(box, "由玩家操作敌人（临时）", "关闭时敌方单位轮到行动由各自 AI 自动操作并回到玩家回合；开启后由玩家亲自给敌方单位下命令。仅影响下一场单人战斗。", s => s.PlayerControlsEnemies);
        _viewAiDecisionsCheck = AddCheckSetting(box, "查看单位AI决策", "默认关闭；仅影响下一场单人战斗。开启后本应由 AI 自动行动的单位改为玩家手动操作，在其回合点击“结束回合”执行完整 AI 操作；棋盘按分层设色显示当前 AI 单位所有寻路格的位置场权重值。优先于“由玩家操作敌人”。", s => s.ViewAiDecisions);

        _playerNameInput = PixelUi.MakeLineEdit("Adventurer", 32);
        _playerNameInput.TextChanged += text =>
        {
            if (_syncing) return;
            var trimmed = text.Trim();
            if (trimmed.Length > 0)
            {
                _app.UpdateSetting(s => s.PlayerName = trimmed);
            }
        };
        _playerNameInput.FocusExited += () =>
        {
            if (_playerNameInput != null && string.IsNullOrWhiteSpace(_playerNameInput.Text))
            {
                _playerNameInput.Text = _app.Settings.PlayerName;
            }
        };
        box.AddChild(BuildSettingRow("玩家名", "加入联机房间时显示的名称。", _playerNameInput));

        var dataHint = PixelUi.Muted("设置保存在数据目录的 ui-settings.json；玩家通关与规则选项保留原有 player-state.json 格式。", 12, wrap: true);
        box.AddChild(dataHint);
        box.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        return PixelPanelFactory.Build("界面与交互设置", box, scrollable: false);
    }

    private PixelCheckBox AddCheckSetting(VBoxContainer parent, string label, string hint, Func<UiSettings, bool> getter)
    {
        var check = PixelUi.MakeCheckBox("", getter(_app.Settings));
        check.CustomMinimumSize = new Vector2(18, 18);
        check.Toggled += pressed =>
        {
            if (_syncing) return;
            _app.UpdateSetting(s =>
            {
                switch (label)
                {
                    case "减少动态效果": s.ReducedMotion = pressed; break;
                    case "显示坐标": s.ShowCoordinates = pressed; break;
                    case "显示网格边界": s.ShowGridBoundary = pressed; break;
                    case "显示按键提示": s.ShowHints = pressed; break;
                    case "攻击路径、落点、影响范围显示": s.ShowAttackPath = pressed; break;
                    case "战斗骰点交互": s.DiceRollInteraction = pressed; break;
                    case "由玩家操作敌人（临时）": s.PlayerControlsEnemies = pressed; break;
                    case "查看单位AI决策": s.ViewAiDecisions = pressed; break;
                }
            });
        };
        parent.AddChild(BuildSettingRow(label, hint, check));
        return check;
    }

    private Control BuildSettingRow(string label, string hint, Control control)
    {
        var panel = new PanelContainer();
        panel.AddThemeStyleboxOverride(
            "panel",
            TacticsTheme.Box(new Color(0.11f, 0.08f, 0.06f, 0.7f), ThemeTokens.WoodLight, 1, 10));
        var row = PixelUi.HBox(12);
        var textBox = PixelUi.VBox(2);
        textBox.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        textBox.AddChild(PixelUi.Label(label, 16, ThemeTokens.Parchment));
        textBox.AddChild(PixelUi.Label(hint, 12, ThemeTokens.ParchmentDim, wrap: true));
        row.AddChild(textBox);
        control.SizeFlagsVertical = SizeFlags.ShrinkCenter;
        if (control is LineEdit edit)
        {
            edit.CustomMinimumSize = new Vector2(220, 0);
        }
        row.AddChild(control);
        panel.AddChild(row);
        return panel;
    }

    private void UpdateSeedState()
    {
        var text = _seedText.Trim();
        _seedValid = text.Length == 0 ||
            (long.TryParse(text, out var seed) && seed >= 0 && seed <= 2147483647);
        _campaignPrep?.SetContent(BuildCampaignPrepData(), animate: false);
        UpdateStartControls(_seedValid);
    }

    private bool ParseSeed(out long? seed)
    {
        seed = null;
        var text = _seedText.Trim();
        if (text.Length == 0)
        {
            return true;
        }
        if (long.TryParse(text, out var value) && value >= 0 && value <= 2147483647)
        {
            seed = value;
            return true;
        }
        return false;
    }

    private void UpdateStartControls(bool seedValid)
    {
        var canStart = _app.Catalog?.FindCampaign(_selectedCampaignId) != null && seedValid && !_app.MenuBusy;
        if (_startSoloButton != null)
        {
            _startSoloButton.Disabled = !canStart;
            _startSoloButton.Text = _app.MenuBusy ? "正在准备…" : "开始本地战斗";
        }
        if (_createHostButton != null)
        {
            _createHostButton.Disabled = !canStart;
            _createHostButton.Text = _app.MenuBusy ? "正在创建房间…" : "创建主机房间";
        }
        if (_joinButton != null)
        {
            _joinButton.Disabled = _app.MenuBusy;
            _joinButton.Text = _app.MenuBusy ? "正在连接…" : "加入房间";
        }
        if (_enterRoomButton != null) _enterRoomButton.Disabled = _app.MenuBusy;
        if (_stopRoomButton != null) _stopRoomButton.Disabled = _app.MenuBusy;
    }

    public void Refresh()
    {
        if (_app == null)
        {
            return;
        }
        _syncing = true;
        try
        {
            RefreshBanner();
            RefreshCatalogPanel();
            RefreshPrep();
            RefreshMultiplayer();
            RefreshRules();
            RefreshSettings();
            UpdateSeedState();
        }
        finally
        {
            _syncing = false;
        }
        CallDeferred(nameof(UpdateCampaignListHeight));
    }

    private void UpdateCampaignListHeight()
    {
        if (_campaignListScroll == null || _campaignList == null)
        {
            return;
        }
        var contentHeight = Mathf.Max(_campaignList.GetCombinedMinimumSize().Y, _campaignList.Size.Y);
        var height = Mathf.Min(contentHeight, LayoutSpec.MenuCampaignListMaxHeight);
        if (Mathf.Abs(_campaignListScroll.CustomMinimumSize.Y - height) > 0.5f)
        {
            _campaignListScroll.CustomMinimumSize = new Vector2(0, height);
        }
    }

    private void RefreshBanner()
    {
        var error = _app.MenuError;
        if (string.IsNullOrEmpty(error))
        {
            error = _app.CatalogError;
        }
        if (_bannerLabel != null)
        {
            _bannerLabel.Text = error;
            _bannerLabel.Visible = !string.IsNullOrEmpty(error);
        }
        if (_noticeLabel != null)
        {
            var notice = _app.MenuNotice;
            _noticeLabel.Text = notice;
            _noticeLabel.Visible = !string.IsNullOrEmpty(notice);
        }
    }

    private void RefreshCatalogPanel()
    {
        if (_campaignList == null)
        {
            return;
        }
        foreach (var child in _campaignList.GetChildren())
        {
            _campaignList.RemoveChild(child);
            child.QueueFree();
        }

        if (_catalogStatusLabel != null)
        {
            _catalogStatusLabel.Visible = false;
        }
        if (_retryCatalogButton != null)
        {
            _retryCatalogButton.Visible = false;
        }
        if (_app.CatalogLoading)
        {
            if (_catalogStatusLabel != null)
            {
                _catalogStatusLabel.Text = "正在读取战役目录…";
                _catalogStatusLabel.Visible = true;
            }
            return;
        }
        if (_app.Catalog == null)
        {
            if (_catalogStatusLabel != null)
            {
                _catalogStatusLabel.Text = string.IsNullOrEmpty(_app.CatalogError)
                    ? "战役目录尚未加载"
                    : _app.CatalogError;
                _catalogStatusLabel.Visible = true;
            }
            if (_retryCatalogButton != null)
            {
                _retryCatalogButton.Visible = true;
            }
            return;
        }
        if (_app.Catalog.Campaigns.Count == 0)
        {
            if (_catalogStatusLabel != null)
            {
                _catalogStatusLabel.Text = "资源包中没有可用战役。";
                _catalogStatusLabel.Visible = true;
            }
            return;
        }
        if (_app.Catalog.FindCampaign(_selectedCampaignId) == null)
        {
            _selectedCampaignId = _app.Catalog.FindCampaign(_app.Catalog.DefaultCampaignId)?.Id
                ?? _app.Catalog.Campaigns[0].Id;
        }

        foreach (var campaign in _app.Catalog.Campaigns)
        {
            var completed = _app.PlayerState.CompletedCampaigns.ContainsKey(campaign.Id);
            var card = new CampaignCardControl();
            var id = campaign.Id;
            card.Initialize(campaign, id == _selectedCampaignId, completed, () =>
            {
                if (_selectedCampaignId == id)
                {
                    return;
                }
                _selectedCampaignId = id;
                Refresh();
            });
            _campaignList.AddChild(card);
        }
    }

    private PrepCardData BuildCampaignPrepData()
    {
        var campaign = _app.Catalog?.FindCampaign(_selectedCampaignId);
        var completed = campaign != null && _app.PlayerState.CompletedCampaigns.ContainsKey(campaign.Id);
        return new PrepCardData
        {
            Campaign = campaign,
            SeedInput = _seedText,
            SeedError = _seedValid ? "" : "请输入 0..2147483647 的整数。",
            Completed = completed,
        };
    }

    private void RefreshPrep()
    {
        var campaign = _app.Catalog?.FindCampaign(_selectedCampaignId);
        _campaignPrep?.SetReducedMotion(_app.Settings.ReducedMotion);
        _campaignPrep?.SetContent(BuildCampaignPrepData(), animate: campaign != null);
        UpdateStartControls(ParseSeed(out _));
    }

    private void RefreshMultiplayer()
    {
        var campaign = _app.Catalog?.FindCampaign(_selectedCampaignId);
        var seedValid = ParseSeed(out var seed);
        if (_hostCampaignLabel != null)
        {
            _hostCampaignLabel.Text = $"战役：{campaign?.Name ?? "（未选择）"}";
        }
        if (_hostSeedLabel != null)
        {
            var room = _app.HostRoom;
            _hostSeedLabel.Text = $"种子：{(room != null ? room.Seed.ToString() : seedValid && seed != null ? seed.ToString() : "随机（创建时确定）")}";
        }
        var host = _app.HostRoom;
        if (_createHostButton != null) _createHostButton.Visible = host == null;
        var hostVisible = host != null;
        if (_hostCodeLabel != null)
        {
            _hostCodeLabel.Visible = hostVisible;
            _hostCodeLabel.Text = host != null ? $"房间码 {host.RoomCode}" : "";
        }
        if (_hostLocalUrl != null)
        {
            _hostLocalUrl.Visible = hostVisible;
            _hostLocalUrl.Text = host != null ? $"本机：{host.Url}" : "";
        }
        if (_hostLanUrl != null)
        {
            _hostLanUrl.Visible = hostVisible;
            _hostLanUrl.Text = host != null ? $"局域网：{host.LanUrl}" : "";
        }
        if (_copyCodeButton != null) _copyCodeButton.Visible = hostVisible;
        if (_enterHostButton != null) _enterHostButton.Visible = hostVisible;
        if (_stopHostButton != null) _stopHostButton.Visible = hostVisible;
        if (host == null && _copyNotice != null)
        {
            _copyNotice.Visible = false;
        }
        if (_joinNameInput != null && string.IsNullOrWhiteSpace(_joinNameInput.Text))
        {
            _joinNameInput.Text = _app.Settings.PlayerName;
        }
        // 房间出征准备卡：仅已创建主机房间时展示对应战役与种子（触发解码/打字机动画）。
        if (_roomPrep != null)
        {
            _roomPrep.SetReducedMotion(_app.Settings.ReducedMotion);
            var roomCampaign = host != null ? _app.Catalog?.FindCampaign(host.CampaignId) : null;
            _roomPrep.SetContent(new PrepCardData
            {
                Campaign = roomCampaign,
                Seed = host?.Seed,
                Waiting = false,
            }, animate: roomCampaign != null && hostVisible);
        }
        if (_roomHint != null) _roomHint.Visible = !hostVisible;
        if (_enterRoomButton != null) _enterRoomButton.Visible = hostVisible;
        if (_copyRoomButton != null) _copyRoomButton.Visible = hostVisible;
        if (_stopRoomButton != null) _stopRoomButton.Visible = hostVisible;
        UpdateStartControls(seedValid);
    }

    private void RefreshRules()
    {
        var ruleset = _app.Catalog?.Rulesets.Find(r => r.Id == "2024");
        if (_rulesVersionLabel != null)
        {
            _rulesVersionLabel.Text = ruleset != null
                ? $"规则集：{ruleset.Label}\n规则版本：{ruleset.RulesVersion}\n场景版本：{ruleset.ScenarioVersion}\n目录版本：{_app.Catalog!.SchemaVersion} · 协议：{ContentHash.ProtocolVersion}"
                : "规则版本信息将在目录加载后显示";
        }
        if (_rulesContentLabel != null)
        {
            _rulesContentLabel.Text = _app.Catalog?.FindCampaign(_selectedCampaignId) is { } activeCampaign
                ? $"当前选择战役 {activeCampaign.Name} 使用 5E-{activeCampaign.Ruleset} 规则集。\n以 2024 规则子集进行结算：对角移动 5 尺、自然 1 必定大失败（无论加值：攻击不命中、豁免失败）、自然 20 攻击暴击，每回合至多消耗一个法术位。"
                : "以 2024 规则子集进行结算：对角移动 5 尺、自然 1 必定大失败（无论加值：攻击不命中、豁免失败）、自然 20 攻击暴击，每回合至多消耗一个法术位。";
        }
        if (_fullVisionCheck != null)
        {
            _fullVisionCheck.ButtonPressed = _app.PlayerState.GetRuleBool("2024", "full_map_vision", true);
        }
        if (_showAllInitiativeCheck != null)
        {
            _showAllInitiativeCheck.ButtonPressed = _app.PlayerState.GetRuleBool("2024", "show_all_initiative", false);
        }
        if (_pathsLabel != null && _app.Paths != null)
        {
            _pathsLabel.Text =
                $"数据 {Shorten(_app.Paths.DataDir)}\n资源包 {Shorten(_app.Paths.PackDir)}\n规则集 {Shorten(_app.Paths.RulesetsDir)}";
        }
    }

    private static string Shorten(string path)
    {
        var trimmed = path.TrimEnd('\\', '/');
        if (trimmed.Length <= 16)
        {
            return trimmed;
        }
        return "…" + trimmed[^15..];
    }

    private void RefreshSettings()
    {
        var settings = _app.Settings;
        if (_animationSpeedOption != null)
        {
            var index = settings.AnimationSpeed switch
            {
                "slow" => 0,
                "fast" => 2,
                "instant" => 3,
                _ => 1,
            };
            _animationSpeedOption.Selected = index;
        }
        if (_reducedMotionCheck != null) _reducedMotionCheck.ButtonPressed = settings.ReducedMotion;
        if (_showCoordinatesCheck != null) _showCoordinatesCheck.ButtonPressed = settings.ShowCoordinates;
        if (_showGridBoundaryCheck != null) _showGridBoundaryCheck.ButtonPressed = settings.ShowGridBoundary;
        if (_showHintsCheck != null) _showHintsCheck.ButtonPressed = settings.ShowHints;
        if (_showAttackPathCheck != null) _showAttackPathCheck.ButtonPressed = settings.ShowAttackPath;
        if (_diceRollInteractionCheck != null) _diceRollInteractionCheck.ButtonPressed = settings.DiceRollInteraction;
        if (_playerControlsEnemiesCheck != null) _playerControlsEnemiesCheck.ButtonPressed = settings.PlayerControlsEnemies;
        if (_viewAiDecisionsCheck != null) _viewAiDecisionsCheck.ButtonPressed = settings.ViewAiDecisions;
        if (_playerNameInput != null && _playerNameInput.Text != settings.PlayerName)
        {
            _playerNameInput.Text = settings.PlayerName;
        }
    }

    private void StartSoloFromUi()
    {
        var campaign = _app.Catalog?.FindCampaign(_selectedCampaignId);
        if (campaign == null || !ParseSeed(out var seed))
        {
            return;
        }
        _app.SetTransitionOrigin(_campaignPrep?.GetGlobalRect());
        _ = _app.StartSolo(campaign.Id, seed);
    }

    private void EnterHostFromUi()
    {
        _app.SetTransitionOrigin(_roomPrep?.GetGlobalRect());
        _ = _app.EnterHostRoom();
    }

    private void CreateHostFromUi()
    {
        var campaign = _app.Catalog?.FindCampaign(_selectedCampaignId);
        if (campaign == null || !ParseSeed(out var seed))
        {
            return;
        }
        _ = _app.CreateHost(campaign.Id, seed);
    }
}
