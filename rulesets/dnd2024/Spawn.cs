using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

public static class CampaignSpawn
{
    public static (bool Ok, int X, int Y, int Z, string Reason) Resolve(JsonNode? spawn, CompiledMap map, CompiledLayer defaultLayer)
    {
        var z = spawn is JsonObject so && so.ContainsKey("z") && so["z"] is not null ? J.Int(spawn, "z") : defaultLayer.Z;
        var layer = z == defaultLayer.Z ? defaultLayer : MapContract.LayerOf(map, z);
        if (layer is null) return (false, 0, 0, 0, $"SPAWN_LAYER_NOT_FOUND:{z}");
        int x;
        int y;
        var spawnRef = J.StrOrNull(spawn, "spawnRef");
        if (spawnRef is not null)
        {
            var matches = layer.Spawns.Where(entry => J.Str(entry, "ref") == spawnRef).ToList();
            if (matches.Count == 0) return (false, 0, 0, 0, $"SPAWN_REF_NOT_FOUND:{spawnRef}");
            if (matches.Count > 1) return (false, 0, 0, 0, $"SPAWN_REF_AMBIGUOUS:{spawnRef}");
            x = J.Int(matches[0], "x");
            y = J.Int(matches[0], "y");
        }
        else
        {
            x = J.Int(spawn, "x");
            y = J.Int(spawn, "y");
        }
        if (x < 0 || y < 0 || x >= map.Width || y >= map.Height) return (false, 0, 0, 0, "SPAWN_OUT_OF_BOUNDS");
        var index = layer.Ground[y * map.Width + x];
        var tile = index < map.GroundTiles.Count ? map.GroundTiles[index] : null;
        if (tile is null || !J.Bool(tile, "walkable")) return (false, 0, 0, 0, "SPAWN_NOT_WALKABLE");
        var blocked = layer.Placements.Any(placement => placement.OccupiesCell && placement.X == x && placement.Y == y);
        if (blocked) return (false, 0, 0, 0, "SPAWN_OCCUPIED");
        return (true, x, y, z, "");
    }
}
