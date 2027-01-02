using System;
using System.Collections.Generic;
using Godot;
using TacticsDnd.Models;

namespace TacticsDnd.Board;

/// <summary>程序化 16×16 像素纹理（移植 src/render/pixelArt.ts 的石地/碎石/草地/高草/小径/墙/门/宝箱与四类默认 token）。</summary>
public static class PixelArtTextures
{
    private static readonly Dictionary<string, ImageTexture> Cache = new();

    private static Color Hex(string hex) => Color.FromHtml(hex);

    private static void Fill(Image image, string hex, int x, int y, int w = 1, int h = 1)
    {
        var color = Hex(hex);
        for (var dy = 0; dy < h; dy++)
        {
            for (var dx = 0; dx < w; dx++)
            {
                var px = x + dx;
                var py = y + dy;
                if (px >= 0 && py >= 0 && px < 16 && py < 16)
                {
                    image.SetPixel(px, py, color);
                }
            }
        }
    }

    private static ImageTexture Make(string key, Action<Image> draw)
    {
        if (Cache.TryGetValue(key, out var cached) && GodotObject.IsInstanceValid(cached))
        {
            return cached;
        }
        var image = Image.CreateEmpty(16, 16, false, Image.Format.Rgba8);
        image.Fill(new Color(0, 0, 0, 0));
        draw(image);
        var texture = ImageTexture.CreateFromImage(image);
        Cache[key] = texture;
        return texture;
    }

    private static void DrawStone(Image img)
    {
        Fill(img, "#2b2924", 0, 0, 16, 16);
        Fill(img, "#4a4740", 1, 1, 14, 14);
        Fill(img, "#6a655a", 1, 1, 6, 1);
        Fill(img, "#6a655a", 9, 1, 6, 1);
        Fill(img, "#2b2924", 7, 2, 1, 6);
        Fill(img, "#2b2924", 2, 8, 12, 1);
        Fill(img, "#2b2924", 1, 9, 1, 6);
        Fill(img, "#6a655a", 3, 3, 2, 1);
        Fill(img, "#6a655a", 11, 11, 2, 1);
    }

    private static void DrawRubble(Image img)
    {
        DrawStone(img);
        Fill(img, "#6b5e4b", 3, 4, 4, 3);
        Fill(img, "#8a7a60", 4, 5, 2, 1);
        Fill(img, "#5a4f3e", 9, 8, 4, 4);
        Fill(img, "#9a8868", 10, 9, 2, 1);
        Fill(img, "#4a4032", 5, 11, 3, 2);
    }

    private static void DrawGrass(Image img)
    {
        Fill(img, "#5d7a46", 0, 0, 16, 16);
        Fill(img, "#506b3c", 0, 11, 16, 1);
        Fill(img, "#6d8c52", 3, 4, 1, 4);
        Fill(img, "#6d8c52", 8, 2, 1, 5);
        Fill(img, "#4d663a", 12, 6, 1, 4);
        Fill(img, "#4d663a", 5, 9, 1, 3);
    }

    private static void DrawPath(Image img)
    {
        Fill(img, "#a58a63", 0, 0, 16, 16);
        Fill(img, "#b59a72", 1, 2, 4, 2);
        Fill(img, "#927a55", 8, 5, 4, 2);
        Fill(img, "#b59a72", 3, 9, 5, 2);
        Fill(img, "#8a704d", 10, 12, 4, 1);
        Fill(img, "#c4aa80", 2, 5, 1, 1);
    }

    private static void DrawTallGrass(Image img)
    {
        Fill(img, "#4e6c3e", 0, 0, 16, 16);
        Fill(img, "#6e8f50", 2, 5, 1, 9);
        Fill(img, "#6e8f50", 5, 3, 1, 11);
        Fill(img, "#6e8f50", 8, 6, 1, 8);
        Fill(img, "#6e8f50", 11, 4, 1, 10);
        Fill(img, "#6e8f50", 14, 7, 1, 7);
        Fill(img, "#3c5430", 0, 13, 16, 3);
        Fill(img, "#3c5430", 3, 8, 1, 4);
        Fill(img, "#3c5430", 10, 7, 1, 4);
    }

    private static void DrawWall(Image img)
    {
        Fill(img, "#15130f", 0, 0, 16, 16);
        Fill(img, "#3a352f", 1, 1, 14, 14);
        Fill(img, "#26231e", 0, 5, 16, 1);
        Fill(img, "#26231e", 0, 10, 16, 1);
        Fill(img, "#26231e", 8, 1, 1, 4);
        Fill(img, "#26231e", 4, 6, 1, 4);
        Fill(img, "#26231e", 11, 6, 1, 4);
        Fill(img, "#4f483e", 2, 2, 4, 1);
        Fill(img, "#4f483e", 9, 11, 4, 1);
        Fill(img, "#4f483e", 10, 2, 3, 1);
    }

    private static void DrawDoor(Image img)
    {
        Fill(img, "#241a12", 2, 1, 12, 15);
        Fill(img, "#6b4323", 3, 2, 10, 13);
        Fill(img, "#8a5a30", 4, 3, 3, 11);
        Fill(img, "#4d3018", 7, 3, 1, 11);
        Fill(img, "#c9a23a", 10, 7, 2, 2);
        Fill(img, "#c9a23a", 4, 5, 8, 1);
        Fill(img, "#c9a23a", 4, 11, 8, 1);
    }

    private static void DrawChest(Image img)
    {
        Fill(img, "#241a12", 2, 4, 12, 10);
        Fill(img, "#7a4a22", 3, 5, 10, 8);
        Fill(img, "#9a642f", 3, 5, 10, 3);
        Fill(img, "#c9a23a", 3, 8, 10, 1);
        Fill(img, "#c9a23a", 7, 7, 2, 3);
        Fill(img, "#5a3418", 3, 12, 10, 1);
        Fill(img, "#f0d98a", 8, 8, 1, 1);
    }

    private static void DrawToken(Image img, string body, string accent, string detail)
    {
        Fill(img, "#241a12", 3, 1, 10, 1);
        Fill(img, "#241a12", 2, 2, 12, 2);
        Fill(img, "#241a12", 1, 4, 14, 8);
        Fill(img, "#241a12", 2, 12, 12, 2);
        Fill(img, "#241a12", 3, 14, 10, 1);
        Fill(img, body, 3, 2, 10, 12);
        Fill(img, body, 2, 4, 12, 8);
        Fill(img, accent, 3, 2, 10, 1);
        Fill(img, accent, 2, 12, 12, 1);
        if (detail == "knight")
        {
            Fill(img, "#8a8fa0", 5, 4, 6, 6);
            Fill(img, "#d8dbe5", 6, 5, 2, 1);
            Fill(img, "#241a12", 7, 6, 2, 2);
            Fill(img, "#c9a23a", 5, 2, 6, 1);
            Fill(img, "#8a8fa0", 3, 7, 2, 5);
        }
        else if (detail == "mage")
        {
            Fill(img, "#2e3a66", 4, 2, 8, 3);
            Fill(img, "#46588f", 5, 3, 6, 2);
            Fill(img, "#e8d5a8", 5, 6, 6, 4);
            Fill(img, "#241a12", 6, 7, 1, 1);
            Fill(img, "#241a12", 9, 7, 1, 1);
            Fill(img, "#c9a23a", 11, 5, 2, 6);
            Fill(img, "#d8dbe5", 11, 3, 2, 2);
        }
        else if (detail == "goblin")
        {
            Fill(img, "#7f9a4a", 4, 4, 8, 6);
            Fill(img, "#3c5222", 4, 5, 2, 2);
            Fill(img, "#3c5222", 10, 5, 2, 2);
            Fill(img, "#f0d07a", 5, 7, 2, 1);
            Fill(img, "#f0d07a", 9, 7, 2, 1);
            Fill(img, "#241a12", 6, 9, 4, 1);
            Fill(img, "#c9a23a", 2, 8, 2, 4);
        }
        else
        {
            Fill(img, "#5a1f1f", 4, 4, 8, 6);
            Fill(img, "#d8b48a", 5, 6, 6, 3);
            Fill(img, "#241a12", 6, 7, 1, 1);
            Fill(img, "#241a12", 9, 7, 1, 1);
            Fill(img, "#8a8fa0", 10, 3, 2, 7);
        }
    }

    public static ImageTexture Tile(string key)
    {
        return Make(key, img =>
        {
            switch (key)
            {
                case "tile.rubble": DrawRubble(img); break;
                case "tile.grass": DrawGrass(img); break;
                case "tile.path": DrawPath(img); break;
                case "tile.tall_grass": DrawTallGrass(img); break;
                case "tile.wall": DrawWall(img); break;
                default: DrawStone(img); break;
            }
        });
    }

    public static ImageTexture Object(string key)
    {
        return key == "obj.door" ? Make(key, DrawDoor) : Make("obj.chest", DrawChest);
    }

    public static ImageTexture Unit(string key)
    {
        return key switch
        {
            "unit.knight" => Make(key, img => DrawToken(img, "#3f4d73", "#c9a23a", "knight")),
            "unit.mage" => Make(key, img => DrawToken(img, "#39477a", "#8a8fa0", "mage")),
            "unit.goblin" => Make(key, img => DrawToken(img, "#5d7a3a", "#8a6a2a", "goblin")),
            _ => Make("unit.enemy", img => DrawToken(img, "#7a2e2e", "#d8b48a", "enemy")),
        };
    }

    public static string TileKey(MapGroundTile? tile)
    {
        if (tile == null) return "tile.stone";
        if (!tile.Walkable) return "tile.wall";
        var tags = tile.Tags ?? new List<string>();
        if (tile.Id == "tall_grass" || tags.Contains("tall_grass")) return "tile.tall_grass";
        if (tile.Id == "path" || tags.Contains("path")) return "tile.path";
        if (tile.Id == "grass" || tags.Contains("grass")) return "tile.grass";
        if (tags.Contains("difficult")) return "tile.rubble";
        return "tile.stone";
    }

    public static string ObjectKey(string objectId)
    {
        if (objectId.Contains("door", StringComparison.OrdinalIgnoreCase)) return "obj.door";
        if (objectId.Contains("chest", StringComparison.OrdinalIgnoreCase)) return "obj.chest";
        return "obj.chest";
    }

    public static string UnitKey(string contentId, string name, string faction)
    {
        if (contentId.StartsWith("dnd_5e.character.", StringComparison.Ordinal))
        {
            var shortName = contentId["dnd_5e.character.".Length..];
            if (shortName is "tairitsu" or "kokoro" or "james_n" or "milk_d")
            {
                return "unit.knight";
            }
        }
        var lower = (name ?? "").ToLowerInvariant();
        if (lower.Contains("goblin")) return "unit.goblin";
        if (lower.Contains("mage") || lower.Contains("wizard")) return "unit.mage";
        if (faction == "party") return "unit.knight";
        return "unit.enemy";
    }
}
