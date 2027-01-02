using System;
using System.Collections.Generic;
using System.IO;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Godot;
using TacticsDnd.Content;
using TacticsDnd.Logic;
using TacticsDnd.Models;
using TacticsDnd.Net;
using TacticsDnd.UI;
using TacticsDnd.UI.Components;
using TacticsDND.Content;
using TacticsDND.Engine;
using CoreJsJson = TacticsDND.Core.JsJson;

namespace TacticsDnd.App;

public sealed class CatalogLoadResult
{
    public string Raw { get; init; } = "";
    public TacticsDND.Core.PackContent? Content { get; init; }
    public JsonObject? Catalog { get; init; }
}

public sealed class HostRoomInfo
{
    public string Url { get; init; } = "";
    public string LanUrl { get; init; } = "";
    public string RoomCode { get; init; } = "";
    public long Seed { get; init; }
    public string CampaignId { get; init; } = "";
    public string CampaignName { get; init; } = "";
}

public sealed class BattleTransitionState
{
    public int Id { get; init; }
    public string Mode { get; init; } = "";
    public CampaignSummary? Campaign { get; set; }
    public long? Seed { get; set; }
    public bool AnimationDone;
    public bool ConnectionReady;
    public bool BoardReady;
    public bool ScreenSwitched;
    public GameSession? Session;
}

public partial class App : Control
{
    private const ulong BootMinVisibleMs = 400;

    private AppArgs _args = null!;
    public ExternalPaths Paths { get; private set; } = null!;
    public EngineCatalog? Catalog { get; private set; }
    public string CatalogError { get; private set; } = "";
    public bool CatalogLoading { get; private set; }
    public PlayerStateStore PlayerState { get; private set; } = null!;
    public SettingsStore SettingsStore { get; private set; } = null!;
    public UiSettings Settings => SettingsStore.Settings;
    public bool MenuBusy { get; private set; }
    public string MenuError { get; private set; } = "";
    public string MenuNotice { get; private set; } = "";
    public HostRoomInfo? HostRoom { get; private set; }
    public PackAssetResolver Assets { get; private set; } = null!;

    private CSharpEngineHost _csharp = null!;
    private GameSession? _session;
    private BootSplash? _splash;
    private Control? _currentScreen;
    private string _screen = "boot";
    private Task<CatalogLoadResult?>? _catalogTask;
    private TacticsDND.Core.PackContent? _preparedPack;
    private JsonObject? _preparedCatalog;
    private int _engineStartSeq;
    private bool _bootReady;
    private bool _dismissStarted;
    private ulong _bootStartedMs;
    private bool _splashDismissed;
    private bool _selfTestStarted;
    private bool _pendingResultScreen;
    private bool _pendingSessionFailure;
    private string _pendingSessionFailureNotice = "";
    private bool _exiting;
    private ScreenTransitionLayer _transitionLayer = null!;
    private BattleTransitionState? _battleTransition;
    private bool _resultTransitionActive;
    private Rect2? _transitionOrigin;
    private int _transitionSeq;
    private bool _soloAiDecisionView;
    private Task<AiDebugSnapshot?>? _aiDebugTask;
    private string? _aiDebugTaskKey;
    private string? _aiDebugRequestedKey;
    private string? _aiDebugAppliedKey;
    private AiWeightOverlay? _aiDebugOverlay;

    public override void _Ready()
    {
        PixelUi.Fill(this);
        Theme = TacticsTheme.Create();
        _bootStartedMs = Time.GetTicksMsec();
        _args = AppArgs.Parse();

        try
        {
            Paths = ExternalPaths.Resolve(_args);
            Directory.CreateDirectory(Paths.DataDir);
        }
        catch (Exception error)
        {
            GD.PrintErr($"[app] 初始化路径失败：{error.Message}");
            MenuError = $"初始化路径失败：{error.Message}";
            Paths = ExternalPaths.Resolve(new AppArgs());
        }

        _csharp = new CSharpEngineHost(Paths);
        Assets = new PackAssetResolver(Paths.PackDir);

        try
        {
            PlayerState = PlayerStateStore.Load(Paths.DataDir);
        }
        catch (Exception error)
        {
            GD.PrintErr($"[app] 读取玩家状态失败：{error.Message}");
            MenuError = $"读取玩家状态失败：{error.Message}";
            PlayerState = PlayerStateStore.Load(Path.Combine(Path.GetTempPath(), "tactics-dnd-fallback"));
        }

        try
        {
            SettingsStore = SettingsStore.Load(Paths.DataDir);
        }
        catch (Exception error)
        {
            GD.PrintErr($"[app] 读取设置失败：{error.Message}");
            MenuError = $"读取设置失败：{error.Message}";
            SettingsStore = SettingsStore.Load(Path.Combine(Path.GetTempPath(), "tactics-dnd-fallback"));
        }

        GD.Print($"[app] {Paths.Describe()}");
        ShowSplash();
        _transitionLayer = new ScreenTransitionLayer();
        AddChild(_transitionLayer);
        PixelUi.Fill(_transitionLayer);
        ReloadCatalog();
    }

    private void ShowSplash()
    {
        var scene = GD.Load<PackedScene>("res://scenes/BootSplash.tscn");
        _splash = scene.Instantiate<BootSplash>();
        _splash.Dismissed += OnSplashDismissed;
        AddChild(_splash);
        PixelUi.Fill(_splash);
    }

    private void OnSplashDismissed()
    {
        _splash = null;
        _splashDismissed = true;
        if (_args.Phase1Smoke && !_selfTestStarted)
        {
            _selfTestStarted = true;
            _ = RunSelfTestAsync();
        }
        else if (_args.Phase2Smoke && !_selfTestStarted)
        {
            _selfTestStarted = true;
            _ = RunPhase2SelfTestAsync();
        }
        else if (_args.Phase3Smoke && !_selfTestStarted)
        {
            _selfTestStarted = true;
            _ = RunPhase3SelfTestAsync();
        }
        else if (_args.Phase4Smoke && !_selfTestStarted)
        {
            _selfTestStarted = true;
            _ = RunPhase4SelfTestAsync();
        }
        else if (!string.IsNullOrEmpty(_args.Campaign))
        {
            _ = StartSolo(_args.Campaign, _args.Seed, _args.AutoBattle);
        }
    }

    public void ReloadCatalog()
    {
        if (CatalogLoading)
        {
            return;
        }
        CatalogLoading = true;
        CatalogError = "";
        _preparedPack = null;
        _preparedCatalog = null;
        _catalogTask = Task.Run<CatalogLoadResult?>(() => RunCSharpCatalog());
        RefreshMenu();
    }

    private CatalogLoadResult? RunCSharpCatalog()
    {
        var content = PackLoader.LoadPack(Paths.PackDir);
        var catalog = CatalogBuilder.BuildCatalog(content);
        var raw = CoreJsJson.Canonical(catalog);
        return new CatalogLoadResult { Raw = raw, Content = content, Catalog = catalog };
    }

    private void PollCatalog()
    {
        var task = _catalogTask;
        if (task == null || !task.IsCompleted)
        {
            return;
        }
        _catalogTask = null;
        try
        {
            var result = task.GetAwaiter().GetResult();
            if (result == null || string.IsNullOrEmpty(result.Raw))
            {
                throw new InvalidOperationException("引擎目录输出为空");
            }
            _preparedPack = result.Content;
            _preparedCatalog = result.Catalog;
            Catalog = CatalogService.Parse(result.Raw);
            CatalogError = "";
        }
        catch (Exception error)
        {
            Catalog = null;
            CatalogError = FormatCatalogError(error.Message);
        }
        finally
        {
            CatalogLoading = false;
            _bootReady = true;
            RefreshMenu();
        }
    }

    private static string FormatCatalogError(string message)
    {
        const string prefix = "PACK_NOT_FOUND:";
        if (message.TrimStart().StartsWith(prefix, StringComparison.Ordinal))
        {
            var path = message.TrimStart()[prefix.Length..].Trim();
            return $"未找到外置资源包：{path}（请确认 packs/builtin/dnd_5e 完整）";
        }
        return message;
    }

    public override void _Process(double delta)
    {
        PollCatalog();
        _session?.Poll();
        PollAiDebugPreview();

        if (_bootReady && !_dismissStarted && Time.GetTicksMsec() - _bootStartedMs >= BootMinVisibleMs)
        {
            _dismissStarted = true;
            if (_screen == "boot")
            {
                SwitchToMenu();
            }
            _splash?.Dismiss(Settings.ReducedMotion);
        }

        if (_pendingSessionFailure)
        {
            _pendingSessionFailure = false;
            var notice = _pendingSessionFailureNotice;
            _pendingSessionFailureNotice = "";
            RollbackToMenuFromSession(notice);
        }

        if (_pendingResultScreen && !_resultTransitionActive && _screen == "battle" && _session != null && !_session.Busy)
        {
            _pendingResultScreen = false;
            if (_session.Snapshot?.Phase == "ended")
            {
                _resultTransitionActive = true;
                var session = _session;
                _transitionLayer.ShowBattleEnd(
                    Settings.ReducedMotion,
                    onCovered: () =>
                    {
                        if (_screen == "battle" && _session == session)
                        {
                            SwitchToResult(session, startHidden: true);
                        }
                    },
                    onReveal: () =>
                    {
                        if (_currentScreen is ResultScreen result)
                        {
                            result.RevealContent(Settings.ReducedMotion);
                        }
                    },
                    onEndComplete: () => { _resultTransitionActive = false; });
            }
        }
    }

    public override void _Notification(int what)
    {
        if (what == NotificationWMCloseRequest)
        {
            CleanupEngine();
            GetTree().Quit();
        }
    }

    public override void _ExitTree()
    {
        CleanupEngine();
    }

    private void CleanupEngine()
    {
        if (_exiting)
        {
            return;
        }
        _exiting = true;
        try
        {
            if (_session != null)
            {
                _session.Changed -= OnSessionChanged;
                _session.Close();
                _session = null;
            }
        }
        catch
        {
            // ignore
        }
        _csharp?.Stop();
    }

    private void StopEngines()
    {
        _engineStartSeq++;
        _soloAiDecisionView = false;
        ResetAiDebugPreview();
        _csharp.Stop();
    }

    public void RequestAiDebugPreview(string key)
    {
        if (!_soloAiDecisionView || _screen != "battle" || _session == null || _session.Mode != "solo")
        {
            ClearAiDebugPreview();
            return;
        }
        if (_aiDebugRequestedKey == key && (_aiDebugAppliedKey == key || _aiDebugTaskKey == key))
        {
            return;
        }
        _aiDebugRequestedKey = key;
        if (_aiDebugAppliedKey != key && _aiDebugOverlay != null)
        {
            _aiDebugOverlay = null;
            _aiDebugAppliedKey = null;
            ApplyAiDebugOverlayToScreen(null);
        }
        TryStartAiDebugTask();
    }

    public void ClearAiDebugPreview()
    {
        _aiDebugRequestedKey = null;
        if (_aiDebugOverlay != null || _aiDebugAppliedKey != null)
        {
            _aiDebugOverlay = null;
            _aiDebugAppliedKey = null;
            ApplyAiDebugOverlayToScreen(null);
        }
    }

    private void ResetAiDebugPreview()
    {
        _aiDebugRequestedKey = null;
        _aiDebugAppliedKey = null;
        _aiDebugTaskKey = null;
        _aiDebugOverlay = null;
    }

    private void TryStartAiDebugTask()
    {
        if (_aiDebugTask != null)
        {
            return;
        }
        var key = _aiDebugRequestedKey;
        if (key == null || !_soloAiDecisionView || _screen != "battle")
        {
            return;
        }
        _aiDebugTaskKey = key;
        _aiDebugTask = Task.Run(() => _csharp.BuildSoloAiDebugSnapshot());
    }

    private void PollAiDebugPreview()
    {
        var task = _aiDebugTask;
        if (task != null && task.IsCompleted)
        {
            var key = _aiDebugTaskKey;
            _aiDebugTask = null;
            _aiDebugTaskKey = null;
            AiDebugSnapshot? snapshot = null;
            try
            {
                snapshot = task.GetAwaiter().GetResult();
            }
            catch (Exception error)
            {
                GD.PrintErr($"[ai-debug] {error.Message}");
            }
            if (key != null && key == _aiDebugRequestedKey && _soloAiDecisionView && _screen == "battle")
            {
                _aiDebugAppliedKey = snapshot != null ? key : null;
                _aiDebugOverlay = ConvertAiDebugSnapshot(snapshot);
                ApplyAiDebugOverlayToScreen(_aiDebugOverlay);
            }
        }
        if (_aiDebugTask == null && _aiDebugRequestedKey != null && _aiDebugRequestedKey != _aiDebugAppliedKey)
        {
            TryStartAiDebugTask();
        }
    }

    private static AiWeightOverlay? ConvertAiDebugSnapshot(AiDebugSnapshot? snapshot)
    {
        if (snapshot == null)
        {
            return null;
        }
        var overlay = new AiWeightOverlay
        {
            ActorId = snapshot.ActorId,
            StrategyId = snapshot.StrategyId,
            DecisionX = snapshot.DecisionX,
            DecisionY = snapshot.DecisionY,
            DecisionZ = snapshot.DecisionZ,
            DecisionKind = snapshot.DecisionKind,
        };
        foreach (var cell in snapshot.Cells)
        {
            var factors = new List<AiAttackFactorModel>();
            if (cell.BestAttack != null)
            {
                foreach (var factor in cell.BestAttack.Factors)
                {
                    factors.Add(new AiAttackFactorModel
                    {
                        Id = factor.Id,
                        FeatureValue = factor.FeatureValue,
                        Contribution = factor.Contribution,
                    });
                }
            }
            overlay.Cells.Add(new AiWeightCell
            {
                X = cell.X,
                Y = cell.Y,
                Z = cell.Z,
                Score = cell.Score,
                Factors = factors,
            });
        }
        return overlay;
    }

    private void ApplyAiDebugOverlayToScreen(AiWeightOverlay? overlay)
    {
        if (_currentScreen is BattleScreen screen && IsInstanceValid(screen))
        {
            screen.SetAiDebugOverlay(overlay);
        }
    }

    public void SetMenuNotice(string notice)
    {
        MenuNotice = notice ?? "";
        RefreshMenu();
    }

    private void RefreshMenu()
    {
        if (_currentScreen is MainMenuScreen menu)
        {
            menu.Refresh();
        }
    }

    private void ReplaceScreen(Control next)
    {
        if (_currentScreen != null && IsInstanceValid(_currentScreen))
        {
            RemoveChild(_currentScreen);
            _currentScreen.QueueFree();
        }
        _currentScreen = next;
        AddChild(next);
        PixelUi.Fill(next);
        if (_splash != null && IsInstanceValid(_splash) && _splash.IsInsideTree())
        {
            MoveChild(_splash, GetChildCount() - 1);
        }
        if (_transitionLayer != null && IsInstanceValid(_transitionLayer) && _transitionLayer.IsInsideTree())
        {
            MoveChild(_transitionLayer, GetChildCount() - 1);
        }
    }

    private void SwitchToMenu()
    {
        var scene = GD.Load<PackedScene>("res://scenes/MainMenu.tscn");
        var menu = scene.Instantiate<MainMenuScreen>();
        ReplaceScreen(menu);
        _screen = "menu";
        menu.Initialize(this);
    }

    public void SetTransitionOrigin(Rect2? origin)
    {
        _transitionOrigin = origin;
    }

    public void NotifyBoardReady()
    {
        var transition = _battleTransition;
        if (transition == null)
        {
            return;
        }
        transition.BoardReady = true;
        if (transition.ScreenSwitched)
        {
            _transitionLayer.NotifyBoardReady();
        }
    }

    private void BeginBattleStart(string mode, CampaignSummary? campaign, long? seed, GameSession? session = null)
    {
        var origin = _transitionOrigin;
        CancelBattleTransition();
        _transitionSeq += 1;
        var state = new BattleTransitionState
        {
            Id = _transitionSeq,
            Mode = mode,
            Campaign = campaign,
            Seed = seed,
            Session = session,
        };
        _battleTransition = state;
        if (_currentScreen is MainMenuScreen menu)
        {
            menu.SetTransitioning(true);
        }
        var data = new PrepCardData
        {
            Campaign = campaign,
            Seed = seed,
            Waiting = true,
        };
        _transitionLayer.ShowBattleStart(
            state.Id,
            data,
            origin,
            Settings.ReducedMotion,
            campaign != null,
            OnBattleTransitionAnimationDone,
            OnBattleTransitionComplete);
        _transitionOrigin = null;
    }

    private void OnBattleTransitionAnimationDone(int id)
    {
        var transition = _battleTransition;
        if (transition == null || transition.Id != id)
        {
            return;
        }
        transition.AnimationDone = true;
        TryAdvanceBattleTransition();
    }

    private void TryAdvanceBattleTransition()
    {
        var transition = _battleTransition;
        if (transition == null || transition.ScreenSwitched || !transition.AnimationDone || !transition.ConnectionReady || transition.Session == null)
        {
            return;
        }
        transition.ScreenSwitched = true;
        _transitionLayer.MarkAwaitingBoard();
        if (_screen != "battle")
        {
            SwitchToBattle(transition.Session);
        }
        if (transition.BoardReady)
        {
            _transitionLayer.NotifyBoardReady();
        }
    }

    private void OnBattleTransitionComplete(int id)
    {
        var transition = _battleTransition;
        if (transition == null || transition.Id != id)
        {
            return;
        }
        _battleTransition = null;
        MenuBusy = false;
        RefreshMenu();
    }

    private void CancelBattleTransition()
    {
        _transitionLayer?.CancelAll();
        _battleTransition = null;
        _transitionOrigin = null;
    }

    private void SwitchToBattle(GameSession session)
    {
        var scene = GD.Load<PackedScene>("res://scenes/Battle.tscn");
        var screen = scene.Instantiate<BattleScreen>();
        ReplaceScreen(screen);
        _screen = "battle";
        screen.Initialize(this, session, Assets, Settings);
    }

    private void SwitchToResult(GameSession session, bool startHidden = false)
    {
        var scene = GD.Load<PackedScene>("res://scenes/Result.tscn");
        var screen = scene.Instantiate<ResultScreen>();
        ReplaceScreen(screen);
        _screen = "result";
        screen.Initialize(this, session, startHidden);
    }

    private void ApplyViewOptions(GameSession session)
    {
        var (fullVision, showAll) = FogLogic.ReadRules(PlayerState, "2024");
        session.SetViewOptions(fullVision, showAll);
    }

    private void AttachSession(GameSession session)
    {
        if (_session != null)
        {
            _session.Changed -= OnSessionChanged;
        }
        _session = session;
        ApplyViewOptions(session);
        _session.Changed += OnSessionChanged;
    }

    private void CloseSession()
    {
        var session = _session;
        _session = null;
        _pendingResultScreen = false;
        _pendingSessionFailure = false;
        if (session != null)
        {
            session.Changed -= OnSessionChanged;
            try
            {
                session.Close();
            }
            catch
            {
                // ignore
            }
        }
    }

    private void OnSessionChanged()
    {
        var session = _session;
        if (session == null)
        {
            return;
        }
        var snapshot = session.Snapshot;
        if (snapshot != null)
        {
            if (snapshot.Phase == "ended")
            {
                if (snapshot.Outcome == "victory" && !string.IsNullOrEmpty(session.CampaignId) &&
                    !PlayerState.CompletedCampaigns.ContainsKey(session.CampaignId))
                {
                    try
                    {
                        PlayerState.MarkCampaignCompleted(session.CampaignId);
                    }
                    catch (Exception error)
                    {
                        GD.PrintErr($"[app] 保存通关记录失败：{error.Message}");
                    }
                }
                if (_screen == "battle")
                {
                    _pendingResultScreen = true;
                }
            }
        }
        if ((_screen == "battle" || _battleTransition != null) && (session.Status == "rejected" || session.Status == "closed"))
        {
            _pendingSessionFailure = true;
            _pendingSessionFailureNotice = session.Notice;
        }
    }

    private void RollbackToMenuFromSession(string notice)
    {
        CancelBattleTransition();
        _resultTransitionActive = false;
        CloseSession();
        StopEngines();
        HostRoom = null;
        MenuBusy = false;
        MenuError = string.IsNullOrEmpty(notice) ? "战斗连接已断开" : notice;
        SwitchToMenu();
        RefreshMenu();
    }

    private async Task<bool> WaitSessionSettledAsync(GameSession session, int timeoutMs)
    {
        var start = Time.GetTicksMsec();
        while (session.Status == "connecting")
        {
            if (Time.GetTicksMsec() - start > (ulong)timeoutMs)
            {
                return false;
            }
            await ToSignal(GetTree(), SceneTree.SignalName.ProcessFrame);
            if (!IsInstanceValid(this))
            {
                return false;
            }
        }
        return true;
    }

    public bool AutoBattleEnabled => _csharp.SoloAutoBattle;

    public void SetAutoBattle(bool enabled)
    {
        _csharp.SetSoloAutoBattle(enabled);
        if (_session != null && _session.Mode == "solo")
        {
            _session.SetAutoBattleHint(enabled);
        }
    }

    public async Task StartSolo(string campaignId, long? seed, bool autoBattle = false, bool? playerControlsEnemies = null)
    {
        if (MenuBusy)
        {
            return;
        }
        var campaign = Catalog?.FindCampaign(campaignId);
        if (campaign == null)
        {
            MenuError = $"未找到战役：{campaignId}";
            RefreshMenu();
            return;
        }
        MenuBusy = true;
        MenuError = "";
        MenuNotice = "";
        CloseSession();
        StopEngines();
        HostRoom = null;
        RefreshMenu();
        BeginBattleStart("solo", campaign, seed);
        var startSeq = _engineStartSeq;
        try
        {
            var controlsEnemies = playerControlsEnemies ?? Settings.PlayerControlsEnemies;
            var viewAiDecisions = Settings.ViewAiDecisions;
            _soloAiDecisionView = viewAiDecisions;
            var preparedPack = _preparedPack;
            var preparedCatalog = _preparedCatalog;
            var buildTask = Task.Run(() => _csharp.BuildSolo(preparedPack, preparedCatalog, campaignId, seed, autoBattle, controlsEnemies, viewAiDecisions));
            var build = await AwaitTask(buildTask, 15000, "引擎启动");
            if (!IsInstanceValid(this) || startSeq != _engineStartSeq)
            {
                return;
            }
            var ready = _csharp.InstallSolo(build!);
            if (!string.IsNullOrEmpty(ready.Error))
            {
                throw new InvalidOperationException(ready.Error);
            }
            var client = _csharp.CreateSoloClient();
            var actualSeed = ready.Seed ?? seed;
            var session = new GameSession(
                ready.Url!,
                "solo",
                campaign.Id,
                campaign.Name,
                Settings.PlayerName,
                actualSeed,
                ready.RoomCode ?? "",
                Paths.DataDir,
                client);
            session.ConfigureAiHints(autoBattle, controlsEnemies, viewAiDecisions);
            AttachSession(session);
            if (_battleTransition != null)
            {
                _battleTransition.Session = session;
                _battleTransition.Seed = actualSeed;
            }
            session.Connect();
            var settled = await WaitSessionSettledAsync(session, 15000);
            if (!settled)
            {
                throw new InvalidOperationException("连接引擎超时");
            }
            if (session.Status != "ready")
            {
                throw new InvalidOperationException(string.IsNullOrEmpty(session.Notice) ? "连接引擎失败" : session.Notice);
            }
            if (_battleTransition != null)
            {
                _battleTransition.ConnectionReady = true;
                TryAdvanceBattleTransition();
            }
        }
        catch (Exception error)
        {
            if (startSeq == _engineStartSeq && IsInstanceValid(this))
            {
                _pendingSessionFailure = false;
                CancelBattleTransition();
                CloseSession();
                StopEngines();
                HostRoom = null;
                MenuBusy = false;
                SwitchToMenu();
                MenuError = error.Message;
                RefreshMenu();
            }
        }
        finally
        {
            if (startSeq == _engineStartSeq && IsInstanceValid(this))
            {
                if (_battleTransition == null)
                {
                    MenuBusy = false;
                }
                RefreshMenu();
            }
        }
    }

    public async Task CreateHost(string campaignId, long? seed)
    {
        if (MenuBusy)
        {
            return;
        }
        var campaign = Catalog?.FindCampaign(campaignId);
        if (campaign == null)
        {
            MenuError = $"未找到战役：{campaignId}";
            RefreshMenu();
            return;
        }
        MenuBusy = true;
        MenuError = "";
        MenuNotice = "";
        CloseSession();
        StopEngines();
        HostRoom = null;
        RefreshMenu();
        var startSeq = _engineStartSeq;
        try
        {
            var preparedPack = _preparedPack;
            var preparedCatalog = _preparedCatalog;
            var buildTask = Task.Run(() => _csharp.BuildHost(preparedPack, preparedCatalog, campaignId, seed));
            var build = await AwaitTask(buildTask, 15000, "引擎启动");
            if (!IsInstanceValid(this) || startSeq != _engineStartSeq)
            {
                return;
            }
            var ready = _csharp.InstallHost(build!, "0.0.0.0", 0);
            if (!string.IsNullOrEmpty(ready.Error))
            {
                throw new InvalidOperationException(ready.Error);
            }
            var localUrl = LocalIp.LocalConnectUrl(ready.Url!);
            var lanUrl = LocalIp.LanUrlFor(localUrl, LocalIp.Detect());
            HostRoom = new HostRoomInfo
            {
                Url = localUrl,
                LanUrl = lanUrl,
                RoomCode = ready.RoomCode ?? "",
                Seed = ready.Seed ?? seed ?? 0,
                CampaignId = campaignId,
                CampaignName = campaign.Name,
            };
            MenuNotice = "主机房间已创建，可使用房间码加入。";
        }
        catch (Exception error)
        {
            if (startSeq == _engineStartSeq && IsInstanceValid(this))
            {
                StopEngines();
                HostRoom = null;
                MenuBusy = false;
                MenuError = error.Message;
                RefreshMenu();
            }
        }
        finally
        {
            if (startSeq == _engineStartSeq && IsInstanceValid(this))
            {
                MenuBusy = false;
                RefreshMenu();
            }
        }
    }

    public async Task EnterHostRoom()
    {
        var room = HostRoom;
        if (room == null || MenuBusy)
        {
            return;
        }
        MenuBusy = true;
        MenuError = "";
        MenuNotice = "";
        BeginBattleStart("host", Catalog?.FindCampaign(room.CampaignId), room.Seed);
        IProtocolClient? hostClient = null;
        if (_csharp.GetStatus().Running)
        {
            try
            {
                hostClient = _csharp.CreateHostLocalClient();
            }
            catch (Exception error)
            {
                CancelBattleTransition();
                RollbackToMenuFromSession(error.Message);
                return;
            }
        }
        var session = new GameSession(
            room.Url,
            "host",
            room.CampaignId,
            room.CampaignName,
            Settings.PlayerName,
            room.Seed,
            room.RoomCode,
            Paths.DataDir,
            hostClient);
        session.ConfigureAiHints(false, false, false);
        AttachSession(session);
        if (_battleTransition != null)
        {
            _battleTransition.Session = session;
        }
        session.Connect();
        try
        {
            var settled = await WaitSessionSettledAsync(session, 15000);
            if (!settled)
            {
                throw new InvalidOperationException("连接主机引擎超时");
            }
            if (session.Status != "ready")
            {
                throw new InvalidOperationException(string.IsNullOrEmpty(session.Notice) ? "连接主机引擎失败" : session.Notice);
            }
            if (_battleTransition != null)
            {
                _battleTransition.ConnectionReady = true;
                TryAdvanceBattleTransition();
            }
        }
        catch (Exception error)
        {
            _pendingSessionFailure = false;
            CancelBattleTransition();
            RollbackToMenuFromSession(error.Message);
            HostRoom = null;
        }
    }

    public void StopHostRoom()
    {
        CancelBattleTransition();
        _resultTransitionActive = false;
        if (_session?.Mode == "host")
        {
            CloseSession();
        }
        StopEngines();
        HostRoom = null;
        MenuBusy = false;
        MenuNotice = "主机房间已停止。";
        RefreshMenu();
    }

    public async Task JoinRoom(string roomCode, string playerName)
    {
        if (MenuBusy)
        {
            return;
        }
        var normalized = RoomDiscovery.NormalizeRoomCode(roomCode);
        if (normalized.Length != 4)
        {
            MenuError = "请输入 4 位房间号";
            RefreshMenu();
            return;
        }
        MenuBusy = true;
        MenuError = "";
        MenuNotice = "";
        CloseSession();
        StopEngines();
        HostRoom = null;
        RefreshMenu();
        BeginBattleStart("join", null, null);
        try
        {
            var resolveTask = RoomDiscovery.ResolveAsync(normalized);
            var resolved = await AwaitTask(resolveTask, 4500, "房间号发现");
            if (resolved == null)
            {
                throw new InvalidOperationException("房间号发现超时");
            }
            var name = string.IsNullOrWhiteSpace(playerName) ? Settings.PlayerName : playerName.Trim();
            var session = new GameSession(
                resolved.Url,
                "join",
                "",
                "",
                name,
                null,
                resolved.RoomCode,
                Paths.DataDir);
            session.ConfigureAiHints(false, false, false);
            AttachSession(session);
            if (_battleTransition != null)
            {
                _battleTransition.Session = session;
            }
            session.Connect();
            var settled = await WaitSessionSettledAsync(session, 15000);
            if (!settled)
            {
                throw new InvalidOperationException("连接房间超时");
            }
            if (session.Status != "ready")
            {
                throw new InvalidOperationException(string.IsNullOrEmpty(session.Notice) ? "连接房间失败" : session.Notice);
            }
            var campaign = Catalog?.FindCampaign(session.CampaignId);
            if (_battleTransition != null)
            {
                _battleTransition.Campaign = campaign;
                _battleTransition.Seed = session.Seed;
                _battleTransition.ConnectionReady = true;
            }
            _transitionLayer.UpdateBattleCard(new PrepCardData
            {
                Campaign = campaign,
                Seed = session.Seed,
                Waiting = false,
            }, campaign != null);
            TryAdvanceBattleTransition();
        }
        catch (Exception error)
        {
            _pendingSessionFailure = false;
            CancelBattleTransition();
            CloseSession();
            StopEngines();
            HostRoom = null;
            MenuBusy = false;
            SwitchToMenu();
            MenuError = error.Message;
        }
        finally
        {
            if (_battleTransition == null)
            {
                MenuBusy = false;
            }
            RefreshMenu();
        }
    }

    public async Task BackToMenu()
    {
        CancelBattleTransition();
        _resultTransitionActive = false;
        _pendingResultScreen = false;
        _pendingSessionFailure = false;
        CloseSession();
        StopEngines();
        HostRoom = null;
        MenuBusy = false;
        MenuError = "";
        MenuNotice = "";
        SwitchToMenu();
        RefreshMenu();
        await Task.CompletedTask;
    }

    public async Task Rematch()
    {
        var campaignId = _session?.CampaignId;
        if (string.IsNullOrEmpty(campaignId))
        {
            campaignId = Catalog?.DefaultCampaignId ?? ContentHash.DefaultCampaignId;
        }
        CancelBattleTransition();
        _resultTransitionActive = false;
        CloseSession();
        StopEngines();
        HostRoom = null;
        MenuBusy = false;
        SwitchToMenu();
        await StartSolo(campaignId, null);
    }

    public void ResetCampaignCompletion(string campaignId)
    {
        try
        {
            PlayerState.ResetCampaignCompletion(campaignId);
            MenuNotice = "已重置通关状态。";
            MenuError = "";
        }
        catch (Exception error)
        {
            MenuError = error.Message;
        }
        RefreshMenu();
    }

    public void SetRuleOption(string ruleset, string optionId, JsonValue value)
    {
        try
        {
            PlayerState.SetRuleOption(ruleset, optionId, value);
            MenuError = "";
            if (_session != null)
            {
                ApplyViewOptions(_session);
            }
        }
        catch (Exception error)
        {
            MenuError = error.Message;
        }
        RefreshMenu();
    }

    public void UpdateSetting(Action<UiSettings> mutate)
    {
        try
        {
            SettingsStore.Update(mutate);
            MenuError = "";
        }
        catch (Exception error)
        {
            MenuError = error.Message;
            RefreshMenu();
        }
    }

    private async Task<T?> AwaitTask<T>(Task<T> task, int timeoutMs, string label) where T : class
    {
        var start = Time.GetTicksMsec();
        while (!task.IsCompleted)
        {
            if (Time.GetTicksMsec() - start > (ulong)timeoutMs)
            {
                throw new TimeoutException($"{label}超时");
            }
            await ToSignal(GetTree(), SceneTree.SignalName.ProcessFrame);
        }
        return task.GetAwaiter().GetResult();
    }
}
