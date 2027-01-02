using System.Text.Json.Nodes;

namespace TacticsDND.Core;

public sealed class PlacementEdge
{
    public string Axis { get; init; } = "horizontal";
    public int X { get; init; }
    public int Y { get; init; }
}

public sealed class CompiledPlacement
{
    public string Id { get; init; } = "";
    public string ObjectId { get; init; } = "";
    public int ContentVersion { get; init; }
    public string Name { get; init; } = "";
    public int Z { get; init; }
    public int X { get; init; }
    public int Y { get; init; }
    public string? Edge { get; init; }
    public string ObjectType { get; init; } = "other";
    public bool OccupiesCell { get; init; }
    public bool BlocksEdge { get; init; }
    public bool? InitialOpen { get; init; }
    public bool? InitialLocked { get; init; }
    public int BaseMaxHp { get; init; }
    public int? NaturalAc { get; init; }
    public List<string> Immunities { get; init; } = new();
    public string Material { get; init; } = "";
    public int? DamageThreshold { get; init; }
    public PlacementEdge? Boundary { get; init; }
}

public sealed class CompiledPortal
{
    public string Id { get; init; } = "";
    public int FromX { get; init; }
    public int FromY { get; init; }
    public int FromZ { get; init; }
    public int ToX { get; init; }
    public int ToY { get; init; }
    public int ToZ { get; init; }
    public JsonNode? Cost { get; init; }
    public int CostFt { get; init; }
}

public sealed class CompiledLayer
{
    public int Z { get; init; }
    public string? Name { get; init; }
    public int HeightFt { get; init; }
    public int ElevationFt { get; init; }
    public int Width { get; init; }
    public int Height { get; init; }
    public ushort[] Ground { get; init; } = Array.Empty<ushort>();
    public byte[] Lighting { get; init; } = Array.Empty<byte>();
    public ushort[] HorizontalWalls { get; init; } = Array.Empty<ushort>();
    public ushort[] VerticalWalls { get; init; } = Array.Empty<ushort>();
    public List<JsonObject> Spawns { get; init; } = new();
    public List<CompiledPlacement> Placements { get; init; } = new();
    public List<CompiledPortal> Portals { get; init; } = new();

    public JsonObject? SpawnObjects() => null;
}

public sealed class CompiledMap
{
    public JsonObject Definition { get; init; } = new();
    public int Width { get; init; }
    public int Height { get; init; }
    public int TileFt { get; init; }
    public string Diagonal { get; init; } = "flat";
    public string DiagonalCorners { get; init; } = "blocked";
    public List<JsonObject> GroundTiles { get; init; } = new();
    public List<JsonObject> WallTiles { get; init; } = new();
    public List<CompiledLayer> Layers { get; init; } = new();
    public Dictionary<int, CompiledLayer> LayerByZ { get; init; } = new();
    public List<CompiledPortal> Portals { get; init; } = new();

    public string Id => J.Str(Definition, "id");
    public int Version => J.Int(Definition, "version", 1);
}

public sealed class MapRegistry
{
    private readonly Dictionary<string, CompiledMap> _byId = new();

    public void Add(CompiledMap map)
    {
        if (_byId.ContainsKey(map.Id)) throw new InvalidOperationException($"DUPLICATE_MAP_ID:{map.Id}");
        _byId[map.Id] = map;
    }

    public CompiledMap? Get(string id) => _byId.TryGetValue(id, out var map) ? map : null;
    public string[] Ids() => _byId.Keys.OrderBy(key => key, StringComparer.Ordinal).ToArray();
}

public static class MapContract
{
    public static readonly string[] LightingLevels = { "bright", "dim", "dark" };

    public static int LightingIndexOf(string? level) => level switch { "dim" => 1, "dark" => 2, _ => 0 };

    public static string LightingAt(CompiledLayer layer, int x, int y)
    {
        if (x < 0 || y < 0 || x >= layer.Width || y >= layer.Height) return "bright";
        var index = layer.Lighting[y * layer.Width + x];
        return index >= 0 && index < LightingLevels.Length ? LightingLevels[index] : "bright";
    }

    public static CompiledLayer? LayerOf(CompiledMap map, int z) => map.LayerByZ.TryGetValue(z, out var layer) ? layer : null;

    public static CompiledPlacement? PlacementOf(CompiledLayer layer, string placementId)
    {
        return layer.Placements.FirstOrDefault(placement => placement.Id == placementId);
    }

    public static JsonObject InstantiateObject(CompiledPlacement placement)
    {
        return new JsonObject
        {
            ["id"] = placement.Id,
            ["objectId"] = placement.ObjectId,
            ["contentVersion"] = placement.ContentVersion,
            ["z"] = placement.Z,
            ["x"] = placement.X,
            ["y"] = placement.Y,
            ["edge"] = placement.Edge,
            ["status"] = "active",
            ["hp"] = placement.BaseMaxHp,
            ["baseMaxHp"] = placement.BaseMaxHp,
            ["open"] = placement.InitialOpen,
            ["locked"] = placement.InitialLocked,
        };
    }

    public static JsonObject BuildMapView(CompiledMap map)
    {
        var layers = new JsonArray();
        foreach (var layer in map.Layers)
        {
            layers.Add(new JsonObject
            {
                ["z"] = layer.Z,
                ["name"] = layer.Name,
                ["heightFt"] = layer.HeightFt,
                ["elevationFt"] = layer.ElevationFt,
                ["ground"] = new JsonArray(layer.Ground.Select(value => (JsonNode?)JsonValue.Create((int)value)).ToArray()),
                ["horizontalWalls"] = new JsonArray(layer.HorizontalWalls.Select(value => (JsonNode?)JsonValue.Create((int)value)).ToArray()),
                ["verticalWalls"] = new JsonArray(layer.VerticalWalls.Select(value => (JsonNode?)JsonValue.Create((int)value)).ToArray()),
            });
        }
        return new JsonObject
        {
            ["id"] = map.Id,
            ["version"] = map.Version,
            ["width"] = map.Width,
            ["height"] = map.Height,
            ["tileFt"] = map.TileFt,
            ["diagonal"] = map.Diagonal,
            ["diagonalCorners"] = map.DiagonalCorners,
            ["groundTiles"] = new JsonArray(map.GroundTiles.Select(tile => (JsonNode?)tile.DeepClone()).ToArray()),
            ["wallTiles"] = new JsonArray(map.WallTiles.Select(tile => (JsonNode?)tile.DeepClone()).ToArray()),
            ["layers"] = layers,
        };
    }
}
