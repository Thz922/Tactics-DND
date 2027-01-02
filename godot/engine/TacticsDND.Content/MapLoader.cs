using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Content;

public static class MapLoader
{
    private sealed class PlaneSpec
    {
        public string Base { get; init; } = "";
        public List<JsonObject> Overlays { get; init; } = new();
    }

    private static (int X, int Y) Pair(JsonNode? node)
    {
        if (node is JsonArray arr && arr.Count >= 2)
        {
            return ((int)J.ToDouble(arr[0]), (int)J.ToDouble(arr[1]));
        }
        return (0, 0);
    }

    private static PlaneSpec ReadPlane(JsonObject? plane)
    {
        var spec = new PlaneSpec
        {
            Base = plane is null ? "" : J.Str(plane, "base"),
            Overlays = new List<JsonObject>(),
        };
        if (plane is not null)
        {
            foreach (var overlay in J.ArrAt(plane, "overlays"))
            {
                if (overlay is JsonObject obj) spec.Overlays.Add(obj);
            }
        }
        return spec;
    }

    private static (int X1, int Y1, int X2, int Y2) OverlayBounds(JsonObject overlay)
    {
        if (overlay.ContainsKey("at"))
        {
            var (x, y) = Pair(overlay["at"]);
            return (x, y, x, y);
        }
        var (x1, y1) = Pair(overlay["from"]);
        var (x2, y2) = Pair(overlay["to"]);
        return (x1, y1, x2, y2);
    }

    private static ushort[] CompilePlane(
        JsonObject? planeNode,
        string field,
        int cols,
        int rows,
        Dictionary<string, int> tileIndex,
        string planeName)
    {
        var data = new ushort[cols * rows];
        var plane = ReadPlane(planeNode);
        if (tileIndex.TryGetValue(plane.Base, out var baseIndex))
        {
            Array.Fill(data, (ushort)baseIndex);
        }
        foreach (var overlay in plane.Overlays)
        {
            if (!tileIndex.TryGetValue(J.Str(overlay, field), out var tile)) continue;
            var (x1, y1, x2, y2) = OverlayBounds(overlay);
            if (x1 > x2 || y1 > y2) continue;
            if (x1 < 0 || y1 < 0 || x2 >= cols || y2 >= rows) continue;
            for (var y = y1; y <= y2; y++)
            {
                for (var x = x1; x <= x2; x++) data[y * cols + x] = (ushort)tile;
            }
        }
        return data;
    }

    private static byte[] CompileLighting(
        JsonObject? groundPlaneNode,
        JsonObject layer,
        ushort[] ground,
        int width,
        int height,
        List<JsonObject> groundTiles,
        HashSet<string> groundIds)
    {
        var data = new byte[width * height];
        Array.Fill(data, (byte)MapContract.LightingIndexOf(J.StrOrNull(layer, "ambientLight")));
        for (var y = 0; y < height; y++)
        {
            for (var x = 0; x < width; x++)
            {
                var index = ground[y * width + x];
                if (index < groundTiles.Count && J.StrOrNull(groundTiles[index], "lighting") is { } lighting)
                {
                    data[y * width + x] = (byte)MapContract.LightingIndexOf(lighting);
                }
            }
        }
        if (groundPlaneNode is null) return data;
        var plane = ReadPlane(groundPlaneNode);
        foreach (var overlay in plane.Overlays)
        {
            var lighting = J.StrOrNull(overlay, "lighting");
            if (lighting is null) continue;
            if (!groundIds.Contains(J.Str(overlay, "tile"))) continue;
            var (x1, y1, x2, y2) = OverlayBounds(overlay);
            if (x1 > x2 || y1 > y2 || x1 < 0 || y1 < 0 || x2 >= width || y2 >= height) continue;
            var level = (byte)MapContract.LightingIndexOf(lighting);
            for (var y = y1; y <= y2; y++)
            {
                for (var x = x1; x <= x2; x++) data[y * width + x] = level;
            }
        }
        return data;
    }

    private static PlacementEdge BoundaryFor(int x, int y, string edge)
    {
        return edge switch
        {
            "N" => new PlacementEdge { Axis = "horizontal", X = x, Y = y },
            "S" => new PlacementEdge { Axis = "horizontal", X = x, Y = y + 1 },
            "W" => new PlacementEdge { Axis = "vertical", X = x, Y = y },
            _ => new PlacementEdge { Axis = "vertical", X = x + 1, Y = y },
        };
    }

    private static bool? NullableBool(JsonNode? node, string key)
    {
        if (node is not JsonObject obj || !obj.TryGetPropertyValue(key, out var value) || value is null) return null;
        return J.Bool(node, key);
    }

    private static bool IsPureTileFileName(string file)
    {
        return file.EndsWith(".tiles", StringComparison.Ordinal) &&
            file.IndexOfAny(new[] { '/', '\\', ':' }) < 0 &&
            file != "." && file != "..";
    }

    private static DecodedTiles LoadExternalTiles(
        JsonObject definition,
        int groundTypeCount,
        int wallTypeCount,
        int layerCount,
        string? mapDirectory,
        Func<string, byte[]>? readTiles)
    {
        var tiles = J.GetObj(definition, "tiles") ?? throw new InvalidOperationException("tiles: expected object");
        var file = J.StrOrNull(tiles, "file") ?? "";
        if (!IsPureTileFileName(file))
            throw new InvalidOperationException($"tiles.file: invalid file name {file}");
        if (J.Int(tiles, "formatVersion") != TileCodec.FormatVersion)
            throw new InvalidOperationException($"tiles.formatVersion: expected {TileCodec.FormatVersion}");
        var compression = J.StrOrNull(tiles, "compression");
        if (compression != "none" && compression != "gzip")
            throw new InvalidOperationException($"tiles.compression: invalid value {compression}");
        var hash = J.StrOrNull(tiles, "hash") ?? "";
        if (hash.Length != 8 || hash.Any(ch => !((ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f'))))
            throw new InvalidOperationException($"tiles.hash: invalid hash {hash}");

        byte[] bytes;
        try
        {
            if (readTiles is not null)
            {
                bytes = readTiles(file);
            }
            else
            {
                if (mapDirectory is null)
                    throw new InvalidOperationException("tiles: no tile file reader configured");
                var path = Path.Combine(mapDirectory, file);
                if (!File.Exists(path)) throw new FileNotFoundException($"tiles: cannot read {file}");
                bytes = File.ReadAllBytes(path);
            }
        }
        catch (Exception error) when (error is not InvalidOperationException)
        {
            throw new InvalidOperationException($"tiles.file: cannot read {file} ({error.Message})", error);
        }

        DecodedTiles decoded;
        try
        {
            decoded = TileCodec.Decode(bytes, TileCodec.GzipDecompress);
        }
        catch (TileCodecException error)
        {
            throw new InvalidOperationException($"tiles: {error.Message}", error);
        }

        var grid = J.GetObj(definition, "grid") ?? new JsonObject();
        if (decoded.Width != J.Int(grid, "width") ||
            decoded.Height != J.Int(grid, "height") ||
            decoded.TileFt != J.Int(grid, "tileFt") ||
            decoded.GroundTypeCount != groundTypeCount ||
            decoded.WallTypeCount != wallTypeCount ||
            decoded.Layers.Count != layerCount)
        {
            throw new InvalidOperationException("tiles: header does not match map metadata");
        }
        if (decoded.Compression != compression)
            throw new InvalidOperationException("tiles: compression does not match map manifest");
        if (decoded.Hash != hash)
            throw new InvalidOperationException($"tiles: hash mismatch (file {decoded.Hash}, manifest {hash})");
        return decoded;
    }

    public static CompiledMap Compile(
        JsonObject definition,
        DefinitionRegistry objects,
        string? mapDirectory = null,
        Func<string, byte[]>? readTiles = null)
    {
        var grid = J.GetObj(definition, "grid") ?? new JsonObject();
        var width = J.Int(grid, "width");
        var height = J.Int(grid, "height");
        var tileFt = J.Int(grid, "tileFt");
        var tilesets = J.GetObj(definition, "tilesets") ?? new JsonObject();
        var groundTiles = J.ArrAt(tilesets, "ground").OfType<JsonObject>().Select(tile => (JsonObject)tile.DeepClone()).ToList();
        var wallTiles = J.ArrAt(tilesets, "walls").OfType<JsonObject>().Select(tile => (JsonObject)tile.DeepClone()).ToList();
        var groundIndex = new Dictionary<string, int>();
        for (var i = 0; i < groundTiles.Count; i++) groundIndex[J.Str(groundTiles[i], "id")] = i;
        var wallIndex = new Dictionary<string, int>();
        for (var i = 0; i < wallTiles.Count; i++) wallIndex[J.Str(wallTiles[i], "id")] = i;

        var rawLayers = J.ArrAt(definition, "layers").OfType<JsonObject>()
            .OrderBy(layer => J.Int(layer, "z"))
            .ToList();
        var external = definition["tiles"] is JsonObject;
        DecodedTiles? decodedTiles = null;
        if (external)
        {
            decodedTiles = LoadExternalTiles(definition, groundTiles.Count, wallTiles.Count, rawLayers.Count, mapDirectory, readTiles);
        }
        var layerElevation = new Dictionary<int, (int HeightFt, int ElevationFt)>();
        var previousElevation = 0;
        foreach (var layer in rawLayers)
        {
            var layerHeight = layer.ContainsKey("heightFt") && layer["heightFt"] is not null ? J.Int(layer, "heightFt") : 10;
            var layerElevationFt = layer.ContainsKey("elevationFt") && layer["elevationFt"] is not null ? J.Int(layer, "elevationFt") : previousElevation;
            previousElevation = layerElevationFt + layerHeight;
            layerElevation[J.Int(layer, "z")] = (layerHeight, layerElevationFt);
        }

        var compiledLayers = new List<CompiledLayer>();
        foreach (var layer in rawLayers)
        {
            var z = J.Int(layer, "z");
            var groundNode = J.GetObj(layer, "ground");
            var wallsNode = J.GetObj(layer, "walls");
            ushort[] ground;
            ushort[] horizontalWalls;
            ushort[] verticalWalls;
            if (external)
            {
                if (layer.ContainsKey("ground") || layer.ContainsKey("walls"))
                    throw new InvalidOperationException($"layers z={z}: inline ground/walls conflict with tiles reference");
                var decodedLayer = decodedTiles!.Layers.FirstOrDefault(candidate => candidate.Z == z)
                    ?? throw new InvalidOperationException($"tiles: missing layer z={z}");
                ground = decodedLayer.Ground;
                horizontalWalls = decodedLayer.Horizontal;
                verticalWalls = decodedLayer.Vertical;
            }
            else
            {
                ground = CompilePlane(groundNode, "tile", width, height, groundIndex, "ground");
                horizontalWalls = CompilePlane(wallsNode is null ? null : J.GetObj(wallsNode, "horizontal"), "wall", width, height + 1, wallIndex, "horizontal");
                verticalWalls = CompilePlane(wallsNode is null ? null : J.GetObj(wallsNode, "vertical"), "wall", width + 1, height, wallIndex, "vertical");
            }
            var lighting = CompileLighting(groundNode, layer, ground, width, height, groundTiles, new HashSet<string>(groundIndex.Keys));
            var (layerHeightFt, layerElevationFt) = layerElevation[z];

            var placements = new List<CompiledPlacement>();
            foreach (var placement in J.ArrAt(layer, "objects").OfType<JsonObject>())
            {
                var objectId = J.Str(placement, "objectId");
                var objectDef = objects.Get(objectId);
                if (objectDef is null) continue;
                var px = J.Int(placement, "x");
                var py = J.Int(placement, "y");
                var edge = J.StrOrNull(placement, "edge");
                var stateNode = J.GetObj(placement, "state");
                var initialStateNode = J.GetObj(objectDef, "initialState");
                var defenses = J.GetObj(objectDef, "defenses") ?? new JsonObject();
                bool? initialOpen = stateNode is not null && stateNode.ContainsKey("open") && stateNode["open"] is not null
                    ? NullableBool(stateNode, "open")
                    : NullableBool(initialStateNode, "open");
                bool? initialLocked = stateNode is not null && stateNode.ContainsKey("locked") && stateNode["locked"] is not null
                    ? NullableBool(stateNode, "locked")
                    : NullableBool(initialStateNode, "locked");
                int? naturalAc = defenses.ContainsKey("naturalAc") && defenses["naturalAc"] is not null ? J.Int(defenses, "naturalAc") : null;
                int? damageThreshold = defenses.ContainsKey("damageThreshold") && defenses["damageThreshold"] is not null ? J.Int(defenses, "damageThreshold") : null;
                var immunities = J.ArrAt(defenses, "immunities").Select(node => J.NodeStr(node)).Where(text => text.Length > 0).ToList();
                placements.Add(new CompiledPlacement
                {
                    Id = J.Str(placement, "id"),
                    ObjectId = objectId,
                    ContentVersion = J.Int(objectDef, "version", 1),
                    Name = J.Str(objectDef, "name"),
                    Z = z,
                    X = px,
                    Y = py,
                    Edge = edge,
                    ObjectType = J.Str(objectDef, "objectType", "other"),
                    OccupiesCell = J.Bool(objectDef, "occupiesCell"),
                    BlocksEdge = J.Bool(objectDef, "blocksEdge"),
                    InitialOpen = initialOpen,
                    InitialLocked = initialLocked,
                    BaseMaxHp = J.Int(defenses, "baseMaxHp"),
                    NaturalAc = naturalAc,
                    Immunities = immunities,
                    Material = J.Str(objectDef, "material"),
                    DamageThreshold = damageThreshold,
                    Boundary = edge is null ? null : BoundaryFor(px, py, edge),
                });
            }

            var spawns = J.ArrAt(layer, "spawns").OfType<JsonObject>().Select(spawn => (JsonObject)spawn.DeepClone()).ToList();
            compiledLayers.Add(new CompiledLayer
            {
                Z = z,
                Name = J.StrOrNull(layer, "name"),
                HeightFt = layerHeightFt,
                ElevationFt = layerElevationFt,
                Width = width,
                Height = height,
                Ground = ground,
                Lighting = lighting,
                HorizontalWalls = horizontalWalls,
                VerticalWalls = verticalWalls,
                Spawns = spawns,
                Placements = placements,
            });
        }

        var layerByZ = compiledLayers.ToDictionary(layer => layer.Z);
        var allPortals = new List<CompiledPortal>();
        foreach (var rawLayer in rawLayers)
        {
            var z = J.Int(rawLayer, "z");
            if (!layerByZ.TryGetValue(z, out var layer)) continue;
            foreach (var rawPortal in J.ArrAt(rawLayer, "portals").OfType<JsonObject>())
            {
                var px = J.Int(rawPortal, "x");
                var py = J.Int(rawPortal, "y");
                var target = J.GetObj(rawPortal, "target") ?? new JsonObject();
                var tx = J.Int(target, "x");
                var ty = J.Int(target, "y");
                var tz = target.ContainsKey("z") && target["z"] is not null ? J.Int(target, "z") : z;
                if (!layerByZ.TryGetValue(tz, out var targetLayer)) continue;
                var cost = rawPortal["cost"]?.DeepClone() ?? JsonValue.Create(0);
                var layerHeight = Math.Abs(targetLayer.ElevationFt - layer.ElevationFt);
                var dxFt = (tx - px) * (double)tileFt;
                var dyFt = (ty - py) * (double)tileFt;
                var dzFt = (double)(targetLayer.ElevationFt - layer.ElevationFt);
                var l2 = JsMath.Hypot(dxFt, dyFt, dzFt);
                var evaluated = PortalCost.Evaluate(cost, layerHeight, l2);
                if (!J.Bool(evaluated, "ok")) continue;
                var compiled = new CompiledPortal
                {
                    Id = J.Str(rawPortal, "id"),
                    FromX = px,
                    FromY = py,
                    FromZ = z,
                    ToX = tx,
                    ToY = ty,
                    ToZ = tz,
                    Cost = cost,
                    CostFt = J.Int(evaluated, "value"),
                };
                layer.Portals.Add(compiled);
                allPortals.Add(compiled);
            }
        }

        return new CompiledMap
        {
            Definition = definition,
            Width = width,
            Height = height,
            TileFt = tileFt,
            Diagonal = J.Str(grid, "diagonal", "flat"),
            DiagonalCorners = J.Str(grid, "diagonalCorners", "blocked"),
            GroundTiles = groundTiles,
            WallTiles = wallTiles,
            Layers = compiledLayers,
            LayerByZ = layerByZ,
            Portals = allPortals,
        };
    }
}
