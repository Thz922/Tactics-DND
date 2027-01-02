using System.Text.Json.Nodes;
using TacticsDND.Ai;
using TacticsDND.Content;
using TacticsDND.Core;
using TacticsDND.Engine;
using TacticsDND.Rulesets.Dnd2024;

namespace TacticsDND.Conformance;

/// <summary>Deterministic AI checks: real encounter runs plus synthetic fields/planner cases.</summary>
public static class AiConformance
{
    private static void Check(string label, string expected, string actual)
    {
        if (expected != actual) throw new InvalidOperationException($"{label}: expected {expected}, got {actual}");
    }

    public static void Run(string packDir)
    {
        (JsonArray Log, JsonObject State, LocalEngine Engine) RunAutoBattle()
        {
            var local = LocalEngine.Create(packDir, 20261212, "AI", "solo", "dnd_5e.campaign.goblin_warren", autoBattle: true);
            var payload = new JsonObject
            {
                ["protocolVersion"] = Constants.ProtocolVersion,
                ["clientVersion"] = Constants.ClientVersion,
                ["contentHash"] = ContentHash.Compute("2024"),
                ["ruleset"] = "2024",
                ["playerName"] = "AI",
            };
            var joined = local.Hub.Join("peer-ai", _ => { }, payload);
            if (!joined.Ok) throw new InvalidOperationException("ai.join failed");
            return (local.Hub.GetCommandLog(), local.Hub.GetState(), local);
        }

        var first = RunAutoBattle();
        var second = RunAutoBattle();
        Check("ai.finished", "ended", J.Str(first.State, "phase"));
        Check("ai.outcome", "victory", J.StrOrNull(first.State, "outcome") ?? "null");
        var kinds = first.Log.Select(entry => J.Str(J.GetObj(entry, "command"), "kind")).ToList();
        if (!kinds.Contains("Move")) throw new InvalidOperationException("ai.moved: no Move command");
        if (!kinds.Contains("Attack")) throw new InvalidOperationException("ai.attacked: no Attack command");
        Check("ai.deterministicLog", JsJson.HashState(first.Log), JsJson.HashState(second.Log));
        Check("ai.deterministicState", first.Engine.Hub.GetStateHash(), second.Engine.Hub.GetStateHash());
        CheckScoring();
        CheckStrategies();
        CheckControl(packDir);
        CheckTowerAi(packDir);
        CheckDocumentedWeights();

        // Field-only approach: the occupied hostile cell is not a destination, so stop adjacent.
        var approachGraph = LineGraph(5, occupied: new[] { 3 });
        var occupied = new[] { 0, 0, 0, 1, 0 };
        var approachView = new AiObservation
        {
            ActorId = "a",
            Position = new AiCell(0, 0, 0),
            MovementFt = 25,
            Graph = approachGraph,
            Hostiles = new[] { new AiCell(3, 0, 0) },
            Features = new AiTestFeatures(),
            Reach = AiDistanceField.Run(approachGraph, new[] { 0 }, reverse: false, occupied, 25),
        };
        var approachBrain = BrainWith(new[]
        {
            new AiFieldDef { Id = "engage", Kind = AiFieldKind.RelationBand, Targets = AiTargetGroup.Hostiles, Weight = 10, MinFt = 5, MaxFt = 5 },
        });
        var approach = AiPlanner.Decide(approachView, approachBrain, new AiTestOracle(approachView, new Dictionary<AiCell, IReadOnlyList<AiAction>>()));
        Check("ai.approach.kind", "Move", approach.Kind.ToString());
        Check("ai.approach.cell", "2,0,0", approach.Destination.ToString());

        // Moving to an action cell emits only the Move; after arriving, the same policy emits the Action.
        var actionCell = new AiCell(2, 0, 0);
        var actions = new Dictionary<AiCell, IReadOnlyList<AiAction>>
        {
            [actionCell] = new[] { new AiAction { Key = "strike", Kind = "Attack" } },
        };
        var forecasts = new Dictionary<string, AiActionForecast>
        {
            ["strike"] = new AiActionForecast
            {
                PositionAfter = actionCell,
                RemainingMovementFt = 0,
                Features = new Dictionary<string, int> { ["damage_hostile"] = 1000 },
            },
        };
        var actionBrain = BrainWith(Array.Empty<AiFieldDef>(), new Dictionary<string, int> { ["damage_hostile"] = 1000 });
        var moveGraph = LineGraph(5);
        var moveView = new AiObservation
        {
            ActorId = "a",
            Position = new AiCell(0, 0, 0),
            MovementFt = 20,
            Graph = moveGraph,
            Features = new AiTestFeatures(),
            Reach = AiDistanceField.Run(moveGraph, new[] { 0 }, reverse: false, null, 20),
        };
        var moveToAct = AiPlanner.Decide(moveView, actionBrain, new AiTestOracle(moveView, actions, forecasts));
        Check("ai.moveToAction.kind", "Move", moveToAct.Kind.ToString());
        Check("ai.moveToAction.cell", "2,0,0", moveToAct.Destination.ToString());
        var arrivedView = new AiObservation
        {
            ActorId = "a",
            Position = actionCell,
            MovementFt = 10,
            Graph = moveGraph,
            Features = new AiTestFeatures(),
            Reach = AiDistanceField.Run(moveGraph, new[] { 2 }, reverse: false, null, 10),
        };
        var act = AiPlanner.Decide(arrivedView, actionBrain, new AiTestOracle(arrivedView, actions, forecasts));
        Check("ai.action.kind", "Action", act.Kind.ToString());
        Check("ai.action.key", "strike", act.Action?.Key ?? "null");

        // Anchor field: distance is measured over the whole graph and the anchor itself is best.
        var anchorView = new AiObservation
        {
            ActorId = "a",
            Position = new AiCell(0, 0, 0),
            MovementFt = 20,
            Graph = moveGraph,
            Anchors = new[] { new AiCell(3, 0, 0) },
            Features = new AiTestFeatures(),
            Reach = AiDistanceField.Run(moveGraph, new[] { 0 }, reverse: false, null, 20),
        };
        var anchorBrain = BrainWith(new[]
        {
            new AiFieldDef { Id = "goal", Kind = AiFieldKind.Anchor, Targets = AiTargetGroup.Anchors, Weight = 10 },
        });
        var anchored = AiPlanner.Decide(anchorView, anchorBrain, new AiTestOracle(anchorView, new Dictionary<AiCell, IReadOnlyList<AiAction>>()));
        Check("ai.anchor.kind", "Move", anchored.Kind.ToString());
        Check("ai.anchor.cell", "3,0,0", anchored.Destination.ToString());

        // Blocked cells cut reach even when the field strongly prefers the far side.
        var blockedGraph = LineGraph(3, occupied: new[] { 1 });
        var blockedView = new AiObservation
        {
            ActorId = "a",
            Position = new AiCell(0, 0, 0),
            MovementFt = 10,
            Graph = blockedGraph,
            Hostiles = new[] { new AiCell(2, 0, 0) },
            Features = new AiTestFeatures(),
            Reach = AiDistanceField.Run(blockedGraph, new[] { 0 }, reverse: false, new[] { 0, 1, 0 }, 10),
        };
        var blocked = AiPlanner.Decide(blockedView, approachBrain, new AiTestOracle(blockedView, new Dictionary<AiCell, IReadOnlyList<AiAction>>()));
        Check("ai.blocked.stays", "EndTurn", blocked.Kind.ToString());
        Check("ai.blocked.cell", "0,0,0", blocked.Destination.ToString());
    }

    private static void CheckStrategies()
    {
        // Priority + condition: no hostile within 30 ft picks hold; at exactly 30 ft engage wins.
        var graph = LineGraph(9);
        AiObservation Parked(int? hostileIndex, int hp = 1000)
        {
            var hostiles = hostileIndex is null ? Array.Empty<AiCell>() : new[] { new AiCell(hostileIndex.Value, 0, 0) };
            return new AiObservation
            {
                ActorId = "a",
                Position = new AiCell(0, 0, 0),
                MovementFt = 0,
                Graph = graph,
                Hostiles = hostiles,
                ActorHpPermille = hp,
                Features = new AiTestFeatures(),
                Reach = AiDistanceField.Run(graph, new[] { 0 }, reverse: false, null, 0),
            };
        }
        var holdBrain = new AiBrainDef
        {
            Templates = new Dictionary<string, AiScoreTemplate>
            {
                ["hold"] = new() { Id = "hold" },
                ["engage"] = new() { Id = "engage" },
            },
            Strategies = new[]
            {
                new AiStrategyDef { Id = "hold_far", Priority = 10, Template = "hold", When = new[] { AiCondition.NoHostileWithin(30) }, AllowMove = false, AllowAction = false },
                new AiStrategyDef { Id = "engage", Priority = 0, Template = "engage", When = new[] { AiCondition.Always() } },
            },
        };
        Check("ai.strategy.holdFar", "hold_far", AiStrategyResolver.Resolve(Parked(7), holdBrain)?.Id ?? "null");
        Check("ai.strategy.engageAt30", "engage", AiStrategyResolver.Resolve(Parked(6), holdBrain)?.Id ?? "null");
        Check("ai.strategy.holdNoEnemy", "hold_far", AiStrategyResolver.Resolve(Parked(null), holdBrain)?.Id ?? "null");

        // HP conditions and template reuse: both strategies point at the same template.
        var hpBrain = new AiBrainDef
        {
            Templates = new Dictionary<string, AiScoreTemplate> { ["t"] = new() { Id = "t" } },
            Strategies = new[]
            {
                new AiStrategyDef { Id = "low", Priority = 10, Template = "t", When = new[] { AiCondition.HpAtMost(300) }, AllowMove = false },
                new AiStrategyDef { Id = "high", Priority = 0, Template = "t", When = new[] { AiCondition.HpAtLeast(301) } },
            },
        };
        Check("ai.strategy.hpLow", "low", AiStrategyResolver.Resolve(Parked(null, 300), hpBrain)?.Id ?? "null");
        Check("ai.strategy.hpHigh", "high", AiStrategyResolver.Resolve(Parked(null, 301), hpBrain)?.Id ?? "null");

        // A strategy override changes one weight; terms absent from the template stay absent.
        var overrideBrain = new AiBrainDef
        {
            Templates = new Dictionary<string, AiScoreTemplate>
            {
                ["t"] = new AiScoreTemplate
                {
                    Id = "t",
                    Fields = new[]
                    {
                        new AiFieldDef { Id = "engage", Kind = AiFieldKind.RelationBand, Targets = AiTargetGroup.Hostiles, Weight = 1000, MinFt = 5, MaxFt = 5 },
                        new AiFieldDef { Id = "hazard", Kind = AiFieldKind.Scoring, Feature = "hazard", Weight = 1000 },
                    },
                },
            },
            Strategies = new[]
            {
                new AiStrategyDef { Id = "s", Template = "t", When = new[] { AiCondition.Always() }, FieldWeights = new Dictionary<string, int> { ["hazard"] = 3000 } },
            },
        };
        var overridden = AiStrategyResolver.Resolve(Parked(null), overrideBrain)!;
        Check("ai.strategy.overrideHazard", "3000", overridden.Fields.Single(term => term.Id == "hazard").Weight.ToString());
        Check("ai.strategy.keepEngage", "1000", overridden.Fields.Single(term => term.Id == "engage").Weight.ToString());
        if (overridden.Fields.Any(term => term.Id == "spacing")) throw new InvalidOperationException("ai.strategy.omitsUnlistedTerm: spacing was not in the template");

        // Operation switches choose whether movement and actions are candidates at all.
        var actionGraph = LineGraph(5);
        var actionCell = new AiCell(2, 0, 0);
        var anchorCell = new AiCell(2, 0, 0);
        AiActionForecast Positive(AiCell at) => new()
        {
            PositionAfter = at,
            RemainingMovementFt = 0,
            Features = new Dictionary<string, int> { ["damage_hostile"] = 1000 },
        };
        var switchActions = new Dictionary<AiCell, IReadOnlyList<AiAction>>
        {
            [new AiCell(0, 0, 0)] = new[] { new AiAction { Key = "hit", Kind = "Attack" } },
        };
        var switchForecasts = new Dictionary<string, AiActionForecast> { ["hit"] = Positive(new AiCell(0, 0, 0)) };
        AiObservation SwitchView() => new()
        {
            ActorId = "a",
            Position = new AiCell(0, 0, 0),
            MovementFt = 20,
            Graph = actionGraph,
            Anchors = new[] { anchorCell },
            Features = new AiTestFeatures(),
            Reach = AiDistanceField.Run(actionGraph, new[] { 0 }, reverse: false, null, 20),
        };
        var switchTerms = new[]
        {
            new AiFieldDef { Id = "goal", Kind = AiFieldKind.Anchor, Targets = AiTargetGroup.Anchors, Weight = 1000 },
        };
        var hitWeights = new Dictionary<string, int> { ["damage_hostile"] = 1000 };
        var atPlaceView = SwitchView();
        var actionOnly = AiPlanner.Decide(atPlaceView, BrainWith(switchTerms, hitWeights, allowMove: false, allowAction: true), new AiTestOracle(atPlaceView, switchActions, switchForecasts));
        Check("ai.strategy.actionOnly", "Action", actionOnly.Kind.ToString());
        Check("ai.strategy.actionOnlyKey", "hit", actionOnly.Action?.Key ?? "null");
        var moveOnly = AiPlanner.Decide(atPlaceView, BrainWith(switchTerms, hitWeights, allowMove: true, allowAction: false), new AiTestOracle(atPlaceView, switchActions, switchForecasts));
        Check("ai.strategy.moveOnly", "Move", moveOnly.Kind.ToString());
        Check("ai.strategy.moveOnlyCell", actionCell.ToString(), moveOnly.Destination.ToString());
        var stayOnly = AiPlanner.Decide(atPlaceView, BrainWith(switchTerms, hitWeights, allowMove: false, allowAction: false), new AiTestOracle(atPlaceView, switchActions, switchForecasts));
        Check("ai.strategy.stayOnly", "EndTurn", stayOnly.Kind.ToString());
        var noStrategy = AiPlanner.Decide(atPlaceView, new AiBrainDef(), new AiTestOracle(atPlaceView, switchActions, switchForecasts));
        Check("ai.strategy.noMatch", "EndTurn", noStrategy.Kind.ToString());

        // Action ratios: expected loss is a fraction of current HP and overkill is capped at 100%.
        Check("ai.feature.halfHp", "500", AiActionFeatures.Fraction(7000, 14).ToString());
        Check("ai.feature.overkill", "1000", AiActionFeatures.Fraction(14000, 14).ToString());
    }

    private static void CheckControl(string packDir)
    {
        (GameHub Hub, List<JsonObject> Sent, string EnemyId) EnemyFirst(bool host, bool playerControlsEnemies, bool autoBattle = false, bool inspect = false, string campaignId = "dnd_5e.campaign.goblin_warren")
        {
            var content = PackLoader.LoadPack(packDir);
            var ruleset = new Dnd2024Ruleset(content);
            var engine = new BattleEngine(ruleset, new EffectRuntimeContext { Effects = content.Effects });
            var started = CampaignEncounters.CreateStart(20261212, "2024", content, campaignId);
            var begun = Loop.BeginEncounter(ruleset, started.State).State;
            var enemy = J.ArrAt(begun, "units").OfType<JsonObject>()
                .First(unit => J.Str(J.GetObj(unit, "control") ?? new JsonObject(), "controller") == "ai");
            var enemyId = J.Str(enemy, "id");
            var startedState = ruleset.OnTurnStart(begun, enemyId, 1).State;
            var order = J.ArrAt(startedState, "order").Select(J.NodeStrOrNull).OfType<string>().Where(id => id != enemyId).ToList();
            order.Insert(0, enemyId);
            startedState["order"] = new JsonArray(order.Select(id => (JsonNode?)JsonValue.Create(id)).ToArray());
            startedState["activeIndex"] = 0;
            var encounter = new StartedEncounter { State = startedState, CampaignId = campaignId, Events = started.Events };
            var hub = new GameHub(new HubOptions
            {
                Seed = 20261212,
                Ruleset = "2024",
                RoomCode = "AI",
                Mode = host ? "host" : "solo",
                Campaign = new JsonObject { ["id"] = campaignId },
                Engine = engine,
                CreateEncounter = (_, _) => encounter,
                PlayerControlsEnemies = playerControlsEnemies,
                AutoBattle = autoBattle,
                AiInspectMode = inspect,
            });
            var sent = new List<JsonObject>();
            var payload = new JsonObject
            {
                ["protocolVersion"] = Constants.ProtocolVersion,
                ["clientVersion"] = Constants.ClientVersion,
                ["contentHash"] = ContentHash.Compute("2024"),
                ["ruleset"] = "2024",
                ["playerName"] = "AI",
            };
            var joined = hub.Join("peer", message => sent.Add((JsonObject)message.DeepClone()), payload);
            if (!joined.Ok) throw new InvalidOperationException("ai.control.join failed");
            return (hub, sent, enemyId);
        }

        void Send(GameHub hub, string commandId, JsonObject command) =>
            hub.Handle("peer", new JsonObject
            {
                ["kind"] = "Command",
                ["payload"] = new JsonObject { ["commandId"] = commandId, ["command"] = command },
            });

        // Solo default: the enemy acts on its own without a player-issued command.
        var solo = EnemyFirst(host: false, playerControlsEnemies: false);
        var soloLog = solo.Hub.GetCommandLog();
        if (!soloLog.Any(entry => J.Str(entry, "seatId") == "ai")) throw new InvalidOperationException("ai.control.defaultEnemyDidNotAct");
        var active = TurnRules.ActiveUnit(solo.Hub.GetState());
        if (active is null || J.Str(J.GetObj(active, "control") ?? new JsonObject(), "controller") == "ai")
            throw new InvalidOperationException("ai.control.defaultDidNotReturnToPlayer");
        // A player command aimed at an AI enemy is rejected by ownership before any rule applies.
        Send(solo.Hub, "deny-enemy", new JsonObject { ["kind"] = "EndTurn", ["unitId"] = solo.EnemyId });
        var denied = J.GetObj(solo.Sent.Last(message => J.Str(message, "kind") == "Result"), "payload");
        if (J.Bool(denied, "accepted")) throw new InvalidOperationException("ai.control.playerControlledEnemyByDefault");
        Check("ai.control.defaultDenyReason", "NOT_YOUR_UNIT", J.Str(denied, "reason"));

        // Solo with the temporary setting: the turn waits and the player can issue the enemy's EndTurn.
        var manual = EnemyFirst(host: false, playerControlsEnemies: true);
        if (manual.Hub.GetCommandLog().Count != 0) throw new InvalidOperationException("ai.control.manualEnemyActedByAi");
        Send(manual.Hub, "manual-enemy", new JsonObject { ["kind"] = "EndTurn", ["unitId"] = manual.EnemyId });
        var manualResult = J.GetObj(manual.Sent.Last(message => J.Str(message, "kind") == "Result"), "payload");
        if (!J.Bool(manualResult, "accepted")) throw new InvalidOperationException("ai.control.playerCouldNotControlEnemy");
        var manualLog = manual.Hub.GetCommandLog();
        if (manualLog.Count == 0 || J.StrOrNull(manualLog[^1], "seatId") is null) throw new InvalidOperationException("ai.control.manualEnemyNotLoggedAsPlayer");

        // Solo inspect mode: AI candidate waits manually, exposes q_field trace, and EndTurn runs AI turn.
        var inspect = EnemyFirst(host: false, playerControlsEnemies: false, inspect: true);
        if (inspect.Hub.GetCommandLog().Count != 0) throw new InvalidOperationException("ai.inspect.autoActed");
        var inspectDebug = inspect.Hub.BuildAiDebugSnapshot();
        if (inspectDebug is null || inspectDebug.ActorId != inspect.EnemyId || inspectDebug.Cells.Count == 0 ||
            string.IsNullOrEmpty(inspectDebug.DecisionKind))
            throw new InvalidOperationException("ai.inspect.debugSnapshotMissing");
        Send(inspect.Hub, "inspect-start", new JsonObject { ["kind"] = "EndTurn", ["unitId"] = inspect.EnemyId });
        var inspectLog = inspect.Hub.GetCommandLog();
        if (!inspectLog.Any(entry => J.Str(entry, "seatId") == "ai"))
            throw new InvalidOperationException("ai.inspect.endTurnDidNotRunAi");
        var inspectAccepted = inspect.Sent
            .Where(message => J.Str(message, "kind") == "Result")
            .Select(message => J.GetObj(message, "payload"))
            .Any(payload => payload is not null && J.Bool(payload, "accepted") && (J.StrOrNull(payload, "commandId") ?? "").StartsWith("ai:", StringComparison.Ordinal));
        if (!inspectAccepted) throw new InvalidOperationException("ai.inspect.noAcceptedAiResult");
        var inspectActive = TurnRules.ActiveUnit(inspect.Hub.GetState());
        if (inspectActive is not null && J.Str(inspectActive, "id") == inspect.EnemyId)
            throw new InvalidOperationException("ai.inspect.aiTurnDidNotEnd");

        // Tower inspect mode: multi-layer ranged AI must emit an accepted result promptly (no silent wait).
        var towerInspect = EnemyFirst(host: false, playerControlsEnemies: false, inspect: true, campaignId: "dnd_5e.campaign.tower_ambush");
        Send(towerInspect.Hub, "tower-inspect", new JsonObject { ["kind"] = "EndTurn", ["unitId"] = towerInspect.EnemyId });
        var towerLog = towerInspect.Hub.GetCommandLog();
        if (!towerLog.Any(entry => J.Str(entry, "seatId") == "ai"))
            throw new InvalidOperationException("ai.inspect.towerDidNotRunAi");
        var towerAccepted = towerInspect.Sent
            .Where(message => J.Str(message, "kind") == "Result")
            .Select(message => J.GetObj(message, "payload"))
            .Any(payload => payload is not null && J.Bool(payload, "accepted") && (J.StrOrNull(payload, "commandId") ?? "").StartsWith("ai:", StringComparison.Ordinal));
        if (!towerAccepted) throw new InvalidOperationException("ai.inspect.towerNoAcceptedAiResult");
        var towerActive = TurnRules.ActiveUnit(towerInspect.Hub.GetState());
        if (towerActive is not null && J.Str(towerActive, "id") == towerInspect.EnemyId)
            throw new InvalidOperationException("ai.inspect.towerAiTurnDidNotEnd");

        // Host mode: an AI enemy without a seat still acts through the host path.
        var hosted = EnemyFirst(host: true, playerControlsEnemies: false);
        if (!hosted.Hub.GetCommandLog().Any(entry => J.Str(entry, "seatId") == "ai")) throw new InvalidOperationException("ai.control.hostEnemyDidNotAct");
    }

    private static void CheckTowerAi(string packDir)
    {
        var content = PackLoader.LoadPack(packDir);
        var local = LocalEngine.Create(content, null, 20261212, "TA", "solo", "dnd_5e.campaign.tower_ambush", autoBattle: false);
        var state = local.Hub.GetState();
        var active = TurnRules.ActiveUnit(state);
        if (active is null) throw new InvalidOperationException("ai.tower.activeMissing");
        var actorId = J.Str(active, "id");
        var map = GridRules.LocateGrid(state, local.Content.Maps);
        if (map is null) throw new InvalidOperationException("ai.tower.mapMissing");

        // Visible-unit-only query must match the full faction visibility result.
        foreach (var faction in new[] { "party", "enemy" })
        {
            var full = VisibilitySight.ComputeFactionVisibility(state, map, faction, local.Ruleset.Content.Conditions, local.Ruleset.Content.AreaEffects).VisibleUnitIds;
            var light = VisibilitySight.ComputeFactionVisibleUnitIds(state, map, faction, local.Ruleset.Content.Conditions, local.Ruleset.Content.AreaEffects);
            Check($"ai.tower.visible.{faction}", string.Join(",", full), string.Join(",", light));
        }

        var brain = DndAiBrain.Default(active);
        var oracle = new DndAiOracle(state, actorId, local.Ruleset, brain);
        var view = oracle.Observe();
        var hostileIds = J.ArrAt(state, "units").OfType<JsonObject>()
            .Where(unit => J.Str(unit, "status") == "active" && J.Str(unit, "faction") != J.Str(active, "faction"))
            .Select(unit => J.Str(unit, "id"))
            .ToHashSet(StringComparer.Ordinal);

        // Targeted AI attack options must match full LegalActions filtered to known hostile targets.
        var reachable = new List<AiCell>();
        for (var i = 0; i < view.Graph.Count; i++)
        {
            if (view.Reach[i] < AiDistanceField.Unreachable && view.Reach[i] <= view.MovementFt) reachable.Add(view.Graph.Cells[i]);
        }
        if (reachable.Count == 0) throw new InvalidOperationException("ai.tower.noReachableCells");
        var step = Math.Max(1, reachable.Count / 6);
        for (var i = 0; i < reachable.Count; i += step)
        {
            var cell = reachable[i];
            var moved = (JsonObject)active.DeepClone();
            moved["position"] = new JsonObject { ["x"] = cell.X, ["y"] = cell.Y, ["z"] = cell.Z };
            var hypothetical = RuleUtil.ReplaceUnits(state, new[] { moved });
            var legal = LegalBuilder.LegalActions(hypothetical, local.Content.Maps, local.Content.Spells, local.Ruleset.ContentContext);
            var expected = new List<string>();
            foreach (var option in J.ArrAt(legal, "attackOptions").OfType<JsonObject>())
            {
                if (!J.Bool(option, "available")) continue;
                var actionId = J.Str(option, "actionId");
                foreach (var aim in J.ArrAt(option, "aims").OfType<JsonObject>())
                {
                    var requested = J.GetObj(aim, "requested")!;
                    foreach (var targetId in J.ArrAt(aim, "targetIds").Select(J.NodeStrOrNull).OfType<string>().OrderBy(id => id, StringComparer.Ordinal))
                    {
                        if (!hostileIds.Contains(targetId)) continue;
                        expected.Add($"{actionId}|{J.Num(requested, "x")}|{J.Num(requested, "y")}|{J.Num(requested, "z")}|{targetId}");
                    }
                }
            }
            expected.Sort(StringComparer.Ordinal);
            var actual = oracle.ActionsAt(cell).Select(action => action.Key).OrderBy(key => key, StringComparer.Ordinal).ToList();
            Check($"ai.tower.actions.{cell}", string.Join(";", expected), string.Join(";", actual));
        }

        // Trace must match Decide and contain only reachable, landable participating cells.
        var decision = AiPlanner.Decide(view, brain, oracle);
        var traced = AiPlanner.DecideWithTrace(view, brain, oracle);
        Check("ai.tower.trace.strategy", decision.StrategyId, traced.StrategyId);
        Check("ai.tower.trace.kind", decision.Kind.ToString(), traced.Decision.Kind.ToString());
        Check("ai.tower.trace.destination", decision.Destination.ToString(), traced.Decision.Destination.ToString());
        Check("ai.tower.trace.score", decision.Score.ToString(), traced.Decision.Score.ToString());
        Check("ai.tower.trace.action", decision.Action?.Key ?? "", traced.Decision.Action?.Key ?? "");
        var expectedCells = new List<string>();
        for (var i = 0; i < view.Graph.Count; i++)
        {
            var cell = view.Graph.Cells[i];
            if (view.Reach[i] >= AiDistanceField.Unreachable || view.Reach[i] > view.MovementFt) continue;
            if (view.Graph.Occupied[i]) continue;
            if (view.Features.Tier(cell) != 0) continue;
            expectedCells.Add($"{cell.X},{cell.Y},{cell.Z}={new AiFieldScorer(view, AiStrategyResolver.Resolve(view, brain)!.Fields).Score(cell)}");
        }
        expectedCells.Sort(StringComparer.Ordinal);
        var actualCells = traced.Cells.Select(cell => $"{cell.X},{cell.Y},{cell.Z}={cell.Score}").OrderBy(text => text, StringComparer.Ordinal).ToList();
        Check("ai.tower.trace.cells", string.Join(";", expectedCells), string.Join(";", actualCells));
        var attackTraces = traced.Cells.Where(cell => cell.BestAttack is not null).ToList();
        if (attackTraces.Count == 0) throw new InvalidOperationException("ai.tower.trace.noAttackFactors");
        foreach (var cell in attackTraces)
        {
            var best = cell.BestAttack!;
            if (best.Factors.Count == 0) throw new InvalidOperationException($"ai.tower.trace.emptyFactors:{cell.X},{cell.Y},{cell.Z}");
            var sum = best.Factors.Sum(factor => factor.Contribution);
            if (sum != best.ActionGain) throw new InvalidOperationException($"ai.tower.trace.factorSum:{cell.X},{cell.Y},{cell.Z}:{sum}!={best.ActionGain}");
            if (best.Factors.Any(factor => factor.Id is not ("damage_hostile" or "kill" or "damage_ally")))
                throw new InvalidOperationException($"ai.tower.trace.unknownFactor:{cell.X},{cell.Y},{cell.Z}");
        }
    }

    private static void CheckDocumentedWeights()
    {
        DirectoryInfo? dir = new(Directory.GetCurrentDirectory());
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "docs", "backend_logic", "AI.md"))) dir = dir.Parent;
        if (dir is null) throw new InvalidOperationException("ai.weights.docs: docs/backend_logic/AI.md not found");
        var text = File.ReadAllText(Path.Combine(dir.FullName, "docs", "backend_logic", "AI.md"));
        const string beginMarker = "<!-- ai-weights:begin";
        const string endMarker = "ai-weights:end -->";
        var begin = text.IndexOf(beginMarker, StringComparison.Ordinal);
        var end = text.IndexOf(endMarker, StringComparison.Ordinal);
        if (begin < 0 || end <= begin) throw new InvalidOperationException("ai.weights.docs: weight block missing");
        var bodyStart = text.IndexOf('\n', begin);
        var expected = new Dictionary<string, decimal>(StringComparer.Ordinal)
        {
            ["engage"] = DndAiWeights.Engage / 1000m,
            ["spacing"] = DndAiWeights.Spacing / 1000m,
            ["elevation"] = DndAiWeights.Elevation / 1000m,
            ["hazard"] = DndAiWeights.Hazard / 1000m,
            ["fullScaleEngageFt"] = DndAiWeights.FullScaleEngageFt,
            ["fullScaleSpacingFt"] = DndAiWeights.FullScaleSpacingFt,
            ["elevationFullScaleFt"] = DndAiWeights.ElevationFullScaleFt,
            ["fullScaleAnchorFt"] = DndAiWeights.FullScaleAnchorFt,
            ["damageHostile"] = DndAiWeights.DamageHostile / 1000m,
            ["kill"] = DndAiWeights.Kill / 1000m,
            ["damageAlly"] = DndAiWeights.DamageAlly / 1000m,
        };
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var line in text[(bodyStart + 1)..end].Split('\n'))
        {
            var trimmed = line.Trim();
            var equals = trimmed.IndexOf('=');
            if (equals <= 0) continue;
            var key = trimmed[..equals].Trim();
            var valueText = trimmed[(equals + 1)..].Trim();
            if (!expected.TryGetValue(key, out var value)) continue;
            if (!decimal.TryParse(valueText, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var documented) || documented != value)
                throw new InvalidOperationException($"ai.weights.docs[{key}]: expected {value}, got {valueText}");
            seen.Add(key);
        }
        foreach (var key in expected.Keys)
        {
            if (!seen.Contains(key)) throw new InvalidOperationException($"ai.weights.docs: {key} missing from AI.md");
        }
    }

    private static void CheckScoring()
    {
        // Normalized scoring: 30 ft of band penalty is worth the full weight.
        var scaleGraph = LineGraph(5, occupied: new[] { 3 });
        var scaleView = new AiObservation
        {
            ActorId = "a",
            Position = new AiCell(0, 0, 0),
            MovementFt = 0,
            Graph = scaleGraph,
            Hostiles = new[] { new AiCell(3, 0, 0) },
            Features = new AiTestFeatures(),
            Reach = AiDistanceField.Run(scaleGraph, new[] { 0 }, reverse: false, null, 0),
        };
        var scaleTerms = new[]
        {
            new AiFieldDef { Id = "engage", Kind = AiFieldKind.RelationBand, Targets = AiTargetGroup.Hostiles, Weight = 4000, MinFt = 5, MaxFt = 5, FullScaleFt = 30 },
        };
        var scale = new AiFieldScorer(scaleView, scaleTerms);
        Check("ai.scale.inBand", "0", scale.Score(new AiCell(2, 0, 0)).ToString());
        Check("ai.scale.tenFtPenalty", "-664", scale.Score(new AiCell(1, 0, 0)).ToString());
        Check("ai.scale.thirtyFtPenalty", "-1332", scale.Score(new AiCell(0, 0, 0)).ToString());
        Check("ai.scale.elevationHalf", "500", AiScore.Scale(10, 20).ToString());
        Check("ai.scale.elevationCap", "1000", AiScore.Scale(30, 20).ToString());
        Check("ai.scale.elevationFloor", "-1000", AiScore.Scale(-30, 20).ToString());

        // Spacing uses the most crowded ally, not the average.
        var spacingView = new AiObservation
        {
            ActorId = "a",
            Position = new AiCell(0, 0, 0),
            MovementFt = 0,
            Graph = scaleGraph,
            Allies = new[] { new AiCell(1, 0, 0), new AiCell(4, 0, 0) },
            Features = new AiTestFeatures(),
            Reach = AiDistanceField.Run(scaleGraph, new[] { 0 }, reverse: false, null, 0),
        };
        var spacingTerms = new[]
        {
            new AiFieldDef { Id = "spacing", Kind = AiFieldKind.RelationBand, Targets = AiTargetGroup.Allies, Weight = 1000, MinFt = 10, MaxFt = 100000, FullScaleFt = 10, Aggregate = AiFieldAggregate.Min },
        };
        Check("ai.scale.spacingWorstAlly", "-500", new AiFieldScorer(spacingView, spacingTerms).Score(new AiCell(0, 0, 0)).ToString());

        // The same hazard is a soft term by default and a landing tier only when the profile forbids it.
        var hazardGraph = LineGraph(3, occupied: new[] { 2 });
        var hazardFeatures = new AiTestFeatures { Features = (name, cell) => name == "hazard" && cell == new AiCell(1, 0, 0) ? -1000 : 0 };
        var hazardView = new AiObservation
        {
            ActorId = "a",
            Position = new AiCell(0, 0, 0),
            MovementFt = 5,
            Graph = hazardGraph,
            Hostiles = new[] { new AiCell(2, 0, 0) },
            Features = hazardFeatures,
            Reach = AiDistanceField.Run(hazardGraph, new[] { 0 }, reverse: false, new[] { 0, 0, 1 }, 5),
        };
        var softBrain = BrainWith(new[]
        {
            new AiFieldDef { Id = "engage", Kind = AiFieldKind.RelationBand, Targets = AiTargetGroup.Hostiles, Weight = 4000, MinFt = 5, MaxFt = 5, FullScaleFt = 30 },
            new AiFieldDef { Id = "hazard", Kind = AiFieldKind.Scoring, Feature = "hazard", Weight = 100 },
        });
        var soft = AiPlanner.Decide(hazardView, softBrain, new AiTestOracle(hazardView, new Dictionary<AiCell, IReadOnlyList<AiAction>>()));
        Check("ai.hazard.softStillMove", "Move", soft.Kind.ToString());
        Check("ai.hazard.softCell", "1,0,0", soft.Destination.ToString());
        var hardFeatures = new AiTestFeatures { Features = hazardFeatures.Feature, Tiers = cell => cell == new AiCell(1, 0, 0) ? 1 : 0 };
        var hardView = new AiObservation
        {
            ActorId = "a",
            Position = new AiCell(0, 0, 0),
            MovementFt = 5,
            Graph = hazardGraph,
            Hostiles = new[] { new AiCell(2, 0, 0) },
            Features = hardFeatures,
            Reach = hazardView.Reach,
        };
        var hard = AiPlanner.Decide(hardView, softBrain, new AiTestOracle(hardView, new Dictionary<AiCell, IReadOnlyList<AiAction>>()));
        Check("ai.hazard.hardStays", "EndTurn", hard.Kind.ToString());
        Check("ai.hazard.hardCell", "0,0,0", hard.Destination.ToString());

        // If the current cell is forbidden, any legal landing beats staying even with equal utility.
        var forbiddenCurrentView = new AiObservation
        {
            ActorId = "a",
            Position = new AiCell(1, 0, 0),
            MovementFt = 5,
            Graph = hazardGraph,
            Features = new AiTestFeatures { Tiers = cell => cell == new AiCell(1, 0, 0) ? 1 : 0 },
            Reach = AiDistanceField.Run(hazardGraph, new[] { 1 }, reverse: false, new[] { 0, 0, 1 }, 5),
        };
        var leave = AiPlanner.Decide(forbiddenCurrentView, BrainWith(Array.Empty<AiFieldDef>()), new AiTestOracle(forbiddenCurrentView, new Dictionary<AiCell, IReadOnlyList<AiAction>>()));
        Check("ai.tier.leaveForbidden", "Move", leave.Kind.ToString());
        Check("ai.tier.leaveCell", "0,0,0", leave.Destination.ToString());

        // Two actions on one cell are alternatives (max), and equal scores prefer the cheaper path and key.
        var tieGraph = LineGraph(3);
        var tieActions = new Dictionary<AiCell, IReadOnlyList<AiAction>>
        {
            [new AiCell(1, 0, 0)] = new[]
            {
                new AiAction { Key = "b", Kind = "Attack" },
                new AiAction { Key = "a", Kind = "Attack" },
            },
            [new AiCell(2, 0, 0)] = new[] { new AiAction { Key = "c", Kind = "Attack" } },
        };
        AiActionForecast EqualForecast(AiCell at) => new()
        {
            PositionAfter = at,
            RemainingMovementFt = 0,
            Features = new Dictionary<string, int> { ["damage_hostile"] = 500 },
        };
        var tieForecasts = new Dictionary<string, AiActionForecast>
        {
            ["a"] = EqualForecast(new AiCell(1, 0, 0)),
            ["b"] = EqualForecast(new AiCell(1, 0, 0)),
            ["c"] = EqualForecast(new AiCell(2, 0, 0)),
        };
        var tieBrain = BrainWith(Array.Empty<AiFieldDef>(), new Dictionary<string, int> { ["damage_hostile"] = 1000 });
        var tieView = new AiObservation
        {
            ActorId = "a",
            Position = new AiCell(0, 0, 0),
            MovementFt = 10,
            Graph = tieGraph,
            Features = new AiTestFeatures(),
            Reach = AiDistanceField.Run(tieGraph, new[] { 0 }, reverse: false, null, 10),
        };
        var cheapest = AiPlanner.Decide(tieView, tieBrain, new AiTestOracle(tieView, tieActions, tieForecasts));
        Check("ai.tie.cheaperPath", "1,0,0", cheapest.Destination.ToString());
        var atCellView = new AiObservation
        {
            ActorId = "a",
            Position = new AiCell(1, 0, 0),
            MovementFt = 0,
            Graph = tieGraph,
            Features = new AiTestFeatures(),
            Reach = AiDistanceField.Run(tieGraph, new[] { 1 }, reverse: false, null, 0),
        };
        var tiedActions = AiPlanner.Decide(atCellView, tieBrain, new AiTestOracle(atCellView, tieActions, tieForecasts));
        Check("ai.tie.maxNotSum", "500", tiedActions.Score.ToString());
        Check("ai.tie.actionKey", "a", tiedActions.Action?.Key ?? "null");
    }

    private sealed class AiTestFeatures : IPositionFeatures
    {
        public Func<AiCell, int>? Tiers { get; init; }
        public Func<string, AiCell, int>? Features { get; init; }
        public int Feature(string name, AiCell cell) => Features?.Invoke(name, cell) ?? 0;
        public int Tier(AiCell cell) => Tiers?.Invoke(cell) ?? 0;
    }

    private sealed class AiTestOracle : ITacticalOracle
    {
        private readonly AiObservation _view;
        private readonly Dictionary<AiCell, IReadOnlyList<AiAction>> _actions;
        private readonly Dictionary<string, AiActionForecast> _forecasts;

        public AiTestOracle(AiObservation view, Dictionary<AiCell, IReadOnlyList<AiAction>> actions, Dictionary<string, AiActionForecast>? forecasts = null)
        {
            _view = view;
            _actions = actions;
            _forecasts = forecasts ?? new Dictionary<string, AiActionForecast>();
        }

        public AiObservation Observe() => _view;
        public IReadOnlyList<AiAction> ActionsAt(AiCell at) => _actions.TryGetValue(at, out var list) ? list : Array.Empty<AiAction>();
        public AiActionForecast Forecast(AiAction action, AiCell at) =>
            _forecasts.TryGetValue(action.Key, out var forecast) ? forecast : new AiActionForecast { PositionAfter = at, RemainingMovementFt = _view.MovementFt };
    }

    private static AiBrainDef BrainWith(
        IReadOnlyList<AiFieldDef> terms,
        IReadOnlyDictionary<string, int>? actions = null,
        bool allowMove = true,
        bool allowAction = true,
        IReadOnlyList<AiCondition>? when = null)
    {
        var template = new AiScoreTemplate
        {
            Id = "t",
            Fields = terms,
            ActionWeights = actions ?? new Dictionary<string, int>(),
        };
        return new AiBrainDef
        {
            Templates = new Dictionary<string, AiScoreTemplate> { [template.Id] = template },
            Strategies = new[]
            {
                new AiStrategyDef
                {
                    Id = "s",
                    Priority = 0,
                    Template = template.Id,
                    When = when ?? new[] { AiCondition.Always() },
                    AllowMove = allowMove,
                    AllowAction = allowAction,
                },
            },
        };
    }

    private static AiMovementGraph LineGraph(int cells, int[]? occupied = null)
    {
        var blocked = occupied ?? Array.Empty<int>();
        var nodes = Enumerable.Range(0, cells).Select(x => new AiCell(x, 0, 0)).ToArray();
        var forward = Enumerable.Range(0, cells).Select(index =>
        {
            var edges = new List<AiEdge>();
            if (index + 1 < cells) edges.Add(new AiEdge(index + 1, 5));
            if (index - 1 >= 0) edges.Add(new AiEdge(index - 1, 5));
            return (IReadOnlyList<AiEdge>)edges;
        }).ToArray();
        var reverse = forward.Select(edges => (IReadOnlyList<AiEdge>)edges.ToArray()).ToArray();
        return new AiMovementGraph(nodes, nodes.Select((_, index) => blocked.Contains(index)).ToArray(), forward, reverse);
    }
}
