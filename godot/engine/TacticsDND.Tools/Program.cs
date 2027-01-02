using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using TacticsDND.Content;
using TacticsDND.Core;

namespace TacticsDND.Tools;

public static class Program
{
    private const string DefaultPack = "packs/builtin/dnd_5e";
    private static readonly JsonSerializerOptions PrettyOptions = new()
    {
        WriteIndented = true,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    public static int Main(string[] args)
    {
        Console.OutputEncoding = Encoding.UTF8;
        if (args.Length == 0)
        {
            Console.Error.WriteLine("usage: TacticsDND.Tools <validate-pack [packDir] | map-tiles encode|decode|verify ...>");
            return 1;
        }
        return args[0] switch
        {
            "validate-pack" => RunValidatePack(args),
            "map-tiles" => RunMapTiles(args),
            _ => Fail($"unknown command: {args[0]}"),
        };
    }

    private static int RunValidatePack(string[] args)
    {
        var positional = args.Skip(1).Where(arg => !arg.StartsWith('-')).ToList();
        var packRoot = positional.Count > 0 ? positional[^1] : DefaultPack;
        var result = PackValidator.Validate(packRoot);
        Console.WriteLine(result.ToPrettyJson());
        return result.Ok ? 0 : 1;
    }

    private static int Fail(string message)
    {
        Console.Error.WriteLine($"map-tiles: {message}");
        return 1;
    }

    private static int RunMapTiles(string[] args)
    {
        if (args.Length < 2)
        {
            return Fail("commands: encode | decode | verify");
        }
        var command = args[1];
        var positional = new List<string>();
        string? output = null;
        string? mapPath = null;
        var gzip = false;
        for (var index = 2; index < args.Length; index++)
        {
            var arg = args[index];
            if (arg == "-o")
            {
                output = index + 1 < args.Length ? args[++index] : null;
            }
            else if (arg == "--map")
            {
                mapPath = index + 1 < args.Length ? args[++index] : null;
            }
            else if (arg == "--gzip")
            {
                gzip = true;
            }
            else if (arg.StartsWith('-'))
            {
                return Fail($"unknown option {arg}");
            }
            else
            {
                positional.Add(arg);
            }
        }

        try
        {
            return command switch
            {
                "encode" => Encode(positional, output, gzip),
                "decode" => Decode(positional, output, mapPath),
                "verify" => Verify(positional),
                _ => Fail("commands: encode | decode | verify"),
            };
        }
        catch (Exception error)
        {
            return Fail(error.Message);
        }
    }

    private static JsonObject ReadJsonObject(string path)
    {
        var node = JsJson.Parse(File.ReadAllText(path));
        return node as JsonObject ?? throw new InvalidOperationException($"expected JSON object: {path}");
    }

    private static DefinitionRegistry ObjectsForMap(string mapPath)
    {
        var registry = new DefinitionRegistry();
        var objectsDir = Path.GetFullPath(Path.Combine(Path.GetDirectoryName(mapPath) ?? ".", "..", "objects"));
        if (!Directory.Exists(objectsDir)) return registry;
        foreach (var (_, json) in PackLoader.ReadJsonDirectory(objectsDir))
        {
            var id = J.Str(json, "id");
            if (!string.IsNullOrEmpty(id)) registry.Put(id, json);
        }
        return registry;
    }

    private static (JsonObject Definition, CompiledMap Map) CompiledFromMap(string mapPath)
    {
        var definition = ReadJsonObject(mapPath);
        if (definition["tiles"] is JsonObject)
        {
            throw new InvalidOperationException("encode/verify expects an inline author map (no tiles reference)");
        }
        var map = MapLoader.Compile(definition, ObjectsForMap(mapPath), Path.GetDirectoryName(Path.GetFullPath(mapPath)));
        return (definition, map);
    }

    private static TileCodecInput PlanesInput(CompiledMap map)
    {
        var sortedLayers = map.Layers.OrderBy(layer => layer.Z).ToList();
        return new TileCodecInput
        {
            Width = map.Width,
            Height = map.Height,
            TileFt = map.TileFt,
            GroundTypeCount = map.GroundTiles.Count,
            WallTypeCount = map.WallTiles.Count,
            Layers = sortedLayers.Select(layer => new TileLayerPlanes
            {
                Z = layer.Z,
                Ground = (ushort[])layer.Ground.Clone(),
                Horizontal = (ushort[])layer.HorizontalWalls.Clone(),
                Vertical = (ushort[])layer.VerticalWalls.Clone(),
            }).ToList(),
        };
    }

    private static int Encode(List<string> positional, string? output, bool gzip)
    {
        var mapPath = positional.Count > 0 ? positional[0] : null;
        if (mapPath is null || output is null)
        {
            return Fail("usage: encode <map.json> -o <out.tiles> [--gzip]");
        }
        var (_, map) = CompiledFromMap(mapPath);
        var compression = gzip ? "gzip" : "none";
        var (bytes, hash) = TileCodec.Encode(PlanesInput(map), compression, gzip ? TileCodec.GzipCompress : null);
        File.WriteAllBytes(output, bytes);
        var tiles = new JsonObject
        {
            ["file"] = Path.GetFileName(output),
            ["formatVersion"] = 1,
            ["compression"] = compression,
            ["hash"] = hash,
        };
        var result = new JsonObject
        {
            ["ok"] = true,
            ["output"] = output,
            ["bytes"] = bytes.Length,
            ["hash"] = hash,
            ["tiles"] = tiles,
        };
        Console.WriteLine(result.ToJsonString(PrettyOptions));
        return 0;
    }

    private static JsonObject PlaneToOverlays(ushort[] values, int cols, int rows, IReadOnlyList<string> ids, string valueKey)
    {
        var counts = new Dictionary<int, int>();
        var order = new List<int>();
        foreach (var value in values)
        {
            if (!counts.ContainsKey(value)) order.Add(value);
            counts[value] = counts.TryGetValue(value, out var count) ? count + 1 : 1;
        }
        var baseIndex = 0;
        var best = -1;
        foreach (var value in order)
        {
            var count = counts[value];
            if (count > best)
            {
                best = count;
                baseIndex = value;
            }
        }
        var overlays = new JsonArray();
        for (var y = 0; y < rows; y++)
        {
            var x = 0;
            while (x < cols)
            {
                var value = y * cols + x < values.Length ? (int)values[y * cols + x] : 0;
                if (value == baseIndex)
                {
                    x++;
                    continue;
                }
                var end = x;
                while (end + 1 < cols && values[y * cols + end + 1] == value) end++;
                var overlay = new JsonObject
                {
                    ["from"] = new JsonArray(x, y),
                    ["to"] = new JsonArray(end, y),
                };
                overlay[valueKey] = ids[value];
                overlays.Add(overlay);
                x = end + 1;
            }
        }
        return new JsonObject
        {
            ["base"] = ids[baseIndex],
            ["overlays"] = overlays,
        };
    }

    private static JsonArray PlaneIds(JsonObject definition, string tilesetKey)
    {
        var tileset = J.ObjAt(definition, "tilesets");
        var list = J.ArrAt(tileset, tilesetKey);
        var ids = new JsonArray();
        foreach (var item in list)
        {
            ids.Add(item is JsonObject tile ? J.Str(tile, "id") : "");
        }
        return ids;
    }

    private static int Decode(List<string> positional, string? output, string? mapPathOption)
    {
        var tilesPath = positional.Count > 0 ? positional[0] : null;
        if (tilesPath is null) return Fail("usage: decode <map.tiles> -o <out.json> [--map <map.json>]");
        var mapPath = mapPathOption ?? RegexReplaceTilesSuffix(tilesPath);
        if (!File.Exists(mapPath)) return Fail($"map JSON not found for decode: {mapPath} (pass --map)");
        var definition = ReadJsonObject(mapPath);
        var decoded = TileCodec.Decode(File.ReadAllBytes(tilesPath), TileCodec.GzipDecompress);
        var grid = J.ObjAt(definition, "grid");
        var layers = J.ArrAt(definition, "layers");
        if (decoded.Width != J.Int(grid, "width") ||
            decoded.Height != J.Int(grid, "height") ||
            decoded.TileFt != J.Int(grid, "tileFt") ||
            decoded.Layers.Count != layers.Count)
        {
            return Fail("tile header does not match map JSON");
        }
        var groundIds = PlaneIds(definition, "ground").Select(node => node?.GetValue<string>() ?? "").ToList();
        var wallIds = PlaneIds(definition, "walls").Select(node => node?.GetValue<string>() ?? "").ToList();

        var outLayers = new JsonArray();
        var sorted = layers.OfType<JsonObject>().OrderBy(layer => J.Int(layer, "z")).ToList();
        foreach (var layer in sorted)
        {
            var z = J.Int(layer, "z");
            var planes = decoded.Layers.FirstOrDefault(candidate => candidate.Z == z)
                ?? throw new InvalidOperationException($"decoded tiles missing layer z={z}");
            var clone = (JsonObject)layer.DeepClone();
            clone["ground"] = PlaneToOverlays(planes.Ground, decoded.Width, decoded.Height, groundIds, "tile");
            clone["walls"] = new JsonObject
            {
                ["horizontal"] = PlaneToOverlays(planes.Horizontal, decoded.Width, decoded.Height + 1, wallIds, "wall"),
                ["vertical"] = PlaneToOverlays(planes.Vertical, decoded.Width + 1, decoded.Height, wallIds, "wall"),
            };
            outLayers.Add(clone);
        }
        var outputDefinition = (JsonObject)definition.DeepClone();
        outputDefinition["layers"] = outLayers;
        outputDefinition.Remove("tiles");
        var text = outputDefinition.ToJsonString(PrettyOptions) + "\n";
        if (!string.IsNullOrEmpty(output))
        {
            File.WriteAllText(output, text);
            var summary = new JsonObject
            {
                ["ok"] = true,
                ["output"] = output,
                ["hash"] = decoded.Hash,
            };
            Console.WriteLine(summary.ToJsonString(PrettyOptions));
        }
        else
        {
            Console.Out.Write(text);
        }
        return 0;
    }

    private static string RegexReplaceTilesSuffix(string path)
    {
        return path.EndsWith(".tiles", StringComparison.Ordinal) ? path[..^".tiles".Length] + ".json" : path;
    }

    private static int Verify(List<string> positional)
    {
        var mapPath = positional.Count > 0 ? positional[0] : null;
        if (mapPath is null) return Fail("usage: verify <map.json>");
        var definition = ReadJsonObject(mapPath);
        if (definition["tiles"] is JsonObject manifest)
        {
            var file = J.Str(manifest, "file");
            var tilesPath = Path.Combine(Path.GetDirectoryName(mapPath) ?? ".", file);
            if (!File.Exists(tilesPath)) return Fail($"tile file missing: {tilesPath}");
            var decoded = TileCodec.Decode(File.ReadAllBytes(tilesPath), TileCodec.GzipDecompress);
            var grid = J.ObjAt(definition, "grid");
            var groundTiles = J.ArrAt(J.ObjAt(definition, "tilesets"), "ground");
            var wallTiles = J.ArrAt(J.ObjAt(definition, "tilesets"), "walls");
            var layers = J.ArrAt(definition, "layers");
            var ok =
                decoded.Width == J.Int(grid, "width") &&
                decoded.Height == J.Int(grid, "height") &&
                decoded.TileFt == J.Int(grid, "tileFt") &&
                decoded.GroundTypeCount == groundTiles.Count &&
                decoded.WallTypeCount == wallTiles.Count &&
                decoded.Layers.Count == layers.Count &&
                decoded.Compression == J.Str(manifest, "compression") &&
                decoded.Hash == J.Str(manifest, "hash");
            if (!ok) return Fail("packed tile file does not match map JSON manifest");
            var summary = new JsonObject
            {
                ["ok"] = true,
                ["storage"] = "binary",
                ["hash"] = decoded.Hash,
            };
            Console.WriteLine(summary.ToJsonString(PrettyOptions));
            return 0;
        }
        else
        {
            var (_, map) = CompiledFromMap(mapPath);
            var (_, hash) = TileCodec.Encode(PlanesInput(map), "none");
            var summary = new JsonObject
            {
                ["ok"] = true,
                ["storage"] = "inline",
                ["rleHash"] = hash,
            };
            Console.WriteLine(summary.ToJsonString(PrettyOptions));
            return 0;
        }
    }
}
