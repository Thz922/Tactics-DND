using System;
using System.IO;
using System.Text;

namespace TacticsDnd.Content;

/// <summary>回放保存：写入 &lt;data-dir&gt;/exports/replays/，文件名过滤规则与 Tauri save_replay 一致。</summary>
public static class ReplayStore
{
    public static string SaveReplay(string dataDir, string fileName, string contents)
    {
        var directory = Path.Combine(dataDir, "exports", "replays");
        Directory.CreateDirectory(directory);
        var filtered = new StringBuilder();
        foreach (var ch in fileName)
        {
            if (IsAsciiAlphanumeric(ch) || ch is '-' or '_' or '.')
            {
                filtered.Append(ch);
            }
        }
        var trimmed = filtered.ToString().TrimStart('.');
        string baseName;
        if (trimmed.Length == 0)
        {
            baseName = "replay.json";
        }
        else if (trimmed.EndsWith(".json", StringComparison.Ordinal))
        {
            baseName = trimmed;
        }
        else
        {
            baseName = trimmed + ".json";
        }
        var path = Path.Combine(directory, baseName);
        File.WriteAllText(path, contents, new UTF8Encoding(false));
        return path;
    }

    public static string SanitizeToken(string input)
    {
        var builder = new StringBuilder();
        foreach (var ch in input)
        {
            builder.Append(IsAsciiAlphanumeric(ch) || ch is '-' or '_' ? ch : '_');
        }
        return builder.ToString();
    }

    private static bool IsAsciiAlphanumeric(char ch)
    {
        return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9');
    }
}
