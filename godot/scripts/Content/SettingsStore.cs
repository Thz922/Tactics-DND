using System;
using System.IO;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace TacticsDnd.Content;

/// <summary>界面设置，字段与 src/state/settings.ts 的 UiSettings 一致，持久化到数据目录 ui-settings.json。</summary>
public sealed class UiSettings
{
    public string AnimationSpeed { get; set; } = "normal";
    public bool ReducedMotion { get; set; }
    public bool ShowCoordinates { get; set; } = true;
    public bool ShowGridBoundary { get; set; } = true;
    public bool ShowHints { get; set; } = true;
    public bool ShowAttackPath { get; set; }
    public bool DiceRollInteraction { get; set; }
    public string PlayerName { get; set; } = "Adventurer";
    /// <summary>临时选项：单人战斗中由玩家操作敌方单位；默认由 AI 行动。</summary>
    public bool PlayerControlsEnemies { get; set; }
    /// <summary>前端调试：单人战斗中暂停自动 AI，改由玩家触发并显示寻路位置权重。</summary>
    public bool ViewAiDecisions { get; set; }

    public double AnimationScale()
    {
        if (ReducedMotion)
        {
            return 0.15;
        }
        return AnimationSpeed switch
        {
            "slow" => 1.35,
            "fast" => 0.55,
            "instant" => 0.0,
            _ => 1.0,
        };
    }
}

public sealed class SettingsStore
{
    private readonly string _path;
    public UiSettings Settings { get; private set; } = new();

    private SettingsStore(string path)
    {
        _path = path;
    }

    public static SettingsStore Load(string dataDir)
    {
        Directory.CreateDirectory(dataDir);
        var store = new SettingsStore(Path.Combine(dataDir, "ui-settings.json"));
        if (!File.Exists(store._path) || !store.LoadFile())
        {
            store.Settings = new UiSettings();
            store.Save();
        }
        return store;
    }

    private bool LoadFile()
    {
        try
        {
            var raw = File.ReadAllText(_path);
            using var document = JsonDocument.Parse(raw);
            var root = document.RootElement;
            if (root.ValueKind != JsonValueKind.Object)
            {
                return false;
            }
            var defaults = new UiSettings();
            var settings = new UiSettings();

            var speed = ReadString(root, "animationSpeed");
            settings.AnimationSpeed = speed is "slow" or "normal" or "fast" or "instant"
                ? speed
                : defaults.AnimationSpeed;
            settings.ReducedMotion = ReadBool(root, "reducedMotion", defaults.ReducedMotion);
            settings.ShowCoordinates = ReadBool(root, "showCoordinates", defaults.ShowCoordinates);
            settings.ShowGridBoundary = ReadBool(root, "showGridBoundary", defaults.ShowGridBoundary);
            settings.ShowHints = ReadBool(root, "showHints", defaults.ShowHints);
            settings.ShowAttackPath = ReadBool(root, "showAttackPath", defaults.ShowAttackPath);
            settings.DiceRollInteraction = ReadBool(root, "diceRollInteraction", defaults.DiceRollInteraction);
            settings.PlayerControlsEnemies = ReadBool(root, "playerControlsEnemies", defaults.PlayerControlsEnemies);
            settings.ViewAiDecisions = ReadBool(root, "viewAiDecisions", defaults.ViewAiDecisions);
            var name = ReadString(root, "playerName");
            settings.PlayerName = name is { Length: > 0 } && name.Trim().Length > 0
                ? name[..Math.Min(32, name.Length)]
                : defaults.PlayerName;
            Settings = settings;
            return true;
        }
        catch
        {
            return false;
        }
    }

    private static string? ReadString(JsonElement root, string name)
    {
        return root.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String
            ? value.GetString()
            : null;
    }

    private static bool ReadBool(JsonElement root, string name, bool fallback)
    {
        if (!root.TryGetProperty(name, out var value))
        {
            return fallback;
        }
        return value.ValueKind switch
        {
            JsonValueKind.True => true,
            JsonValueKind.False => false,
            _ => fallback,
        };
    }

    public void Save()
    {
        Directory.CreateDirectory(Path.GetDirectoryName(_path)!);
        var root = new JsonObject
        {
            ["animationSpeed"] = Settings.AnimationSpeed,
            ["reducedMotion"] = Settings.ReducedMotion,
            ["showCoordinates"] = Settings.ShowCoordinates,
            ["showGridBoundary"] = Settings.ShowGridBoundary,
            ["showHints"] = Settings.ShowHints,
            ["showAttackPath"] = Settings.ShowAttackPath,
            ["diceRollInteraction"] = Settings.DiceRollInteraction,
            ["playerControlsEnemies"] = Settings.PlayerControlsEnemies,
            ["viewAiDecisions"] = Settings.ViewAiDecisions,
            ["playerName"] = Settings.PlayerName,
        };
        var contents = root.ToJsonString(new JsonSerializerOptions { WriteIndented = true });
        var temp = _path + ".tmp";
        File.WriteAllText(temp, contents);
        File.Move(temp, _path, overwrite: true);
    }

    public void Update(Action<UiSettings> mutate)
    {
        mutate(Settings);
        if (string.IsNullOrWhiteSpace(Settings.PlayerName))
        {
            Settings.PlayerName = "Adventurer";
        }
        Settings.PlayerName = Settings.PlayerName.Trim();
        if (Settings.PlayerName.Length > 32)
        {
            Settings.PlayerName = Settings.PlayerName[..32];
        }
        Save();
    }
}
