using System;
using System.Collections.Generic;
using System.IO;
using Godot;

namespace TacticsDnd.App;

/// <summary>
/// 外置目录解析：命令行参数 → 环境变量 → 源树/可执行文件同级目录 → 用户数据目录。
/// packs/docs/rulesets 不嵌入 PCK 或可执行文件。
/// </summary>
public sealed class ExternalPaths
{
    public string DataDir { get; }
    public string PackDir { get; }
    public string DocsDir { get; }
    public string RulesetsDir { get; }
    public string? RepoRoot { get; }
    public string ExeDir { get; }

    private ExternalPaths(
        string dataDir,
        string packDir,
        string docsDir,
        string rulesetsDir,
        string? repoRoot,
        string exeDir)
    {
        DataDir = dataDir;
        PackDir = packDir;
        DocsDir = docsDir;
        RulesetsDir = rulesetsDir;
        RepoRoot = repoRoot;
        ExeDir = exeDir;
    }

    public static ExternalPaths Resolve(AppArgs args)
    {
        var projectDir = Path.GetFullPath(ProjectSettings.GlobalizePath("res://"))
            .TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
        string? repoRoot = null;
        var parent = Directory.GetParent(projectDir)?.FullName;
        if (parent != null &&
            File.Exists(Path.Combine(projectDir, "project.godot")) &&
            Directory.Exists(Path.Combine(parent, "packs", "builtin", "dnd_5e")))
        {
            repoRoot = parent;
        }

        var exeDir = Path.GetDirectoryName(OS.GetExecutablePath()) ?? AppContext.BaseDirectory;

        var dataDir = args.DataDir;
        if (string.IsNullOrWhiteSpace(dataDir))
        {
            var appData = System.Environment.GetEnvironmentVariable("APPDATA");
            dataDir = string.IsNullOrWhiteSpace(appData)
                ? Path.Combine(Path.GetTempPath(), "com.tactical5e.dev")
                : Path.Combine(appData, "com.tactical5e.dev");
        }
        dataDir = Path.GetFullPath(dataDir);

        var packDir = ResolvePackDir(args, repoRoot, exeDir, dataDir);
        var docsDir = ResolveOptionalDir(args.DocsDir, "TACTICS_DND_DOCS_DIR", "docs", repoRoot, exeDir, dataDir);
        var rulesetsDir = ResolveOptionalDir(args.RulesetsDir, "TACTICS_DND_RULESETS_DIR", "rulesets", repoRoot, exeDir, dataDir);

        return new ExternalPaths(dataDir, packDir, docsDir, rulesetsDir, repoRoot, exeDir);
    }

    private static string ResolvePackDir(AppArgs args, string? repoRoot, string exeDir, string dataDir)
    {
        var explicitValue = args.PackDir;
        if (string.IsNullOrWhiteSpace(explicitValue))
        {
            explicitValue = System.Environment.GetEnvironmentVariable("TACTICS_DND_PACK_DIR");
        }
        if (!string.IsNullOrWhiteSpace(explicitValue))
        {
            var input = Path.GetFullPath(explicitValue.Trim());
            if (File.Exists(Path.Combine(input, "pack.json")))
            {
                return input;
            }
            var underPacks = Path.Combine(input, "packs", "builtin", "dnd_5e");
            if (File.Exists(Path.Combine(underPacks, "pack.json")))
            {
                return underPacks;
            }
            var underBuiltin = Path.Combine(input, "builtin", "dnd_5e");
            if (File.Exists(Path.Combine(underBuiltin, "pack.json")))
            {
                return underBuiltin;
            }
            return input;
        }

        var candidates = new List<string>();
        if (repoRoot != null)
        {
            candidates.Add(Path.Combine(repoRoot, "packs", "builtin", "dnd_5e"));
        }
        candidates.Add(Path.Combine(exeDir, "packs", "builtin", "dnd_5e"));
        candidates.Add(Path.Combine(dataDir, "packs", "builtin", "dnd_5e"));
        foreach (var candidate in candidates)
        {
            if (File.Exists(Path.Combine(candidate, "pack.json")))
            {
                return candidate;
            }
        }
        return candidates[0];
    }

    private static string ResolveOptionalDir(
        string? explicitValue,
        string envName,
        string folderName,
        string? repoRoot,
        string exeDir,
        string dataDir)
    {
        var raw = explicitValue;
        if (string.IsNullOrWhiteSpace(raw))
        {
            raw = System.Environment.GetEnvironmentVariable(envName);
        }
        if (!string.IsNullOrWhiteSpace(raw))
        {
            return Path.GetFullPath(raw.Trim());
        }

        var candidates = new List<string>();
        if (repoRoot != null)
        {
            candidates.Add(Path.Combine(repoRoot, folderName));
        }
        candidates.Add(Path.Combine(exeDir, folderName));
        candidates.Add(Path.Combine(dataDir, folderName));
        foreach (var candidate in candidates)
        {
            if (Directory.Exists(candidate))
            {
                return candidate;
            }
        }
        return candidates[0];
    }

    public string Describe()
    {
        return $"data={DataDir} | packs={PackDir} | docs={DocsDir} | rulesets={RulesetsDir} | repo={RepoRoot ?? "(none)"}";
    }
}
