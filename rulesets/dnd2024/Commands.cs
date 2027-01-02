using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

public static class Commands
{
    private static JsonObject? ActorFor(JsonObject state, string unitId)
    {
        var actor = TurnRules.ActiveUnit(state);
        if (actor is null || J.Str(actor, "status") != "active" || J.Str(actor, "id") != unitId) return null;
        return actor;
    }

    private static bool HasNonNull(JsonObject cmd, string key) => cmd.ContainsKey(key) && cmd[key] is not null;

    public static RulesOutcome ApplyMove(JsonObject state, JsonObject cmd, PackContent content)
    {
        var actor = ActorFor(state, J.Str(cmd, "unitId"));
        if (actor is null) return RulesOutcome.Reject("NOT_ACTIVE");
        var maps = content.Maps;
        var map = GridRules.LocateGrid(state, maps);
        if (map is null) return RulesOutcome.Reject("MAP_UNAVAILABLE");
        var to = J.GetObj(cmd, "to") ?? new JsonObject();
        if (!GridRules.IsInside(state, to, maps)) return RulesOutcome.Reject("OUT_OF_BOUNDS");
        var actorPos = J.GetObj(actor, "position")!;
        if (J.Num(actorPos, "x") == J.Num(to, "x") && J.Num(actorPos, "y") == J.Num(to, "y") && GridRules.ZOf(actorPos) == GridRules.ZOf(to)) return RulesOutcome.Reject("INVALID_DESTINATION");
        if (GridRules.IsOccupied(state, to, J.Str(actor, "id"), maps)) return RulesOutcome.Reject("OCCUPIED");
        var economy = J.GetObj(actor, "economy") ?? new JsonObject();
        var movementFt = J.Num(economy, "movementFt");
        if (movementFt <= 0) return RulesOutcome.Reject("NO_MOVEMENT");
        var pathResult = GridRules.FindPath(state, actorPos, to, movementFt, J.Str(actor, "id"), maps);
        if (pathResult is null) return RulesOutcome.Reject("UNREACHABLE");
        var path = J.ArrAt(pathResult, "path");
        var portals = J.ArrAt(pathResult, "portals");
        var costFt = J.Num(pathResult, "costFt");
        var reactors = Opportunity.CollectOpportunityReactors(state, actor, path, maps);
        var from = (JsonObject)actorPos.DeepClone();
        var movedDistanceFt = GridRules.PathDistanceFt(actorPos, path, map, map.TileFt);
        var suspension = Opportunity.OpportunitySuspension(state, actor, to, path, costFt, reactors, from, movedDistanceFt, portals);
        if (suspension is not null) return RulesOutcome.Accept(state, new List<JsonObject>(), suspension);
        var moved = (JsonObject)actor.DeepClone();
        moved["position"] = to.DeepClone();
        var newEconomy = J.CloneObj(actor["economy"]);
        newEconomy["movementFt"] = movementFt - costFt;
        moved["economy"] = newEconomy;
        var nextState = RuleUtil.ReplaceUnits(state, new[] { moved });
        return RulesOutcome.Accept(nextState, new List<JsonObject>
        {
            new()
            {
                ["kind"] = "Moved",
                ["unitId"] = J.Str(actor, "id"),
                ["from"] = from,
                ["path"] = path.DeepClone(),
                ["costFt"] = costFt,
                ["distanceFt"] = movedDistanceFt,
                ["portals"] = portals.DeepClone(),
            },
        });
    }

    public static RulesOutcome ApplyAttack(JsonObject state, JsonObject cmd, PackContent content)
    {
        var actor = ActorFor(state, J.Str(cmd, "unitId"));
        if (actor is null) return RulesOutcome.Reject("NOT_ACTIVE");
        var economy = J.GetObj(actor, "economy");
        if (economy is null || !J.Bool(economy, "action")) return RulesOutcome.Reject("NO_ACTION");
        var action = Derive.WeaponAction(actor);
        if (cmd.ContainsKey("actionId") && cmd["actionId"] is not null)
        {
            var actionId = J.Str(cmd, "actionId");
            var selected = J.ArrAt(actor, "actions").OfType<JsonObject>().FirstOrDefault(candidate => J.Str(candidate, "id") == actionId);
            if (selected is null) return RulesOutcome.Reject("UNKNOWN_ACTION");
            action = selected;
        }
        var attack = action is null ? null : J.GetObj(action, "attack");
        if (action is null || attack is null) return RulesOutcome.Reject("INVALID_ACTION");
        var map = GridRules.LocateGrid(state, content.Maps);
        if (map is null) return RulesOutcome.Reject("MAP_UNAVAILABLE");
        var method = J.StrOrNull(attack, "method") ?? J.Str(attack, "kind");
        var rangeFt = J.Num(attack, "rangeFt");
        var actorPos = J.GetObj(actor, "position")!;
        var target = cmd.ContainsKey("target") && cmd["target"] is not null ? (JsonObject)cmd["target"]!.DeepClone() : new JsonObject();
        if (!AimMethods.IsIdealAimPoint(map, actorPos, target, method, rangeFt, false, state)) return RulesOutcome.Reject("OUT_OF_RANGE");
        var request = new JsonObject
        {
            ["method"] = method,
            ["from"] = actorPos.DeepClone(),
            ["requested"] = target.DeepClone(),
            ["rangeFt"] = rangeFt,
            ["includeOrigin"] = false,
            ["ignoreWallsBelowFt"] = 0,
            ["parameters"] = attack["parameters"]?.DeepClone(),
        };
        var aim = AimMethods.ResolveAim(state, map, request);
        var blockedBy = J.GetObj(aim, "blockedBy");
        var blockedUnitId = blockedBy is not null && J.Str(blockedBy, "kind") == "unit" ? J.StrOrNull(blockedBy, "unitId") : null;
        var targetIds = SpellsAim.ActiveCreatureIdsAtImpactForAttack(state, map, aim["impact"], J.Str(actor, "id"), blockedUnitId);
        var targetUnit = targetIds.Count > 0 ? GridRules.FindUnit(state, targetIds[0]) : null;
        var spent = (JsonObject)actor.DeepClone();
        var spentEconomy = J.CloneObj(spent["economy"]);
        spentEconomy["action"] = false;
        spent["economy"] = spentEconomy;
        var aimedEvent = new JsonObject
        {
            ["kind"] = "AttackAimed",
            ["attackerId"] = J.Str(actor, "id"),
            ["actionId"] = J.Str(action, "id"),
            ["aim"] = aim.DeepClone(),
            ["targetId"] = targetUnit is null ? null : J.Str(targetUnit, "id"),
        };
        if (targetUnit is null)
        {
            return RulesOutcome.Accept(RuleUtil.ReplaceUnits(state, new[] { spent }), new List<JsonObject> { aimedEvent });
        }
        var resolution = Combat.ResolveAttack(actor, targetUnit, RngState.FromJson(state["rng"]), action);
        var nextState = RuleUtil.ReplaceUnits(state, new[] { spent, resolution.Target });
        nextState["rng"] = resolution.Rng.ToJson();
        var events = new List<JsonObject> { aimedEvent };
        events.AddRange(resolution.Events);
        return RulesOutcome.Accept(nextState, events);
    }

    public static RulesOutcome ApplyCastSpell(JsonObject state, JsonObject cmd, PackContent content)
    {
        var actor = ActorFor(state, J.Str(cmd, "unitId"));
        if (actor is null) return RulesOutcome.Reject("NOT_ACTIVE");
        var spellId = J.Str(cmd, "spellId");
        var spell = content.Spells.Get(spellId);
        if (spell is null) return RulesOutcome.Reject("SPELL_UNKNOWN");
        var castingTime = J.Str(J.GetObj(spell, "castingTime"), "kind");
        if (castingTime != "action" && castingTime != "bonusAction") return RulesOutcome.Reject("SPELL_CASTING_TIME_UNSUPPORTED");
        var economy = J.GetObj(actor, "economy") ?? new JsonObject();
        if (castingTime == "action" && !J.Bool(economy, "action")) return RulesOutcome.Reject("NO_ACTION");
        if (castingTime == "bonusAction" && !J.Bool(economy, "bonusAction")) return RulesOutcome.Reject("NO_BONUS_ACTION");

        var sourceSelection = SpellsAccess.SelectSpellSource(actor, J.Str(spell, "id"), HasNonNull(cmd, "sourceId") ? J.Str(cmd, "sourceId") : null);
        if (!sourceSelection.Ok) return RulesOutcome.Reject(sourceSelection.Reason);
        var requestedSlotLevel = HasNonNull(cmd, "slotLevel") ? (int?)J.Int(cmd, "slotLevel") : null;
        var requestedSlotPool = HasNonNull(cmd, "slotPoolId") ? J.Str(cmd, "slotPoolId") : null;
        var slotSelection = SpellsAccess.SelectSpellSlot(actor, spell, requestedSlotLevel, requestedSlotPool);
        if (!slotSelection.Ok) return RulesOutcome.Reject(slotSelection.Reason);
        if (slotSelection.SlotLevel > 0 && J.Bool(economy, "spellSlotUsed")) return RulesOutcome.Reject("SPELL_SLOT_USED_THIS_TURN");
        var vsm = SpellsVsm.CheckSpellComponents(actor, spell);
        if (!vsm.Ok) return RulesOutcome.Reject(vsm.Reason ?? "VSM_FAILED");

        var targetingSpec = J.GetObj(spell, "targeting") ?? new JsonObject();
        var kind = J.Str(targetingSpec, "kind");
        var hasAims = HasNonNull(cmd, "aims");
        var hasAreaAim = HasNonNull(cmd, "areaAim");
        if (kind == "area" && hasAims) return RulesOutcome.Reject("INVALID_TARGETING_ARGS");
        if ((kind == "unit" || kind == "units") && hasAreaAim) return RulesOutcome.Reject("INVALID_TARGETING_ARGS");
        if (kind == "self" && (hasAims || hasAreaAim)) return RulesOutcome.Reject("INVALID_TARGETING_ARGS");

        var ability = J.Str(sourceSelection.Source!, "ability");
        var abilityMod = Derive.AbilityModValue(actor, ability);
        var casterLevel = Math.Max(1, Derive.TotalLevel(actor));
        var targetingRequest = new JsonObject
        {
            ["casterId"] = J.Str(actor, "id"),
            ["aims"] = hasAims ? cmd["aims"]!.DeepClone() : null,
            ["areaAim"] = hasAreaAim ? cmd["areaAim"]!.DeepClone() : null,
            ["slotLevel"] = slotSelection.SlotLevel,
            ["casterLevel"] = casterLevel,
            ["sourceId"] = J.Str(sourceSelection.Source!, "classId"),
            ["abilityMod"] = abilityMod,
        };
        var targetingResult = SpellsTargeting.ResolveSpellTargeting(state, spell, targetingRequest, content.Maps);
        if (!targetingResult.Ok) return RulesOutcome.Reject(targetingResult.Reason);
        var targeting = targetingResult.Targeting!;

        var nextEconomy = J.CloneObj(actor["economy"]);
        if (castingTime == "action") nextEconomy["action"] = false;
        else nextEconomy["bonusAction"] = false;
        if (slotSelection.SlotLevel > 0) nextEconomy["spellSlotUsed"] = true;
        var spent = (JsonObject)actor.DeepClone();
        spent["economy"] = nextEconomy;
        if (slotSelection.SlotLevel > 0 && slotSelection.SlotPoolId is not null && J.Str(spent, "tier") == "character" && J.GetObj(spent, "spellcasting") is not null)
        {
            var spellcasting = J.CloneObj(spent["spellcasting"]);
            var slots = J.CloneArr(spellcasting["slots"]);
            foreach (var pool in slots.OfType<JsonObject>())
            {
                if (J.Str(pool, "id") != slotSelection.SlotPoolId) continue;
                var levels = J.CloneArr(pool["levels"]);
                foreach (var entry in levels.OfType<JsonObject>())
                {
                    if (J.Int(entry, "level") == slotSelection.SlotLevel) entry["used"] = J.Int(entry, "used") + 1;
                }
                pool["levels"] = levels;
            }
            spellcasting["slots"] = slots;
            spent["spellcasting"] = spellcasting;
        }
        var committed = RuleUtil.ReplaceUnits(state, new[] { spent });

        var areaContext = targeting.Area;
        var castEvent = new JsonObject
        {
            ["kind"] = "SpellCast",
            ["casterId"] = J.Str(actor, "id"),
            ["spellId"] = J.Str(spell, "id"),
            ["spellName"] = J.Str(spell, "name"),
            ["baseLevel"] = J.Int(spell, "level"),
            ["slotLevel"] = slotSelection.SlotLevel,
            ["slotPoolId"] = slotSelection.SlotPoolId,
            ["sourceId"] = J.Str(sourceSelection.Source!, "classId"),
            ["targets"] = new JsonArray(targeting.Targets.Select(id => (JsonNode?)JsonValue.Create(id)).ToArray()),
            ["aims"] = new JsonArray(targeting.Aims.Select(aim => (JsonNode?)aim.DeepClone()).ToArray()),
            ["area"] = targeting.AreaSnapshot?.DeepClone(),
            ["areaOrigin"] = areaContext is null ? null : RuleUtil.PositionOf(J.GetObj(areaContext, "origin")),
            ["areaCells"] = areaContext is null
                ? new JsonArray()
                : new JsonArray(J.ArrAt(areaContext, "cells").OfType<JsonObject>().Select(cell => (JsonNode?)new JsonObject { ["x"] = J.Num(cell, "x"), ["y"] = J.Num(cell, "y"), ["z"] = J.Num(cell, "z", 1) }).ToArray()),
        };
        if ((kind == "unit" || kind == "units") && targeting.Targets.Count == 0)
        {
            return RulesOutcome.Accept(committed, new List<JsonObject> { castEvent });
        }
        var executionInput = new SpellExecutionInput
        {
            State = committed,
            Spell = spell,
            CasterId = J.Str(actor, "id"),
            SourceId = J.Str(sourceSelection.Source!, "classId"),
            Ability = ability,
            SlotLevel = slotSelection.SlotLevel,
            Upcast = J.Int(spell, "level") == 0 ? 0 : slotSelection.SlotLevel - J.Int(spell, "level"),
            CasterLevel = casterLevel,
            AbilityMod = abilityMod,
            Targeting = targeting,
            CastEvent = castEvent,
            Effects = content.Effects,
            Services = new ActionServices { Conditions = content.Conditions, AreaEffects = content.AreaEffects, Maps = content.Maps },
        };
        var executed = SpellsExecute.ExecuteSpellEffects(executionInput);
        var events = new List<JsonObject> { castEvent };
        events.AddRange(executed.Events);
        return RulesOutcome.Accept(executed.State, events);
    }
}
