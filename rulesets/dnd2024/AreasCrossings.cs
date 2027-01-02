using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

public static class AreasCrossings
{
    public static List<JsonObject> SyncAreaCrossings(JsonObject state, DefinitionRegistry? registry, JsonObject ev)
    {
        var map = J.GetObj(state, "map");
        var areas = J.ArrAt(map, "areas").OfType<JsonObject>().ToList();
        var output = new List<JsonObject>();
        if (areas.Count == 0) return output;
        var forced = ev.ContainsKey("forced") && ev["forced"] is not null && J.Bool(ev, "forced");
        var unitId = J.Str(ev, "unitId");
        var from = J.GetObj(ev, "from");
        foreach (var area in areas)
        {
            var areaName = registry?.Get(J.Str(area, "areaId")) is { } def ? J.Str(def, "name") : J.Str(area, "areaId");
            var wasInside = AreasMembers.AreaContainsCell(area, new JsonObject { ["x"] = J.Num(from, "x"), ["y"] = J.Num(from, "y"), ["z"] = GridRules.ZOf(from) });
            void Push(string kind, JsonObject cell)
            {
                output.Add(new JsonObject
                {
                    ["kind"] = kind,
                    ["areaInstanceId"] = J.Str(area, "id"),
                    ["areaId"] = J.Str(area, "areaId"),
                    ["areaName"] = areaName,
                    ["unitId"] = unitId,
                    ["objectId"] = null,
                    ["material"] = null,
                    ["cell"] = cell,
                    ["forced"] = forced,
                });
            }
            foreach (var step in J.ArrAt(ev, "path").OfType<JsonObject>())
            {
                var cell = new JsonObject { ["x"] = J.Num(step, "x"), ["y"] = J.Num(step, "y"), ["z"] = GridRules.ZOf(step) };
                var inside = AreasMembers.AreaContainsCell(area, cell);
                if (wasInside && !inside) Push("AreaLeft", (JsonObject)cell.DeepClone());
                else if (!wasInside && inside) Push("AreaEntered", (JsonObject)cell.DeepClone());
                wasInside = inside;
            }
        }
        return output;
    }
}
