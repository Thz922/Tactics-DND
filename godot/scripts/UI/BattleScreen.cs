using System;
using System.Collections.Generic;
using System.Threading.Tasks;
using Godot;
using TacticsDnd.Board;
using TacticsDnd.Content;
using TacticsDnd.Logic;
using TacticsDnd.Models;
using TacticsDnd.Net;
using TacticsDnd.UI.Components;
using TacticsDnd.UI.Panels;

namespace TacticsDnd.UI;

/// <summary>战斗屏幕：填充 Battle.tscn 骨架中的顶栏/左栏/棋盘/右栏/日志抽屉，交互完全由 GameSession 驱动。</summary>
public partial class BattleScreen : Control
{
    private static readonly Dictionary<string, string> StatusText = new()
    {
        ["idle"] = "未连接", ["connecting"] = "连接中", ["ready"] = "已就绪",
        ["rejected"] = "被拒绝", ["closed"] = "已断开",
    };

    private App.App _app = null!;
    private GameSession _session = null!;
    private BattleCallbacks _callbacks = null!;
    private PackAssetResolver _assets = null!;
    private string _equipmentMode = "detailed";
    private BoardView _board = null!;
    private LayerSelectorControl _layerSelector = null!;
    private HBoxContainer _topbarLeft = null!;
    private HBoxContainer _topbarCenter = null!;
    private HBoxContainer _topbarRight = null!;
    private VBoxContainer _leftContent = null!;
    private Control _inspectorSlot = null!;
    private Control _actionSlot = null!;
    private Label _boardHint = null!;
    private Control _connectionOverlay = null!;
    private PanelContainer _logDrawer = null!;
    private Control _promptLayer = null!;
    private Control _helpLayer = null!;
    private DiceRollOverlay? _diceOverlay;
    private AnimationSequencer? _sequencer;
    private bool _logOpen;
    private bool _helpOpen;
    private int? _focusLayerZ;
    private ChoicePreview? _hoverPreview;
    private string _interactionKey = "";
    private bool _refreshQueued;
    private string? _topbarKey;
    private string? _leftKey;
    private string? _inspectorKey;
    private string? _actionKey;
    private string? _logDrawerKey;
    private string? _promptKey;
    private string? _overlayKey;
    private string? _helpKey;

    public BoardView Board => _board;

    public void Initialize(App.App app, GameSession session, PackAssetResolver assets, UiSettings settings)
    {
        _app = app;
        _session = session;
        _assets = assets;
        PixelUi.Fill(this);
        _topbarLeft = GetNode<HBoxContainer>("Topbar/TopbarMargin/TopbarRow/TopbarLeft");
        _topbarCenter = GetNode<HBoxContainer>("Topbar/TopbarMargin/TopbarRow/TopbarCenter");
        _topbarRight = GetNode<HBoxContainer>("Topbar/TopbarMargin/TopbarRow/TopbarRight");
        _leftContent = GetNode<VBoxContainer>("Body/LayoutRow/LeftShell/BattleLeft/LeftContent");
        _inspectorSlot = GetNode<Control>("Body/LayoutRow/BattleRight/InspectorSlot");
        _actionSlot = GetNode<Control>("Body/LayoutRow/BattleRight/ActionCardSlot");
        _board = GetNode<BoardView>("Body/LayoutRow/Center/BoardShell/BoardView");
        _boardHint = GetNode<Label>("Body/LayoutRow/Center/BoardShell/BoardHint");
        _connectionOverlay = GetNode<Control>("Body/LayoutRow/Center/BoardShell/ConnectionOverlay");
        _logDrawer = GetNode<PanelContainer>("LogDrawer");
        _promptLayer = GetNode<Control>("PromptLayer");
        _helpLayer = GetNode<Control>("HelpLayer");

        // 顶栏：无主题内边距（旧版 padding 8px 12px + 底部 2px 金线 + 4px 硬阴影），
        // 高度保持 54px，与下方 Body（offset_top=66）留出 12px 间距，避免元素重叠。
        var topbar = GetNode<PanelContainer>("Topbar");
        var topbarStyle = TacticsTheme.Box(Color.FromHtml("#33251b"), ThemeTokens.GoldDark, 0, 0);
        topbarStyle.BorderWidthBottom = 2;
        topbarStyle.BorderColor = ThemeTokens.GoldDark;
        topbarStyle.ShadowColor = new Color(0, 0, 0, 0.35f);
        topbarStyle.ShadowOffset = new Vector2(0, 4);
        topbarStyle.ShadowSize = 0;
        topbar.AddThemeStyleboxOverride("panel", topbarStyle);

        // 棋盘外框：金色 2px 外边框（无主题内边距）+ 深木 2px 内嵌边框；与右栏卡片下沿齐平并距窗口底 12px。
        var center = GetNode<PanelContainer>("Body/LayoutRow/Center");
        center.AddThemeStyleboxOverride("panel", TacticsTheme.Box(new Color(0, 0, 0, 0), new Color(0, 0, 0, 0), 0, 0));
        Resized += UpdateOverlaySizes;
        CallDeferred(nameof(UpdateOverlaySizes));

        var layerSlot = GetNode<Control>("Body/LayoutRow/Center/BoardShell/LayerSelectorSlot");
        _layerSelector = new LayerSelectorControl();
        layerSlot.AddChild(_layerSelector);
        PixelUi.Fill(_layerSelector);
        _layerSelector.FocusRequested += z =>
        {
            _focusLayerZ = z;
            _board.SetLayerFocus(z);
            Refresh();
        };

        _callbacks = new BattleCallbacks
        {
            SelectUnit = id => _session.SelectUnit(id),
            SelectAttackOption = id => _session.SelectAttackOption(id),
            SelectItemOption = index => _session.SelectItemOption(index),
            SelectSpellOption = index => _session.SelectSpellOption(index),
            SelectSpellSlot = index => _session.SelectSpellSlotOption(index),
            SetAxisDeg = deg => _session.SetSpellAreaAxisDeg(deg),
            ToggleSpellAim = cell => _session.ToggleSpellAim(cell),
            ConfirmAttack = () => _session.ConfirmAttack(),
            ConfirmSpell = () => _session.ConfirmSpell(),
            ConfirmItem = () => _session.ConfirmItem(),
            ConfirmMove = () => _session.ConfirmMove(),
            EnterAttack = () => _session.EnterMode("attack"),
            EnterSpell = () => _session.EnterMode("spell"),
            EnterItem = () => _session.EnterItem(),
            ToggleItemAim = cell => _session.ToggleItemAim(cell),
            SetItemAxisDeg = deg => _session.SetItemAreaAxisDeg(deg),
            EndTurn = () => _session.EndTurn(),
            Resync = () => _session.Resync(),
            Cancel = () => _session.CancelMode(),
            HoverPreview = preview =>
            {
                _hoverPreview = preview;
                _board.SetHoverPreview(preview);
            },
            Respond = optionId => _session.Respond(optionId),
            BackToMenu = () => _ = _app.BackToMenu(),
            SetEquipmentMode = mode =>
            {
                if (_equipmentMode == mode) return;
                _equipmentMode = mode;
                Refresh();
            },
        };

        _board.BindSession(session, settings, assets);
        _board.BoardReady += OnBoardReady;
        _board.SetHoverPreview(null);

        var diceSlot = GetNode<Control>("Body/LayoutRow/Center/BoardShell/DiceOverlaySlot");
        _diceOverlay = new DiceRollOverlay();
        diceSlot.AddChild(_diceOverlay);
        _diceOverlay.Bind(_board, session, settings);
        _sequencer = new AnimationSequencer(_board, roll => _diceOverlay.PlayAsync(roll));
        _session.EventAnimationHandler = events => _sequencer.PlayEventsAsync(events);
        _session.PreAnimationDelay = ms => _sequencer != null ? _sequencer.DelayAsync(ms) : Task.CompletedTask;

        _session.Changed += OnSessionChanged;
        TreeExiting += Cleanup;
        Refresh();
    }

    private void Cleanup()
    {
        _board.BoardReady -= OnBoardReady;
        _session.Changed -= OnSessionChanged;
        Resized -= UpdateOverlaySizes;
        if (_session.EventAnimationHandler != null)
        {
            _session.EventAnimationHandler = null;
        }
        if (_session.PreAnimationDelay != null)
        {
            _session.PreAnimationDelay = null;
        }
        _diceOverlay?.Cancel();
        _board.Unbind();
    }

    private void OnBoardReady()
    {
        _app.NotifyBoardReady();
    }

    private void OnSessionChanged()
    {
        if (_refreshQueued) return;
        _refreshQueued = true;
        CallDeferred(nameof(Refresh));
    }

    private void ComputeInteractionKey()
    {
        var selected = _session.Selected;
        var key = $"{selected?.Kind}:{selected?.UnitId}:{selected?.Position?.Key}|{_session.InteractionMode}|{_session.AttackOptionId}|{_session.AttackTarget?.Key}|" +
            $"{_session.SpellOptionIndex}|{string.Join(',', _session.SpellAims.ConvertAll(a => a.Key))}|{_session.SpellAreaOrigin?.Key}|" +
            $"{_session.ItemOptionIndex}|{string.Join(',', _session.ItemAims.ConvertAll(a => a.Key))}|{_session.ItemAreaOrigin?.Key}";
        if (key != _interactionKey)
        {
            _interactionKey = key;
            _hoverPreview = null;
            _board.SetHoverPreview(null);
            if (_focusLayerZ != null)
            {
                _focusLayerZ = null;
                _board.SetLayerFocus(null);
            }
        }
    }

    public void Refresh()
    {
        _refreshQueued = false;
        if (_session == null || _board == null) return;
        ComputeInteractionKey();
        var snapshot = _session.Snapshot;
        var legal = _session.Legal;
        var busy = _session.Busy;
        var locked = _session.Prompt != null;
        var weaponChoosing = _session.InteractionMode == InteractionMode.Attack && _session.AttackOptionId == null;
        var spellChoosing = _session.InteractionMode == InteractionMode.Spell && _session.SpellOptionIndex == null;
        var itemChoosing = _session.InteractionMode == InteractionMode.Item && _session.ItemOptionIndex == null;
        var attackTargeting = _session.InteractionMode == InteractionMode.Attack && _session.AttackOptionId != null;
        var spellTargeting = _session.InteractionMode == InteractionMode.Spell && _session.SpellOptionIndex != null;
        var itemTargeting = _session.InteractionMode == InteractionMode.Item && _session.ItemOptionIndex != null;
        var awaitingChoice = weaponChoosing || spellChoosing || itemChoosing;
        var actorAvailable = FogLogic.ActorVisible(legal?.ActorId, _session.Fog, _session.FullVision);

        var selected = _session.Selected;
        var selectionKey = $"{selected?.Kind}:{selected?.UnitId}:{selected?.Position?.Key}";
        var interactionKey =
            $"{_session.InteractionMode}|{_session.AttackOptionId}|{_session.AttackTarget?.Key}|" +
            $"{_session.SpellOptionIndex}|{_session.SpellSlotIndex}|{_session.SpellAreaOrigin?.Key}|{_session.SpellAreaAxisDeg}|" +
            $"{_session.ItemOptionIndex}|{_session.ItemAreaOrigin?.Key}|{_session.ItemAreaAxisDeg}|{string.Join(',', _session.ItemAims.ConvertAll(a => a.Key))}|" +
            $"{string.Join(',', _session.SpellAims.ConvertAll(a => a.Key))}|{_session.MovePreview?.Key}|{selectionKey}";
        var stateRev = _session.StateRevision;

        var topbarKey =
            $"{_session.CampaignName}|{_session.Mode}|{_session.RoomCode}|{_session.SeatId}|" +
            $"{snapshot?.Round}|{snapshot?.Phase}|{_session.Status}|{_session.SnapshotHash}|{busy}|{_logOpen}|{_helpOpen}|" +
            $"{(_session.Mode == "solo" ? _app.AutoBattleEnabled : false)}";
        if (topbarKey != _topbarKey)
        {
            _topbarKey = topbarKey;
            BuildTopbar(snapshot, actorAvailable);
        }

        var leftKey = $"{stateRev}|{_session.CampaignId}";
        if (leftKey != _leftKey)
        {
            _leftKey = leftKey;
            BuildLeft(snapshot);
        }

        var inspectorKey =
            $"{stateRev}|{selectionKey}|{_session.InteractionMode}|{_session.AttackOptionId}|" +
            $"{_session.SpellOptionIndex}|{_session.ItemOptionIndex}|{_equipmentMode}|{weaponChoosing}|{spellChoosing}|{itemChoosing}";
        if (inspectorKey != _inspectorKey)
        {
            _inspectorKey = inspectorKey;
            BuildInspectorPanel(weaponChoosing, spellChoosing, itemChoosing);
        }

        var actionKey =
            $"{stateRev}|{interactionKey}|{busy}|{locked}|{weaponChoosing}|{spellChoosing}|{itemChoosing}|" +
            $"{attackTargeting}|{spellTargeting}|{itemTargeting}|{_session.Notice}|{_app.Settings.ShowHints}";
        if (actionKey != _actionKey)
        {
            _actionKey = actionKey;
            BuildActionPanel(snapshot, attackTargeting, spellTargeting, itemTargeting);
        }

        UpdateHints(legal, busy, locked, actorAvailable, weaponChoosing, spellChoosing, itemChoosing);

        var logKey = _logOpen ? $"1|{_session.LogRevision}" : "0";
        if (logKey != _logDrawerKey)
        {
            _logDrawerKey = logKey;
            UpdateLogDrawer();
        }

        var overlayKey = $"{_session.Status}|{snapshot == null}|{_session.Map == null}|{_session.Notice}|{_session.Detail}";
        if (overlayKey != _overlayKey)
        {
            _overlayKey = overlayKey;
            UpdateConnectionOverlay(snapshot);
        }

        var hasPrompt = _session.Prompt != null && snapshot != null;
        var promptKey = hasPrompt ? $"{_session.Prompt!.Id}|{stateRev}|{busy}" : "none";
        if (promptKey != _promptKey)
        {
            _promptKey = promptKey;
            BattlePanels.ShowPrompt(_promptLayer, _session, _callbacks);
        }

        var helpKey = _helpOpen ? "open" : "closed";
        if (helpKey != _helpKey)
        {
            _helpKey = helpKey;
            if (_helpOpen)
            {
                BattlePanels.ShowHelp(_helpLayer, CloseHelp);
            }
            else
            {
                PixelPanelFactory.ClearChildren(_helpLayer);
                _helpLayer.Visible = false;
            }
        }

        var selectedUnitZ = selected?.Kind == "unit" && snapshot != null
            ? snapshot.FindUnit(selected.UnitId)?.Position.Z
            : null;
        _layerSelector.Update(_session.Map, selectedUnitZ, _focusLayerZ);

        _board.SetEnabled(_session.Status == "ready" && !busy && !locked && !_helpOpen && !awaitingChoice);
        _board.SetHoverPreview(_hoverPreview);

        var manualAiActor = _session.ManualAiActorId;
        if (manualAiActor != null && !busy && !locked)
        {
            _app.RequestAiDebugPreview($"{stateRev}|{manualAiActor}");
        }
        else
        {
            _app.ClearAiDebugPreview();
        }
    }

    public void SetAiDebugOverlay(AiWeightOverlay? overlay)
    {
        if (!IsInstanceValid(this) || _board == null || !IsInstanceValid(_board))
        {
            return;
        }
        _board.SetAiWeights(overlay);
    }

    private void BuildTopbar(GameState? snapshot, bool actorAvailable)
    {
        PixelPanelFactory.ClearChildren(_topbarLeft);
        PixelPanelFactory.ClearChildren(_topbarCenter);
        PixelPanelFactory.ClearChildren(_topbarRight);

        var back = PixelUi.MakeButton("← 主菜单", ButtonVariant.Normal, 32);
        back.Pressed += () => _ = _app.BackToMenu();
        _topbarLeft.AddChild(back);
        var titleBox = PixelUi.VBox(0);
        var title = PixelUi.Label(_session.CampaignName.Length > 0 ? _session.CampaignName : "战斗", 14, ThemeTokens.GoldLight, pixel: true);
        titleBox.AddChild(title);
        var multiplayer = _session.Mode is "host" or "join";
        var meta = multiplayer
            ? $"多人模式 · Room ID {_session.RoomCode} · {_session.SeatId}"
            : "单人模式";
        titleBox.AddChild(PixelUi.Label(meta, 10, ThemeTokens.ParchmentDim, pixel: true));
        _topbarLeft.AddChild(titleBox);

        if (snapshot != null)
        {
            var roundBadge = PixelUi.MakeButton($"第 {snapshot.Round} 轮", ButtonVariant.Normal, 30);
            roundBadge.Disabled = true;
            roundBadge.AddThemeColorOverride("font_disabled_color", ThemeTokens.GoldLight);
            roundBadge.AddThemeStyleboxOverride("disabled", TacticsTheme.Box(ThemeTokens.WoodDark, ThemeTokens.GoldDark, 2, 6));
            _topbarCenter.AddChild(roundBadge);
            _topbarCenter.AddChild(Chip(snapshot.Phase, ThemeTokens.ParchmentDim));
        }
        var statusLabel = StatusText.TryGetValue(_session.Status, out var s) ? s : _session.Status;
        _topbarCenter.AddChild(Chip(statusLabel, _session.Status == "ready" ? ThemeTokens.Success : ThemeTokens.Gold));
        if (!string.IsNullOrEmpty(_session.SnapshotHash))
        {
            var hash = _session.SnapshotHash.Length > 8 ? _session.SnapshotHash[..8] : _session.SnapshotHash;
            _topbarCenter.AddChild(Chip($"hash {hash}", ThemeTokens.Steel));
        }

        if (_session.Busy)
        {
            _topbarRight.AddChild(PixelUi.Label("⏳ 结算中", 12, ThemeTokens.Gold, pixel: true));
        }
        if (_session.Mode == "solo")
        {
            var autoOn = _app.AutoBattleEnabled;
            var autoButton = PixelUi.MakeButton(autoOn ? "自动 开" : "自动 关", autoOn ? ButtonVariant.Primary : ButtonVariant.Normal, 30);
            autoButton.TooltipText = autoOn ? "关闭自动战斗（下一次决策起交还）" : "开启自动战斗：所有单位由主机 AI 操作";
            autoButton.Pressed += () =>
            {
                _app.SetAutoBattle(!_app.AutoBattleEnabled);
                Refresh();
            };
            _topbarRight.AddChild(autoButton);
        }
        var logButton = PixelUi.MakeButton(">_", _logOpen ? ButtonVariant.Primary : ButtonVariant.Normal, 30);
        logButton.TooltipText = _logOpen ? "收回事件编年史" : "拉出事件编年史";
        logButton.Pressed += () =>
        {
            _logOpen = !_logOpen;
            Refresh();
        };
        _topbarRight.AddChild(logButton);
        var helpButton = PixelUi.MakeButton("?", _helpOpen ? ButtonVariant.Primary : ButtonVariant.Normal, 30);
        helpButton.TooltipText = "操作帮助";
        helpButton.Pressed += () =>
        {
            _helpOpen = true;
            Refresh();
        };
        _topbarRight.AddChild(helpButton);
    }

    private static Control Chip(string text, Color color)
    {
        var label = PixelUi.Label(text, 11, color, pixel: true);
        var panel = new PanelContainer();
        panel.AddThemeStyleboxOverride("panel", TacticsTheme.Box(ThemeTokens.WoodDark, ThemeTokens.WoodLight, 1, 4));
        panel.AddChild(label);
        return panel;
    }

    private void BuildLeft(GameState? snapshot)
    {
        PixelPanelFactory.ClearChildren(_leftContent);
        var objective = _session.CampaignJson != null
            ? new TacticsDnd.Content.VictoryObjective
            {
                Kind = TacticsDnd.Net.JsonUtil.GetString(TacticsDnd.Net.JsonUtil.GetObject(_session.CampaignJson, "victoryObjective"), "kind") ?? "",
                Text = TacticsDnd.Net.JsonUtil.GetString(TacticsDnd.Net.JsonUtil.GetObject(_session.CampaignJson, "victoryObjective"), "text"),
            }
            : null;
        _leftContent.AddChild(BattlePanels.VictoryObjectiveCard(objective));
        _leftContent.AddChild(BattlePanels.BuildInitiative(_session, _callbacks));
        _leftContent.AddChild(new Control
        {
            CustomMinimumSize = new Vector2(0, LayoutSpec.BattleMargin),
            MouseFilter = MouseFilterEnum.Ignore,
        });
    }

    private void BuildInspectorPanel(bool weaponChoosing, bool spellChoosing, bool itemChoosing)
    {
        PixelPanelFactory.ClearChildren(_inspectorSlot);
        var inspectorContent = BattlePanels.BuildSelected(_session, _callbacks, _assets, _equipmentMode);
        var inspectorTitle = weaponChoosing ? "选择武器" : spellChoosing ? "选择法术" : itemChoosing ? "选择物品" : "选中对象";
        var inspectorPanel = PixelPanelFactory.Build(inspectorTitle, inspectorContent, scrollable: true, showScrollTrack: false);
        _inspectorSlot.AddChild(inspectorPanel);
    }

    private void BuildActionPanel(GameState? snapshot, bool attackTargeting, bool spellTargeting, bool itemTargeting)
    {
        PixelPanelFactory.ClearChildren(_actionSlot);
        Control actionContent;
        string actionTitle;
        if (attackTargeting && snapshot != null)
        {
            actionTitle = "武器攻击";
            var box = PixelUi.VBox(6);
            box.AddChild(BattlePanels.BuildAttackPanel(_session, _callbacks));
            if (!string.IsNullOrEmpty(_session.Notice))
            {
                box.AddChild(PixelUi.Label(_session.Notice, 13, ThemeTokens.Danger, wrap: true));
            }
            actionContent = box;
        }
        else if (spellTargeting && snapshot != null)
        {
            actionTitle = "施法";
            var box = PixelUi.VBox(6);
            box.AddChild(BattlePanels.BuildSpellPanel(_session, _callbacks));
            if (!string.IsNullOrEmpty(_session.Notice))
            {
                box.AddChild(PixelUi.Label(_session.Notice, 13, ThemeTokens.Danger, wrap: true));
            }
            actionContent = box;
        }
        else if (itemTargeting && snapshot != null)
        {
            actionTitle = "物品";
            var box = PixelUi.VBox(6);
            box.AddChild(BattlePanels.BuildItemPanel(_session, _callbacks));
            if (!string.IsNullOrEmpty(_session.Notice))
            {
                box.AddChild(PixelUi.Label(_session.Notice, 13, ThemeTokens.Danger, wrap: true));
            }
            actionContent = box;
        }
        else
        {
            actionTitle = "行动";
            actionContent = BattlePanels.BuildActionBar(_session, _callbacks, _app.Settings.ShowHints);
        }
        var actionPanel = PixelPanelFactory.Build(actionTitle, actionContent, scrollable: false, padding: 10);
        _actionSlot.AddChild(actionPanel);
    }

    private void UpdateOverlaySizes()
    {
        if (_logDrawer == null)
        {
            return;
        }
        var viewHeight = GetViewportRect().Size.Y;
        var drawerHeight = Mathf.Min(LayoutSpec.BattleLogDrawerMaxHeight, Mathf.Round(viewHeight * LayoutSpec.BattleLogDrawerRatio));
        _logDrawer.OffsetTop = -LayoutSpec.BattleMargin - drawerHeight;
        _logDrawer.OffsetBottom = -LayoutSpec.BattleMargin;
        _logDrawer.OffsetLeft = LayoutSpec.BattleMargin;
        _logDrawer.OffsetRight = -LayoutSpec.BattleMargin;
    }

    private void UpdateHints(LegalActions? legal, bool busy, bool locked, bool actorAvailable, bool weaponChoosing, bool spellChoosing, bool itemChoosing)
    {
        string hint;
        if (locked)
        {
            hint = "等待响应：借机攻击";
        }
        else if (_session.Status != "ready")
        {
            hint = "正在连接引擎…";
        }
        else if (busy)
        {
            hint = "结算中…";
        }
        else if (!actorAvailable)
        {
            hint = "当前行动者不在视野内：请在主菜单“规则”开启“显示全图视野”后操作";
        }
        else if (_session.InteractionMode == InteractionMode.Inspect && _session.MovePreview != null)
        {
            hint = $"移动预览：目标 {CombatText.FormatPoint(_session.MovePreview)} · 点击其他蓝色格更换，按“移动”或 M 确认（Esc 取消）";
        }
        else if (_session.InteractionMode == InteractionMode.Attack)
        {
            if (weaponChoosing)
            {
                hint = "攻击模式：在右侧“选择武器”中选择武器（Esc 取消）";
            }
            else
            {
                var name = "武器";
                if (legal != null && _session.AttackOptionId != null)
                {
                    foreach (var option in legal.AttackOptions)
                    {
                        if (option.ActionId == _session.AttackOptionId) { name = option.Name; break; }
                    }
                }
                hint = $"攻击模式：{name} · 点击淡黄范围内任意格点作为请求落点（被阻挡会自动修正；Esc 取消）";
            }
        }
        else if (_session.InteractionMode == InteractionMode.Spell)
        {
            if (spellChoosing)
            {
                hint = "施法模式：在右侧“选择法术”中选择法术（Esc 取消）";
            }
            else
            {
                var name = "选择法术";
                var levelLabel = "";
                if (legal != null && _session.SpellOptionIndex != null && _session.SpellOptionIndex.Value < legal.SpellOptions.Count)
                {
                    var option = legal.SpellOptions[_session.SpellOptionIndex.Value];
                    name = option.Name;
                    if (_session.SpellSlotIndex != null && _session.SpellSlotIndex.Value < option.SlotOptions.Count)
                    {
                        var slot = option.SlotOptions[_session.SpellSlotIndex.Value];
                        levelLabel = slot.SlotLevel == 0 ? "戏法" : $"{slot.SlotLevel} 环{(slot.Upcast > 0 ? $" · 升环 +{slot.Upcast}" : "")}";
                    }
                }
                var aimed = _session.InteractionMode == InteractionMode.Spell && _session.SpellOptionIndex != null &&
                    legal != null && _session.SpellOptionIndex.Value < legal.SpellOptions.Count &&
                    (legal.SpellOptions[_session.SpellOptionIndex.Value].Area?.Shape is "cone" or "line") &&
                    legal.SpellOptions[_session.SpellOptionIndex.Value].Area?.AxisMode == "aimed";
                hint = $"施法模式：{name}{(levelLabel.Length > 0 ? $"（{levelLabel}）" : "")} · 点击范围内请求目标点/落点并在右侧确认" +
                    (aimed ? " · 滚轮以 10° 调整锥形/直线朝向" : "") + "（Esc 取消）";
            }
        }
        else if (_session.InteractionMode == InteractionMode.Item)
        {
            if (itemChoosing)
            {
                hint = "物品模式：在右侧“选择物品”中选择可用物品（Esc 取消）";
            }
            else
            {
                var name = "物品";
                if (legal != null && _session.ItemOptionIndex != null && _session.ItemOptionIndex.Value < legal.ItemOptions.Count)
                {
                    name = legal.ItemOptions[_session.ItemOptionIndex.Value].Name;
                }
                hint = $"物品模式：{name} · 在棋盘选择目标/坐标并在右侧确认使用（Esc 取消）";
            }
        }
        else
        {
            hint = "点击蓝色格预览移动，再按“移动”或 M 确认；点击单位或地块查看属性。";
        }
        if (_session.AiDecisionViewHint && _session.ManualAiActorId is { Length: > 0 } manualAiActor)
        {
            hint += $" · AI 决策查看：{_session.UnitName(manualAiActor)} 由你手动操作，结束回合/E 执行 AI 操作";
        }
        else if (_app.Settings.ShowHints)
        {
            hint += " · 快捷键 M 移动 / A 攻击 / C 施法 / E 结束回合 · 长按拖动地图 / 滚轮缩放";
        }
        if (_boardHint.Text != hint)
        {
            _boardHint.Text = hint;
        }
    }

    private void UpdateLogDrawer()
    {
        _logDrawer.Visible = _logOpen;
        if (!_logOpen) return;
        PixelPanelFactory.ClearChildren(_logDrawer);
        var panel = PixelPanelFactory.Build("事件编年史", BattlePanels.BuildLog(_session), scrollable: true);
        _logDrawer.AddChild(panel);
        PixelUi.Fill(panel);
    }

    private void UpdateConnectionOverlay(GameState? snapshot)
    {
        var show = _session.Status != "ready" || snapshot == null || _session.Map == null;
        _connectionOverlay.Visible = show;
        PixelPanelFactory.ClearChildren(_connectionOverlay);
        if (!show) return;
        var center = new CenterContainer();
        PixelUi.Fill(center);
        _connectionOverlay.AddChild(center);
        var panel = new PanelContainer { CustomMinimumSize = new Vector2(380, 0) };
        center.AddChild(panel);
        var box = PixelUi.VBox(8);
        panel.AddChild(box);
        box.AddChild(PixelUi.Label(_session.Status == "connecting" ? "正在连接引擎…" : "连接状态", 18, ThemeTokens.GoldLight, pixel: true));
        var statusText = StatusText.TryGetValue(_session.Status, out var s) ? s : _session.Status;
        box.AddChild(PixelUi.Label(_session.Notice.Length > 0 ? _session.Notice : _session.Detail.Length > 0 ? _session.Detail : statusText, 14, ThemeTokens.Parchment, wrap: true));
        var back = PixelUi.MakeButton("返回主菜单", ButtonVariant.Normal, 36);
        back.Pressed += () => _ = _app.BackToMenu();
        box.AddChild(back);
    }

    private void CloseHelp()
    {
        _helpOpen = false;
        Refresh();
    }

    public override void _UnhandledKeyInput(InputEvent @event)
    {
        if (@event is not InputEventKey { Pressed: true } key) return;
        if (key.Echo) return;
        if (key.Keycode == Key.Escape)
        {
            if (_helpOpen)
            {
                CloseHelp();
            }
            else if (_logOpen)
            {
                _logOpen = false;
                Refresh();
            }
            else
            {
                _session.CancelMode();
            }
            GetViewport().SetInputAsHandled();
            return;
        }
        if (_helpOpen) return;
        if (_session.Status != "ready" || _session.Busy || _session.Prompt != null || _session.Legal == null) return;
        var legal = _session.Legal;
        if (!FogLogic.ActorVisible(legal.ActorId, _session.Fog, _session.FullVision)) return;
        switch (key.Keycode)
        {
            case Key.M:
                _session.ConfirmMove();
                GetViewport().SetInputAsHandled();
                break;
            case Key.A:
                _session.EnterMode("attack");
                GetViewport().SetInputAsHandled();
                break;
            case Key.C:
                _session.EnterMode("spell");
                GetViewport().SetInputAsHandled();
                break;
            case Key.I:
                _session.EnterItem();
                GetViewport().SetInputAsHandled();
                break;
            case Key.E:
                _session.EndTurn();
                GetViewport().SetInputAsHandled();
                break;
            case Key.Enter:
                if (_session.InteractionMode == InteractionMode.Spell) _session.ConfirmSpell();
                else if (_session.InteractionMode == InteractionMode.Attack && _session.AttackOptionId != null) _session.ConfirmAttack();
                GetViewport().SetInputAsHandled();
                break;
        }
    }
}
