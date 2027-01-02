using System.Text.Json.Nodes;
using System.Threading;
using TacticsDND.Ai;
using TacticsDND.Core;
using TacticsDND.Rulesets.Dnd2024;

namespace TacticsDND.Engine;

public sealed class HubOptions
{
    public int Seed { get; init; }
    public string Ruleset { get; init; } = "2024";
    public string RoomCode { get; init; } = "";
    public string Mode { get; init; } = "solo";
    public JsonObject Campaign { get; init; } = new();
    public BattleEngine Engine { get; init; } = null!;
    public Func<int, string, StartedEncounter> CreateEncounter { get; init; } = null!;
    public Func<JsonObject, JsonObject?>? MapView { get; init; }
    public List<JsonObject>? Animations { get; init; }
    public List<JsonObject>? ConditionViews { get; init; }
    public List<JsonObject>? AreaEffectViews { get; init; }
    public bool AutoBattle { get; init; }
    public bool PlayerControlsEnemies { get; init; }
    public bool AiEnabled { get; init; } = true;
    public bool AiInspectMode { get; init; }
}

public sealed class AiDebugSnapshot
{
    public string ActorId { get; init; } = "";
    public string StrategyId { get; init; } = "";
    public IReadOnlyList<AiCellFieldScore> Cells { get; init; } = Array.Empty<AiCellFieldScore>();
    public int DecisionX { get; init; }
    public int DecisionY { get; init; }
    public int DecisionZ { get; init; }
    public string DecisionKind { get; init; } = "";
}

public sealed class JoinOutcome
{
    public bool Ok { get; init; }
    public string SeatId { get; init; } = "";
    public JsonObject? Rejected { get; init; }
}

public sealed class GameHub
{
    private sealed class Peer
    {
        public string Id { get; init; } = "";
        public string SeatId { get; init; } = "";
        public Action<JsonObject> Send { get; init; } = _ => { };
    }

    private readonly int _seed;
    private readonly string _ruleset;
    private readonly string _roomCode;
    private readonly string _mode;
    private readonly JsonObject _campaign;
    private readonly BattleEngine _engine;
    private readonly Func<JsonObject, JsonObject?>? _mapViewProvider;
    private readonly List<JsonObject> _animations;
    private readonly List<JsonObject> _conditionViews;
    private readonly List<JsonObject> _areaEffectViews;
    private readonly List<Peer> _peers = new();
    private readonly Dictionary<string, JsonObject> _results = new();
    private readonly List<JsonObject> _commandLog = new();
    private readonly JsonObject _initialSnapshot;
    private readonly List<JsonObject> _initialEvents;
    private readonly string _campaignId;
    private readonly List<JsonObject> _steps = new();
    private volatile bool _autoBattle;
    private readonly bool _playerControlsEnemies;
    private readonly bool _aiEnabled;
    private bool _pumpingAi;
    private int _aiSequence;
    private int _aiBroadcastCount;
    private readonly bool _aiInspectMode;
    private string? _aiOperationActor;

    private readonly object _gate = new();
    private JsonObject _state;
    private string _stateHash;

    public GameHub(HubOptions options)
    {
        _seed = options.Seed;
        _ruleset = options.Ruleset;
        _roomCode = options.RoomCode;
        _mode = options.Mode;
        _campaign = options.Campaign;
        _engine = options.Engine;
        _mapViewProvider = options.MapView;
        _animations = (options.Animations ?? new List<JsonObject>()).Select(a => (JsonObject)a.DeepClone()).ToList();
        _conditionViews = (options.ConditionViews ?? new List<JsonObject>()).Select(a => (JsonObject)a.DeepClone()).ToList();
        _areaEffectViews = (options.AreaEffectViews ?? new List<JsonObject>()).Select(a => (JsonObject)a.DeepClone()).ToList();
        _autoBattle = options.AutoBattle;
        _playerControlsEnemies = options.PlayerControlsEnemies;
        _aiEnabled = options.AiEnabled;
        _aiInspectMode = options.AiInspectMode;
        var started = options.CreateEncounter(options.Seed, options.Ruleset);
        _state = started.State;
        _initialSnapshot = started.State;
        _initialEvents = started.Events.Select(e => (JsonObject)e.DeepClone()).ToList();
        _campaignId = started.CampaignId;
        _stateHash = JsJson.HashState(_state);
    }

    public JsonObject GetState() { lock (_gate) return _state; }
    public string GetStateHash() { lock (_gate) return _stateHash; }
    public JsonArray GetCommandLog() { lock (_gate) return new(_commandLog.Select(entry => (JsonNode?)entry.DeepClone()).ToArray()); }

    public JsonObject GetReplay() { lock (_gate) return GetReplayCore(); }

    private JsonObject GetReplayCore()
    {
        var steps = new JsonArray();
        var allEvents = new JsonArray();
        foreach (var ev in _initialEvents) allEvents.Add(ev.DeepClone());
        foreach (var step in _steps)
        {
            var copy = (JsonObject)step.DeepClone();
            steps.Add(copy);
            foreach (var ev in J.ArrAt(step, "events")) allEvents.Add(ev?.DeepClone());
        }
        return new JsonObject
        {
            ["formatVersion"] = Constants.ReplayFormatVersion,
            ["meta"] = new JsonObject
            {
                ["seed"] = _seed,
                ["ruleset"] = _ruleset,
                ["campaignId"] = _campaignId,
                ["roomCode"] = _roomCode,
                ["contentHash"] = ContentHash.Compute(_ruleset),
                ["rulesVersion"] = Constants.RulesVersion,
                ["scenarioVersion"] = Constants.ScenarioVersion,
            },
            ["initial"] = new JsonObject
            {
                ["snapshot"] = _initialSnapshot.DeepClone(),
                ["events"] = new JsonArray(_initialEvents.Select(e => (JsonNode?)e.DeepClone()).ToArray()),
            },
            ["steps"] = steps,
            ["finalSnapshot"] = _state.DeepClone(),
            ["events"] = allEvents,
        };
    }

    private JsonObject Rejection(string reason, string? detail = null)
    {
        var obj = new JsonObject { ["reason"] = reason, ["mismatches"] = new JsonArray() };
        if (detail is not null) obj["detail"] = detail;
        return obj;
    }

    public JoinOutcome Join(string peerId, Action<JsonObject> send, JsonObject payload) { lock (_gate) return JoinCore(peerId, send, payload); }

    private JoinOutcome JoinCore(string peerId, Action<JsonObject> send, JsonObject payload)
    {
        if (_peers.Any(peer => peer.Id == peerId)) return new JoinOutcome { Ok = false, Rejected = Rejection("BAD_TOKEN", "already joined") };
        var protocolVersion = J.Int(payload, "protocolVersion");
        if (protocolVersion != Constants.ProtocolVersion)
        {
            return new JoinOutcome { Ok = false, Rejected = Rejection("VERSION_MISMATCH", $"host={Constants.ProtocolVersion} client={protocolVersion}") };
        }
        var ruleset = J.Str(payload, "ruleset");
        if (ruleset != _ruleset) return new JoinOutcome { Ok = false, Rejected = Rejection("RULESET_MISMATCH", $"host={_ruleset} client={ruleset}") };
        if (J.Str(payload, "contentHash") != ContentHash.Compute(_ruleset)) return new JoinOutcome { Ok = false, Rejected = Rejection("CONTENT_MISMATCH", "content hash differs") };
        var seatId = AllocateSeat();
        if (seatId is null) return new JoinOutcome { Ok = false, Rejected = Rejection("ROOM_FULL") };
        var peer = new Peer { Id = peerId, SeatId = seatId, Send = send };
        _peers.Add(peer);
        send(new JsonObject
        {
            ["kind"] = "Welcome",
            ["payload"] = new JsonObject
            {
                ["protocolVersion"] = Constants.ProtocolVersion,
                ["seatId"] = seatId,
                ["snapshot"] = _state.DeepClone(),
                ["map"] = CurrentMapView(),
                ["seed"] = _seed,
                ["commandLog"] = new JsonArray(_commandLog.Select(entry => (JsonNode?)entry.DeepClone()).ToArray()),
                ["contentHash"] = ContentHash.Compute(_ruleset),
                ["roomCode"] = _roomCode,
                ["campaign"] = _campaign.DeepClone(),
                ["ruleset"] = _ruleset,
                ["pendingPrompt"] = _engine.Prompt(_state)?.DeepClone(),
                ["legal"] = _engine.Legal(_state),
                ["sheets"] = _engine.Sheets(_state),
                ["animations"] = new JsonArray(_animations.Select(a => (JsonNode?)a.DeepClone()).ToArray()),
                ["conditions"] = new JsonArray(_conditionViews.Select(a => (JsonNode?)a.DeepClone()).ToArray()),
                ["areaEffects"] = new JsonArray(_areaEffectViews.Select(a => (JsonNode?)a.DeepClone()).ToArray()),
                ["fog"] = FogView(),
            },
        });
        PumpAi();
        return new JoinOutcome { Ok = true, SeatId = seatId };
    }

    public void RemovePeer(string peerId) { lock (_gate) RemovePeerCore(peerId); }

    private void RemovePeerCore(string peerId)
    {
        _peers.RemoveAll(peer => peer.Id == peerId);
    }

    public void Handle(string peerId, JsonObject message) { lock (_gate) HandleCore(peerId, message); }

    private void HandleCore(string peerId, JsonObject message)
    {
        var peer = _peers.FirstOrDefault(candidate => candidate.Id == peerId);
        if (peer is null) return;
        var kind = J.Str(message, "kind");
        var payload = J.GetObj(message, "payload") ?? new JsonObject();
        switch (kind)
        {
            case "Command":
                HandleCommand(peer, J.Str(payload, "commandId"), J.GetObj(payload, "command") ?? new JsonObject());
                break;
            case "Resync":
                peer.Send(new JsonObject
                {
                    ["kind"] = "Snapshot",
                    ["payload"] = new JsonObject
                    {
                        ["snapshot"] = _state.DeepClone(),
                        ["snapshotHash"] = _stateHash,
                        ["map"] = CurrentMapView(),
                        ["pendingPrompt"] = _engine.Prompt(_state)?.DeepClone(),
                        ["legal"] = _engine.Legal(_state),
                        ["sheets"] = _engine.Sheets(_state),
                        ["fog"] = FogView(),
                    },
                });
                break;
            case "Respond":
                HandleRespond(peer, J.Str(payload, "promptId"), J.Str(payload, "optionId"));
                break;
            case "GetReplay":
                peer.Send(new JsonObject { ["kind"] = "Replay", ["payload"] = new JsonObject { ["replay"] = GetReplay() } });
                break;
            case "Ping":
                peer.Send(new JsonObject { ["kind"] = "Pong", ["payload"] = payload.DeepClone() });
                break;
            case "Bye":
                RemovePeer(peerId);
                break;
        }
    }

    private void HandleCommand(Peer peer, string commandId, JsonObject command)
    {
        if (_results.TryGetValue(commandId, out var cached))
        {
            peer.Send(new JsonObject { ["kind"] = "Result", ["payload"] = cached.DeepClone() });
            return;
        }
        var unit = GridRules.FindUnit(_state, J.Str(command, "unitId"));
        if (unit is null || !CanControl(peer, unit))
        {
            var rejected = RejectedResult(commandId, "NOT_YOUR_UNIT");
            _results[commandId] = rejected;
            peer.Send(new JsonObject { ["kind"] = "Result", ["payload"] = rejected.DeepClone() });
            return;
        }
        if (_aiInspectMode && _mode == "solo" && J.Str(command, "kind") == "EndTurn" &&
            _engine.Prompt(_state) is null)
        {
            var active = TurnRules.ActiveUnit(_state);
            var commandUnitId = J.Str(command, "unitId");
            if (active is not null && J.Str(active, "id") == commandUnitId && IsAutoCandidate(unit) &&
                J.Str(_state, "phase") != "ended")
            {
                StartAiOperation(commandUnitId, commandId ?? "", peer);
                return;
            }
        }
        ExecuteCommand(commandId, command, peer.SeatId, message => peer.Send(message));
    }

    /// <summary>Applies an already-authorized command; players and the host AI share this path.</summary>
    private void ExecuteCommand(string commandId, JsonObject command, string? seatId, Action<JsonObject>? reply)
    {
        var previousState = _state;
        var result = _engine.ApplyCommand(_state, command);
        if (result.Accepted)
        {
            var fogEvents = FogEvents(previousState, result.State, result.Events);
            _state = result.State;
            _stateHash = result.Hash;
            var entry = new JsonObject { ["kind"] = "Command", ["commandId"] = commandId, ["seatId"] = seatId, ["command"] = command.DeepClone() };
            _commandLog.Add(entry);
            _steps.Add(new JsonObject
            {
                ["index"] = _steps.Count,
                ["commandId"] = commandId,
                ["seatId"] = seatId,
                ["entry"] = entry.DeepClone(),
                ["events"] = new JsonArray(result.Events.Select(e => (JsonNode?)e.DeepClone()).ToArray()),
                ["snapshotHash"] = result.Hash,
            });
            var resultPayload = ResultPayload(commandId, result, previousState, fogEvents);
            _results[commandId] = resultPayload;
            Broadcast(new JsonObject { ["kind"] = "Result", ["payload"] = resultPayload.DeepClone() });
            PumpAi();
            return;
        }
        var rejectedPayload = ResultPayload(commandId, result, previousState, null);
        _results[commandId] = rejectedPayload;
        reply?.Invoke(new JsonObject { ["kind"] = "Result", ["payload"] = rejectedPayload.DeepClone() });
    }

    private void HandleRespond(Peer peer, string promptId, string optionId)
    {
        var prompt = _engine.Prompt(_state);
        var commandId = $"respond:{promptId}";
        if (prompt is null)
        {
            peer.Send(new JsonObject { ["kind"] = "Result", ["payload"] = RejectedResult(commandId, "PROMPT_NONE").DeepClone() });
            return;
        }
        if (_mode != "solo" && J.Str(prompt, "seat") != peer.SeatId)
        {
            peer.Send(new JsonObject { ["kind"] = "Result", ["payload"] = RejectedResult(commandId, "NOT_YOUR_PROMPT").DeepClone() });
            return;
        }
        var reactor = GridRules.FindUnit(_state, J.Str(prompt, "reactorId"));
        if (reactor is not null && IsAiControlled(reactor))
        {
            peer.Send(new JsonObject { ["kind"] = "Result", ["payload"] = RejectedResult(commandId, "NOT_YOUR_PROMPT").DeepClone() });
            return;
        }
        ExecuteRespond(promptId, optionId, peer.SeatId, message => peer.Send(message));
    }

    /// <summary>Applies an already-authorized prompt response through the same log and broadcast path.</summary>
    private void ExecuteRespond(string promptId, string optionId, string? seatId, Action<JsonObject>? reply)
    {
        var commandId = $"respond:{promptId}";
        var previousState = _state;
        var result = _engine.Respond(_state, promptId, optionId);
        if (!result.Accepted)
        {
            var rejected = ResultPayload(commandId, result, previousState, null);
            _results[commandId] = rejected;
            reply?.Invoke(new JsonObject { ["kind"] = "Result", ["payload"] = rejected.DeepClone() });
            return;
        }
        var fogEvents = FogEvents(previousState, result.State, result.Events);
        _state = result.State;
        _stateHash = result.Hash;
        var entry = new JsonObject { ["kind"] = "Respond", ["promptId"] = promptId, ["optionId"] = optionId, ["seatId"] = seatId };
        _commandLog.Add(entry);
        _steps.Add(new JsonObject
        {
            ["index"] = _steps.Count,
            ["commandId"] = commandId,
            ["seatId"] = seatId,
            ["entry"] = entry.DeepClone(),
            ["events"] = new JsonArray(result.Events.Select(e => (JsonNode?)e.DeepClone()).ToArray()),
            ["snapshotHash"] = result.Hash,
        });
        var payload = ResultPayload(commandId, result, previousState, fogEvents);
        _results[commandId] = payload;
        Broadcast(new JsonObject { ["kind"] = "Result", ["payload"] = payload.DeepClone() });
        PumpAi();
    }

    private List<JsonObject> FogEvents(JsonObject previousState, JsonObject state, List<JsonObject> events)
    {
        return _engine.Ruleset.FogEvents(previousState, state, events);
    }

    private JsonObject ResultPayload(string commandId, BattleResult result, JsonObject previousState, List<JsonObject>? fogEvents)
    {
        if (result.Accepted)
        {
            var projected = fogEvents ?? FogEvents(previousState, result.State, result.Events);
            return new JsonObject
            {
                ["commandId"] = commandId,
                ["accepted"] = true,
                ["snapshot"] = result.State.DeepClone(),
                ["snapshotHash"] = result.Hash,
                ["map"] = CurrentMapView(),
                ["events"] = new JsonArray(result.Events.Select(e => (JsonNode?)e.DeepClone()).ToArray()),
                ["pendingPrompt"] = result.PendingPrompt?.DeepClone(),
                ["legal"] = _engine.Legal(result.State),
                ["sheets"] = _engine.Sheets(result.State),
                ["fog"] = FogView(result.State),
                ["fogEvents"] = new JsonArray(projected.Select(e => (JsonNode?)e.DeepClone()).ToArray()),
            };
        }
        return RejectedResult(commandId, result.Reason);
    }

    private JsonObject RejectedResult(string commandId, string reason)
    {
        return new JsonObject
        {
            ["commandId"] = commandId,
            ["accepted"] = false,
            ["reason"] = reason,
            ["snapshotHash"] = _stateHash,
            ["map"] = CurrentMapView(),
            ["events"] = new JsonArray(),
            ["pendingPrompt"] = _engine.Prompt(_state)?.DeepClone(),
            ["legal"] = _engine.Legal(_state),
            ["sheets"] = _engine.Sheets(_state),
            ["fog"] = FogView(),
            ["fogEvents"] = new JsonArray(),
        };
    }

    private JsonObject FogView(JsonObject? state = null) => _engine.Ruleset.FogView(state ?? _state);

    private JsonObject? CurrentMapView() => _mapViewProvider is null ? null : _mapViewProvider(_state);

    public bool AutoBattle
    {
        get => _autoBattle;
        set
        {
            if (_autoBattle == value) return;
            _autoBattle = value;
            if (value)
            {
                // 自动战斗可能在主线程按钮回调中切换：AI 泵必须转到后台线程持锁执行，
                // 不能让 UI 线程等待 _gate 或同步跑完整段 AI。
                ThreadPool.QueueUserWorkItem(_ =>
                {
                    lock (_gate)
                    {
                        PumpAi();
                    }
                });
            }
        }
    }

    private void StartAiOperation(string actorId, string triggerCommandId, Peer peer)
    {
        _aiOperationActor = actorId;
        var beforeBroadcasts = _aiBroadcastCount;
        PumpAi();
        if (_aiBroadcastCount != beforeBroadcasts) return;
        if (J.Str(_state, "phase") != "ended" && _engine.Prompt(_state) is null)
        {
            var active = TurnRules.ActiveUnit(_state);
            if (active is not null && J.Str(active, "id") == actorId)
            {
                var endId = $"ai:{++_aiSequence}";
                var beforeState = _state;
                ExecuteCommand(endId, new JsonObject { ["kind"] = "EndTurn", ["unitId"] = actorId }, "ai", null);
                if (!ReferenceEquals(beforeState, _state)) return;
                if (_results.TryGetValue(endId, out var rejectedEnd))
                {
                    Broadcast(new JsonObject { ["kind"] = "Result", ["payload"] = rejectedEnd.DeepClone() });
                    return;
                }
            }
        }
        // 操作无法产生任何 AI 结果时显式拒绝触发命令，避免客户端/UI 静默等待。
        _aiOperationActor = null;
        peer.Send(new JsonObject
        {
            ["kind"] = "Result",
            ["payload"] = RejectedResult(triggerCommandId, "AI_NO_ACTION"),
        });
    }

    /// <summary>
    /// Debug preview for the current active AI candidate in solo inspect mode. Copies the state under
    /// the lock and runs the planner on the caller's (background) thread without holding the hub lock.
    /// </summary>
    public AiDebugSnapshot? BuildAiDebugSnapshot()
    {
        JsonObject state;
        lock (_gate)
        {
            if (!_aiInspectMode || !_aiEnabled) return null;
            if (J.Str(_state, "phase") == "ended") return null;
            var activeNow = TurnRules.ActiveUnit(_state);
            if (activeNow is null || !IsAutoCandidate(activeNow)) return null;
            state = (JsonObject)_state.DeepClone();
        }
        if (_engine.Ruleset is not Dnd2024Ruleset previewRuleset) return null;
        var active = TurnRules.ActiveUnit(state);
        if (active is null) return null;
        var actorId = J.Str(active, "id");
        try
        {
            var brain = DndAiBrain.Default(active);
            var oracle = new DndAiOracle(state, actorId, previewRuleset, brain);
            var trace = AiPlanner.DecideWithTrace(oracle.Observe(), brain, oracle);
            return new AiDebugSnapshot
            {
                ActorId = actorId,
                StrategyId = trace.StrategyId,
                Cells = trace.Cells,
                DecisionX = trace.Decision.Destination.X,
                DecisionY = trace.Decision.Destination.Y,
                DecisionZ = trace.Decision.Destination.Z,
                DecisionKind = trace.Decision.Kind.ToString(),
            };
        }
        catch (InvalidOperationException)
        {
            return null;
        }
    }

    private bool IsAutoCandidate(JsonObject? unit)
    {
        if (unit is null || !_aiEnabled) return false;
        if (_autoBattle) return true;
        return J.Str(J.GetObj(unit, "control") ?? new JsonObject(), "controller") == "ai";
    }

    private bool IsAiControlled(JsonObject? unit)
    {
        if (_aiInspectMode) return false;
        if (unit is null || !_aiEnabled) return false;
        if (_autoBattle) return true;
        if (_mode == "solo" && _playerControlsEnemies) return false;
        return J.Str(J.GetObj(unit, "control") ?? new JsonObject(), "controller") == "ai";
    }

    private bool CanSubmitAiFor(JsonObject? unit)
    {
        if (unit is null) return false;
        if (_aiInspectMode)
        {
            return _aiOperationActor is not null &&
                J.Str(unit, "id") == _aiOperationActor &&
                IsAutoCandidate(unit);
        }
        return IsAiControlled(unit);
    }

    private void SubmitAiCommand(JsonObject command)
    {
        var unit = GridRules.FindUnit(_state, J.Str(command, "unitId"));
        if (!CanSubmitAiFor(unit)) return;
        ExecuteCommand($"ai:{++_aiSequence}", command, "ai", null);
    }

    private void SubmitAiResponse(string promptId, string optionId)
    {
        var prompt = _engine.Prompt(_state);
        if (prompt is null) return;
        var reactor = GridRules.FindUnit(_state, J.Str(prompt, "reactorId"));
        if (!CanSubmitAiFor(reactor)) return;
        ExecuteRespond(promptId, optionId, "ai", null);
    }

    /// <summary>
    /// Host-side controller. It runs only between settled states and sends ordinary commands, so
    /// commands, results, fog updates and replays stay on the same path as player input.
    /// </summary>
    private void PumpAi()
    {
        if (_pumpingAi) return;
        if (_engine.Ruleset is not Dnd2024Ruleset ruleset) return;
        if (_aiInspectMode && _aiOperationActor is null) return;
        _pumpingAi = true;
        try
        {
            for (var step = 0; step < 4000; step++)
            {
                if (J.Str(_state, "phase") == "ended")
                {
                    _aiOperationActor = null;
                    break;
                }
                var prompt = _engine.Prompt(_state);
                if (prompt is not null)
                {
                    var promptReactorId = J.Str(prompt, "reactorId");
                    var reactor = GridRules.FindUnit(_state, promptReactorId);
                    if (_aiInspectMode)
                    {
                        if (_aiOperationActor is null || promptReactorId != _aiOperationActor) break;
                    }
                    else if (!IsAiControlled(reactor))
                    {
                        break;
                    }
                    var options = J.ArrAt(prompt, "options").Select(J.NodeStrOrNull).OfType<string>().ToList();
                    var option = J.Str(prompt, "kind") == "OpportunityAttack" && options.Contains("accept")
                        ? "accept"
                        : options.Contains("decline") ? "decline" : options.FirstOrDefault();
                    if (option is null) break;
                    var beforePrompt = _state;
                    SubmitAiResponse(J.Str(prompt, "promptId"), option);
                    if (ReferenceEquals(beforePrompt, _state)) break;
                    continue;
                }
                var actor = TurnRules.ActiveUnit(_state);
                if (_aiInspectMode)
                {
                    if (_aiOperationActor is null) break;
                    if (actor is null || J.Str(actor, "id") != _aiOperationActor || !IsAutoCandidate(actor))
                    {
                        _aiOperationActor = null;
                        break;
                    }
                }
                else if (actor is null || !IsAiControlled(actor))
                {
                    break;
                }
                var actorId = J.Str(actor, "id");
                AiDecision decision;
                try
                {
                    var brain = DndAiBrain.Default(actor);
                    var oracle = new DndAiOracle(_state, actorId, ruleset, brain);
                    decision = AiPlanner.Decide(oracle.Observe(), brain, oracle);
                }
                catch (InvalidOperationException)
                {
                    decision = new AiDecision { Kind = AiDecisionKind.EndTurn };
                }
                var command = CommandFor(actorId, decision);
                var before = _state;
                SubmitAiCommand(command);
                if (!ReferenceEquals(before, _state))
                {
                    continue;
                }
                // A plan rejected by the authoritative ruleset must not loop. Ending the turn is
                // always legal and lets the next observer plan from a settled state.
                if (J.Str(command, "kind") == "EndTurn") break;
                var end = new JsonObject { ["kind"] = "EndTurn", ["unitId"] = actorId };
                var beforeEnd = _state;
                SubmitAiCommand(end);
                if (ReferenceEquals(beforeEnd, _state)) break;
            }
        }
        finally
        {
            _pumpingAi = false;
        }
    }

    private static JsonObject CommandFor(string actorId, AiDecision decision)
    {
        switch (decision.Kind)
        {
            case AiDecisionKind.Move:
                return new JsonObject
                {
                    ["kind"] = "Move",
                    ["unitId"] = actorId,
                    ["to"] = new JsonObject { ["x"] = decision.Destination.X, ["y"] = decision.Destination.Y, ["z"] = decision.Destination.Z },
                };
            case AiDecisionKind.Action when decision.Action?.Payload is AiCommand ai:
                return (JsonObject)ai.Command.DeepClone();
            default:
                return new JsonObject { ["kind"] = "EndTurn", ["unitId"] = actorId };
        }
    }

    private bool CanControl(Peer peer, JsonObject unit)
    {
        if (!_aiInspectMode && IsAiControlled(unit)) return false;
        var control = J.GetObj(unit, "control");
        if (_mode == "solo")
        {
            if (_aiInspectMode) return true;
            var controller = control is null ? null : J.StrOrNull(control, "controller");
            return controller != "ai" || _playerControlsEnemies;
        }
        return control is not null && J.StrOrNull(control, "seatId") == peer.SeatId;
    }

    private string? AllocateSeat()
    {
        var capacity = _mode == "solo" ? 1 : 2;
        var taken = new HashSet<string>(_peers.Select(peer => peer.SeatId));
        for (var index = 1; index <= capacity; index++)
        {
            var seatId = $"seat-{index}";
            if (!taken.Contains(seatId)) return seatId;
        }
        return null;
    }

    private void Broadcast(JsonObject message)
    {
        _aiBroadcastCount += 1;
        foreach (var peer in _peers.ToList()) peer.Send((JsonObject)message.DeepClone());
    }
}
