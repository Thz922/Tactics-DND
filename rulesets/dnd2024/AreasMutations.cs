using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

public static class AreasMutations
{
    public const int MaxAreaEffects = 64;

    private static List<JsonObject> AreasOf(JsonObject state)
    {
        var map = J.GetObj(state, "map");
        return J.ArrAt(map, "areas").OfType<JsonObject>().ToList();
    }

    private static string AreaNameOf(DefinitionRegistry? registry, string areaId, string? fallback = null)
    {
        return registry?.Get(areaId) is { } definition ? J.Str(definition, "name") : fallback ?? areaId;
    }

    private static List<JsonObject> OverlapEvents(JsonObject newArea, IEnumerable<JsonObject> existing, DefinitionRegistry? registry)
    {
        var events = new List<JsonObject>();
        var newCells = new HashSet<string>(J.ArrAt(newArea, "cells").Select(AreasMembers.AreaCellKey));
        var newName = AreaNameOf(registry, J.Str(newArea, "areaId"));
        foreach (var other in existing)
        {
            if (J.Str(other, "id") == J.Str(newArea, "id")) continue;
            if (!J.ArrAt(other, "cells").Any(cell => newCells.Contains(AreasMembers.AreaCellKey(cell)))) continue;
            var otherName = AreaNameOf(registry, J.Str(other, "areaId"));
            events.Add(new JsonObject
            {
                ["kind"] = "AreaOverlapped",
                ["areaInstanceId"] = J.Str(newArea, "id"),
                ["areaId"] = J.Str(newArea, "areaId"),
                ["areaName"] = newName,
                ["otherAreaInstanceId"] = J.Str(other, "id"),
                ["otherAreaId"] = J.Str(other, "areaId"),
                ["otherAreaName"] = otherName,
            });
            events.Add(new JsonObject
            {
                ["kind"] = "AreaOverlapped",
                ["areaInstanceId"] = J.Str(other, "id"),
                ["areaId"] = J.Str(other, "areaId"),
                ["areaName"] = otherName,
                ["otherAreaInstanceId"] = J.Str(newArea, "id"),
                ["otherAreaId"] = J.Str(newArea, "areaId"),
                ["otherAreaName"] = newName,
            });
        }
        return events;
    }

    private static List<JsonObject> OccupantEvents(JsonObject state, CompiledMap? map, JsonObject area, DefinitionRegistry? registry, string kind, bool initial = false, bool forced = false)
    {
        var events = new List<JsonObject>();
        var name = AreaNameOf(registry, J.Str(area, "areaId"));
        var activeUnits = AreasMembers.ActiveUnitsInArea(state, area);
        foreach (var unit in J.ArrAt(state, "units").OfType<JsonObject>())
        {
            if (!Derive.IsCreature(unit) || J.Str(unit, "status") != "active" || !activeUnits.Any(u => J.Str(u, "id") == J.Str(unit, "id"))) continue;
            var ev = new JsonObject
            {
                ["kind"] = kind,
                ["areaInstanceId"] = J.Str(area, "id"),
                ["areaId"] = J.Str(area, "areaId"),
                ["areaName"] = name,
                ["unitId"] = J.Str(unit, "id"),
                ["objectId"] = null,
                ["material"] = null,
                ["cell"] = RuleUtil.PositionOf(J.GetObj(unit, "position")),
                ["forced"] = forced,
            };
            if (initial) ev["initial"] = true;
            events.Add(ev);
        }
        foreach (var obj in AreasMembers.ActiveObjectsInArea(state, area))
        {
            var placement = AreasMembers.PlacementForObject(map, J.Str(obj, "id"));
            var ev = new JsonObject
            {
                ["kind"] = kind,
                ["areaInstanceId"] = J.Str(area, "id"),
                ["areaId"] = J.Str(area, "areaId"),
                ["areaName"] = name,
                ["unitId"] = null,
                ["objectId"] = J.Str(obj, "id"),
                ["material"] = placement?.Material,
                ["cell"] = AreasMembers.ObjectCell(obj),
                ["forced"] = forced,
            };
            if (initial) ev["initial"] = true;
            events.Add(ev);
        }
        return events;
    }

    private static bool Finite(double x) => !double.IsNaN(x) && !double.IsInfinity(x);

    public static MutationResult CreateAreaEffect(JsonObject state, DefinitionRegistry? registry, CompiledMap? map, string areaId, JsonObject origin, JsonNode? cellsRaw, string? sourceId, JsonObject duration)
    {
        var definition = registry?.Get(areaId);
        if (definition is null) return MutationResult.Fail($"UNKNOWN_AREA_EFFECT:{areaId}");
        var cells = AreasMembers.NormalizeAreaCells(cellsRaw);
        if (cells is null) return MutationResult.Fail("AREA_EFFECT_INVALID_CELLS");
        var ox = J.Num(origin, "x", double.NaN);
        var oy = J.Num(origin, "y", double.NaN);
        if (!Finite(ox) || !Finite(oy)) return MutationResult.Fail("AREA_EFFECT_INVALID_ORIGIN");
        var existing = AreasOf(state);
        if (existing.Count >= MaxAreaEffects) return MutationResult.Fail("AREA_EFFECT_LIMIT");
        var seq = (state.ContainsKey("areaSeq") && state["areaSeq"] is not null ? J.Int(state, "areaSeq") : 0) + 1;
        var area = new JsonObject
        {
            ["id"] = $"area:{seq}",
            ["areaId"] = J.Str(definition, "id"),
            ["contentVersion"] = J.Int(definition, "version"),
            ["sourceId"] = sourceId,
            ["origin"] = new JsonObject { ["x"] = ox, ["y"] = oy, ["z"] = J.Num(origin, "z", 1) },
            ["cells"] = AreasMembers.SortCells(cells.OfType<JsonObject>()),
            ["tags"] = J.CloneArr(definition["tags"]),
            ["duration"] = duration.DeepClone(),
        };
        var areas = new JsonArray(existing.Select(a => (JsonNode?)a.DeepClone()).ToArray());
        areas.Add(area.DeepClone());
        var nextState = RuleUtil.ReplaceAreas(state, areas);
        nextState["areaSeq"] = seq;
        var events = new List<JsonObject>
        {
            new()
            {
                ["kind"] = "AreaEffectCreated",
                ["instanceId"] = J.Str(area, "id"),
                ["areaId"] = J.Str(area, "areaId"),
                ["areaName"] = J.Str(definition, "name"),
                ["sourceId"] = area["sourceId"]?.DeepClone(),
                ["origin"] = J.GetObj(area, "origin")!.DeepClone(),
                ["cells"] = J.CloneArr(area["cells"]),
                ["tags"] = J.CloneArr(area["tags"]),
                ["duration"] = J.GetObj(area, "duration")!.DeepClone(),
            },
        };
        events.AddRange(OccupantEvents(nextState, map, area, registry, "AreaEntered", true));
        events.AddRange(OverlapEvents(area, existing, registry));
        return MutationResult.Success(nextState, events);
    }

    public static MutationResult MoveAreaEffect(JsonObject state, DefinitionRegistry? registry, CompiledMap? map, string targetId, JsonObject origin, JsonNode? cellsRaw)
    {
        var existing = AreasOf(state);
        var oldArea = existing.FirstOrDefault(area => J.Str(area, "id") == targetId);
        if (oldArea is null) return MutationResult.Fail($"AREA_EFFECT_NOT_FOUND:{targetId}");
        var cells = AreasMembers.NormalizeAreaCells(cellsRaw);
        if (cells is null) return MutationResult.Fail("AREA_EFFECT_INVALID_CELLS");
        var ox = J.Num(origin, "x", double.NaN);
        var oy = J.Num(origin, "y", double.NaN);
        if (!Finite(ox) || !Finite(oy)) return MutationResult.Fail("AREA_EFFECT_INVALID_ORIGIN");
        var newArea = (JsonObject)oldArea.DeepClone();
        newArea["origin"] = new JsonObject { ["x"] = ox, ["y"] = oy, ["z"] = J.Num(origin, "z", 1) };
        newArea["cells"] = AreasMembers.SortCells(cells.OfType<JsonObject>());
        var nextAreas = new JsonArray(existing.Select(area => J.Str(area, "id") == J.Str(newArea, "id") ? newArea.DeepClone() : area.DeepClone()).ToArray());
        var nextState = RuleUtil.ReplaceAreas(state, nextAreas);
        var events = new List<JsonObject>();
        var name = AreaNameOf(registry, J.Str(newArea, "areaId"));
        events.Add(new JsonObject
        {
            ["kind"] = "AreaEffectMoved",
            ["instanceId"] = J.Str(newArea, "id"),
            ["areaId"] = J.Str(newArea, "areaId"),
            ["areaName"] = name,
            ["origin"] = J.GetObj(newArea, "origin")!.DeepClone(),
            ["cells"] = J.CloneArr(newArea["cells"]),
        });
        foreach (var unit in J.ArrAt(state, "units").OfType<JsonObject>())
        {
            if (!Derive.IsCreature(unit) || J.Str(unit, "status") != "active") continue;
            var cell = RuleUtil.PositionOf(J.GetObj(unit, "position"));
            var was = AreasMembers.AreaContainsCell(oldArea, cell);
            var now = AreasMembers.AreaContainsCell(newArea, cell);
            if (was == now) continue;
            events.Add(new JsonObject
            {
                ["kind"] = now ? "AreaEntered" : "AreaLeft",
                ["areaInstanceId"] = J.Str(newArea, "id"),
                ["areaId"] = J.Str(newArea, "areaId"),
                ["areaName"] = name,
                ["unitId"] = J.Str(unit, "id"),
                ["objectId"] = null,
                ["material"] = null,
                ["cell"] = cell,
                ["forced"] = false,
            });
        }
        var mapState = J.GetObj(state, "map");
        foreach (var obj in J.ArrAt(mapState, "objects").OfType<JsonObject>())
        {
            if (J.Str(obj, "status") != "active") continue;
            var cell = AreasMembers.ObjectCell(obj);
            var was = AreasMembers.AreaContainsCell(oldArea, cell);
            var now = AreasMembers.AreaContainsCell(newArea, cell);
            if (was == now) continue;
            events.Add(new JsonObject
            {
                ["kind"] = now ? "AreaEntered" : "AreaLeft",
                ["areaInstanceId"] = J.Str(newArea, "id"),
                ["areaId"] = J.Str(newArea, "areaId"),
                ["areaName"] = name,
                ["unitId"] = null,
                ["objectId"] = J.Str(obj, "id"),
                ["material"] = AreasMembers.PlacementForObject(map, J.Str(obj, "id"))?.Material,
                ["cell"] = cell.DeepClone(),
                ["forced"] = false,
            });
        }
        events.AddRange(OverlapEvents(newArea, existing.Where(area => J.Str(area, "id") != J.Str(newArea, "id")), registry));
        return MutationResult.Success(nextState, events);
    }

    public static MutationResult RemoveAreaEffect(JsonObject state, DefinitionRegistry? registry, string targetId, string reason = "removed")
    {
        var areas = AreasOf(state);
        var area = areas.FirstOrDefault(entry => J.Str(entry, "id") == targetId);
        if (area is null) return MutationResult.Success(state);
        var nextAreas = new JsonArray(areas.Where(entry => J.Str(entry, "id") != J.Str(area, "id")).Select(a => (JsonNode?)a.DeepClone()).ToArray());
        var nextState = RuleUtil.ReplaceAreas(state, nextAreas);
        return MutationResult.Success(nextState, new List<JsonObject>
        {
            new()
            {
                ["kind"] = "AreaEffectRemoved",
                ["instanceId"] = J.Str(area, "id"),
                ["areaId"] = J.Str(area, "areaId"),
                ["areaName"] = AreaNameOf(registry, J.Str(area, "areaId")),
                ["reason"] = reason,
                ["cells"] = J.CloneArr(area["cells"]),
            },
        });
    }

    public static (JsonObject State, List<JsonObject> Events) TickAreaDurations(JsonObject state, DefinitionRegistry? registry, string boundaryKind)
    {
        var areas = AreasOf(state);
        if (areas.Count == 0) return (state, new List<JsonObject>());
        var events = new List<JsonObject>();
        var kept = new List<JsonObject>();
        foreach (var area in areas)
        {
            var duration = J.GetObj(area, "duration") ?? new JsonObject();
            var hasRemaining = duration.ContainsKey("remaining") && duration["remaining"] is not null;
            var kind = J.Str(duration, "kind");
            var matches = hasRemaining && ((boundaryKind == "turn" && kind == "turns") || (boundaryKind == "round" && kind == "rounds"));
            if (!matches)
            {
                kept.Add(area);
                continue;
            }
            var remaining = Math.Max(0, J.Num(duration, "remaining") - 1);
            if (remaining <= 0)
            {
                events.Add(new JsonObject
                {
                    ["kind"] = "AreaEffectRemoved",
                    ["instanceId"] = J.Str(area, "id"),
                    ["areaId"] = J.Str(area, "areaId"),
                    ["areaName"] = AreaNameOf(registry, J.Str(area, "areaId")),
                    ["reason"] = "expired",
                    ["cells"] = J.CloneArr(area["cells"]),
                });
            }
            else
            {
                var updated = (JsonObject)area.DeepClone();
                updated["duration"] = new JsonObject { ["kind"] = kind, ["remaining"] = remaining };
                kept.Add(updated);
            }
        }
        if (events.Count == 0) return (state, new List<JsonObject>());
        return (RuleUtil.ReplaceAreas(state, new JsonArray(kept.Select(a => (JsonNode?)a.DeepClone()).ToArray())), events);
    }

    private static bool CellPassableForPush(JsonObject state, CompiledMap map, CompiledLayer layer, JsonObject unit, int x, int y)
    {
        if (x < 0 || y < 0 || x >= layer.Width || y >= layer.Height) return false;
        var tile = Propagation.GroundTileAt(map, layer, new JsonObject { ["x"] = x, ["y"] = y, ["z"] = layer.Z });
        if (tile is null || !J.Bool(tile, "walkable")) return false;
        var mapState = J.GetObj(state, "map");
        foreach (var obj in J.ArrAt(mapState, "objects").OfType<JsonObject>())
        {
            if (J.Str(obj, "status") != "active" || J.StrOrNull(obj, "edge") is not null || J.Int(obj, "z") != layer.Z) continue;
            if (J.Int(obj, "x") != x || J.Int(obj, "y") != y) continue;
            var placement = MapContract.PlacementOf(layer, J.Str(obj, "id"));
            if (placement is not null && placement.OccupiesCell) return false;
        }
        var unitId = J.Str(unit, "id");
        foreach (var other in J.ArrAt(state, "units").OfType<JsonObject>())
        {
            if (J.Str(other, "status") != "active" || J.Str(other, "id") == unitId) continue;
            var pos = J.GetObj(other, "position");
            if (J.Num(pos, "x") == x && J.Num(pos, "y") == y && GridRules.ZOf(pos) == layer.Z) return false;
        }
        return true;
    }

    private static bool EdgePassableForPush(JsonObject state, CompiledMap map, CompiledLayer layer, int fromX, int fromY, int toX, int toY)
    {
        var dx = toX - fromX;
        var dy = toY - fromY;
        var checks = new List<PlacementEdge>();
        if (dx != 0) checks.Add(new PlacementEdge { Axis = "vertical", X = dx > 0 ? fromX + 1 : fromX, Y = fromY });
        if (dy != 0) checks.Add(new PlacementEdge { Axis = "horizontal", X = fromX, Y = dy > 0 ? fromY + 1 : fromY });
        if (dx != 0 && dy != 0)
        {
            checks.Add(new PlacementEdge { Axis = "vertical", X = dx > 0 ? fromX + 1 : fromX, Y = toY });
            checks.Add(new PlacementEdge { Axis = "horizontal", X = toX, Y = dy > 0 ? fromY + 1 : fromY });
        }
        foreach (var edge in checks)
        {
            var wall = Propagation.WallAt(map, layer, edge.Axis, edge.X, edge.Y);
            if (wall is not null && J.Bool(wall, "blocksMovement")) return false;
            if (Propagation.EdgeClosedObjectBlocks(state, layer, edge)) return false;
        }
        return true;
    }

    public static MutationResult PushUnit(JsonObject state, CompiledMap? map, string targetId, JsonObject origin, double distanceFt)
    {
        var unit = GridRules.FindUnit(state, targetId);
        if (unit is null || !Derive.IsCreature(unit) || J.Str(unit, "status") != "active") return MutationResult.Fail($"PUSH_TARGET_NOT_ACTIVE:{targetId}");
        if (map is null) return MutationResult.Fail("MAP_UNAVAILABLE");
        var pos = J.GetObj(unit, "position")!;
        var layer = MapContract.LayerOf(map, (int)GridRules.ZOf(pos));
        if (layer is null) return MutationResult.Fail("MAP_LAYER_NOT_FOUND");
        var steps = Math.Max(0, (int)Math.Floor(Math.Max(0, Math.Truncate(distanceFt)) / Math.Max(1, map.TileFt)));
        if (steps == 0) return MutationResult.Success(state);
        var dx = Math.Sign(J.Num(pos, "x") - J.Num(origin, "x"));
        var dy = Math.Sign(J.Num(pos, "y") - J.Num(origin, "y"));
        if (dx == 0 && dy == 0) return MutationResult.Success(state);
        var from = RuleUtil.PositionOf(pos);
        var cursorX = J.Int(pos, "x");
        var cursorY = J.Int(pos, "y");
        var path = new JsonArray();
        for (var step = 0; step < steps; step++)
        {
            var nx = cursorX + dx;
            var ny = cursorY + dy;
            if (!CellPassableForPush(state, map, layer, unit, nx, ny)) break;
            if (!EdgePassableForPush(state, map, layer, cursorX, cursorY, nx, ny)) break;
            cursorX = nx;
            cursorY = ny;
            path.Add(new JsonObject { ["x"] = cursorX, ["y"] = cursorY, ["z"] = layer.Z });
        }
        if (path.Count == 0) return MutationResult.Success(state);
        var destination = (JsonObject)path[^1]!;
        var moved = (JsonObject)unit.DeepClone();
        moved["position"] = destination.DeepClone();
        var nextState = RuleUtil.ReplaceUnit(state, moved);
        return MutationResult.Success(nextState, new List<JsonObject>
        {
            new()
            {
                ["kind"] = "Moved",
                ["unitId"] = J.Str(unit, "id"),
                ["from"] = from,
                ["path"] = path,
                ["costFt"] = 0,
                ["distanceFt"] = path.Count * map.TileFt,
                ["forced"] = true,
            },
        });
    }

    public static MutationResult DamageObject(JsonObject state, CompiledMap? map, string objectId, string? sourceId, double amount, string damageType)
    {
        var mapState = J.GetObj(state, "map")!;
        var obj = J.ArrAt(mapState, "objects").OfType<JsonObject>().FirstOrDefault(entry => J.Str(entry, "id") == objectId);
        if (obj is null || J.Str(obj, "status") != "active") return MutationResult.Fail($"OBJECT_NOT_ACTIVE:{objectId}");
        var placement = AreasMembers.PlacementForObject(map, J.Str(obj, "id"));
        var effective = Math.Max(0, Math.Truncate(amount));
        if (placement is not null && placement.Immunities.Contains(damageType)) effective = 0;
        var threshold = placement?.DamageThreshold;
        if (threshold is not null && effective > 0 && effective < threshold.Value) effective = 0;
        var hpAfter = Math.Max(0, J.Int(obj, "hp") - effective);
        var status = hpAfter == 0 ? "destroyed" : J.Str(obj, "status");
        var updated = (JsonObject)obj.DeepClone();
        updated["hp"] = hpAfter;
        updated["status"] = status;
        var nextState = RuleUtil.ReplaceObject(state, updated);
        var events = new List<JsonObject>
        {
            new()
            {
                ["kind"] = "ObjectDamaged",
                ["objectId"] = J.Str(obj, "id"),
                ["sourceId"] = sourceId,
                ["amount"] = effective,
                ["hpAfter"] = hpAfter,
                ["damageType"] = damageType,
            },
        };
        if (hpAfter == 0)
        {
            events.Add(new JsonObject { ["kind"] = "ObjectDestroyed", ["objectId"] = J.Str(obj, "id"), ["sourceId"] = sourceId });
        }
        return MutationResult.Success(nextState, events);
    }
}
