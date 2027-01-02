using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

public sealed class SpellExecutionInput
{
    public JsonObject State { get; init; } = new();
    public JsonObject Spell { get; init; } = new();
    public string CasterId { get; init; } = "";
    public string? SourceId { get; init; }
    public string Ability { get; init; } = "int";
    public int SlotLevel { get; init; }
    public int Upcast { get; init; }
    public int CasterLevel { get; init; }
    public int AbilityMod { get; init; }
    public ResolvedSpellTargeting Targeting { get; init; } = new();
    public JsonObject CastEvent { get; init; } = new();
    public DefinitionRegistry? Effects { get; init; }
    public ActionServices? Services { get; init; }
    public bool IsItem { get; init; }
    public string? ItemName { get; init; }
    public int? SaveDcOverride { get; init; }
    public int? AttackBonusOverride { get; init; }
}

public static class SpellsExecute
{
    private sealed class RollOutcome
    {
        public bool Ok { get; init; }
        public List<int> Values { get; init; } = new();
        public int Value { get; init; }
        public string Reason { get; init; } = "";
    }

    private sealed class SpellRuntime
    {
        public JsonObject State { get; set; } = new();
        public List<JsonObject> Events { get; init; } = new();
        public SpellExecutionInput Input { get; init; } = new();
        public Dictionary<string, JsonNode?> BaseVariables { get; init; } = new();
        public Dictionary<string, RollOutcome> RollCache { get; } = new();
        public int ActionCount { get; set; }
        public bool LimitReached { get; set; }
    }

    private static bool TryString(JsonNode? node, out string text)
    {
        text = "";
        if (node is JsonValue jv)
        {
            if (jv.TryGetValue<string>(out var s)) { text = s; return true; }
            if (jv.TryGetValue<System.Text.Json.JsonElement>(out var el) && el.ValueKind == System.Text.Json.JsonValueKind.String) { text = el.GetString() ?? ""; return true; }
        }
        return false;
    }

    private static bool IsInteger(JsonNode? node, out int value)
    {
        value = 0;
        if (node is not JsonValue jv) return false;
        double d;
        if (jv.TryGetValue<System.Text.Json.JsonElement>(out var el))
        {
            if (el.ValueKind != System.Text.Json.JsonValueKind.Number) return false;
            d = el.GetDouble();
        }
        else if (jv.TryGetValue<double>(out d)) { }
        else if (jv.TryGetValue<int>(out var i)) { value = i; return true; }
        else if (jv.TryGetValue<long>(out var l)) { value = (int)l; return true; }
        else return false;
        if (double.IsNaN(d) || double.IsInfinity(d) || Math.Truncate(d) != d) return false;
        value = (int)d;
        return true;
    }

    private static EffectEvaluationContext ContextFor(SpellRuntime runtime, Dictionary<string, JsonNode?> variables, string? target)
    {
        return new EffectEvaluationContext
        {
            State = runtime.State,
            Event = runtime.Input.CastEvent,
            Self = runtime.Input.CasterId,
            Source = runtime.Input.CasterId,
            Target = target,
            Args = runtime.Input.Targeting.Args,
            Variables = variables,
            Probes = DndProbes.Registry,
            SpellDuration = J.GetObj(runtime.Input.Spell, "duration"),
        };
    }

    private static RollOutcome RollAmount(JsonNode? amount, EffectEvaluationContext ctx, SpellRuntime runtime, bool critical)
    {
        if (TryString(amount, out var diceText))
        {
            var rolled = Dice.EvaluateScaledAmount(diceText, null, 0, 0, RngState.FromJson(runtime.State["rng"]), critical);
            if (!rolled.Ok) return new RollOutcome { Ok = false, Reason = rolled.Reason };
            var next = (JsonObject)runtime.State.DeepClone();
            next["rng"] = rolled.Rng.ToJson();
            runtime.State = next;
            return new RollOutcome { Ok = true, Value = rolled.Total };
        }
        if (amount is JsonObject amountObj && amountObj.ContainsKey("base"))
        {
            var bonus = 0;
            if (amountObj.ContainsKey("bonus") && amountObj["bonus"] is not null)
            {
                var resolved = EffectEval.ResolveValueExpr(amountObj["bonus"], ctx);
                if (!resolved.Ok) return new RollOutcome { Ok = false, Reason = resolved.Reason };
                if (!IsInteger(resolved.Value, out bonus)) return new RollOutcome { Ok = false, Reason = "SPELL_AMOUNT_BONUS_NOT_INTEGER" };
            }
            var steps = 0;
            var scaling = J.GetObj(amountObj, "scaling");
            if (scaling is not null)
            {
                var spellLevel = J.Int(runtime.Input.Spell, "level");
                var resolvedSteps = Dice.ResolveScalingSteps(scaling, spellLevel, runtime.Input.SlotLevel, runtime.Input.CasterLevel, runtime.Input.Upcast);
                if (!resolvedSteps.Ok) return new RollOutcome { Ok = false, Reason = resolvedSteps.Reason };
                steps = resolvedSteps.Steps;
            }
            var perStep = scaling is not null && scaling.ContainsKey("perStep") && scaling["perStep"] is not null ? J.Str(scaling, "perStep") : null;
            var rolled = Dice.EvaluateScaledAmount(J.Str(amountObj, "base"), perStep, steps, bonus, RngState.FromJson(runtime.State["rng"]), critical);
            if (!rolled.Ok) return new RollOutcome { Ok = false, Reason = rolled.Reason };
            var next = (JsonObject)runtime.State.DeepClone();
            next["rng"] = rolled.Rng.ToJson();
            runtime.State = next;
            return new RollOutcome { Ok = true, Value = rolled.Total };
        }
        var value = EffectEval.ResolveValueExpr(amount, ctx);
        if (!value.Ok) return new RollOutcome { Ok = false, Reason = value.Reason };
        if (!IsInteger(value.Value, out var intValue)) return new RollOutcome { Ok = false, Reason = "SPELL_AMOUNT_NOT_INTEGER" };
        return new RollOutcome { Ok = true, Value = intValue };
    }

    private static (bool Ok, string UnitId, string Reason) ResolveUnitId(JsonNode? expr, EffectEvaluationContext ctx)
    {
        var resolved = EffectEval.ResolveValueExpr(expr, ctx);
        if (!resolved.Ok) return (false, "", resolved.Reason);
        if (!TryString(resolved.Value, out var unitId) || unitId.Length == 0) return (false, "", "SPELL_TARGET_NOT_UNIT_ID");
        return (true, unitId, "");
    }

    private static RollOutcome RollDamageParts(JsonNode? parts, EffectEvaluationContext ctx, SpellRuntime runtime, bool critical)
    {
        var values = new List<int>();
        foreach (var part in (parts as JsonArray ?? new JsonArray()).OfType<JsonObject>())
        {
            var rolled = RollAmount(part["amount"], ctx, runtime, critical);
            if (!rolled.Ok) return new RollOutcome { Ok = false, Reason = rolled.Reason };
            values.Add(Math.Max(0, rolled.Value));
        }
        return new RollOutcome { Ok = true, Values = values };
    }

    private static void AddSourceFields(JsonObject ev, SpellRuntime runtime)
    {
        if (runtime.Input.IsItem)
        {
            ev["itemId"] = J.Str(runtime.Input.Spell, "id");
            ev["itemName"] = runtime.Input.ItemName ?? J.Str(runtime.Input.Spell, "name");
        }
        else
        {
            ev["spellId"] = J.Str(runtime.Input.Spell, "id");
        }
    }

    private static (bool Ok, string Reason) ExecuteDamage(JsonObject action, EffectEvaluationContext ctx, SpellRuntime runtime, string pathKey)
    {
        var target = ResolveUnitId(action["target"], ctx);
        if (!target.Ok) return (false, target.Reason);
        var targetUnit = GridRules.FindUnit(runtime.State, target.UnitId);
        if (targetUnit is null || J.Str(targetUnit, "status") != "active") return (false, $"SPELL_TARGET_NOT_ACTIVE:{target.UnitId}");
        var caster = GridRules.FindUnit(runtime.State, runtime.Input.CasterId);
        if (caster is null || J.Str(caster, "status") != "active" || !Derive.IsCreature(caster)) return (false, "SPELL_CASTER_NOT_ACTIVE");
        var resolution = J.GetObj(action, "resolution");
        var critical = false;
        var half = false;
        if (resolution is not null && J.Str(resolution, "kind") == "attack")
        {
            if (!Derive.IsCreature(targetUnit)) return (false, "SPELL_TARGET_NOT_CREATURE");
            var roll = RngState.FromJson(runtime.State["rng"]).RollD20();
            var next = (JsonObject)runtime.State.DeepClone();
            next["rng"] = roll.Next.ToJson();
            runtime.State = next;
            var bonus = runtime.Input.AttackBonusOverride is { } attackOverride
                ? new JsonObject { ["final"] = attackOverride, ["breakdown"] = new JsonArray() }
                : Derive.SpellAttackBonus(caster, runtime.Input.Ability);
            var total = roll.Value + J.Int(bonus, "final");
            var ac = J.Int(Derive.ArmorClass(targetUnit), "final");
            critical = roll.Value == 20;
            var hit = critical || (roll.Value != 1 && total >= ac);
            var attackEvent = new JsonObject
            {
                ["kind"] = "SpellAttackRolled",
                ["casterId"] = J.Str(caster, "id"),
                ["targetId"] = J.Str(targetUnit, "id"),
                ["d20"] = roll.Value,
                ["total"] = total,
                ["ac"] = ac,
                ["hit"] = hit,
                ["critical"] = critical,
                ["bonusBreakdown"] = Derive.RollBonusEntries(bonus),
            };
            AddSourceFields(attackEvent, runtime);
            runtime.Events.Add(attackEvent);
            if (!hit) return (true, "");
        }
        else if (resolution is not null && J.Str(resolution, "kind") == "save")
        {
            if (!Derive.IsCreature(targetUnit)) return (false, "SPELL_TARGET_NOT_CREATURE");
            var roll = RngState.FromJson(runtime.State["rng"]).RollD20();
            var next = (JsonObject)runtime.State.DeepClone();
            next["rng"] = roll.Next.ToJson();
            runtime.State = next;
            var ability = J.Str(resolution, "ability");
            var bonus = Derive.SaveBonus(targetUnit, ability);
            var total = roll.Value + J.Int(bonus, "final");
            var dc = runtime.Input.SaveDcOverride ?? J.Int(Derive.SpellSaveDcFor(caster, runtime.Input.Ability), "final");
            var success = roll.Value != 1 && total >= dc;
            var saveEvent = new JsonObject
            {
                ["kind"] = "SavingThrowRolled",
                ["casterId"] = J.Str(caster, "id"),
                ["targetId"] = J.Str(targetUnit, "id"),
                ["ability"] = ability,
                ["d20"] = roll.Value,
                ["total"] = total,
                ["dc"] = dc,
                ["success"] = success,
                ["bonusBreakdown"] = Derive.RollBonusEntries(bonus),
            };
            AddSourceFields(saveEvent, runtime);
            runtime.Events.Add(saveEvent);
            if (success)
            {
                if (J.StrOrNull(resolution, "onSuccess") == "none") return (true, "");
                half = true;
            }
        }
        List<int> values;
        if (resolution is not null && J.Str(resolution, "kind") == "attack")
        {
            var rolled = RollDamageParts(action["parts"], ctx, runtime, critical);
            if (!rolled.Ok) return (false, rolled.Reason);
            values = rolled.Values;
        }
        else
        {
            if (runtime.RollCache.TryGetValue(pathKey, out var cached))
            {
                if (!cached.Ok) return (false, cached.Reason);
                values = cached.Values;
            }
            else
            {
                var rolled = RollDamageParts(action["parts"], ctx, runtime, false);
                runtime.RollCache[pathKey] = rolled;
                if (!rolled.Ok) return (false, rolled.Reason);
                values = rolled.Values;
            }
        }
        var parts = J.ArrAt(action, "parts");
        for (var index = 0; index < parts.Count; index++)
        {
            var current = GridRules.FindUnit(runtime.State, target.UnitId);
            if (current is null || J.Str(current, "status") != "active") break;
            var amount = index < values.Count ? values[index] : 0;
            if (half) amount = (int)Math.Floor(amount / 2.0);
            var part = parts[index] as JsonObject ?? new JsonObject();
            var hpBefore = J.Int(current, "hp");
            var applied = EffectsMutations.DealDamageToUnit(runtime.State, target.UnitId, amount, runtime.Input.CasterId, critical, J.Str(part, "damageType"), runtime.Events);
            if (!applied.Ok) return (false, applied.Reason);
            runtime.State = applied.State!;
            if (J.Int(GridRules.FindUnit(runtime.State, target.UnitId), "hp") <= 0) break;
        }
        return (true, "");
    }

    private static (bool Ok, string Reason) ExecuteHeal(JsonObject action, EffectEvaluationContext ctx, SpellRuntime runtime)
    {
        var target = ResolveUnitId(action["target"], ctx);
        if (!target.Ok) return (false, target.Reason);
        var targetUnit = GridRules.FindUnit(runtime.State, target.UnitId);
        if (targetUnit is null || J.Str(targetUnit, "status") != "active") return (false, $"SPELL_TARGET_NOT_ACTIVE:{target.UnitId}");
        var rolled = RollAmount(action["amount"], ctx, runtime, false);
        if (!rolled.Ok) return (false, rolled.Reason);
        var applied = EffectsMutations.HealUnit(runtime.State, target.UnitId, rolled.Value, runtime.Input.CasterId, runtime.Events);
        if (!applied.Ok) return (false, applied.Reason);
        runtime.State = applied.State!;
        return (true, "");
    }

    private static (bool Ok, string Reason) ExecuteForEach(JsonObject action, EffectEvaluationContext ctx, SpellRuntime runtime, string pathKey)
    {
        var over = EffectEval.ResolveValueExpr(action["over"], ctx);
        if (!over.Ok) return (false, over.Reason);
        if (over.Value is not JsonArray items) return (false, "FOREACH_OVER_NOT_ARRAY");
        if (items.Count > J.Int(action, "max")) return (false, "FOREACH_MAX_EXCEEDED");
        var asName = J.Str(action, "as");
        var children = J.ArrAt(action, "actions").OfType<JsonObject>().ToList();
        foreach (var item in items)
        {
            if (!TryString(item, out var text) || text.Length == 0) return (false, "FOREACH_ITEM_NOT_UNIT_ID");
            var variables = new Dictionary<string, JsonNode?>(runtime.BaseVariables) { [asName] = JsonValue.Create(text) };
            for (var childIndex = 0; childIndex < children.Count; childIndex++)
            {
                var childContext = ContextFor(runtime, variables, ctx.Target);
                var result = ExecuteAction(children[childIndex], childContext, runtime, $"{pathKey}.{childIndex}");
                if (!result.Ok) return result;
            }
        }
        return (true, "");
    }

    private static (bool Ok, string Reason) ExecuteAction(JsonObject action, EffectEvaluationContext ctx, SpellRuntime runtime, string pathKey)
    {
        var op = J.Str(action, "op");
        switch (op)
        {
            case "damage": return ExecuteDamage(action, ctx, runtime, pathKey);
            case "heal": return ExecuteHeal(action, ctx, runtime);
            case "forEach": return ExecuteForEach(action, ctx, runtime, pathKey);
            default:
                {
                    var shared = new SharedActionRuntime
                    {
                        State = runtime.State,
                        Events = runtime.Events,
                        ActionCount = runtime.ActionCount,
                        LimitReached = runtime.LimitReached,
                    };
                    var sharedCtx = new EffectEvaluationContext
                    {
                        State = runtime.State,
                        Event = ctx.Event,
                        Self = ctx.Self,
                        Source = ctx.Source,
                        Target = ctx.Target,
                        Args = ctx.Args,
                        Variables = ctx.Variables,
                        Probes = ctx.Probes,
                        SpellDuration = ctx.SpellDuration,
                    };
                    var result = Actions.ExecuteSharedAction(action, sharedCtx, shared, runtime.Input.Services ?? new ActionServices());
                    runtime.State = shared.State;
                    runtime.ActionCount = shared.ActionCount;
                    runtime.LimitReached = shared.LimitReached;
                    return result;
                }
        }
    }

    private static (bool Ok, string Reason) ExecuteClause(JsonObject clause, int clauseIndex, SpellRuntime runtime)
    {
        var primaryTarget = runtime.Input.Targeting.FirstTarget;
        var baseCtx = ContextFor(runtime, runtime.BaseVariables, primaryTarget);
        if (clause.ContainsKey("condition") && clause["condition"] is not null)
        {
            var condition = EffectEval.ResolveValueExpr(clause["condition"], baseCtx);
            if (!condition.Ok) return (false, condition.Reason);
            bool? flag = null;
            if (condition.Value is JsonValue cv)
            {
                if (cv.TryGetValue<bool>(out var b)) flag = b;
                else if (cv.TryGetValue<System.Text.Json.JsonElement>(out var el) && el.ValueKind is System.Text.Json.JsonValueKind.True or System.Text.Json.JsonValueKind.False) flag = el.ValueKind == System.Text.Json.JsonValueKind.True;
            }
            if (flag is null) return (false, "SPELL_CONDITION_NOT_BOOLEAN");
            if (!flag.Value) return (true, "");
        }
        JsonArray? actions = null;
        if (clause["actions"] is JsonArray clauseActions) actions = clauseActions;
        else if (clause.ContainsKey("effectId") && clause["effectId"] is not null)
        {
            var effectId = J.Str(clause, "effectId");
            var definition = runtime.Input.Effects?.Get(effectId);
            if (definition is null) return (false, $"UNKNOWN_EFFECT:{effectId}");
            actions = J.ArrAt(definition, "actions");
        }
        if (actions is null) return (false, "SPELL_CLAUSE_EMPTY");
        for (var actionIndex = 0; actionIndex < actions.Count; actionIndex++)
        {
            var action = actions[actionIndex] as JsonObject ?? new JsonObject();
            var ctx = ContextFor(runtime, runtime.BaseVariables, primaryTarget);
            var result = ExecuteAction(action, ctx, runtime, $"{clauseIndex}.{actionIndex}");
            if (!result.Ok) return result;
        }
        return (true, "");
    }

    public static (JsonObject State, List<JsonObject> Events) ExecuteSpellEffects(SpellExecutionInput input)
    {
        var runtime = new SpellRuntime
        {
            State = input.State,
            Events = new List<JsonObject>(),
            Input = input,
            BaseVariables = input.Targeting.BaseVariables(),
        };
        var clauses = J.ArrAt(input.Spell, "effects").OfType<JsonObject>().ToList();
        for (var clauseIndex = 0; clauseIndex < clauses.Count; clauseIndex++)
        {
            var clause = clauses[clauseIndex];
            var result = ExecuteClause(clause, clauseIndex, runtime);
            if (!result.Ok)
            {
                runtime.Events.Add(new JsonObject
                {
                    ["kind"] = "EffectSkipped",
                    ["effectId"] = $"{J.Str(input.Spell, "id")}#{J.Str(clause, "id")}",
                    ["ownerId"] = input.CasterId,
                    ["reason"] = result.Reason,
                });
            }
        }
        return (runtime.State, runtime.Events);
    }
}
