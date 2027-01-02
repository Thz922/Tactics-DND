using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

public static class Opportunity
{
    private static long InitiativeIndex(JsonObject state, string unitId)
    {
        var order = J.ArrAt(state, "order");
        for (var i = 0; i < order.Count; i++)
        {
            if (J.NodeStrOrNull(order[i]) == unitId) return i;
        }
        return long.MaxValue;
    }

    public static List<JsonObject> CollectOpportunityReactors(JsonObject state, JsonObject mover, JsonArray path, MapRegistry maps)
    {
        var tileFt = GridRules.MapTileFt(state, maps);
        var mapState = J.GetObj(state, "map")!;
        var map = maps.Get(J.Str(mapState, "id"));
        var reactor = new List<JsonObject>();
        foreach (var unit in J.ArrAt(state, "units").OfType<JsonObject>())
        {
            if (!Derive.IsCreature(unit) || J.Str(unit, "status") != "active" || J.Str(unit, "id") == J.Str(mover, "id")) continue;
            var control = J.GetObj(unit, "control");
            if (control is null || J.StrOrNull(control, "seatId") is null) continue;
            if (J.Str(unit, "faction") == J.Str(mover, "faction")) continue;
            var economy = J.GetObj(unit, "economy");
            if (economy is null || !J.Bool(economy, "reaction")) continue;
            var action = Derive.WeaponAction(unit);
            var attack = action is null ? null : J.GetObj(action, "attack");
            if (attack is null) continue;
            var method = J.StrOrNull(attack, "method") ?? J.Str(attack, "kind");
            if (method != "melee") continue;
            var rangeFt = attack.ContainsKey("rangeFt") && attack["rangeFt"] is not null ? J.Num(attack, "rangeFt") : tileFt;
            var unitPos = J.GetObj(unit, "position");
            var moverPos = J.GetObj(mover, "position");
            if (!GridRules.WithinRangeFt(unitPos, moverPos, rangeFt, tileFt, map)) continue;
            var leaves = path.Any(step => !GridRules.WithinRangeFt(unitPos, step, rangeFt, tileFt, map));
            if (!leaves) continue;
            reactor.Add(unit);
        }
        return reactor.OrderBy(unit => InitiativeIndex(state, J.Str(unit, "id"))).ToList();
    }

    private static JsonObject? PromptFor(JsonObject state, JsonObject data)
    {
        var queue = J.ArrAt(data, "queue");
        var index = J.Int(data, "index");
        if (index < 0 || index >= queue.Count) return null;
        var reactorId = J.NodeStrOrNull(queue[index]);
        if (reactorId is null) return null;
        var reactor = GridRules.FindUnit(state, reactorId);
        if (reactor is null || !Derive.IsCreature(reactor)) return null;
        var control = J.GetObj(reactor, "control");
        var seatId = control is null ? null : J.StrOrNull(control, "seatId");
        if (seatId is null) return null;
        return new JsonObject
        {
            ["kind"] = "OpportunityAttack",
            ["seat"] = seatId,
            ["reactorId"] = reactorId,
            ["targetId"] = J.Str(data, "moverId"),
            ["options"] = new JsonArray("accept", "decline"),
        };
    }

    public static Suspension? OpportunitySuspension(JsonObject state, JsonObject mover, JsonObject destination, JsonArray path, double costFt, List<JsonObject> reactors, JsonObject? from = null, double distanceFt = 0, JsonArray? portals = null)
    {
        var data = new JsonObject
        {
            ["moverId"] = J.Str(mover, "id"),
            ["destination"] = destination.DeepClone(),
            ["from"] = (from ?? J.GetObj(mover, "position")!).DeepClone(),
            ["path"] = path.DeepClone(),
            ["costFt"] = costFt,
            ["distanceFt"] = distanceFt,
            ["portals"] = (portals ?? new JsonArray()).DeepClone(),
            ["queue"] = new JsonArray(reactors.Select(unit => (JsonNode?)JsonValue.Create(J.Str(unit, "id"))).ToArray()),
            ["index"] = 0,
        };
        var prompt = PromptFor(state, data);
        if (prompt is null) return null;
        return new Suspension { Kind = "OpportunityAttacks", Prompt = prompt, Resume = data };
    }

    private static (JsonObject State, List<JsonObject> Events) CompleteMove(JsonObject state, JsonObject data, RngState rng)
    {
        var mover = GridRules.FindUnit(state, J.Str(data, "moverId"));
        var next = (JsonObject)state.DeepClone();
        next["rng"] = rng.ToJson();
        if (mover is null || J.Str(mover, "status") != "active" || !Derive.IsCreature(mover))
        {
            return (next, new List<JsonObject>());
        }
        var moved = (JsonObject)mover.DeepClone();
        moved["position"] = J.GetObj(data, "destination")?.DeepClone() ?? new JsonObject();
        var economy = J.CloneObj(moved["economy"]);
        economy["movementFt"] = Math.Max(0, J.Num(economy, "movementFt") - J.Num(data, "costFt"));
        moved["economy"] = economy;
        var finalState = RuleUtil.ReplaceUnits(next, new[] { moved });
        return (finalState, new List<JsonObject>
        {
            new()
            {
                ["kind"] = "Moved",
                ["unitId"] = J.Str(mover, "id"),
                ["from"] = J.GetObj(data, "from")?.DeepClone() ?? new JsonObject(),
                ["path"] = J.CloneArr(data["path"]),
                ["costFt"] = J.Num(data, "costFt"),
                ["distanceFt"] = J.Num(data, "distanceFt"),
                ["portals"] = J.CloneArr(data["portals"]),
            },
        });
    }

    public static RulesOutcome RespondToOpportunity(JsonObject state, JsonObject frame, string optionId, MapRegistry maps)
    {
        if (optionId != "accept" && optionId != "decline") return RulesOutcome.Reject("INVALID_OPTION");
        var data = J.GetObj(frame, "resume")!;
        var queue = J.ArrAt(data, "queue");
        var index = J.Int(data, "index");
        if (index < 0 || index >= queue.Count) return RulesOutcome.Reject("INVALID_PROMPT");
        var reactorId = J.NodeStrOrNull(queue[index]);
        var reactor = reactorId is null ? null : GridRules.FindUnit(state, reactorId);
        var mover = GridRules.FindUnit(state, J.Str(data, "moverId"));
        if (reactor is null || !Derive.IsCreature(reactor) || mover is null) return RulesOutcome.Reject("INVALID_PROMPT");
        var nextState = state;
        var nextRng = RngState.FromJson(state["rng"]);
        var events = new List<JsonObject>();

        if (optionId == "accept")
        {
            var spent = (JsonObject)reactor.DeepClone();
            var econ = J.CloneObj(spent["economy"]);
            econ["reaction"] = false;
            spent["economy"] = econ;
            var action = Derive.WeaponAction(spent);
            var map = GridRules.LocateGrid(state, maps);
            var attack = action is null ? null : J.GetObj(action, "attack");
            if (action is null || attack is null || map is null) return RulesOutcome.Reject("INVALID_PROMPT");
            var method = J.StrOrNull(attack, "method") ?? J.Str(attack, "kind");
            var rangeFt = J.Num(attack, "rangeFt");
            var requested = J.GetObj(mover, "position")!.DeepClone();
            var spentPos = J.GetObj(spent, "position")!;
            if (!AimMethods.IsIdealAimPoint(map, spentPos, requested, method, rangeFt, false, state)) return RulesOutcome.Reject("INVALID_PROMPT");
            var request = new JsonObject
            {
                ["method"] = method,
                ["from"] = spentPos.DeepClone(),
                ["requested"] = requested.DeepClone(),
                ["rangeFt"] = rangeFt,
                ["includeOrigin"] = false,
                ["ignoreWallsBelowFt"] = 0,
                ["parameters"] = attack["parameters"]?.DeepClone(),
            };
            var aim = AimMethods.ResolveAim(state, map, request);
            var blockedBy = J.GetObj(aim, "blockedBy");
            var blockedUnitId = blockedBy is not null && J.Str(blockedBy, "kind") == "unit" ? J.StrOrNull(blockedBy, "unitId") : null;
            var targetId = SpellsAim.ActiveCreatureIdsAtImpactForAttack(state, map, aim["impact"], J.Str(spent, "id"), blockedUnitId).FirstOrDefault();
            var target = targetId is null ? null : GridRules.FindUnit(state, targetId);
            events.Add(new JsonObject
            {
                ["kind"] = "AttackAimed",
                ["attackerId"] = J.Str(spent, "id"),
                ["actionId"] = J.Str(action, "id"),
                ["aim"] = aim.DeepClone(),
                ["targetId"] = target is null ? null : J.Str(target, "id"),
            });
            if (target is not null && Derive.IsCreature(target) && J.Str(target, "status") == "active")
            {
                var resolution = Combat.ResolveAttack(spent, target, nextRng, action);
                nextRng = resolution.Rng;
                events.AddRange(resolution.Events);
                nextState = RuleUtil.ReplaceUnits(nextState, new[] { spent, resolution.Target });
                var movedNow = GridRules.FindUnit(nextState, J.Str(mover, "id"));
                if (movedNow is not null && J.Str(movedNow, "status") != "active")
                {
                    var snap = (JsonObject)nextState.DeepClone();
                    snap["rng"] = nextRng.ToJson();
                    return RulesOutcome.Accept(snap, events);
                }
            }
            else
            {
                nextState = RuleUtil.ReplaceUnits(nextState, new[] { spent });
            }
        }

        var nextIndex = index + 1;
        if (nextIndex < queue.Count)
        {
            var nextData = (JsonObject)data.DeepClone();
            nextData["index"] = nextIndex;
            var prompt = PromptFor(nextState, nextData);
            if (prompt is not null)
            {
                var suspendedState = (JsonObject)nextState.DeepClone();
                suspendedState["rng"] = nextRng.ToJson();
                return RulesOutcome.Accept(suspendedState, events, new Suspension { Kind = "OpportunityAttacks", Prompt = prompt, Resume = nextData });
            }
        }
        var finished = CompleteMove(nextState, data, nextRng);
        events.AddRange(finished.Events);
        return RulesOutcome.Accept(finished.State, events);
    }
}
