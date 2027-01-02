using System.Text.Json.Nodes;

namespace TacticsDND.Core;

public sealed class RulesOutcome
{
    public bool Accepted { get; init; }
    public string Reason { get; init; } = "";
    public JsonObject? State { get; init; }
    public List<JsonObject> Events { get; init; } = new();
    public Suspension? Suspend { get; init; }

    public static RulesOutcome Reject(string reason) => new() { Accepted = false, Reason = reason };
    public static RulesOutcome Accept(JsonObject state, List<JsonObject> events, Suspension? suspend = null) =>
        new() { Accepted = true, State = state, Events = events, Suspend = suspend };
}

public sealed class Suspension
{
    public string Kind { get; init; } = "";
    public JsonObject Prompt { get; init; } = new();
    public JsonObject Resume { get; init; } = new();
}

public sealed class AdvanceResult
{
    public JsonObject State { get; init; } = new();
    public List<JsonObject> Events { get; init; } = new();
}

public sealed class TurnAdvanceResult
{
    public bool Accepted { get; init; }
    public string Reason { get; init; } = "";
    public JsonObject? State { get; init; }
    public List<JsonObject> Events { get; init; } = new();

    public static TurnAdvanceResult Reject(string reason) => new() { Accepted = false, Reason = reason };
}

public sealed class BattleResult
{
    public bool Accepted { get; init; }
    public JsonObject State { get; init; } = new();
    public List<JsonObject> Events { get; init; } = new();
    public JsonObject? PendingPrompt { get; init; }
    public string Hash { get; init; } = "";
    public string Reason { get; init; } = "";
}

public sealed class EffectRuntimeContext
{
    public DefinitionRegistry? Effects { get; init; }
}

public interface IRuleset
{
    string Id { get; }
    (JsonObject State, List<string> Order, List<JsonObject> Events) RollInitiative(JsonObject state);
    bool IsEligible(JsonObject state, string unitId);
    AdvanceResult OnTurnStart(JsonObject state, string unitId, int round);
    AdvanceResult OnTurnEnd(JsonObject state, string unitId, int round);
    string? CheckOutcome(JsonObject state);
    RulesOutcome HandleCommand(JsonObject state, JsonObject command);
    RulesOutcome Respond(JsonObject state, JsonObject frame, string promptId, string optionId);
    JsonObject Legal(JsonObject state);
    JsonObject AfterCommit(JsonObject previousState, JsonObject state, List<JsonObject> events);
    JsonArray Sheets(JsonObject state);
    JsonObject FogView(JsonObject state);
    List<JsonObject> FogEvents(JsonObject previousState, JsonObject state, List<JsonObject> events);
    JsonObject LifecycleEvent(JsonObject ev);
    ProbeRegistry Probes { get; }
    JsonObject? ProbeSkippedEvent(ProbeSkipInfo info);
    AdvanceResult OnEvent(JsonObject state, JsonObject ev, int depth, EffectRuntimeContext? runtime);
}

public static class Loop
{
    public const int MaxEventDepth = 16;
    public const int MaxEventsPerSettlement = 256;

    public static JsonObject? TopPrompt(JsonObject state)
    {
        var pending = J.ArrAt(state, "pending");
        if (pending.Count == 0) return null;
        return pending[^1] is JsonObject frame ? J.GetObj(frame, "prompt") : null;
    }

    public static JsonObject? TopFrame(JsonObject state)
    {
        var pending = J.ArrAt(state, "pending");
        if (pending.Count == 0) return null;
        return pending[^1] as JsonObject;
    }

    private static (JsonObject State, List<JsonObject> Events) DispatchEvents(
        IRuleset ruleset,
        JsonObject initialState,
        IEnumerable<JsonObject> initialEvents,
        EffectRuntimeContext? runtime = null)
    {
        var state = initialState;
        var queue = new LinkedList<(JsonObject Event, int Depth)>();
        foreach (var ev in initialEvents) queue.AddLast((ev, 0));
        var emitted = new List<JsonObject>();
        while (queue.Count > 0 && emitted.Count < MaxEventsPerSettlement)
        {
            var item = queue.First!.Value;
            queue.RemoveFirst();
            emitted.Add(item.Event);
            if (item.Depth >= MaxEventDepth) continue;

            var (probedState, skipped) = ProbeSystem.Dispatch(ruleset.Probes, state, item.Event);
            state = probedState;
            foreach (var skip in skipped)
            {
                if (emitted.Count >= MaxEventsPerSettlement) break;
                var skipEvent = ruleset.ProbeSkippedEvent(skip);
                if (skipEvent is not null) emitted.Add(skipEvent);
            }

            var hook = ruleset.OnEvent(state, item.Event, item.Depth, runtime);
            state = hook.State;
            foreach (var child in hook.Events)
            {
                if (emitted.Count + queue.Count < MaxEventsPerSettlement)
                {
                    queue.AddLast((child, item.Depth + 1));
                }
            }
        }
        return (state, emitted);
    }

    private static JsonObject AttachFrame(JsonObject state, List<JsonObject> restPending, Suspension suspension)
    {
        var promptSeq = J.Int(state, "promptSeq") + 1;
        var id = $"prompt:{promptSeq}";
        var prompt = (JsonObject)suspension.Prompt.DeepClone();
        prompt["id"] = id;
        var frame = new JsonObject
        {
            ["id"] = id,
            ["kind"] = suspension.Kind,
            ["prompt"] = prompt,
            ["resume"] = suspension.Resume.DeepClone(),
        };
        var next = (JsonObject)state.DeepClone();
        next["promptSeq"] = promptSeq;
        var pending = new JsonArray(restPending.Select(item => (JsonNode?)item.DeepClone()).ToArray());
        pending.Add(frame);
        next["pending"] = pending;
        return next;
    }

    private static (JsonObject State, List<JsonObject> Events) Commit(
        IRuleset ruleset,
        JsonObject previousState,
        List<JsonObject> restPending,
        RulesOutcome outcome)
    {
        var nextState = (JsonObject)outcome.State!.DeepClone();
        nextState["pending"] = new JsonArray(restPending.Select(item => (JsonNode?)item.DeepClone()).ToArray());
        var dispatched = DispatchEvents(ruleset, nextState, outcome.Events, new EffectRuntimeContext { Effects = null });
        // Dispatch with runtime is performed by caller-provided runtime in ApplyCommand; see overload below.
        nextState = dispatched.State;
        var events = dispatched.Events;
        if (outcome.Suspend is not null)
        {
            nextState = AttachFrame(nextState, restPending, outcome.Suspend);
        }
        if (J.Str(nextState, "phase") != "ended")
        {
            var outcomeValue = ruleset.CheckOutcome(nextState);
            if (outcomeValue is not null)
            {
                nextState = (JsonObject)nextState.DeepClone();
                nextState["phase"] = "ended";
                nextState["outcome"] = outcomeValue;
                var endedEvent = ruleset.LifecycleEvent(new JsonObject { ["kind"] = "EncounterEnded", ["outcome"] = outcomeValue });
                var ended = DispatchEvents(ruleset, nextState, new[] { endedEvent });
                nextState = ended.State;
                events.AddRange(ended.Events);
            }
        }
        if (J.Str(nextState, "phase") == "turn" && J.ArrAt(nextState, "pending").Count == 0)
        {
            var order = J.ArrAt(nextState, "order");
            var activeIndex = J.Int(nextState, "activeIndex");
            var activeId = activeIndex >= 0 && activeIndex < order.Count ? J.NodeStrOrNull(order[activeIndex]) : null;
            if (activeId is not null && !ruleset.IsEligible(nextState, activeId))
            {
                var advanced = AdvanceTurn(ruleset, nextState);
                if (advanced.Accepted)
                {
                    var dispatchedNext = DispatchEvents(ruleset, advanced.State!, advanced.Events);
                    nextState = dispatchedNext.State;
                    events.AddRange(dispatchedNext.Events);
                    if (J.Str(nextState, "phase") != "ended")
                    {
                        var outcomeValue = ruleset.CheckOutcome(nextState);
                        if (outcomeValue is not null)
                        {
                            nextState = (JsonObject)nextState.DeepClone();
                            nextState["phase"] = "ended";
                            nextState["outcome"] = outcomeValue;
                            var ended = DispatchEvents(ruleset, nextState, new[]
                            {
                                ruleset.LifecycleEvent(new JsonObject { ["kind"] = "EncounterEnded", ["outcome"] = outcomeValue }),
                            });
                            nextState = ended.State;
                            events.AddRange(ended.Events);
                        }
                    }
                }
            }
        }
        nextState = ruleset.AfterCommit(previousState, nextState, events);
        return (nextState, events);
    }

    public static AdvanceResult BeginEncounter(IRuleset ruleset, JsonObject state)
    {
        var events = new List<JsonObject> { ruleset.LifecycleEvent(new JsonObject { ["kind"] = "EncounterStarted" }) };
        var initial = ruleset.RollInitiative(state);
        events.AddRange(initial.Events);
        var nextState = (JsonObject)initial.State.DeepClone();
        nextState["order"] = new JsonArray(initial.Order.Select(id => (JsonNode?)JsonValue.Create(id)).ToArray());
        nextState["phase"] = "turn";
        nextState["outcome"] = null;
        nextState["round"] = 1;
        nextState["activeIndex"] = 0;
        nextState["pending"] = new JsonArray();
        events.Add(ruleset.LifecycleEvent(new JsonObject { ["kind"] = "RoundStarted", ["round"] = 1 }));
        var first = FirstEligibleIndex(ruleset, nextState);
        if (first is not null)
        {
            var unitId = J.NodeStrOrNull(J.ArrAt(nextState, "order")[first.Value]);
            if (unitId is not null)
            {
                nextState["activeIndex"] = first.Value;
                var started = ruleset.OnTurnStart(nextState, unitId, 1);
                nextState = started.State;
                events.AddRange(started.Events);
                events.Add(ruleset.LifecycleEvent(new JsonObject { ["kind"] = "TurnStarted", ["unitId"] = unitId, ["round"] = 1 }));
            }
        }
        return new AdvanceResult { State = nextState, Events = events };
    }

    private static int? FirstEligibleIndex(IRuleset ruleset, JsonObject state)
    {
        var order = J.ArrAt(state, "order");
        for (var i = 0; i < order.Count; i++)
        {
            var unitId = J.NodeStrOrNull(order[i]);
            if (unitId is not null && ruleset.IsEligible(state, unitId)) return i;
        }
        return null;
    }

    private static (int Index, bool Wrapped)? NextEligibleIndex(IRuleset ruleset, JsonObject state, int fromIndex)
    {
        var order = J.ArrAt(state, "order");
        var length = order.Count;
        if (length == 0) return null;
        for (var step = 1; step <= length; step++)
        {
            var index = (fromIndex + step) % length;
            var unitId = J.NodeStrOrNull(order[index]);
            if (unitId is null) continue;
            if (ruleset.IsEligible(state, unitId)) return (index, fromIndex + step >= length);
        }
        return null;
    }

    public static TurnAdvanceResult AdvanceTurn(IRuleset ruleset, JsonObject state)
    {
        var order = J.ArrAt(state, "order");
        var activeIndex = J.Int(state, "activeIndex");
        var actorId = activeIndex >= 0 && activeIndex < order.Count ? J.NodeStrOrNull(order[activeIndex]) : null;
        if (actorId is null) return TurnAdvanceResult.Reject("NO_ACTIVE_UNIT");
        var round = J.Int(state, "round");
        var ended = ruleset.OnTurnEnd(state, actorId, round);
        var nextState = ended.State;
        var events = new List<JsonObject>(ended.Events)
        {
            ruleset.LifecycleEvent(new JsonObject { ["kind"] = "TurnEnded", ["unitId"] = actorId }),
        };
        var next = NextEligibleIndex(ruleset, nextState, activeIndex);
        if (next is null) return TurnAdvanceResult.Reject("NO_ALIVE_UNITS");
        if (next.Value.Wrapped)
        {
            events.Add(ruleset.LifecycleEvent(new JsonObject { ["kind"] = "RoundEnded", ["round"] = round }));
            round += 1;
            events.Add(ruleset.LifecycleEvent(new JsonObject { ["kind"] = "RoundStarted", ["round"] = round }));
        }
        var nextUnitId = J.NodeStrOrNull(J.ArrAt(nextState, "order")[next.Value.Index]);
        if (nextUnitId is null) return TurnAdvanceResult.Reject("NO_ALIVE_UNITS");
        nextState = (JsonObject)nextState.DeepClone();
        nextState["activeIndex"] = next.Value.Index;
        nextState["round"] = round;
        var started = ruleset.OnTurnStart(nextState, nextUnitId, round);
        nextState = started.State;
        events.AddRange(started.Events);
        events.Add(ruleset.LifecycleEvent(new JsonObject { ["kind"] = "TurnStarted", ["unitId"] = nextUnitId, ["round"] = round }));
        return new TurnAdvanceResult { Accepted = true, State = nextState, Events = events };
    }
}

public sealed class BattleEngine
{
    private readonly IRuleset _ruleset;
    private readonly EffectRuntimeContext? _runtime;

    public BattleEngine(IRuleset ruleset, EffectRuntimeContext? runtime = null)
    {
        _ruleset = ruleset;
        _runtime = runtime;
    }

    public IRuleset Ruleset => _ruleset;

    private BattleResult Rejected(JsonObject state, string reason) => new()
    {
        Accepted = false,
        State = state,
        Reason = reason,
        Hash = JsJson.HashState(state),
    };

    private BattleResult Accepted(JsonObject state, List<JsonObject> events) => new()
    {
        Accepted = true,
        State = state,
        Events = events,
        PendingPrompt = Loop.TopPrompt(state),
        Hash = JsJson.HashState(state),
    };

    private (JsonObject State, List<JsonObject> Events) Dispatch(JsonObject state, IEnumerable<JsonObject> events)
    {
        // 事件分发按 TS 语义使用 runtime（effects）；直接在此实现以传入运行期上下文。
        var working = state;
        var queue = new LinkedList<(JsonObject Event, int Depth)>();
        foreach (var ev in events) queue.AddLast((ev, 0));
        var emitted = new List<JsonObject>();
        while (queue.Count > 0 && emitted.Count < Loop.MaxEventsPerSettlement)
        {
            var item = queue.First!.Value;
            queue.RemoveFirst();
            emitted.Add(item.Event);
            if (item.Depth >= Loop.MaxEventDepth) continue;
            var (probedState, skipped) = ProbeSystem.Dispatch(_ruleset.Probes, working, item.Event);
            working = probedState;
            foreach (var skip in skipped)
            {
                if (emitted.Count >= Loop.MaxEventsPerSettlement) break;
                var skipEvent = _ruleset.ProbeSkippedEvent(skip);
                if (skipEvent is not null) emitted.Add(skipEvent);
            }
            var hook = _ruleset.OnEvent(working, item.Event, item.Depth, _runtime);
            working = hook.State;
            foreach (var child in hook.Events)
            {
                if (emitted.Count + queue.Count < Loop.MaxEventsPerSettlement) queue.AddLast((child, item.Depth + 1));
            }
        }
        return (working, emitted);
    }

    private (JsonObject State, List<JsonObject> Events) Commit(JsonObject previousState, List<JsonObject> restPending, RulesOutcome outcome)
    {
        var nextState = (JsonObject)outcome.State!.DeepClone();
        nextState["pending"] = new JsonArray(restPending.Select(item => (JsonNode?)item.DeepClone()).ToArray());
        var dispatched = Dispatch(nextState, outcome.Events);
        nextState = dispatched.State;
        var events = dispatched.Events;
        if (outcome.Suspend is not null)
        {
            nextState = AttachFrame(nextState, restPending, outcome.Suspend);
        }
        if (J.Str(nextState, "phase") != "ended")
        {
            var outcomeValue = _ruleset.CheckOutcome(nextState);
            if (outcomeValue is not null)
            {
                nextState = (JsonObject)nextState.DeepClone();
                nextState["phase"] = "ended";
                nextState["outcome"] = outcomeValue;
                var endedEvent = _ruleset.LifecycleEvent(new JsonObject { ["kind"] = "EncounterEnded", ["outcome"] = outcomeValue });
                var ended = Dispatch(nextState, new[] { endedEvent });
                nextState = ended.State;
                events.AddRange(ended.Events);
            }
        }
        if (J.Str(nextState, "phase") == "turn" && J.ArrAt(nextState, "pending").Count == 0)
        {
            var order = J.ArrAt(nextState, "order");
            var activeIndex = J.Int(nextState, "activeIndex");
            var activeId = activeIndex >= 0 && activeIndex < order.Count ? J.NodeStrOrNull(order[activeIndex]) : null;
            if (activeId is not null && !_ruleset.IsEligible(nextState, activeId))
            {
                var advanced = Loop.AdvanceTurn(_ruleset, nextState);
                if (advanced.Accepted)
                {
                    var dispatchedNext = Dispatch(advanced.State!, advanced.Events);
                    nextState = dispatchedNext.State;
                    events.AddRange(dispatchedNext.Events);
                    if (J.Str(nextState, "phase") != "ended")
                    {
                        var outcomeValue = _ruleset.CheckOutcome(nextState);
                        if (outcomeValue is not null)
                        {
                            nextState = (JsonObject)nextState.DeepClone();
                            nextState["phase"] = "ended";
                            nextState["outcome"] = outcomeValue;
                            var ended = Dispatch(nextState, new[]
                            {
                                _ruleset.LifecycleEvent(new JsonObject { ["kind"] = "EncounterEnded", ["outcome"] = outcomeValue }),
                            });
                            nextState = ended.State;
                            events.AddRange(ended.Events);
                        }
                    }
                }
            }
        }
        nextState = _ruleset.AfterCommit(previousState, nextState, events);
        return (nextState, events);
    }

    private static JsonObject AttachFrame(JsonObject state, List<JsonObject> restPending, Suspension suspension)
    {
        var promptSeq = J.Int(state, "promptSeq") + 1;
        var id = $"prompt:{promptSeq}";
        var prompt = (JsonObject)suspension.Prompt.DeepClone();
        prompt["id"] = id;
        var frame = new JsonObject
        {
            ["id"] = id,
            ["kind"] = suspension.Kind,
            ["prompt"] = prompt,
            ["resume"] = suspension.Resume.DeepClone(),
        };
        var next = (JsonObject)state.DeepClone();
        next["promptSeq"] = promptSeq;
        var pending = new JsonArray(restPending.Select(item => (JsonNode?)item.DeepClone()).ToArray());
        pending.Add(frame);
        next["pending"] = pending;
        return next;
    }

    public AdvanceResult Start(JsonObject state)
    {
        var begun = Loop.BeginEncounter(_ruleset, state);
        var dispatched = Dispatch(begun.State, begun.Events);
        var nextState = dispatched.State;
        var events = dispatched.Events;
        if (J.Str(nextState, "phase") != "ended")
        {
            var outcomeValue = _ruleset.CheckOutcome(nextState);
            if (outcomeValue is not null)
            {
                nextState = (JsonObject)nextState.DeepClone();
                nextState["phase"] = "ended";
                nextState["outcome"] = outcomeValue;
                var ended = Dispatch(nextState, new[]
                {
                    _ruleset.LifecycleEvent(new JsonObject { ["kind"] = "EncounterEnded", ["outcome"] = outcomeValue }),
                });
                nextState = ended.State;
                events.AddRange(ended.Events);
            }
        }
        nextState = _ruleset.AfterCommit(state, nextState, events);
        return new AdvanceResult { State = nextState, Events = events };
    }

    public BattleResult ApplyCommand(JsonObject state, JsonObject command)
    {
        if (J.Str(state, "phase") == "ended") return Rejected(state, "ENCOUNTER_ENDED");
        if (J.ArrAt(state, "pending").Count > 0) return Rejected(state, "PENDING_PROMPT");
        var outcome = _ruleset.HandleCommand(state, command);
        if (!outcome.Accepted) return Rejected(state, outcome.Reason);
        var restPending = J.ArrAt(state, "pending").OfType<JsonObject>().Select(item => (JsonObject)item.DeepClone()).ToList();
        var committed = Commit(state, restPending, outcome);
        return Accepted(committed.State, committed.Events);
    }

    public BattleResult Respond(JsonObject state, string promptId, string optionId)
    {
        var frame = Loop.TopFrame(state);
        if (frame is null) return Rejected(state, "PROMPT_NONE");
        if (J.Str(frame, "id") != promptId) return Rejected(state, "INVALID_PROMPT");
        var pending = J.ArrAt(state, "pending").OfType<JsonObject>().Select(item => (JsonObject)item.DeepClone()).ToList();
        pending.RemoveAt(pending.Count - 1);
        var baseState = (JsonObject)state.DeepClone();
        baseState["pending"] = new JsonArray(pending.Select(item => (JsonNode?)item).ToArray());
        var outcome = _ruleset.Respond(baseState, frame, promptId, optionId);
        if (!outcome.Accepted) return Rejected(state, outcome.Reason);
        var committed = Commit(state, pending, outcome);
        return Accepted(committed.State, committed.Events);
    }

    public JsonObject Legal(JsonObject state) => _ruleset.Legal(state);
    public JsonArray Sheets(JsonObject state) => _ruleset.Sheets(state);
    public JsonObject? Prompt(JsonObject state) => Loop.TopPrompt(state);
}
