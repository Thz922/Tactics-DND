using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

public sealed class Dnd2024Ruleset : IRuleset
{
    public string Id => "2024";
    public PackContent Content { get; }
    public DeriveContent ContentContext { get; }

    public Dnd2024Ruleset(PackContent content)
    {
        Content = content;
        ContentContext = new DeriveContent
        {
            Items = content.Items,
            Effects = content.Effects,
            Characters = content.Characters,
            Conditions = content.Conditions,
        };
    }

    public ProbeRegistry Probes => DndProbes.Registry;

    public (JsonObject State, List<string> Order, List<JsonObject> Events) RollInitiative(JsonObject state)
    {
        var rng = RngState.FromJson(state["rng"]);
        var rolls = new List<(string UnitId, int D20, int Modifier, int Total)>();
        foreach (var unit in J.ArrAt(state, "units").OfType<JsonObject>())
        {
            if (!Derive.IsCreature(unit)) continue;
            var roll = rng.RollD20();
            rng = roll.Next;
            var modifier = J.Int(Derive.InitiativeBonus(unit), "final");
            rolls.Add((J.Str(unit, "id"), roll.Value, modifier, roll.Value + modifier));
        }
        var sorted = rolls
            .OrderByDescending(r => r.Total)
            .ThenByDescending(r => r.Modifier)
            .ThenBy(r => r.UnitId, StringComparer.Ordinal)
            .ToList();
        var rollArray = new JsonArray();
        foreach (var roll in rolls)
        {
            rollArray.Add(new JsonObject
            {
                ["unitId"] = roll.UnitId,
                ["d20"] = roll.D20,
                ["modifier"] = roll.Modifier,
                ["total"] = roll.Total,
            });
        }
        var next = (JsonObject)state.DeepClone();
        next["rng"] = rng.ToJson();
        var events = new List<JsonObject>
        {
            new() { ["kind"] = "InitiativeRolled", ["rolls"] = rollArray },
        };
        return (next, sorted.Select(r => r.UnitId).ToList(), events);
    }

    public bool IsEligible(JsonObject state, string unitId)
    {
        var unit = GridRules.FindUnit(state, unitId);
        return unit is not null && Derive.IsCreature(unit) && J.Str(unit, "status") == "active";
    }

    public static JsonObject FullEconomy(JsonObject unit)
    {
        return new JsonObject
        {
            ["action"] = true,
            ["bonusAction"] = true,
            ["reaction"] = true,
            ["movementFt"] = J.Int(Derive.SpeedFor(unit, "walk"), "final"),
            ["spellSlotUsed"] = false,
        };
    }

    public AdvanceResult OnTurnStart(JsonObject state, string unitId, int round)
    {
        var next = (JsonObject)state.DeepClone();
        var units = J.CloneArr(state["units"]);
        foreach (var unit in units.OfType<JsonObject>())
        {
            if (J.Str(unit, "id") == unitId && Derive.IsCreature(unit))
            {
                unit["economy"] = FullEconomy(unit);
            }
        }
        next["units"] = units;
        return new AdvanceResult { State = next, Events = new List<JsonObject>() };
    }

    public AdvanceResult OnTurnEnd(JsonObject state, string unitId, int round)
    {
        return new AdvanceResult { State = state, Events = new List<JsonObject>() };
    }

    public string? CheckOutcome(JsonObject state)
    {
        var active = J.ArrAt(state, "units").OfType<JsonObject>()
            .Where(unit => Derive.IsCreature(unit) && J.Str(unit, "status") == "active").ToList();
        if (active.Count == 0) return "defeat";
        var factions = active.Select(unit => J.Str(unit, "faction")).Distinct().ToList();
        if (factions.Count > 1) return null;
        return active.Any(unit => J.Str(J.GetObj(unit, "control"), "controller") == "player") ? "victory" : "defeat";
    }

    public RulesOutcome HandleCommand(JsonObject state, JsonObject command)
    {
        switch (J.Str(command, "kind"))
        {
            case "Move": return Commands.ApplyMove(state, command, Content);
            case "Attack": return Commands.ApplyAttack(state, command, Content);
            case "CastSpell": return Commands.ApplyCastSpell(state, command, Content);
            case "UseItem": return ItemUseRules.Apply(state, command, Content);
            case "EndTurn":
                {
                    var actor = TurnRules.ActiveUnit(state);
                    if (actor is null || J.Str(actor, "status") != "active" || J.Str(actor, "id") != J.Str(command, "unitId"))
                        return RulesOutcome.Reject("NOT_ACTIVE");
                    var advanced = Loop.AdvanceTurn(this, state);
                    if (!advanced.Accepted) return RulesOutcome.Reject(advanced.Reason);
                    return RulesOutcome.Accept(advanced.State!, advanced.Events);
                }
            default:
                return RulesOutcome.Reject($"UNKNOWN_COMMAND:{J.Str(command, "kind")}");
        }
    }

    public RulesOutcome Respond(JsonObject state, JsonObject frame, string promptId, string optionId)
    {
        return Opportunity.RespondToOpportunity(state, frame, optionId, Content.Maps);
    }

    public JsonObject Legal(JsonObject state)
    {
        var legal = LegalBuilder.LegalActions(state, Content.Maps, Content.Spells, ContentContext);
        var actor = TurnRules.ActiveUnit(state);
        legal["itemOptions"] = actor is null || J.Str(actor, "status") != "active"
            ? new JsonArray()
            : ItemUseRules.BuildOptions(state, actor, Content);
        return legal;
    }

    public JsonObject AfterCommit(JsonObject previousState, JsonObject state, List<JsonObject> events)
    {
        var mapState = J.GetObj(state, "map");
        var map = mapState is null ? null : Content.Maps.Get(J.Str(mapState, "id"));
        if (map is null) return state;
        return VisibilityMemory.UpdateFogMemory(previousState, state, events, map, Content.Conditions, Content.AreaEffects);
    }

    public JsonArray Sheets(JsonObject state) => Derive.Sheets(state, ContentContext);

    public JsonObject FogView(JsonObject state)
    {
        var mapState = J.GetObj(state, "map");
        var map = mapState is null ? null : Content.Maps.Get(J.Str(mapState, "id"));
        if (map is null)
        {
            return new JsonObject
            {
                ["cells"] = new JsonArray(),
                ["units"] = new JsonArray(),
                ["objects"] = new JsonArray(),
                ["areas"] = new JsonArray(),
                ["knownInitiative"] = new JsonArray(),
                ["revealedInitiative"] = new JsonArray(),
            };
        }
        return VisibilityProject.BuildFogView(state, map, ContentContext);
    }

    public List<JsonObject> FogEvents(JsonObject previousState, JsonObject state, List<JsonObject> events) => VisibilityProject.ProjectFogEvents(previousState, state, events);

    public JsonObject LifecycleEvent(JsonObject ev) => ev;

    public JsonObject? ProbeSkippedEvent(ProbeSkipInfo info)
    {
        return new JsonObject
        {
            ["kind"] = "ProbeSkipped",
            ["probeId"] = info.ProbeId,
            ["definitionId"] = info.DefinitionId,
            ["reason"] = info.Reason,
        };
    }

    public AdvanceResult OnEvent(JsonObject state, JsonObject ev, int depth, EffectRuntimeContext? runtime)
    {
        var services = new ActionServices
        {
            Conditions = Content.Conditions,
            AreaEffects = Content.AreaEffects,
            Maps = Content.Maps,
        };
        var working = state;
        var events = new List<JsonObject>();
        if (runtime?.Effects is not null)
        {
            var attached = EffectsApply.ApplyAttachedEffects(working, ev, runtime.Effects, services);
            working = attached.State;
            events.AddRange(attached.Events);
        }
        var conditionRules = ConditionRules.ApplyConditionRules(working, ev, Content.Conditions, services);
        working = conditionRules.State;
        events.AddRange(conditionRules.Events);
        var areaRules = AreaRules.ApplyAreaRules(working, ev, Content.AreaEffects, services);
        working = areaRules.State;
        events.AddRange(areaRules.Events);
        var kind = J.Str(ev, "kind");
        if (kind == "Moved")
        {
            events.AddRange(AreasCrossings.SyncAreaCrossings(working, Content.AreaEffects, ev));
        }
        if (kind == "TurnEnded")
        {
            var conditionTick = ConditionsMutations.TickConditionDurations(working, Content.Conditions, "turn");
            working = conditionTick.State;
            events.AddRange(conditionTick.Events);
            var areaTick = AreasMutations.TickAreaDurations(working, Content.AreaEffects, "turn");
            working = areaTick.State;
            events.AddRange(areaTick.Events);
        }
        else if (kind == "RoundEnded")
        {
            var conditionTick = ConditionsMutations.TickConditionDurations(working, Content.Conditions, "round");
            working = conditionTick.State;
            events.AddRange(conditionTick.Events);
            var areaTick = AreasMutations.TickAreaDurations(working, Content.AreaEffects, "round");
            working = areaTick.State;
            events.AddRange(areaTick.Events);
        }
        return new AdvanceResult { State = working, Events = events };
    }
}
