using System.Text.Json.Nodes;
using TacticsDND.Ai;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

public sealed class AiCommand
{
    public JsonObject Command { get; init; } = new();
    public string TargetUnitId { get; init; } = "";
}

/// <summary>
/// D&D 2024 implementation of the tactical port. Legality, movement and expected outcomes come
/// from the same ruleset primitives the interactive game uses; the AI only ranks the result.
/// </summary>
public sealed class DndAiOracle : ITacticalOracle
{
    private readonly JsonObject _state;
    private readonly JsonObject _actor;
    private readonly Dnd2024Ruleset _ruleset;
    private readonly AiBrainDef _brain;
    private readonly AiObservation _view;
    private readonly Dictionary<string, JsonObject> _unitsById = new();
    private readonly HashSet<string> _knownHostileIds = new();
    private readonly CompiledMap? _map;
    private readonly Dictionary<AiCell, int> _moveCost = new();
    private readonly Dictionary<AiCell, List<AiAction>> _actions = new();

    public DndAiOracle(JsonObject state, string actorId, Dnd2024Ruleset ruleset, AiBrainDef brain)
    {
        _ruleset = ruleset;
        _brain = brain;
        var realActor = GridRules.FindUnit(state, actorId) ?? throw new InvalidOperationException($"AI actor not found: {actorId}");
        _state = PlanningState(state, realActor, ruleset);
        _actor = GridRules.FindUnit(_state, actorId) ?? realActor;
        _map = GridRules.LocateGrid(_state, ruleset.Content.Maps);
        foreach (var unit in J.ArrAt(_state, "units").OfType<JsonObject>()) _unitsById[J.Str(unit, "id")] = unit;
        _view = BuildObservation();
    }

    public JsonObject Actor => _actor;
    public AiObservation Observe() => _view;

    private static AiCell CellOf(JsonNode? position) =>
        new((int)J.Num(position, "x"), (int)J.Num(position, "y"), (int)GridRules.ZOf(position));

    private static JsonObject PlanningState(JsonObject state, JsonObject actor, Dnd2024Ruleset ruleset)
    {
        var faction = J.Str(actor, "faction");
        var known = new HashSet<string>();
        foreach (var unit in J.ArrAt(state, "units").OfType<JsonObject>())
        {
            if (J.Str(unit, "faction") == faction) known.Add(J.Str(unit, "id"));
        }
        known.Add(J.Str(actor, "id"));
        if (faction == "party" && J.GetObj(state, "fog") is { } fog)
        {
            foreach (var id in J.ArrAt(fog, "visibleUnitIds")) if (J.NodeStrOrNull(id) is { } value) known.Add(value);
        }
        else
        {
            var map = GridRules.LocateGrid(state, ruleset.Content.Maps);
            if (map is null) return state;
            var visibleIds = VisibilitySight.ComputeFactionVisibleUnitIds(state, map, faction, ruleset.Content.Conditions, ruleset.Content.AreaEffects);
            foreach (var id in visibleIds) known.Add(id);
        }
        var planning = (JsonObject)state.DeepClone();
        planning["units"] = new JsonArray(J.ArrAt(state, "units").OfType<JsonObject>()
            .Where(unit => known.Contains(J.Str(unit, "id")))
            .Select(unit => (JsonNode?)unit.DeepClone())
            .ToArray());
        return planning;
    }

    private HashSet<string> KnownUnitIds()
    {
        // Party-side hidden units were removed when the planning state was built. Other
        // factions have no fog store yet, so their observation is the full encounter.
        return _unitsById.Keys.ToHashSet(StringComparer.Ordinal);
    }

    private AiObservation BuildObservation()
    {
        var graph = GridRules.BuildMoveGraph(_state, _actor, _ruleset.Content.Maps);
        var known = KnownUnitIds();
        var hostiles = new List<AiCell>();
        var allies = new List<AiCell>();
        var actorFaction = J.Str(_actor, "faction");
        var actorId = J.Str(_actor, "id");
        foreach (var unit in _unitsById.Values.OrderBy(unit => J.Str(unit, "id"), StringComparer.Ordinal))
        {
            var id = J.Str(unit, "id");
            if (id == actorId || !Derive.IsCreature(unit) || J.Str(unit, "status") != "active") continue;
            if (!known.Contains(id)) continue;
            var cell = CellOf(J.GetObj(unit, "position"));
            if (J.Str(unit, "faction") == actorFaction)
            {
                allies.Add(cell);
            }
            else
            {
                hostiles.Add(cell);
                _knownHostileIds.Add(id);
            }
        }
        var occupied = new int[graph.Count];
        for (var i = 0; i < occupied.Length; i++) occupied[i] = graph.Occupied[i] ? 1 : 0;
        var actorCell = CellOf(J.GetObj(_actor, "position"));
        var actorIndex = graph.IndexOf(actorCell);
        var movement = Math.Max(0, (int)Math.Round(J.Num(J.GetObj(_actor, "economy"), "movementFt")));
        var reach = actorIndex < 0
            ? AiDistanceField.Run(graph, Array.Empty<int>(), false, occupied, movement)
            : AiDistanceField.Run(graph, new[] { actorIndex }, false, occupied, movement);
        foreach (var cell in graph.Cells)
        {
            var index = graph.IndexOf(cell);
            _moveCost[cell] = reach[index];
        }
        var view = new AiObservation
        {
            ActorId = actorId,
            Position = actorCell,
            MovementFt = movement,
            Graph = graph,
            Hostiles = hostiles,
            Allies = allies,
            Anchors = Array.Empty<AiCell>(),
            ActorHpPermille = HpPermille(_actor),
            Features = new DndAiPositionFeatures(_state, null!, _ruleset, actorId, _brain),
            Reach = reach,
        };
        view.Features = new DndAiPositionFeatures(_state, view, _ruleset, actorId, _brain);
        return view;
    }

    private static int HpPermille(JsonObject unit)
    {
        var max = J.Int(Derive.MaxHp(unit), "final");
        if (max <= 0) return AiScore.Unit;
        return Math.Clamp(J.Int(unit, "hp") * AiScore.Unit / max, 0, AiScore.Unit);
    }

    public IReadOnlyList<AiAction> ActionsAt(AiCell at)
    {
        if (_actions.TryGetValue(at, out var cached)) return cached;
        var actions = BuildActions(at);
        _actions[at] = actions;
        return actions;
    }

    private List<AiAction> BuildActions(AiCell at)
    {
        var result = new List<AiAction>();
        if (!J.Bool(J.GetObj(_actor, "economy") ?? new JsonObject(), "action")) return result;
        var moved = (JsonObject)_actor.DeepClone();
        moved["position"] = new JsonObject { ["x"] = at.X, ["y"] = at.Y, ["z"] = at.Z };
        // Rewriting the mover is enough for legal attack generation; other units stay at their
        // observed cells and the current action budget is unchanged.
        var hypothetical = RuleUtil.ReplaceUnits(_state, new[] { moved });
        if (_map is null) return result;
        var attackOptions = LegalBuilder.AiAttackOptions(hypothetical, _map, _ruleset.ContentContext, _knownHostileIds);
        foreach (var option in attackOptions)
        {
            if (!J.Bool(option, "available")) continue;
            var actionId = J.Str(option, "actionId");
            foreach (var aim in J.ArrAt(option, "aims").OfType<JsonObject>())
            {
                var requested = J.GetObj(aim, "requested");
                if (requested is null) continue;
                foreach (var targetId in J.ArrAt(aim, "targetIds").Select(J.NodeStrOrNull).OfType<string>().OrderBy(id => id, StringComparer.Ordinal))
                {
                    if (!_knownHostileIds.Contains(targetId)) continue;
                    var target = new JsonObject { ["x"] = J.Num(requested, "x"), ["y"] = J.Num(requested, "y"), ["z"] = J.Num(requested, "z") };
                    var command = new JsonObject
                    {
                        ["kind"] = "Attack",
                        ["unitId"] = J.Str(_actor, "id"),
                        ["target"] = target.DeepClone(),
                        ["actionId"] = actionId,
                    };
                    result.Add(new AiAction
                    {
                        Key = $"{actionId}|{target["x"]}|{target["y"]}|{target["z"]}|{targetId}",
                        Kind = "Attack",
                        TargetUnitId = targetId,
                        Payload = new AiCommand { Command = command, TargetUnitId = targetId },
                    });
                }
            }
        }
        return result.OrderBy(action => action.Key, StringComparer.Ordinal).ToList();
    }

    public AiActionForecast Forecast(AiAction action, AiCell at)
    {
        var features = new Dictionary<string, int>(StringComparer.Ordinal);
        if (action.Payload is AiCommand command && command.Command["kind"]!.GetValue<string>() == "Attack")
        {
            var attacker = _actor;
            var target = _unitsById.TryGetValue(command.TargetUnitId, out var found) ? found : null;
            var actionId = J.Str(command.Command, "actionId");
            var selected = J.ArrAt(attacker, "actions").OfType<JsonObject>().FirstOrDefault(entry => J.Str(entry, "id") == actionId);
            if (target is not null && selected is not null)
            {
                var estimate = AiExpectedAttack.Estimate(attacker, target, selected);
                var targetHp = Math.Max(1, J.Int(target, "hp"));
                features["damage_hostile"] = AiActionFeatures.Fraction(estimate.DamageThousandths, targetHp);
                features["kill"] = Math.Min(AiScore.Unit, estimate.KillThousandths);
            }
        }
        var spent = _moveCost.TryGetValue(at, out var cost) && cost < AiDistanceField.Unreachable ? cost : Math.Max(0, _view.MovementFt);
        return new AiActionForecast
        {
            Features = features,
            RemainingMovementFt = Math.Max(0, _view.MovementFt - spent),
            PositionAfter = at,
        };
    }
}

public sealed class DndAiPositionFeatures : IPositionFeatures
{
    private readonly HashSet<string> _hazardCells = new(StringComparer.Ordinal);
    private readonly HashSet<string> _forbiddenCells = new(StringComparer.Ordinal);
    private readonly CompiledMap? _map;
    private readonly double _actorElevationFt;

    public DndAiPositionFeatures(JsonObject state, AiObservation view, Dnd2024Ruleset ruleset, string actorId, AiBrainDef brain)
    {
        _map = GridRules.LocateGrid(state, ruleset.Content.Maps);
        if (_map is not null && view is not null)
        {
            _actorElevationFt = GridRules.LayerElevationFt(_map, view.Position.Z);
            var mapState = J.GetObj(state, "map");
            foreach (var area in J.ArrAt(mapState, "areas").OfType<JsonObject>())
            {
                var tags = J.ArrAt(area, "tags").Select(J.NodeStrOrNull).OfType<string>().ToHashSet(StringComparer.Ordinal);
                var hazard = tags.Any(brain.HazardAreaTags.Contains);
                var forbidden = tags.Any(brain.ForbiddenAreaTags.Contains);
                if (!hazard && !forbidden) continue;
                foreach (var cell in J.ArrAt(area, "cells"))
                {
                    var key = AreasMembers.AreaCellKey(cell);
                    if (hazard) _hazardCells.Add(key);
                    if (forbidden) _forbiddenCells.Add(key);
                }
            }
        }
    }

    private static string Key(AiCell cell) => $"{cell.Z},{cell.Y},{cell.X}";

    public int Feature(string name, AiCell cell)
    {
        if (name == "hazard") return _hazardCells.Contains(Key(cell)) ? AiScore.MinTerm : 0;
        if (name == "elevation" && _map is not null)
        {
            var delta = GridRules.LayerElevationFt(_map, cell.Z) - _actorElevationFt;
            return AiScore.Scale((int)Math.Round(delta), DndAiWeights.ElevationFullScaleFt);
        }
        return 0;
    }

    public int Tier(AiCell cell) => _forbiddenCells.Contains(Key(cell)) ? 1 : 0;
}

public static class AiActionFeatures
{
    /// <summary>Expected loss as a 0..1000 fraction of current HP; overkill is capped.</summary>
    public static int Fraction(int damageThousandths, int currentHp)
    {
        if (currentHp <= 0) return 0;
        return Math.Clamp(damageThousandths / currentHp, 0, AiScore.Unit);
    }
}

public sealed class AiAttackEstimate
{
    public int DamageThousandths { get; init; }
    public int KillThousandths { get; init; }
}

public static class AiExpectedAttack
{
    public static AiAttackEstimate Estimate(JsonObject attacker, JsonObject target, JsonObject action)
    {
        var attack = J.GetObj(action, "attack");
        if (attack is null) return new AiAttackEstimate();
        var bonus = J.Int(Derive.AttackBonus(attacker, action), "final");
        var ac = J.Int(Derive.ArmorClass(target), "final");
        var damageBonus = Derive.DamageBonus(attacker, action);
        var dice = J.GetObj(attack, "damageDice") ?? new JsonObject();
        var count = J.Int(dice, "count");
        var faces = J.Int(dice, "faces");
        var hp = J.Int(target, "hp");
        var normalHits = 0;
        for (var roll = 2; roll <= 19; roll++) if (roll + bonus >= ac) normalHits++;
        var normal = Distribution(count, faces, damageBonus);
        var critical = Distribution(count * 2, faces, damageBonus);
        double expected = 0;
        double kill = 0;
        for (var value = 0; value < normal.Length; value++)
        {
            expected += normal[value] * normalHits / 20.0 * value;
            expected += critical[value] / 20.0 * value;
            if (value >= hp)
            {
                kill += normal[value] * normalHits / 20.0;
                kill += critical[value] / 20.0;
            }
        }
        return new AiAttackEstimate
        {
            DamageThousandths = (int)Math.Round(expected * 1000, MidpointRounding.AwayFromZero),
            KillThousandths = (int)Math.Round(kill * 1000, MidpointRounding.AwayFromZero),
        };
    }

    private static double[] Distribution(int count, int faces, int bonus)
    {
        if (count <= 0 || faces <= 0)
        {
            var flat = new double[Math.Max(0, bonus) + 1];
            flat[Math.Max(0, bonus)] = 1;
            return flat;
        }
        var sums = new double[1];
        sums[0] = 1;
        for (var die = 0; die < count; die++)
        {
            var next = new double[sums.Length + faces];
            for (var sum = 0; sum < sums.Length; sum++)
            {
                if (sums[sum] == 0) continue;
                for (var face = 1; face <= faces; face++) next[sum + face] += sums[sum] / faces;
            }
            sums = next;
        }
        var max = Math.Max(0, count * faces + Math.Max(0, bonus));
        var result = new double[max + 1];
        for (var sum = 0; sum < sums.Length; sum++)
        {
            result[Math.Max(0, sum + bonus)] += sums[sum];
        }
        return result;
    }
}
