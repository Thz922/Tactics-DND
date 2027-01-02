using System;
using System.Collections.Generic;
using System.IO;
using System.Text.Json.Nodes;
using Godot;
using TacticsDnd.Content;
using TacticsDnd.Models;
using TacticsDnd.Net;
using TacticsDnd.UI.Components;

namespace TacticsDnd.UI;

/// <summary>结算界面：统计、幸存者、回放导出、再战一局与最终日志摘要。</summary>
public partial class ResultScreen : Control
{
    private App.App _app = null!;
    private GameSession _session = null!;
    private HBoxContainer _hero = null!;
    private Control _statsSlot = null!;
    private Control _survivorsSlot = null!;
    private Control _exportSlot = null!;
    private Control _logSlot = null!;
    private Control _contentRoot = null!;
    private bool _exportPending;
    private string _exportPath = "";
    private string _exportError = "";

    private BackdropArt? _backdrop;

    public void Initialize(App.App app, GameSession session, bool startHidden = false)
    {
        _app = app;
        _session = session;
        PixelUi.Fill(this);
        var scroll = GetNode<ScrollContainer>("ResultScroll");
        _contentRoot = GetNode<Control>("ResultScroll/ResultContent");
        _hero = GetNode<HBoxContainer>("ResultScroll/ResultContent/ResultHero");
        _statsSlot = GetNode<Control>("ResultScroll/ResultContent/ResultLayout/LeftColumn/StatsSlot");
        _survivorsSlot = GetNode<Control>("ResultScroll/ResultContent/ResultLayout/LeftColumn/SurvivorsSlot");
        _exportSlot = GetNode<Control>("ResultScroll/ResultContent/ResultLayout/RightColumn/ExportSlot");
        _logSlot = GetNode<Control>("ResultScroll/ResultContent/ResultLayout/RightColumn/LogSlot");
        var margin = new MarginContainer
        {
            SizeFlagsHorizontal = SizeFlags.ExpandFill,
        };
        scroll.AddChild(margin);
        scroll.RemoveChild(_contentRoot);
        margin.AddChild(_contentRoot);
        margin.AddThemeConstantOverride("margin_left", 28);
        margin.AddThemeConstantOverride("margin_top", 22);
        margin.AddThemeConstantOverride("margin_right", 28);
        margin.AddThemeConstantOverride("margin_bottom", 24);
        _contentRoot.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        _backdrop = GetNodeOrNull<BackdropArt>("Backdrop");
        if (startHidden)
        {
            _contentRoot.Modulate = new Color(1, 1, 1, 0);
            var baseX = _contentRoot.Position.X;
            _contentRoot.Position = new Vector2(baseX, _contentRoot.Position.Y + 10);
            CallDeferred(nameof(ApplyHiddenOffset));
        }
        else
        {
            RevealContent(app.Settings.ReducedMotion, animate: false);
        }
        _session.Changed += OnSessionChanged;
        TreeExiting += Cleanup;
        if (_session.ReplayRaw == null)
        {
            _session.RequestReplay();
        }
        Refresh();
    }

    private void Cleanup()
    {
        _session.Changed -= OnSessionChanged;
    }

    private void ApplyHiddenOffset()
    {
        // 保持初始下移 10px（父容器布局后位置可能被重置）。
        _contentRoot.Modulate = new Color(1, 1, 1, 0);
    }

    /// <summary>结算过场揭示：幕布淡出同时内容淡入并上移（原 resultContentFade）。</summary>
    public void RevealContent(bool reducedMotion, bool animate = true)
    {
        var duration = reducedMotion ? 0.12 : 0.46;
        if (!animate)
        {
            _contentRoot.Modulate = Colors.White;
            return;
        }
        _contentRoot.Position = new Vector2(_contentRoot.Position.X, _contentRoot.Position.Y + 10f);
        var tween = CreateTween().SetParallel(true).SetTrans(Tween.TransitionType.Cubic).SetEase(Tween.EaseType.Out);
        tween.TweenProperty(_contentRoot, "modulate:a", 1f, duration);
        tween.TweenProperty(_contentRoot, "position:y", _contentRoot.Position.Y - 10f, duration);
    }

    private void OnSessionChanged()
    {
        if (_exportPending && _session.ReplayRaw != null)
        {
            _exportPending = false;
            SaveExport();
        }
        Refresh();
    }

    private void Refresh()
    {
        if (_session == null) return;
        var outcomeValue = _session.Snapshot?.Outcome;
        _backdrop?.SetVariant(outcomeValue == "defeat" ? "result_defeat" : "result");
        BuildHero();
        BuildStats();
        BuildSurvivors();
        BuildExport();
        BuildLog();
    }

    private void BuildHero()
    {
        PixelPanelFactory.ClearChildren(_hero);
        var crest = new PixelCrest { CustomMinimumSize = new Vector2(84, 84) };
        _hero.AddChild(crest);
        var box = PixelUi.VBox(2);
        box.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        box.AddChild(PixelUi.Label("BATTLE CHRONICLE COMPLETE", 11, ThemeTokens.Gold, pixel: true));
        var outcome = _session.Snapshot?.Outcome;
        var title = outcome switch
        {
            "victory" => "胜利",
            "defeat" => "失败",
            "retreat" => "撤退",
            _ => "战斗结束",
        };
        box.AddChild(PixelUi.Title(title, 34, outcome == "victory" ? ThemeTokens.GoldLight : ThemeTokens.Danger));
        box.AddChild(PixelUi.Label(_session.CampaignName.Length > 0 ? _session.CampaignName : "战役", 15, ThemeTokens.ParchmentDim));
        _hero.AddChild(box);
    }

    private void BuildStats()
    {
        PixelPanelFactory.ClearChildren(_statsSlot);
        var damage = 0;
        var healing = 0;
        var spells = 0;
        var deaths = 0;
        var turns = 0;
        var eventCount = _session.EventCount;
        var events = _session.ReplayRaw?["events"] as JsonArray;
        if (events != null)
        {
            eventCount = events.Count;
            foreach (var node in events)
            {
                if (node is not JsonObject ev) continue;
                var kind = JsonUtil.GetString(ev, "kind");
                switch (kind)
                {
                    case "DamageDealt": damage += JsonUtil.GetInt(ev, "amount") ?? 0; break;
                    case "HealingDone": healing += JsonUtil.GetInt(ev, "amount") ?? 0; break;
                    case "SpellCast": spells++; break;
                    case "UnitDied": deaths++; break;
                    case "TurnStarted": turns++; break;
                }
            }
        }
        var grid = new GridContainer { Columns = 3 };
        grid.AddThemeConstantOverride("h_separation", 8);
        grid.AddThemeConstantOverride("v_separation", 8);
        void Stat(string label, string value)
        {
            var panel = new PanelContainer { SizeFlagsHorizontal = Control.SizeFlags.ExpandFill };
            panel.AddThemeStyleboxOverride("panel", TacticsTheme.Box(ThemeTokens.WoodDark, ThemeTokens.WoodLight, 1, 8));
            var box = PixelUi.VBox(2);
            box.AddChild(PixelUi.Label(label, 12, ThemeTokens.ParchmentDim));
            box.AddChild(PixelUi.Label(value, 22, ThemeTokens.GoldLight, pixel: true));
            panel.AddChild(box);
            grid.AddChild(panel);
        }
        Stat("总伤害", damage.ToString());
        Stat("总治疗", healing.ToString());
        Stat("施法次数", spells.ToString());
        Stat("倒下单位", deaths.ToString());
        Stat("回合数", turns.ToString());
        Stat("事件总数", _session.ReplayRaw != null ? eventCount.ToString() : "…");
        var content = PixelUi.VBox(6);
        content.AddChild(grid);
        if (!string.IsNullOrEmpty(_session.ReplayNotice) && _session.ReplayNotice.StartsWith("回放保存失败"))
        {
            content.AddChild(PixelUi.Label(_session.ReplayNotice, 12, ThemeTokens.Danger, wrap: true));
        }
        _statsSlot.AddChild(PixelPanelFactory.Build("战斗统计", content, scrollable: false));
    }

    private void BuildSurvivors()
    {
        PixelPanelFactory.ClearChildren(_survivorsSlot);
        var box = PixelUi.VBox(4);
        var survivors = new List<UnitState>();
        if (_session.Snapshot != null)
        {
            foreach (var unit in _session.Snapshot.Units)
            {
                if (unit.Status == "active") survivors.Add(unit);
            }
        }
        if (survivors.Count == 0)
        {
            box.AddChild(PixelUi.Muted("无单位存活。", 13));
        }
        else
        {
            foreach (var unit in survivors)
            {
                var maxHp = _session.SheetOf(unit.Id)?.MaxHp.Final ?? unit.BaseMaxHp;
                box.AddChild(PixelUi.Label($"{unit.Name}  ·  {(unit.Faction == "party" ? "队伍" : "敌方")} · HP {unit.Hp}/{maxHp}", 14, ThemeTokens.Parchment, wrap: true));
            }
        }
        _survivorsSlot.AddChild(PixelPanelFactory.Build("幸存者", box, scrollable: false));
    }

    private void BuildExport()
    {
        PixelPanelFactory.ClearChildren(_exportSlot);
        var box = PixelUi.VBox(8);
        box.AddChild(PixelUi.Muted("引擎记录了自遭遇开始以来的全部事件与命令步骤；导出为 JSON 文件后可留档或用于后续回放分析。", 12, wrap: true));
        var buttons = new HBoxContainer();
        buttons.AddThemeConstantOverride("separation", 8);
        var export = PixelUi.MakeButton(_exportPending ? "正在导出…" : "导出回放 JSON", ButtonVariant.Primary, 36);
        export.Disabled = _exportPending;
        export.Pressed += ExportReplay;
        buttons.AddChild(export);
        var back = PixelUi.MakeButton("返回主菜单", ButtonVariant.Normal, 36);
        back.Pressed += () => _ = _app.BackToMenu();
        buttons.AddChild(back);
        if (_session.Mode != "join")
        {
            var rematch = PixelUi.MakeButton("再战一局", ButtonVariant.Normal, 36);
            rematch.Pressed += () => _ = _app.Rematch();
            buttons.AddChild(rematch);
        }
        box.AddChild(buttons);
        if (!string.IsNullOrEmpty(_exportPath))
        {
            box.AddChild(PixelUi.Label($"已保存：{_exportPath}", 12, ThemeTokens.Success, wrap: true));
        }
        if (!string.IsNullOrEmpty(_exportError))
        {
            box.AddChild(PixelUi.Label(_exportError, 12, ThemeTokens.Danger, wrap: true));
        }
        if (!string.IsNullOrEmpty(_session.ReplayNotice) && _session.ReplayNotice != "正在获取回放…")
        {
            box.AddChild(PixelUi.Label(_session.ReplayNotice, 12, ThemeTokens.ParchmentDim, wrap: true));
        }
        _exportSlot.AddChild(PixelPanelFactory.Build("导出回放", box, scrollable: false));
    }

    private void ExportReplay()
    {
        if (_session.ReplayRaw == null)
        {
            _exportPending = true;
            _exportError = "";
            _session.RequestReplay();
            Refresh();
            return;
        }
        SaveExport();
        Refresh();
    }

    private void SaveExport()
    {
        if (_session.ReplayRaw == null) return;
        try
        {
            var room = string.IsNullOrEmpty(_session.RoomCode) ? "room" : _session.RoomCode;
            var filteredRoom = ReplayStore.SanitizeToken(room);
            var seed = _session.Seed ?? 0;
            var fileName = $"tactical5e-{filteredRoom}-seed{seed}.json";
            var contents = _session.ReplayRaw.ToJsonString(new System.Text.Json.JsonSerializerOptions { WriteIndented = true });
            _exportPath = ReplayStore.SaveReplay(_app.Paths.DataDir, fileName, contents);
            _exportError = "";
        }
        catch (Exception error)
        {
            _exportError = $"导出失败：{error.Message}";
        }
    }

    private void BuildLog()
    {
        PixelPanelFactory.ClearChildren(_logSlot);
        var box = PixelUi.VBox(2);
        var start = Math.Max(0, _session.Log.Count - 12);
        if (_session.Log.Count == 0)
        {
            box.AddChild(PixelUi.Muted("（暂无日志）", 12));
        }
        else
        {
            for (var i = start; i < _session.Log.Count; i++)
            {
                box.AddChild(PixelUi.Label($"› {_session.Log[i].Text}", 12, ThemeTokens.ParchmentDim, wrap: true));
            }
        }
        _logSlot.AddChild(PixelPanelFactory.Build("最终日志摘要", box, scrollable: false));
    }
}
