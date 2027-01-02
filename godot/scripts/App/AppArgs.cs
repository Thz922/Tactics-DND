using System;
using System.Collections.Generic;
using Godot;

namespace TacticsDnd.App;

/// <summary>命令行参数：通过 Godot 的 `--` 之后传入。</summary>
public sealed class AppArgs
{
    public string? DataDir { get; private set; }
    public string? PackDir { get; private set; }
    public string? DocsDir { get; private set; }
    public string? RulesetsDir { get; private set; }
    public string? Campaign { get; private set; }
    public long? Seed { get; private set; }
    public bool AutoBattle { get; private set; }
    public bool Phase1Smoke { get; private set; }
    public bool Phase2Smoke { get; private set; }
    public bool Phase3Smoke { get; private set; }
    public bool Phase4Smoke { get; private set; }

    public static AppArgs Parse()
    {
        var args = new AppArgs();
        var tokens = new List<string>();
        tokens.AddRange(OS.GetCmdlineUserArgs());
        tokens.AddRange(OS.GetCmdlineArgs());

        for (var i = 0; i < tokens.Count; i++)
        {
            var token = tokens[i];
            string? Next()
            {
                if (i + 1 >= tokens.Count)
                {
                    return null;
                }
                i++;
                return tokens[i];
            }

            switch (token)
            {
                case "--data-dir":
                    args.DataDir = Next() ?? args.DataDir;
                    break;
                case "--pack-dir":
                    args.PackDir = Next() ?? args.PackDir;
                    break;
                case "--docs-dir":
                    args.DocsDir = Next() ?? args.DocsDir;
                    break;
                case "--rulesets-dir":
                    args.RulesetsDir = Next() ?? args.RulesetsDir;
                    break;
                case "--campaign":
                    args.Campaign = Next() ?? args.Campaign;
                    break;
                case "--seed":
                    if (long.TryParse(Next(), out var seed))
                    {
                        args.Seed = seed;
                    }
                    break;
                case "--auto-battle":
                    args.AutoBattle = true;
                    break;
                case "--phase1-smoke":
                    args.Phase1Smoke = true;
                    break;
                case "--phase2-smoke":
                    args.Phase2Smoke = true;
                    break;
                case "--phase3-smoke":
                    args.Phase3Smoke = true;
                    break;
                case "--phase4-smoke":
                    args.Phase4Smoke = true;
                    break;
            }
        }
        return args;
    }
}
