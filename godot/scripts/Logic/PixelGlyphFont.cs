using System;
using System.Collections.Generic;
using System.Text;
using Godot;

namespace TacticsDnd.Logic;

/// <summary>5×7 点阵像素字库 + 1 格深色描边 + 2 格偏移阴影（移植 src/render/pixelLabel.ts）。</summary>
public static class PixelGlyphFont
{
    public const int GlyphWidth = 5;
    public const int GlyphHeight = 7;
    public const int Advance = GlyphWidth + 1;
    public const int Outline = 1;
    public const int Shadow = 2;

    private static readonly Color OutlineColor = new(21f / 255f, 15f / 255f, 11f / 255f, 1f);
    private static readonly Color ShadowColor = new(8f / 255f, 5f / 255f, 3f / 255f, 0.65f);

    private static readonly Dictionary<char, string[]> Glyphs = BuildGlyphs();
    private static readonly Dictionary<string, ImageTexture> Cache = new();
    private const int MaxCacheEntries = 768;

    private static Dictionary<char, string[]> BuildGlyphs()
    {
        var raw = new Dictionary<char, string>
        {
            ['A'] = ".###./#...#/#...#/#####/#...#/#...#/#...#",
            ['B'] = "####./#...#/#...#/####./#...#/#...#/####.",
            ['C'] = ".###./#...#/#..../#..../#..../#...#/.###.",
            ['D'] = "####./#...#/#...#/#...#/#...#/#...#/####.",
            ['E'] = "#####/#..../#..../####./#..../#..../#####",
            ['F'] = "#####/#..../#..../####./#..../#..../#....",
            ['G'] = ".###./#...#/#..../#.###/#...#/#...#/.###.",
            ['H'] = "#...#/#...#/#...#/#####/#...#/#...#/#...#",
            ['I'] = "#####/..#../..#../..#../..#../..#../#####",
            ['J'] = "..###/...#./...#./...#./...#./#..#./.##..",
            ['K'] = "#...#/#..#./#.#../##.../#.#../#..#./#...#",
            ['L'] = "#..../#..../#..../#..../#..../#..../#####",
            ['M'] = "#...#/##.##/#.#.#/#.#.#/#...#/#...#/#...#",
            ['N'] = "#...#/##..#/#.#.#/#..##/#...#/#...#/#...#",
            ['O'] = ".###./#...#/#...#/#...#/#...#/#...#/.###.",
            ['P'] = "####./#...#/#...#/####./#..../#..../#....",
            ['Q'] = ".###./#...#/#...#/#...#/#.#.#/#..#./.##.#",
            ['R'] = "####./#...#/#...#/####./#.#../#..#./#...#",
            ['S'] = ".####/#..../#..../.###./....#/....#/####.",
            ['T'] = "#####/..#../..#../..#../..#../..#../..#..",
            ['U'] = "#...#/#...#/#...#/#...#/#...#/#...#/.###.",
            ['V'] = "#...#/#...#/#...#/#...#/#...#/.#.#./..#..",
            ['W'] = "#...#/#...#/#...#/#.#.#/#.#.#/##.##/#...#",
            ['X'] = "#...#/#...#/.#.#./..#../.#.#./#...#/#...#",
            ['Y'] = "#...#/#...#/.#.#./..#../..#../..#../..#..",
            ['Z'] = "#####/....#/...#./..#../.#.../#..../#####",
            ['a'] = "...../...../.###./....#/.####/#...#/.####",
            ['b'] = "#..../#..../####./#...#/#...#/#...#/####.",
            ['c'] = "...../...../.###./#..../#..../#..../.###.",
            ['d'] = "....#/....#/.####/#...#/#...#/#...#/.####",
            ['e'] = "...../...../.###./#...#/#####/#..../.###.",
            ['f'] = "..##./.#..#/.#.../###../.#.../.#.../.#...",
            ['g'] = "...../...../.####/#...#/#...#/.####/....#",
            ['h'] = "#..../#..../####./#...#/#...#/#...#/#...#",
            ['i'] = "..#../...../.##../..#../..#../..#../.###.",
            ['j'] = "...#./...../..##./...#./...#./#..#./.##..",
            ['k'] = "#..../#..../#..#./#.#../##.../#.#../#..#.",
            ['l'] = ".##../..#../..#../..#../..#../..#../.###.",
            ['m'] = "...../...../##.#./#.#.#/#.#.#/#.#.#/#.#.#",
            ['n'] = "...../...../####./#...#/#...#/#...#/#...#",
            ['o'] = "...../...../.###./#...#/#...#/#...#/.###.",
            ['p'] = "...../...../####./#...#/#...#/####./#....",
            ['q'] = "...../...../.####/#...#/#...#/.####/....#",
            ['r'] = "...../...../#.##./##..#/#..../#..../#....",
            ['s'] = "...../...../.####/#..../.###./....#/####.",
            ['t'] = ".#.../.#.../###../.#.../.#.../.#..#/..##.",
            ['u'] = "...../...../#...#/#...#/#...#/#...#/.####",
            ['v'] = "...../...../#...#/#...#/#...#/.#.#./..#..",
            ['w'] = "...../...../#...#/#.#.#/#.#.#/#.#.#/.#.#.",
            ['x'] = "...../...../#...#/.#.#./..#../.#.#./#...#",
            ['y'] = "...../...../#...#/#...#/.####/....#/.###.",
            ['z'] = "...../...../#####/...#./..#../.#.../#####",
            ['0'] = ".###./#...#/#..##/#.#.#/##..#/#...#/.###.",
            ['1'] = "..#../.##../..#../..#../..#../..#../.###.",
            ['2'] = ".###./#...#/....#/...#./..#../.#.../#####",
            ['3'] = "####./....#/....#/.###./....#/....#/####.",
            ['4'] = "...#./..##./.#.#./#..#./#####/...#./...#.",
            ['5'] = "#####/#..../####./....#/....#/#...#/.###.",
            ['6'] = ".###./#..../#..../####./#...#/#...#/.###.",
            ['7'] = "#####/....#/...#./..#../.#.../.#.../.#...",
            ['8'] = ".###./#...#/#...#/.###./#...#/#...#/.###.",
            ['9'] = ".###./#...#/#...#/.####/....#/....#/.###.",
            ['+'] = "...../..#../..#../#####/..#../..#../.....",
            ['-'] = "...../...../...../#####/...../...../.....",
            ['!'] = "..#../..#../..#../..#../..#../...../..#..",
            ['?'] = ".###./#...#/....#/...#./..#../...../..#..",
            ['.'] = "...../...../...../...../...../.##../.##..",
            [','] = "...../...../...../...../...../..##./.##..",
            [':'] = "...../..#../..#../...../..#../..#../.....",
            ['/'] = "....#/...#./...#./..#../.#.../.#.../#....",
            ['%'] = "##..#/##.#./...#./..#../.#.../.#.##/#..##",
            ['_'] = "...../...../...../...../...../...../#####",
            ['('] = "...#./..#../.#.../.#.../.#.../..#../...#.",
            [')'] = ".#.../..#../...#./...#./...#./..#../.#...",
            ['&'] = ".##../#..#./#.#../.#.../#.#.#/#..#./.##.#",
            ['\''] = "..#../..#../...../...../...../...../.....",
            ['"'] = ".#.#./.#.#./...../...../...../...../.....",
        };
        var result = new Dictionary<char, string[]>();
        foreach (var pair in raw)
        {
            result[pair.Key] = pair.Value.Split('/');
        }
        return result;
    }

    public static bool HasGlyph(char ch) => Glyphs.ContainsKey(ch);

    public static string GlyphPattern(char ch) => Glyphs.TryGetValue(ch, out var rows) ? string.Join("/", rows) : "";

    private static string[] GlyphRows(char ch)
    {
        return Glyphs.TryGetValue(ch, out var rows) ? rows : Glyphs['?'];
    }

    private readonly record struct PixelCell(int X, int Y, Color Color);

    public static Vector2 Measure(IReadOnlyList<PopupRun> runs, int block = 2)
    {
        block = Math.Max(1, block);
        var cursor = 0;
        foreach (var run in runs)
        {
            foreach (var ch in run.Text ?? "")
            {
                cursor += Advance;
            }
        }
        var cols = Math.Max(1, cursor - 1);
        var widthCells = cols + Shadow + Outline; // maxX - minX + 1 = (cols-1+SHADOW) - (-OUTLINE) + 1
        var heightCells = GlyphHeight + Shadow + Outline;
        return new Vector2(widthCells * block, heightCells * block);
    }

    public static Texture2D? GetTexture(IReadOnlyList<PopupRun> runs, int block = 2)
    {
        block = Math.Max(1, block);
        var keyBuilder = new StringBuilder();
        keyBuilder.Append(block).Append('|');
        foreach (var run in runs)
        {
            keyBuilder.Append(run.Color.ToHtml(true)).Append(':').Append(run.Text).Append(';');
        }
        var key = keyBuilder.ToString();
        if (Cache.TryGetValue(key, out var cached) && GodotObject.IsInstanceValid(cached))
        {
            return cached;
        }
        var cells = new List<PixelCell>();
        var cursor = 0;
        var totalChars = 0;
        foreach (var run in runs)
        {
            var text = run.Text ?? "";
            foreach (var ch in text)
            {
                totalChars++;
                if (char.IsWhiteSpace(ch)) { cursor += Advance; continue; }
                var rows = GlyphRows(ch);
                for (var row = 0; row < GlyphHeight; row++)
                {
                    var line = row < rows.Length ? rows[row] : "";
                    for (var col = 0; col < GlyphWidth && col < line.Length; col++)
                    {
                        if (line[col] == '#')
                        {
                            cells.Add(new PixelCell(cursor + col, row, run.Color));
                        }
                    }
                }
                cursor += Advance;
            }
        }
        var cols = Math.Max(1, cursor - 1);
        var minX = -Outline;
        var maxX = cols - 1 + Shadow;
        var minY = -Outline;
        var maxY = GlyphHeight - 1 + Shadow;
        var widthCells = maxX - minX + 1;
        var heightCells = maxY - minY + 1;
        var canvasWidth = widthCells * block;
        var canvasHeight = heightCells * block;
        var image = Image.CreateEmpty(canvasWidth, canvasHeight, false, Image.Format.Rgba8);
        image.Fill(new Color(0, 0, 0, 0));
        if (cells.Count > 0)
        {
            void DrawCell(int x, int y, Color color)
            {
                var px = (x - minX) * block;
                var py = (y - minY) * block;
                for (var dy = 0; dy < block; dy++)
                {
                    for (var dx = 0; dx < block; dx++)
                    {
                        var ix = px + dx;
                        var iy = py + dy;
                        if (ix >= 0 && iy >= 0 && ix < canvasWidth && iy < canvasHeight)
                        {
                            image.SetPixel(ix, iy, color);
                        }
                    }
                }
            }
            foreach (var cell in cells)
            {
                DrawCell(cell.X + Shadow, cell.Y + Shadow, ShadowColor);
            }
            foreach (var cell in cells)
            {
                for (var dy = -Outline; dy <= Outline; dy++)
                {
                    for (var dx = -Outline; dx <= Outline; dx++)
                    {
                        if (dx == 0 && dy == 0) continue;
                        DrawCell(cell.X + dx, cell.Y + dy, OutlineColor);
                    }
                }
            }
            foreach (var cell in cells)
            {
                DrawCell(cell.X, cell.Y, cell.Color);
            }
        }
        var texture = ImageTexture.CreateFromImage(image);
        if (Cache.Count >= MaxCacheEntries)
        {
            // 防止乱码动画产生无限缓存：达到上限时清空后重建。
            Cache.Clear();
        }
        Cache[key] = texture;
        return texture;
    }

    public static Texture2D? GetTexture(string text, Color color, int block = 2)
    {
        return GetTexture(new[] { new PopupRun(text, color) }, block);
    }

    public static void Draw(CanvasItem canvas, Vector2 center, IReadOnlyList<PopupRun> runs, int block = 2, float alpha = 1f, float scale = 1f)
    {
        var texture = GetTexture(runs, block);
        if (texture == null) return;
        var size = texture.GetSize() * scale;
        var rect = new Rect2(center - size * 0.5f, size);
        canvas.DrawTextureRect(texture, rect, false, new Color(1, 1, 1, Mathf.Clamp(alpha, 0f, 1f)));
    }

    public static void Draw(CanvasItem canvas, Vector2 center, string text, Color color, int block = 2, float alpha = 1f, float scale = 1f)
    {
        Draw(canvas, center, new[] { new PopupRun(text, color) }, block, alpha, scale);
    }

    public static void ClearCache()
    {
        Cache.Clear();
    }
}
