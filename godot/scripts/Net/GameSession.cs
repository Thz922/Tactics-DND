using System;
using System.Collections.Generic;
using System.IO;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Godot;
using TacticsDnd.Content;
using TacticsDnd.Logic;
using TacticsDnd.Models;

namespace TacticsDnd.Net;

public enum InteractionMode
{
    Inspect,
    Attack,
    Spell,
    Item,
}

public sealed class SelectionState
{
    public string Kind { get; init; } = "tile";
    public string? UnitId { get; init; }
    public CellPos? Position { get; init; }

    public static SelectionState Unit(string unitId) => new() { Kind = "unit", UnitId = unitId };

    public static SelectionState Tile(CellPos position) => new() { Kind = "tile", Position = position };
}

public sealed class LogEntryData
{
    public long Id { get; init; }
    public string Kind { get; init; } = "info";
    public string Text { get; init; } = "";
}

/// <summary>
/// 完整战斗会话控制器（对应 src/state/useBattleSession.ts）：只消费引擎下发的 legal/快照/事件，
/// 负责连接状态、交互模式、命令构造、日志、回放与动画完成后的快照提交。
/// </summary>
public sealed class GameSession
{
    private const int CommandTimeoutMs = 8000;
    private const int AiOperationStallMs = 30000;
    private const int ReplayTimeoutMs = 8000;
    private const int MaxLogEntries = 240;

    private readonly IProtocolClient _client;
    private readonly string _dataDir;
    private readonly int _generation;
    private static int _sessionSerial;

    private const int AiTurnIntroDelayMs = 1000;
    private const int AiSegmentGapMs = 500;

    private bool _closing;
    private bool _busy;
    private bool _awaitingResponse;
    private ulong _commandStartedMs;
    private Task _animationQueue = Task.CompletedTask;
    private readonly Queue<JsonObject> _resultQueue = new();
    private Task<ParsedResult>? _pendingParse;
    private Task<ParsedWelcome>? _pendingWelcome;
    private int _pendingWelcomeSerial;
    private int _welcomeSerial;
    private int _pendingParseSerial;
    private int _parseSerial;
    private bool _resultInFlight;
    private string? _aiIntroPendingActor;
    private string? _lastAiResultActor;
    private string? _aiOperationActor;
    private ulong _aiOperationStartedMs;

    private sealed class ParsedResult
    {
        public GameState? Snapshot { get; init; }
        public MapView? Map { get; init; }
        public LegalActions? Legal { get; init; }
        public List<DerivedSheet>? Sheets { get; init; }
        public FogView? Fog { get; init; }
        public PromptState? Prompt { get; init; }
        public string Hash { get; init; } = "";
        public List<JsonObject> Events { get; init; } = new();
        public List<JsonObject> FogEventsRaw { get; init; } = new();
        public bool FullVisionAtResult { get; init; }
        public JsonObject? RawPayload { get; init; }
        public string CommandId { get; init; } = "";
        public string? ActorId { get; init; }
        public bool IsAiCommand { get; init; }
    }
    private sealed class ParsedWelcome
    {
        public GameState? Snapshot { get; init; }
        public MapView? Map { get; init; }
        public LegalActions? Legal { get; init; }
        public List<DerivedSheet>? Sheets { get; init; }
        public List<JsonObject> Animations { get; init; } = new();
        public List<ConditionViewData>? ConditionViews { get; init; }
        public List<AreaEffectViewData>? AreaEffectViews { get; init; }
        public FogView? Fog { get; init; }
        public PromptState? Prompt { get; init; }
        public string SeatId { get; init; } = "";
        public string? RoomCode { get; init; }
        public long? Seed { get; init; }
        public JsonObject? CampaignJson { get; init; }
        public string SnapshotHash { get; init; } = "";
    }

    private long _logSeq;
    private bool _replayPending;
    private ulong _replayRequestedMs;

    public string Url { get; }
    public string Mode { get; }
    public string CampaignId { get; private set; }
    public string CampaignName { get; private set; }
    public string PlayerName { get; }
    public long? Seed { get; private set; }
    public string RoomCode { get; private set; }
    public string SeatId { get; private set; } = "";
    public string Status { get; private set; } = "connecting";
    public string Detail { get; private set; } = "";
    public string Notice { get; private set; } = "";
    public string SnapshotHash { get; private set; } = "";

    public GameState? Snapshot { get; private set; }
    public MapView? Map { get; private set; }
    public LegalActions? Legal { get; private set; }
    public List<DerivedSheet> Sheets { get; private set; } = new();
    public List<JsonObject> Animations { get; private set; } = new();
    public List<ConditionViewData> ConditionViews { get; private set; } = new();
    public List<AreaEffectViewData> AreaEffectViews { get; private set; } = new();
    public FogView? Fog { get; private set; }
    public PromptState? Prompt { get; private set; }
    public JsonObject? CampaignJson { get; private set; }

    public bool FullVision { get; private set; } = true;
    public bool ShowAllInitiative { get; private set; }
    public int StateRevision { get; private set; }
    public int LogRevision { get; private set; }

    public SelectionState? Selected { get; private set; }
    public InteractionMode InteractionMode { get; private set; } = InteractionMode.Inspect;
    public CellPos? MovePreview { get; private set; }
    public string? AttackOptionId { get; private set; }
    public CellPos? AttackTarget { get; private set; }
    public int? SpellOptionIndex { get; private set; }
    public int? SpellSlotIndex { get; private set; }
    public List<CellPos> SpellAims { get; private set; } = new();
    public CellPos? SpellAreaOrigin { get; private set; }
    public int? SpellAreaAxisDeg { get; private set; }
    public int? ItemOptionIndex { get; private set; }
    public List<CellPos> ItemAims { get; private set; } = new();
    public CellPos? ItemAreaOrigin { get; private set; }
    public int? ItemAreaAxisDeg { get; private set; }

    public List<LogEntryData> Log { get; } = new();
    public int EventCount { get; private set; }
    public int ResultCount { get; private set; }
    public bool LastResultAccepted { get; private set; }
    public string LastResultReason { get; private set; } = "";
    public int ReplayCount { get; private set; }
    public string LastReplayPath { get; private set; } = "";
    public string ReplayNotice { get; private set; } = "";
    public JsonObject? ReplayRaw { get; private set; }
    public ReplayFileData? Replay { get; private set; }

    public Func<List<JsonObject>, Task>? EventAnimationHandler { get; set; }
    public Func<int, Task>? PreAnimationDelay { get; set; }
    public bool AutoBattleHint { get; private set; }
    public bool PlayerControlsEnemiesHint { get; private set; }
    public bool AiDecisionViewHint { get; private set; }

    public event Action? Changed;
    public event Action? WelcomeReceived;
    public event Action? ResultApplied;
    public event Action<List<JsonObject>>? EventsReceived;

    public GameSession(
        string url,
        string mode,
        string campaignId,
        string campaignName,
        string playerName,
        long? seed,
        string roomCode,
        string dataDir,
        IProtocolClient? client = null)
    {
        _client = client ?? new ProtocolClient();
        Url = url;
        Mode = mode;
        CampaignId = campaignId;
        CampaignName = campaignName;
        PlayerName = string.IsNullOrWhiteSpace(playerName) ? "Hotseat" : playerName.Trim();
        Seed = seed;
        RoomCode = roomCode;
        _dataDir = dataDir;
        _generation = ++_sessionSerial;

        _client.StatusChanged += OnTransportStatus;
        _client.WelcomeReceived += OnWelcome;
        _client.ResultReceived += OnResult;
        _client.SnapshotReceived += OnSnapshot;
        _client.RejectedReceived += OnRejected;
        _client.ReplayReceived += OnReplay;
        _client.ByeReceived += OnBye;
    }

    public bool Busy => _busy;
    public bool CanEndTurn => Status == "ready" && Legal?.CanEndTurn == true;
    public string ActiveActorId => Legal?.ActorId ?? Snapshot?.ActiveActorId ?? "";

    public string ActiveActorName => UnitName(ActiveActorId);

    public string UnitName(string? unitId)
    {
        if (string.IsNullOrEmpty(unitId)) return "";
        var unit = Snapshot?.FindUnit(unitId);
        return unit?.Name ?? unitId!;
    }

    public DerivedSheet? SheetOf(string? unitId)
    {
        if (string.IsNullOrEmpty(unitId)) return null;
        foreach (var sheet in Sheets)
        {
            if (sheet.UnitId == unitId) return sheet;
        }
        return null;
    }

    public void SetViewOptions(bool fullVision, bool showAllInitiative)
    {
        if (FullVision == fullVision && ShowAllInitiative == showAllInitiative) return;
        FullVision = fullVision;
        ShowAllInitiative = showAllInitiative;
        StateRevision++;
        Changed?.Invoke();
    }

    public void ConfigureAiHints(bool autoBattle, bool playerControlsEnemies, bool aiDecisionView)
    {
        var changed = AutoBattleHint != autoBattle ||
            PlayerControlsEnemiesHint != playerControlsEnemies ||
            AiDecisionViewHint != aiDecisionView;
        AutoBattleHint = autoBattle;
        PlayerControlsEnemiesHint = playerControlsEnemies;
        AiDecisionViewHint = aiDecisionView;
        if (AutoBattleHint && Snapshot != null && Snapshot.Phase != "ended" && IsAiControlledActive(Snapshot))
        {
            _aiIntroPendingActor = Snapshot.ActiveActorId;
        }
        if (!changed)
        {
            return;
        }
        _busy = ComputeBusyAfterResult();
        Changed?.Invoke();
    }

    /// <summary>当前回合由“查看单位AI决策”暂停为手动操作的 AI 候选单位；无则为 null。</summary>
    public string? ManualAiActorId
    {
        get
        {
            if (!AiDecisionViewHint || Mode != "solo" || Status != "ready" ||
                Snapshot == null || Snapshot.Phase == "ended")
            {
                return null;
            }
            var activeId = Snapshot.ActiveActorId;
            if (string.IsNullOrEmpty(activeId))
            {
                return null;
            }
            var unit = Snapshot.FindUnit(activeId);
            return unit != null && IsAutoCandidateUnit(unit) ? activeId : null;
        }
    }

    private bool IsAutoCandidateUnit(UnitState unit)
    {
        if (AutoBattleHint)
        {
            return true;
        }
        return unit.Control?.Controller == "ai";
    }

    public void SetAutoBattleHint(bool enabled)
    {
        if (AutoBattleHint == enabled)
        {
            return;
        }
        AutoBattleHint = enabled;
        if (enabled && Snapshot != null && Snapshot.Phase != "ended")
        {
            _aiIntroPendingActor = Snapshot.ActiveActorId;
            _lastAiResultActor = null;
        }
        _busy = ComputeBusyAfterResult();
        Changed?.Invoke();
    }

    public void Connect()
    {
        AddLog($"连接 {Url} …");
        _client.Connect(Url, PlayerName, ContentHash.Ruleset);
        Changed?.Invoke();
    }

    public void Poll()
    {
        _client.Poll();
        ProcessWelcome();
        ProcessResultQueue();
        var now = Time.GetTicksMsec();
        if (_busy && _awaitingResponse && now - _commandStartedMs > CommandTimeoutMs)
        {
            _awaitingResponse = false;
            _busy = false;
            _aiOperationActor = null;
            _aiOperationStartedMs = 0;
            Notice = "引擎响应超时";
            AddLog(Notice);
            Changed?.Invoke();
            if (Status == "ready") Resync();
        }
        else if (_aiOperationActor != null && !_awaitingResponse && now - _aiOperationStartedMs > AiOperationStallMs)
        {
            _aiOperationActor = null;
            _aiOperationStartedMs = 0;
            Notice = "AI 操作超时，正在重新同步";
            AddLog(Notice);
            _busy = ComputeBusyAfterResult();
            Changed?.Invoke();
            if (Status == "ready") Resync();
        }
        if (_replayPending && now - _replayRequestedMs > ReplayTimeoutMs)
        {
            _replayPending = false;
            ReplayNotice = "回放请求超时";
            AddLog(ReplayNotice);
            Changed?.Invoke();
        }
    }

    public void Close()
    {
        if (_closing) return;
        _closing = true;
        _awaitingResponse = false;
        InvalidateResultPipeline();
        _client.Close();
        Status = "closed";
        Changed?.Invoke();
    }

    private bool CanSend(out string actorId)
    {
        actorId = "";
        if (Status != "ready" || _busy || Prompt != null || Legal == null) return false;
        if (string.IsNullOrEmpty(Legal.ActorId)) return false;
        actorId = Legal.ActorId!;
        return true;
    }

    private bool SendCommand(JsonObject command, bool awaitResult = true)
    {
        if (Status != "ready" || _busy || Prompt != null)
        {
            return false;
        }
        _busy = true;
        _awaitingResponse = awaitResult;
        Notice = "";
        _commandStartedMs = Time.GetTicksMsec();
        _client.SendCommand(command);
        Changed?.Invoke();
        return true;
    }

    private void ResetInteraction()
    {
        InteractionMode = InteractionMode.Inspect;
        MovePreview = null;
        AttackOptionId = null;
        AttackTarget = null;
        SpellOptionIndex = null;
        SpellSlotIndex = null;
        SpellAims = new List<CellPos>();
        SpellAreaOrigin = null;
        SpellAreaAxisDeg = null;
        ItemOptionIndex = null;
        ItemAims = new List<CellPos>();
        ItemAreaOrigin = null;
        ItemAreaAxisDeg = null;
    }

    public void CancelMode()
    {
        ResetInteraction();
        Changed?.Invoke();
    }

    public void EndTurn()
    {
        if (Status != "ready" || _busy || Prompt != null || Legal?.CanEndTurn != true || string.IsNullOrEmpty(Legal.ActorId))
        {
            return;
        }
        MovePreview = null;
        var actorId = Legal.ActorId;
        var manualAiOperation = false;
        if (AiDecisionViewHint && Mode == "solo" && !string.IsNullOrEmpty(actorId))
        {
            var activeUnit = Snapshot?.FindUnit(actorId);
            if (activeUnit != null && IsAutoCandidateUnit(activeUnit))
            {
                _aiOperationActor = actorId;
                _aiOperationStartedMs = Time.GetTicksMsec();
                manualAiOperation = true;
            }
        }
        AddLog(manualAiOperation ? $"发送 EndTurn（{UnitName(actorId)}，执行 AI 操作）" : $"发送 EndTurn（{UnitName(actorId)}）");
        // 手动 AI 单位由引擎异步执行完整回合；不按普通命令 8s 等待，由 AI 结果与停滞看门狗管理忙碌状态。
        SendCommand(new JsonObject { ["kind"] = "EndTurn", ["unitId"] = actorId }, awaitResult: !manualAiOperation);
    }

    public void Resync()
    {
        if (Status != "ready") return;
        AddLog("发送 Resync");
        _client.Resync();
        Changed?.Invoke();
    }

    public void RequestReplay()
    {
        if (Status != "ready")
        {
            ReplayNotice = "尚未连接引擎，无法获取回放";
            Changed?.Invoke();
            return;
        }
        if (_replayPending) return;
        _replayPending = true;
        _replayRequestedMs = Time.GetTicksMsec();
        ReplayNotice = "正在获取回放…";
        _client.RequestReplay();
        Changed?.Invoke();
    }

    public void Respond(string optionId)
    {
        if (Prompt == null || _busy || Status != "ready") return;
        _busy = true;
        _awaitingResponse = true;
        Notice = "";
        _commandStartedMs = Time.GetTicksMsec();
        _client.Respond(Prompt.Id, optionId);
        Changed?.Invoke();
    }

    public void SelectUnit(string unitId)
    {
        Selected = SelectionState.Unit(unitId);
        MovePreview = null;
        Changed?.Invoke();
    }

    public void SelectTile(CellPos position)
    {
        Selected = SelectionState.Tile(position.Normalized());
        MovePreview = null;
        Changed?.Invoke();
    }

    public void EnterMode(string mode)
    {
        if (Status != "ready" || _busy || Prompt != null || Legal?.ActorId == null) return;
        var target = mode == "attack" ? InteractionMode.Attack : InteractionMode.Spell;
        if (InteractionMode == target)
        {
            ResetInteraction();
            Changed?.Invoke();
            return;
        }
        if (target == InteractionMode.Attack)
        {
            var has = false;
            foreach (var option in Legal.AttackOptions)
            {
                if (option.Available && option.Aims.Count > 0) { has = true; break; }
            }
            if (!has) return;
        }
        else
        {
            var has = false;
            foreach (var option in Legal.SpellOptions)
            {
                if (option.Available) { has = true; break; }
            }
            if (!has) return;
        }
        ResetInteraction();
        InteractionMode = target;
        Changed?.Invoke();
    }

    public void SelectAttackOption(string actionId)
    {
        if (InteractionMode != InteractionMode.Attack || Legal == null) return;
        AttackOption? option = null;
        foreach (var entry in Legal.AttackOptions)
        {
            if (entry.ActionId == actionId) { option = entry; break; }
        }
        if (option == null || !option.Available || option.Aims.Count == 0) return;
        AttackOptionId = actionId;
        AttackTarget = null;
        SpellOptionIndex = null;
        SpellSlotIndex = null;
        SpellAims = new List<CellPos>();
        SpellAreaOrigin = null;
        SpellAreaAxisDeg = null;
        Changed?.Invoke();
    }

    public void ConfirmAttack()
    {
        if (!CanSend(out var actorId) || InteractionMode != InteractionMode.Attack || AttackOptionId == null || AttackTarget == null || Legal == null)
        {
            return;
        }
        AttackOption? option = null;
        foreach (var entry in Legal.AttackOptions)
        {
            if (entry.ActionId == AttackOptionId) { option = entry; break; }
        }
        if (option == null || !option.Available) return;
        var valid = false;
        foreach (var aim in option.Aims)
        {
            if (aim.Requested.ToCell().Same(AttackTarget)) { valid = true; break; }
        }
        if (!valid) return;
        var target = AttackTarget.Normalized();
        AddLog($"发送 Attack（{option.Name} → {CombatText.FormatPoint(target)}）");
        SendCommand(new JsonObject
        {
            ["kind"] = "Attack",
            ["unitId"] = actorId,
            ["target"] = new JsonObject { ["x"] = target.X, ["y"] = target.Y, ["z"] = target.Z },
            ["actionId"] = option.ActionId,
        });
    }

    public void SelectSpellOption(int index)
    {
        if (Legal == null || index < 0 || index >= Legal.SpellOptions.Count) return;
        var option = Legal.SpellOptions[index];
        if (!option.Available) return;
        var defaultSlot = -1;
        for (var i = 0; i < option.SlotOptions.Count; i++)
        {
            if (option.SlotOptions[i].Available) { defaultSlot = i; break; }
        }
        if (defaultSlot < 0) return;
        var aimedCone = option.Targeting.Kind == "area" &&
            (option.Area?.Shape is "cone" or "line") &&
            option.Area?.AxisMode == "aimed";
        InteractionMode = InteractionMode.Spell;
        AttackOptionId = null;
        AttackTarget = null;
        SpellOptionIndex = index;
        SpellSlotIndex = defaultSlot;
        SpellAims = new List<CellPos>();
        SpellAreaOrigin = null;
        SpellAreaAxisDeg = aimedCone ? 0 : null;
        Changed?.Invoke();
    }

    public void EnterItem()
    {
        if (Status != "ready" || _busy || Prompt != null || Legal?.ActorId == null) return;
        if (InteractionMode == InteractionMode.Item)
        {
            ResetInteraction();
            Changed?.Invoke();
            return;
        }
        if (Legal.ItemOptions.Count == 0) return;
        ResetInteraction();
        InteractionMode = InteractionMode.Item;
        Changed?.Invoke();
    }

    private static bool ItemNeedsInput(ItemOption option)
    {
        if (option.Targeting.Kind is "unit" or "units") return true;
        if (option.Targeting.Kind == "area")
        {
            if (option.Area?.OriginKind == "selected") return true;
            if (option.Area?.AxisMode == "aimed") return true;
        }
        return false;
    }

    public void SelectItemOption(int index)
    {
        if (InteractionMode != InteractionMode.Item || Legal == null || index < 0 || index >= Legal.ItemOptions.Count) return;
        var option = Legal.ItemOptions[index];
        if (!option.Available) return;
        AttackOptionId = null;
        AttackTarget = null;
        SpellOptionIndex = null;
        SpellSlotIndex = null;
        SpellAims = new List<CellPos>();
        SpellAreaOrigin = null;
        SpellAreaAxisDeg = null;
        ItemOptionIndex = index;
        ItemAims = new List<CellPos>();
        ItemAreaOrigin = null;
        var aimed = option.Targeting.Kind == "area" && option.Area?.AxisMode == "aimed";
        ItemAreaAxisDeg = aimed ? 0 : null;
        Changed?.Invoke();
        if (!ItemNeedsInput(option))
        {
            ConfirmItem();
        }
    }

    public void SetItemAreaAxisDeg(int deg)
    {
        if (InteractionMode != InteractionMode.Item || ItemOptionIndex == null || Legal == null) return;
        var option = Legal.ItemOptions[ItemOptionIndex.Value];
        if (option.Area?.AxisMode != "aimed") return;
        ItemAreaAxisDeg = ((deg % 360) + 360) % 360;
        Changed?.Invoke();
    }

    public void ToggleItemAim(CellPos position)
    {
        if (InteractionMode != InteractionMode.Item || ItemOptionIndex == null || Legal == null) return;
        var option = Legal.ItemOptions[ItemOptionIndex.Value];
        if (option.Targeting.Kind is not ("unit" or "units")) return;
        var normalized = position.Normalized();
        var legalCell = false;
        foreach (var cell in option.RangeCells)
        {
            if (cell.Normalized().Same(normalized)) { legalCell = true; break; }
        }
        if (!legalCell) return;
        if (option.Targeting.Kind == "unit")
        {
            ItemAims = new List<CellPos> { normalized };
        }
        else
        {
            var existing = ItemAims.FindIndex(c => c.Same(normalized));
            if (existing >= 0)
            {
                ItemAims.RemoveAt(existing);
            }
            else if (ItemAims.Count < (option.Targeting.MaxTargets ?? 1))
            {
                ItemAims = new List<CellPos>(ItemAims) { normalized };
            }
            else
            {
                return;
            }
        }
        Changed?.Invoke();
    }

    public void ConfirmItem()
    {
        if (!CanSend(out var actorId) || InteractionMode != InteractionMode.Item || ItemOptionIndex == null || Legal == null) return;
        if (ItemOptionIndex.Value < 0 || ItemOptionIndex.Value >= Legal.ItemOptions.Count) return;
        var option = Legal.ItemOptions[ItemOptionIndex.Value];
        if (!option.Available) return;
        var command = BuildUseItemCommand(actorId, option);
        if (command == null) return;
        AddLog($"发送 UseItem（{option.Name}）");
        SendCommand(command);
    }

    private JsonObject? BuildUseItemCommand(string actorId, ItemOption option)
    {
        var command = new JsonObject
        {
            ["kind"] = "UseItem",
            ["unitId"] = actorId,
            ["itemId"] = option.ItemId,
        };
        if (option.EntryPath.Count > 0)
        {
            var path = new JsonArray();
            foreach (var index in option.EntryPath) path.Add(index);
            command["entryPath"] = path;
        }
        if (option.Targeting.Kind is "unit" or "units")
        {
            var legalKeys = new HashSet<string>();
            foreach (var aim in option.Aims) legalKeys.Add(aim.Requested.ToCell().Key);
            var aims = new JsonArray();
            var count = 0;
            var limit = option.Targeting.Kind == "unit" ? 1 : (option.Targeting.MaxTargets ?? 1);
            foreach (var cell in ItemAims)
            {
                var normalized = cell.Normalized();
                if (!legalKeys.Contains(normalized.Key)) continue;
                if (count >= limit) break;
                aims.Add(new JsonObject { ["x"] = normalized.X, ["y"] = normalized.Y, ["z"] = normalized.Z });
                count++;
            }
            if (count == 0) return null;
            if (option.Targeting.Kind == "unit" && count != 1) return null;
            command["aims"] = aims;
        }
        else if (option.Targeting.Kind == "area")
        {
            var needsOrigin = option.Area?.OriginKind == "selected";
            var areaAim = new JsonObject();
            if (needsOrigin)
            {
                if (ItemAreaOrigin == null) return null;
                var ok = false;
                foreach (var cell in option.AreaOrigins)
                {
                    if (cell.Normalized().Same(ItemAreaOrigin)) { ok = true; break; }
                }
                if (!ok) return null;
                var origin = ItemAreaOrigin.Normalized();
                areaAim["origin"] = new JsonObject { ["x"] = origin.X, ["y"] = origin.Y, ["z"] = origin.Z };
            }
            if (option.Area?.AxisMode == "aimed")
            {
                if (ItemAreaAxisDeg == null) return null;
                areaAim["axisDeg"] = ((ItemAreaAxisDeg.Value % 360) + 360) % 360;
            }
            if (areaAim.Count > 0) command["areaAim"] = areaAim;
        }
        return command;
    }

    public void SelectSpellSlotOption(int slotIndex)
    {
        if (InteractionMode != InteractionMode.Spell || SpellOptionIndex == null || Legal == null) return;
        var option = Legal.SpellOptions[SpellOptionIndex.Value];
        if (slotIndex < 0 || slotIndex >= option.SlotOptions.Count) return;
        if (!option.SlotOptions[slotIndex].Available) return;
        SpellSlotIndex = slotIndex;
        Changed?.Invoke();
    }

    public void SetSpellAreaAxisDeg(int deg)
    {
        if (InteractionMode != InteractionMode.Spell || SpellOptionIndex == null || Legal == null) return;
        var option = Legal.SpellOptions[SpellOptionIndex.Value];
        if (option.Area?.AxisMode != "aimed") return;
        SpellAreaAxisDeg = ((deg % 360) + 360) % 360;
        Changed?.Invoke();
    }

    public void ToggleSpellAim(CellPos position)
    {
        if (SpellOptionIndex == null || Legal == null) return;
        var option = Legal.SpellOptions[SpellOptionIndex.Value];
        if (option.Targeting.Kind is not ("unit" or "units")) return;
        var normalized = position.Normalized();
        var legalCell = false;
        foreach (var cell in option.RangeCells)
        {
            if (cell.Normalized().Same(normalized)) { legalCell = true; break; }
        }
        if (!legalCell) return;
        if (option.Targeting.Kind == "unit")
        {
            SpellAims = new List<CellPos> { normalized };
        }
        else
        {
            var existing = SpellAims.FindIndex(c => c.Same(normalized));
            if (existing >= 0)
            {
                SpellAims.RemoveAt(existing);
            }
            else if (SpellAims.Count < (option.Targeting.MaxTargets ?? 1))
            {
                var copy = new List<CellPos>(SpellAims) { normalized };
                SpellAims = copy;
            }
            else
            {
                return;
            }
        }
        Changed?.Invoke();
    }

    public void ConfirmSpell()
    {
        if (!CanSend(out var actorId) || InteractionMode != InteractionMode.Spell || SpellOptionIndex == null ||
            SpellSlotIndex == null || Legal == null)
        {
            return;
        }
        var option = Legal.SpellOptions[SpellOptionIndex.Value];
        var slot = option.SlotOptions[SpellSlotIndex.Value];
        if (!option.Available || !slot.Available) return;
        var command = BuildCastCommand(actorId, option, slot);
        if (command == null) return;
        AddLog($"发送 CastSpell（{option.Name}）");
        SendCommand(command);
    }

    private JsonObject? BuildCastCommand(string actorId, SpellOption option, SpellSlotOption slot)
    {
        var command = new JsonObject
        {
            ["kind"] = "CastSpell",
            ["unitId"] = actorId,
            ["spellId"] = option.SpellId,
            ["slotLevel"] = slot.SlotLevel,
        };
        if (option.SourceId != null) command["sourceId"] = option.SourceId;
        if (slot.PoolId != null) command["slotPoolId"] = slot.PoolId;
        if (option.Targeting.Kind is "unit" or "units")
        {
            var legalKeys = new HashSet<string>();
            foreach (var aim in option.Aims) legalKeys.Add(aim.Requested.ToCell().Key);
            var aims = new JsonArray();
            var count = 0;
            var limit = option.Targeting.Kind == "unit" ? 1 : (option.Targeting.MaxTargets ?? 1);
            foreach (var cell in SpellAims)
            {
                var normalized = cell.Normalized();
                if (!legalKeys.Contains(normalized.Key)) continue;
                if (count >= limit) break;
                aims.Add(new JsonObject { ["x"] = normalized.X, ["y"] = normalized.Y, ["z"] = normalized.Z });
                count++;
            }
            if (count == 0) return null;
            if (option.Targeting.Kind == "unit" && count != 1) return null;
            command["aims"] = aims;
        }
        else if (option.Targeting.Kind == "area")
        {
            var needsOrigin = option.Area?.OriginKind == "selected";
            var areaAim = new JsonObject();
            if (needsOrigin)
            {
                if (SpellAreaOrigin == null) return null;
                var ok = false;
                foreach (var cell in option.AreaOrigins)
                {
                    if (cell.Normalized().Same(SpellAreaOrigin)) { ok = true; break; }
                }
                if (!ok) return null;
                var origin = SpellAreaOrigin.Normalized();
                areaAim["origin"] = new JsonObject { ["x"] = origin.X, ["y"] = origin.Y, ["z"] = origin.Z };
            }
            if (option.Area?.AxisMode == "aimed")
            {
                if (SpellAreaAxisDeg == null) return null;
                areaAim["axisDeg"] = ((SpellAreaAxisDeg.Value % 360) + 360) % 360;
            }
            if (areaAim.Count > 0) command["areaAim"] = areaAim;
        }
        return command;
    }

    public void ConfirmMove()
    {
        if (!CanSend(out var actorId) || InteractionMode != InteractionMode.Inspect || MovePreview == null || Legal == null)
        {
            return;
        }
        if (!FogLogic.ActorVisible(actorId, Fog, FullVision))
        {
            MovePreview = null;
            Changed?.Invoke();
            return;
        }
        var legal = false;
        foreach (var cell in Legal.MoveCells)
        {
            if (cell.Normalized().Same(MovePreview)) { legal = true; break; }
        }
        if (!legal)
        {
            MovePreview = null;
            Changed?.Invoke();
            return;
        }
        var target = MovePreview.Normalized();
        AddLog($"发送 Move（{UnitName(actorId)} → {CombatText.FormatPoint(target)}）");
        SendCommand(new JsonObject
        {
            ["kind"] = "Move",
            ["unitId"] = actorId,
            ["to"] = new JsonObject { ["x"] = target.X, ["y"] = target.Y, ["z"] = target.Z },
        });
    }

    public void HandleCellClick(CellPos position)
    {
        if (Status != "ready" || _busy || Prompt != null || Legal == null) return;
        var normalized = position.Normalized();
        var awaitingChoice =
            (InteractionMode == InteractionMode.Attack && AttackOptionId == null) ||
            (InteractionMode == InteractionMode.Spell && SpellOptionIndex == null) ||
            (InteractionMode == InteractionMode.Item && ItemOptionIndex == null);
        if (awaitingChoice) return;

        if (InteractionMode == InteractionMode.Attack && AttackOptionId != null)
        {
            AttackOption? option = null;
            foreach (var entry in Legal.AttackOptions)
            {
                if (entry.ActionId == AttackOptionId) { option = entry; break; }
            }
            if (option is { Available: true })
            {
                foreach (var aim in option.Aims)
                {
                    if (aim.Requested.ToCell().Same(normalized))
                    {
                        AttackTarget = normalized;
                        Changed?.Invoke();
                        return;
                    }
                }
            }
            return;
        }
        if (InteractionMode == InteractionMode.Spell)
        {
            var option = SpellOptionIndex != null ? Legal.SpellOptions[SpellOptionIndex.Value] : null;
            if (option?.Targeting.Kind == "area")
            {
                if (option.Area?.OriginKind != "selected") return;
                foreach (var cell in option.AreaOrigins)
                {
                    if (cell.Normalized().Same(normalized))
                    {
                        SpellAreaOrigin = normalized;
                        Changed?.Invoke();
                        return;
                    }
                }
                return;
            }
            if (option?.Targeting.Kind is "unit" or "units")
            {
                ToggleSpellAim(normalized);
                return;
            }
            Selected = SelectionState.Tile(normalized);
            Changed?.Invoke();
            return;
        }
        if (InteractionMode == InteractionMode.Item)
        {
            var itemOption = ItemOptionIndex != null && Legal.ItemOptions.Count > ItemOptionIndex.Value
                ? Legal.ItemOptions[ItemOptionIndex.Value] : null;
            if (itemOption?.Targeting.Kind == "area")
            {
                if (itemOption.Area?.OriginKind != "selected") return;
                foreach (var cell in itemOption.AreaOrigins)
                {
                    if (cell.Normalized().Same(normalized))
                    {
                        ItemAreaOrigin = normalized;
                        Changed?.Invoke();
                        return;
                    }
                }
                return;
            }
            if (itemOption?.Targeting.Kind is "unit" or "units")
            {
                ToggleItemAim(normalized);
                return;
            }
            Selected = SelectionState.Tile(normalized);
            Changed?.Invoke();
            return;
        }

        var legalMove = false;
        foreach (var cell in Legal.MoveCells)
        {
            if (cell.Normalized().Same(normalized)) { legalMove = true; break; }
        }
        var actorAvailable = FogLogic.ActorVisible(Legal.ActorId, Fog, FullVision);
        if (legalMove && actorAvailable && InteractionMode == InteractionMode.Inspect && !string.IsNullOrEmpty(Legal.ActorId))
        {
            MovePreview = normalized;
            Selected = SelectionState.Tile(normalized);
            Changed?.Invoke();
            return;
        }
        MovePreview = null;
        Selected = SelectionState.Tile(normalized);
        Changed?.Invoke();
    }

    public void HandleUnitClick(string unitId)
    {
        if (Status != "ready" || _busy || Prompt != null || Legal == null) return;
        var awaitingChoice =
            (InteractionMode == InteractionMode.Attack && AttackOptionId == null) ||
            (InteractionMode == InteractionMode.Spell && SpellOptionIndex == null) ||
            (InteractionMode == InteractionMode.Item && ItemOptionIndex == null);
        if (awaitingChoice) return;
        Selected = SelectionState.Unit(unitId);
        MovePreview = null;
        var remembered = FogLogic.FogUnitEntry(Fog, unitId);
        var clicked = remembered is { Knowledge: "remembered" }
            ? remembered.Profile.Position.Normalized()
            : Snapshot?.FindUnit(unitId)?.Position.Normalized();
        if (InteractionMode == InteractionMode.Attack && AttackOptionId != null)
        {
            if (clicked == null) { Changed?.Invoke(); return; }
            AttackOption? option = null;
            foreach (var entry in Legal.AttackOptions)
            {
                if (entry.ActionId == AttackOptionId) { option = entry; break; }
            }
            if (option is { Available: true })
            {
                foreach (var aim in option.Aims)
                {
                    if (aim.Requested.ToCell().Same(clicked))
                    {
                        AttackTarget = clicked;
                        break;
                    }
                }
            }
            Changed?.Invoke();
            return;
        }
        if (InteractionMode == InteractionMode.Spell && clicked != null)
        {
            var option = SpellOptionIndex != null ? Legal.SpellOptions[SpellOptionIndex.Value] : null;
            if (option?.Targeting.Kind == "area")
            {
                var ok = false;
                foreach (var cell in option.AreaOrigins)
                {
                    if (cell.Normalized().Same(clicked)) { ok = true; break; }
                }
                if (option.Area?.OriginKind == "selected" && ok)
                {
                    SpellAreaOrigin = clicked;
                    Changed?.Invoke();
                }
                return;
            }
            if (option?.Targeting.Kind is "unit" or "units")
            {
                ToggleSpellAim(clicked);
                return;
            }
        }
        if (InteractionMode == InteractionMode.Item && clicked != null)
        {
            var itemOption = ItemOptionIndex != null && Legal.ItemOptions.Count > ItemOptionIndex.Value
                ? Legal.ItemOptions[ItemOptionIndex.Value] : null;
            if (itemOption?.Targeting.Kind == "area")
            {
                var ok = false;
                foreach (var cell in itemOption.AreaOrigins)
                {
                    if (cell.Normalized().Same(clicked)) { ok = true; break; }
                }
                if (itemOption.Area?.OriginKind == "selected" && ok)
                {
                    ItemAreaOrigin = clicked;
                    Changed?.Invoke();
                }
                return;
            }
            if (itemOption?.Targeting.Kind is "unit" or "units")
            {
                ToggleItemAim(clicked);
                return;
            }
        }
        Changed?.Invoke();
    }

    private void OnTransportStatus(TransportStatus status, string detail)
    {
        switch (status)
        {
            case TransportStatus.Rejected:
                if (Status == "rejected") return;
                InvalidateResultPipeline();
                Status = "rejected";
                Detail = detail;
                Notice = string.IsNullOrEmpty(detail) ? "连接被拒绝" : $"连接被拒绝：{detail}";
                _busy = false;
                _awaitingResponse = false;
                AddLog(Notice);
                Changed?.Invoke();
                break;
            case TransportStatus.Closed:
                if (_closing || Status == "rejected" || Status == "closed") return;
                InvalidateResultPipeline();
                Status = "closed";
                Detail = detail;
                Notice = string.IsNullOrEmpty(detail) ? "连接已关闭" : $"连接失败：{detail}";
                _busy = false;
                _awaitingResponse = false;
                AddLog(Notice);
                Changed?.Invoke();
                break;
        }
    }

    private void OnWelcome(JsonObject payload)
    {
        InvalidateResultPipeline();
        var serial = ++_welcomeSerial;
        _pendingWelcomeSerial = serial;
        _pendingWelcome = Task.Run(() => ParseWelcome(payload));
    }

    private static ParsedWelcome ParseWelcome(JsonObject payload)
    {
        var snapshot = JsonModel.FromNode<GameState>(payload["snapshot"]);
        return new ParsedWelcome
        {
            Snapshot = snapshot,
            Map = JsonModel.FromNode<MapView>(payload["map"]),
            Legal = JsonModel.FromNode<LegalActions>(payload["legal"]),
            Sheets = JsonModel.FromNode<List<DerivedSheet>>(payload["sheets"]),
            Animations = JsonModel.EventList(JsonUtil.GetArray(payload, "animations")),
            ConditionViews = JsonModel.FromNode<List<ConditionViewData>>(payload["conditions"]),
            AreaEffectViews = JsonModel.FromNode<List<AreaEffectViewData>>(payload["areaEffects"]),
            Fog = JsonModel.FromNode<FogView>(payload["fog"]),
            Prompt = JsonModel.FromNode<PromptState>(payload["pendingPrompt"]),
            SeatId = JsonUtil.GetString(payload, "seatId") ?? "",
            RoomCode = JsonUtil.GetString(payload, "roomCode"),
            Seed = JsonUtil.GetLong(payload, "seed"),
            CampaignJson = JsonUtil.GetObject(payload, "campaign"),
            SnapshotHash = snapshot != null ? ContentHash.HashState(JsonSerializer.SerializeToNode(snapshot, JsonModel.Options)) : "",
        };
    }

    private void ProcessWelcome()
    {
        var task = _pendingWelcome;
        if (task == null)
        {
            return;
        }
        if (!task.IsCompleted)
        {
            return;
        }
        _pendingWelcome = null;
        var serial = _pendingWelcomeSerial;
        if (_closing || serial != _welcomeSerial)
        {
            return;
        }
        ParsedWelcome parsed;
        try
        {
            parsed = task.GetAwaiter().GetResult();
        }
        catch (Exception error)
        {
            Status = "closed";
            Detail = "";
            Notice = $"连接数据解析失败：{error.Message}";
            _busy = false;
            _awaitingResponse = false;
            AddLog(Notice);
            Changed?.Invoke();
            return;
        }
        ApplyWelcome(parsed);
    }

    private void ApplyWelcome(ParsedWelcome parsed)
    {
        _lastAiResultActor = null;
        _aiIntroPendingActor = null;
        Snapshot = parsed.Snapshot ?? new GameState();
        Map = parsed.Map;
        Legal = parsed.Legal ?? new LegalActions();
        Sheets = parsed.Sheets ?? new List<DerivedSheet>();
        Animations = parsed.Animations;
        ConditionViews = parsed.ConditionViews ?? new List<ConditionViewData>();
        AreaEffectViews = parsed.AreaEffectViews ?? new List<AreaEffectViewData>();
        Fog = parsed.Fog;
        Prompt = parsed.Prompt;
        SeatId = string.IsNullOrEmpty(parsed.SeatId) ? SeatId : parsed.SeatId;
        RoomCode = parsed.RoomCode ?? RoomCode;
        Seed = parsed.Seed ?? Seed;
        CampaignJson = parsed.CampaignJson;
        if (CampaignJson != null)
        {
            CampaignId = JsonUtil.GetString(CampaignJson, "id") ?? CampaignId;
            CampaignName = JsonUtil.GetString(CampaignJson, "name") ?? CampaignName;
        }
        SnapshotHash = parsed.SnapshotHash;
        Selected = Snapshot?.ActiveActorId is { Length: > 0 } active ? SelectionState.Unit(active) : null;
        ResetInteraction();
        _awaitingResponse = false;
        Status = "ready";
        Detail = "";
        Notice = "";
        _aiIntroPendingActor = IsAiControlledActive(Snapshot) ? Snapshot?.ActiveActorId : null;
        _busy = ComputeBusyAfterResult();
        StateRevision++;
        AddLog($"已连接：房间 {RoomCode} · 座位 {SeatId}");
        WelcomeReceived?.Invoke();
        Changed?.Invoke();
    }

    private void OnSnapshot(JsonObject payload)
    {
        InvalidateResultPipeline();
        _lastAiResultActor = null;
        _aiIntroPendingActor = null;
        Snapshot = JsonModel.FromNode<GameState>(payload["snapshot"]) ?? Snapshot;
        Map = JsonModel.FromNode<MapView>(payload["map"]) ?? Map;
        Legal = JsonModel.FromNode<LegalActions>(payload["legal"]) ?? Legal;
        Sheets = JsonModel.FromNode<List<DerivedSheet>>(payload["sheets"]) ?? Sheets;
        Fog = JsonModel.FromNode<FogView>(payload["fog"]) ?? Fog;
        Prompt = JsonModel.FromNode<PromptState>(payload["pendingPrompt"]);
        SnapshotHash = JsonUtil.GetString(payload, "snapshotHash") ?? "";
        _awaitingResponse = false;
        Notice = "";
        _aiIntroPendingActor = IsAiControlledActive(Snapshot) ? Snapshot?.ActiveActorId : null;
        _busy = ComputeBusyAfterResult();
        StateRevision++;
        AddLog($"重同步完成 hash={SnapshotHash}");
        Changed?.Invoke();
    }

    private void InvalidateResultPipeline()
    {
        _parseSerial++;
        _pendingParse = null;
        _pendingWelcome = null;
        _welcomeSerial++;
        _resultQueue.Clear();
        _resultInFlight = false;
        _aiOperationActor = null;
        _aiOperationStartedMs = 0;
    }

    private bool IsAiControlledActive(GameState? snapshot)
    {
        if (AiDecisionViewHint || snapshot == null || snapshot.Phase == "ended")
        {
            return false;
        }
        if (AutoBattleHint)
        {
            return true;
        }
        if (Mode == "solo" && PlayerControlsEnemiesHint)
        {
            return false;
        }
        var activeId = snapshot.ActiveActorId;
        if (string.IsNullOrEmpty(activeId))
        {
            return false;
        }
        var unit = snapshot.FindUnit(activeId);
        if (unit == null)
        {
            return false;
        }
        var controller = unit.Control?.Controller;
        if (!string.IsNullOrEmpty(controller))
        {
            return controller == "ai";
        }
        return unit.Faction != "party";
    }

    private bool ComputeBusyAfterResult()
    {
        if (_awaitingResponse)
        {
            return true;
        }
        if (Prompt != null)
        {
            return false;
        }
        if (_resultInFlight || _pendingParse != null || _resultQueue.Count > 0)
        {
            return true;
        }
        if (_aiOperationActor != null)
        {
            return true;
        }
        if (Status != "ready" || AiDecisionViewHint)
        {
            return false;
        }
        if (AutoBattleHint && Snapshot != null && Snapshot.Phase != "ended")
        {
            return true;
        }
        return IsAiControlledActive(Snapshot);
    }

    private void OnResult(JsonObject payload)
    {
        _awaitingResponse = false;
        if (_aiOperationActor != null)
        {
            _aiOperationStartedMs = Time.GetTicksMsec();
        }
        _resultQueue.Enqueue(payload);
        if (!_busy)
        {
            _busy = true;
            Changed?.Invoke();
        }
    }

    private static ParsedResult ParseAccepted(
        JsonObject payload,
        bool fullVision,
        string commandId,
        string? actorId,
        bool isAiCommand)
    {
        var snapshot = JsonModel.FromNode<GameState>(payload["snapshot"]);
        var parsed = new ParsedResult
        {
            Snapshot = snapshot,
            Map = JsonModel.FromNode<MapView>(payload["map"]),
            Legal = JsonModel.FromNode<LegalActions>(payload["legal"]),
            Sheets = JsonModel.FromNode<List<DerivedSheet>>(payload["sheets"]),
            Fog = JsonModel.FromNode<FogView>(payload["fog"]),
            Prompt = JsonModel.FromNode<PromptState>(payload["pendingPrompt"]),
            Hash = JsonUtil.GetString(payload, "snapshotHash") ?? "",
            Events = JsonModel.EventList(JsonUtil.GetArray(payload, "events")),
            FogEventsRaw = JsonModel.EventList(JsonUtil.GetArray(payload, "fogEvents")),
            FullVisionAtResult = fullVision,
            RawPayload = payload,
            CommandId = commandId,
            ActorId = actorId,
            IsAiCommand = isAiCommand,
        };
        return parsed;
    }

    private void ProcessResultQueue()
    {
        if (_closing || _pendingWelcome != null)
        {
            return;
        }
        if (_pendingParse != null)
        {
            if (!_pendingParse.IsCompleted)
            {
                return;
            }
            var task = _pendingParse;
            _pendingParse = null;
            var serial = _pendingParseSerial;
            if (serial != _parseSerial)
            {
                return;
            }
            ParsedResult parsed;
            try
            {
                parsed = task.GetAwaiter().GetResult();
            }
            catch (Exception error)
            {
                _resultInFlight = false;
                _aiOperationActor = null;
                Notice = $"结果解析失败：{error.Message}";
                AddLog(Notice);
                _busy = ComputeBusyAfterResult();
                Changed?.Invoke();
                return;
            }
            ApplyParsedResult(parsed, serial);
            return;
        }
        if (_resultInFlight || _resultQueue.Count == 0)
        {
            return;
        }
        var payload = _resultQueue.Dequeue();
        if (!JsonUtil.GetBool(payload, "accepted", false))
        {
            ApplyRejectedResult(payload);
            return;
        }
        var commandId = JsonUtil.GetString(payload, "commandId") ?? "";
        var actorId = Snapshot?.ActiveActorId;
        var isAiCommand = commandId.StartsWith("ai:", StringComparison.Ordinal);
        var resultSerial = ++_parseSerial;
        _resultInFlight = true;
        _pendingParseSerial = resultSerial;
        var fullVision = FullVision;
        _pendingParse = Task.Run(() => ParseAccepted(payload, fullVision, commandId, actorId, isAiCommand));
    }

    private void ApplyRejectedResult(JsonObject payload)
    {
        ResultCount++;
        LastResultAccepted = false;
        LastResultReason = JsonUtil.GetString(payload, "reason") ?? "";
        var rejectedCommandId = JsonUtil.GetString(payload, "commandId") ?? "";
        Notice = string.IsNullOrEmpty(LastResultReason) ? "命令被拒绝" : $"命令被拒绝：{LastResultReason}";
        Legal = JsonModel.FromNode<LegalActions>(payload["legal"]) ?? Legal;
        Prompt = JsonModel.FromNode<PromptState>(payload["pendingPrompt"]);
        if (JsonModel.FromNode<List<DerivedSheet>>(payload["sheets"]) is { } sheets) Sheets = sheets;
        if (JsonModel.FromNode<FogView>(payload["fog"]) is { } fog) Fog = fog;
        StateRevision++;
        AddLog(Notice);
        if (!rejectedCommandId.StartsWith("ai:", StringComparison.Ordinal))
        {
            _aiOperationActor = null;
            _aiOperationStartedMs = 0;
        }
        _busy = ComputeBusyAfterResult();
        Changed?.Invoke();
    }

    private int ComputeAiPreDelay(ParsedResult parsed)
    {
        if (!parsed.IsAiCommand || string.IsNullOrEmpty(parsed.ActorId) || PreAnimationDelay == null)
        {
            return 0;
        }
        int delay;
        if (_aiIntroPendingActor == parsed.ActorId)
        {
            delay = AiTurnIntroDelayMs;
            _aiIntroPendingActor = null;
        }
        else if (_lastAiResultActor == parsed.ActorId)
        {
            delay = AiSegmentGapMs;
        }
        else
        {
            delay = AiTurnIntroDelayMs;
        }
        _lastAiResultActor = parsed.ActorId;
        return delay;
    }

    private void UpdateAiPacingAfterCommit(ParsedResult parsed, string? previousActive)
    {
        _ = parsed;
        var newActive = Snapshot?.ActiveActorId;
        if (!string.Equals(newActive, previousActive, StringComparison.Ordinal))
        {
            if (!string.IsNullOrEmpty(newActive) && IsAiControlledActive(Snapshot))
            {
                _aiIntroPendingActor = newActive;
                _lastAiResultActor = null;
            }
            else
            {
                _aiIntroPendingActor = null;
                _lastAiResultActor = null;
            }
        }
    }

    private void ApplyParsedResult(ParsedResult parsed, int resultSerial)
    {
        if (_closing || resultSerial != _parseSerial)
        {
            return;
        }
        var preDelayMs = ComputeAiPreDelay(parsed);
        ResultCount++;
        LastResultAccepted = true;
        LastResultReason = "";
        var snapshot = parsed.Snapshot;
        if (snapshot == null)
        {
            _resultInFlight = false;
            Notice = "结果缺少快照";
            AddLog(Notice);
            _busy = ComputeBusyAfterResult();
            Changed?.Invoke();
            return;
        }
        var events = parsed.Events;
        var viewEvents = parsed.FullVisionAtResult || parsed.FogEventsRaw.Count == 0 ? events : parsed.FogEventsRaw;
        foreach (var ev in viewEvents)
        {
            if (JsonUtil.GetString(ev, "kind") == "AttackAimed" && JsonUtil.GetString(ev, "targetId") != null)
            {
                continue;
            }
            AddLog(EventFormatter.FormatEvent(ev, snapshot.Units));
        }
        EventCount += events.Count;
        EventsReceived?.Invoke(viewEvents);
        NotifyResultReceived(parsed.RawPayload ?? new JsonObject());

        void Commit()
        {
            if (_closing || resultSerial != _parseSerial)
            {
                return;
            }
            var previousActive = Snapshot?.ActiveActorId;
            Snapshot = snapshot;
            if (parsed.Map != null) Map = parsed.Map;
            if (parsed.Legal != null) Legal = parsed.Legal;
            if (parsed.Sheets != null) Sheets = parsed.Sheets;
            if (parsed.Fog != null) Fog = parsed.Fog;
            Prompt = parsed.Prompt;
            SnapshotHash = parsed.Hash;
            Notice = "";
            ResetInteraction();
            _resultInFlight = false;
            if (_aiOperationActor != null &&
                (Snapshot.Phase == "ended" || Snapshot.ActiveActorId != _aiOperationActor))
            {
                _aiOperationActor = null;
                _aiOperationStartedMs = 0;
            }
            UpdateAiPacingAfterCommit(parsed, previousActive);
            _busy = ComputeBusyAfterResult();
            StateRevision++;
            AddLog($"结果已接受 hash={SnapshotHash}");
            ResultApplied?.Invoke();
            Changed?.Invoke();
        }

        var handler = EventAnimationHandler;
        if (handler == null)
        {
            Commit();
            return;
        }
        _busy = true;
        Changed?.Invoke();
        EnqueueResultAnimation(handler, viewEvents, preDelayMs, PreAnimationDelay, Commit);
    }

    private void EnqueueResultAnimation(
        Func<List<JsonObject>, Task> handler,
        List<JsonObject> events,
        int preDelayMs,
        Func<int, Task>? preDelay,
        Action commit)
    {
        var previous = _animationQueue;
        _animationQueue = RunQueuedResultAnimationAsync(previous, handler, events, preDelayMs, preDelay, commit);
    }

    private static async Task RunQueuedResultAnimationAsync(
        Task previous,
        Func<List<JsonObject>, Task> handler,
        List<JsonObject> events,
        int preDelayMs,
        Func<int, Task>? preDelay,
        Action commit)
    {
        try
        {
            await previous;
        }
        catch
        {
            // 前一段动画失败不阻塞后续结算
        }
        try
        {
            if (preDelayMs > 0 && preDelay != null)
            {
                await preDelay(preDelayMs);
            }
            await handler(events);
        }
        catch (Exception error)
        {
            GD.PrintErr($"[session] 动画异常：{error.Message}");
        }
        commit();
    }

    private void NotifyResultReceived(JsonObject payload)
    {
        // 预留扩展点（结算界面可监听）。
        _ = payload;
    }

    private void OnRejected(JsonObject payload)
    {
        InvalidateResultPipeline();
        var reason = JsonUtil.GetString(payload, "reason") ?? "REJECTED";
        var detail = JsonUtil.GetString(payload, "detail");
        Status = "rejected";
        _busy = false;
        _awaitingResponse = false;
        Notice = string.IsNullOrEmpty(detail) ? $"握手被拒绝：{reason}" : $"握手被拒绝：{reason}（{detail}）";
        AddLog(Notice);
        Changed?.Invoke();
    }

    private void OnBye(JsonObject payload)
    {
        if (_closing) return;
        InvalidateResultPipeline();
        var reason = JsonUtil.GetString(payload, "reason");
        Status = "closed";
        _busy = false;
        _awaitingResponse = false;
        Notice = string.IsNullOrEmpty(reason) ? "连接已关闭" : $"连接已关闭：{reason}";
        AddLog(Notice);
        Changed?.Invoke();
    }

    private void OnReplay(JsonObject payload)
    {
        _replayPending = false;
        var replay = JsonUtil.GetObject(payload, "replay");
        if (replay == null)
        {
            ReplayNotice = "回放数据为空";
            Changed?.Invoke();
            return;
        }
        ReplayRaw = replay;
        Replay = JsonModel.FromNode<ReplayFileData>(replay) ?? new ReplayFileData();
        ReplayCount++;
        try
        {
            var fileName = $"replay_{ReplayStore.SanitizeToken(CampaignId)}_{Seed ?? 0}_{DateTime.Now:yyyyMMdd-HHmmss}_{ReplayCount}.json";
            var contents = replay.ToJsonString(new JsonSerializerOptions { WriteIndented = true });
            var path = ReplayStore.SaveReplay(_dataDir, fileName, contents);
            LastReplayPath = path;
            ReplayNotice = $"回放已导出：{path}";
            AddLog(ReplayNotice);
        }
        catch (Exception error)
        {
            ReplayNotice = $"回放保存失败：{error.Message}";
            AddLog(ReplayNotice);
        }
        Changed?.Invoke();
    }

    private void AddLog(string text, string kind = "info")
    {
        LogRevision++;
        _logSeq++;
        Log.Add(new LogEntryData { Id = _logSeq, Kind = kind, Text = text });
        if (Log.Count > MaxLogEntries)
        {
            Log.RemoveRange(0, Log.Count - MaxLogEntries);
        }
    }
}
