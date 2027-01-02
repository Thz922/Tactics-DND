using System;
using System.Collections.Generic;
using System.IO;
using Godot;

namespace TacticsDnd.Logic;

/// <summary>外置资源包资产解析：内容资产键 &lt;packId&gt;:prefix.name → assets/&lt;dir&gt;/&lt;name&gt;.{svg,png,webp}。</summary>
public sealed class PackAssetResolver
{
    private static readonly Dictionary<string, string> PrefixDirs = new()
    {
        ["token"] = "tokens",
        ["tile"] = "tiles",
        ["wall"] = "walls",
        ["bg"] = "backgrounds",
        ["item"] = "items",
        ["object"] = "objects",
        ["spell"] = "spells",
        ["map"] = "maps",
        ["ui"] = "ui",
        ["animation"] = "animations",
        ["area"] = "areas",
        ["condition"] = "conditions",
    };

    private static readonly HashSet<string> KnownCharacterTokens = new()
    {
        "tairitsu", "kokoro", "james_n", "milk_d",
    };

    private readonly string _packDir;
    private readonly Dictionary<string, Texture2D?> _cache = new(StringComparer.Ordinal);

    public PackAssetResolver(string packDir)
    {
        _packDir = packDir;
    }

    public Texture2D? Resolve(string? assetKey)
    {
        if (string.IsNullOrWhiteSpace(assetKey)) return null;
        if (_cache.TryGetValue(assetKey, out var cached)) return cached;

        Texture2D? texture = null;
        var colon = assetKey.IndexOf(':');
        if (colon > 0)
        {
            var prefixAndName = assetKey[(colon + 1)..];
            var dot = prefixAndName.IndexOf('.');
            if (dot > 0)
            {
                var prefix = prefixAndName[..dot];
                var name = prefixAndName[(dot + 1)..];
                if (PrefixDirs.TryGetValue(prefix, out var dir))
                {
                    texture = LoadFromDirectory(Path.Combine(_packDir, "assets", dir), name, prefix == "token" ? 64 : 64);
                }
            }
        }
        _cache[assetKey] = texture;
        return texture;
    }

    public Texture2D? TokenTexture(Models.UnitState unit)
    {
        if (unit.ContentId.StartsWith("dnd_5e.character.", StringComparison.Ordinal))
        {
            var shortName = unit.ContentId["dnd_5e.character.".Length..];
            if (KnownCharacterTokens.Contains(shortName))
            {
                return Resolve($"dnd_5e:token.{shortName}");
            }
        }
        return null;
    }

    public Texture2D? TokenTexture(Models.FogUnitProfile profile)
    {
        if (profile.ContentId.StartsWith("dnd_5e.character.", StringComparison.Ordinal))
        {
            var shortName = profile.ContentId["dnd_5e.character.".Length..];
            if (KnownCharacterTokens.Contains(shortName))
            {
                return Resolve($"dnd_5e:token.{shortName}");
            }
        }
        return null;
    }

    private Texture2D? LoadFromDirectory(string directory, string name, int svgSize)
    {
        if (!Directory.Exists(directory)) return null;
        foreach (var ext in new[] { ".svg", ".png", ".webp" })
        {
            var path = Path.Combine(directory, name + ext);
            if (!File.Exists(path)) continue;
            try
            {
                var image = new Image();
                if (ext == ".svg")
                {
                    var svg = File.ReadAllText(path);
                    var error = image.LoadSvgFromString(svg, svgSize / 16f);
                    if (error != Error.Ok) continue;
                }
                else
                {
                    var error = image.Load(path);
                    if (error != Error.Ok) continue;
                }
                return ImageTexture.CreateFromImage(image);
            }
            catch
            {
                // 资产缺失仅回退程序化绘制。
            }
        }
        return null;
    }
}
