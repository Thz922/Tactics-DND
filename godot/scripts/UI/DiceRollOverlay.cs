using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Godot;
using TacticsDnd.Board;
using TacticsDnd.Content;
using TacticsDnd.Logic;
using TacticsDnd.Models;
using TacticsDnd.Net;

namespace TacticsDnd.UI;

/// <summary>
/// 战斗骰点交互覆盖层（移植 DiceRollOverlay.ts）：顶部紧凑要求值面板 + 投掷者上方悬浮的
/// d20 / 逐项融入加值 / TOTAL / 结果；镜头聚焦检定者到 (50%, 75%) 并在结束后还原。
/// </summary>
public partial class DiceRollOverlay : Control
{
    private const string ScrambleChars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    private const int ScrambleTicks = 36;
    private const int NumberBlock = 8;
    private const int ResultBlock = 2;
    private const int CaptionBlock = 2;
    private const int BonusTagMaxChars = 12;

    private BoardView? _board;
    private GameSession? _session;
    private UiSettings _settings = new();

    private DiceRollPresentation? _presentation;
    private DiceRollSchedule _schedule = DiceRollLogic.RollSchedule(0);
    private DicePanelPlacement _panelPlacement;
    private DiceFloatPlacement _floatPlacement;
    private Vector2 _panelSize;
    private double _elapsedMs;
    private float _scale = 1f;
    private bool _playing;
    private TaskCompletionSource? _done;

    public event Action? ActiveChanged;

    public bool IsPlaying => _playing;

    public void Bind(BoardView board, GameSession session, UiSettings settings)
    {
        _board = board;
        _session = session;
        _settings = settings;
        PixelUi.Fill(this);
        MouseFilter = MouseFilterEnum.Ignore;
        Visible = false;
        SetProcess(true);
    }

    public void UpdateSettings(UiSettings settings)
    {
        _settings = settings;
    }

    private float Scaled(float ms) => Mathf.Round(ms * _scale);

    private string? FactionLookup(string unitId)
    {
        return _session?.Snapshot?.FindUnit(unitId)?.Faction;
    }

    public async Task PlayAsync(JsonObject rollEvent)
    {
        if (_board == null || _session == null) return;
        var scale = (float)_settings.AnimationScale();
        if (scale <= 0f || !_settings.DiceRollInteraction)
        {
            return;
        }
        _scale = scale;
        var presentation = DiceRollLogic.Presentation(rollEvent, FactionLookup);
        _presentation = presentation;
        _schedule = DiceRollLogic.RollSchedule(presentation.Bonuses.Count);

        var viewport = new Vector2(Mathf.Max(1f, Size.X), Mathf.Max(1f, Size.Y));
        _panelSize = DiceRollLogic.GetDicePanelSize(viewport.X);

        var savedScroll = _board.CameraScroll;
        var focusScroll = savedScroll;
        var rollerLocal = _board.UnitLocalCenter(presentation.RollerId);
        Task focusTask = Task.CompletedTask;
        if (rollerLocal != null)
        {
            focusScroll = _board.FocusScrollForLocal(rollerLocal.Value, new Vector2(viewport.X * 0.5f, viewport.Y * 0.75f));
            focusTask = _board.TweenCameraAsync(focusScroll, Scaled(300));
        }

        var blocked = new List<DicePanelRect>();
        var related = new HashSet<string> { presentation.RollerId };
        if (!string.IsNullOrEmpty(presentation.OtherId)) related.Add(presentation.OtherId);
        foreach (var unitId in related)
        {
            var rect = _board.UnitScreenRectAtScroll(unitId, focusScroll);
            if (rect != null)
            {
                blocked.Add(new DicePanelRect(rect.Value.Position.X, rect.Value.Position.Y, rect.Value.Size.X, rect.Value.Size.Y));
            }
        }
        _panelPlacement = DiceRollLogic.ChooseDicePanelPlacement(viewport, _panelSize, blocked);
        var rollerRect = _board.UnitScreenRectAtScroll(presentation.RollerId, focusScroll);
        DicePanelRect? rollerPanelRect = rollerRect != null
            ? new DicePanelRect(rollerRect.Value.Position.X, rollerRect.Value.Position.Y, rollerRect.Value.Size.X, rollerRect.Value.Size.Y)
            : null;
        _floatPlacement = DiceRollLogic.ChooseDiceFloatPlacement(rollerPanelRect, viewport);

        _elapsedMs = 0;
        _playing = true;
        _done = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        Visible = true;
        MouseFilter = MouseFilterEnum.Stop;
        ActiveChanged?.Invoke();
        QueueRedraw();
        var generationDone = _done;
        try
        {
            await generationDone.Task;
        }
        finally
        {
            _playing = false;
            _presentation = null;
            _done = null;
            if (IsInstanceValid(this))
            {
                Visible = false;
                MouseFilter = MouseFilterEnum.Ignore;
                QueueRedraw();
            }
            ActiveChanged?.Invoke();
            try
            {
                await focusTask;
            }
            catch
            {
                // ignore
            }
            if (IsInstanceValid(_board))
            {
                await _board.TweenCameraAsync(savedScroll, Scaled(250));
                _board.SetCameraScroll(savedScroll, clamp: true);
            }
        }
    }

    public void Cancel()
    {
        if (!_playing) return;
        _done?.TrySetResult();
    }

    public override void _Process(double delta)
    {
        if (!_playing) return;
        _elapsedMs += delta * 1000.0;
        var totalScaled = (_schedule.HoldEndMs + DiceRollLogic.FadeOutMs) * _scale;
        if (_elapsedMs >= totalScaled)
        {
            _done?.TrySetResult();
            QueueRedraw();
            return;
        }
        QueueRedraw();
    }

    public override void _Draw()
    {
        if (!_playing || _presentation == null) return;
        var u = (float)(_elapsedMs / Mathf.Max(0.001f, _scale)); // 未缩放的基准时间线
        var p = _presentation;
        var fade = u > _schedule.HoldEndMs
            ? 1f - Mathf.Clamp((u - _schedule.HoldEndMs) / DiceRollLogic.FadeOutMs, 0f, 1f)
            : 1f;
        DrawTopPanel(p, u, fade);
        DrawFloat(p, u, fade);
    }

    private void DrawTopPanel(DiceRollPresentation p, float u, float fade)
    {
        var alpha = Mathf.Clamp((u - _schedule.BoxMs) / 180f, 0f, 1f) * fade;
        if (alpha <= 0f) return;
        var x = _panelPlacement.X;
        var y = _panelPlacement.Y;
        var w = _panelSize.X;
        var h = _panelSize.Y;
        DrawRect(new Rect2(x, y, w, h), new Color(0, 0, 0, 0.72f * alpha));
        DrawRect(new Rect2(x, y, w, h), new Color(0.541f, 0.435f, 0.239f, 0.9f * alpha), false, 2f);
        DrawRect(new Rect2(x + 4, y + 4, w - 8, h - 8), new Color(0.227f, 0.173f, 0.125f, 0.9f * alpha), false, 1f);

        PixelGlyphFont.Draw(this, new Vector2(x + w * 0.5f, y + 22f), p.Title, Color.FromHtml("#e8d5a8"), 2, alpha);

        var labelRuns = new[] { new PopupRun(p.RequiredLabel, Color.FromHtml("#a89573")) };
        var valueRuns = new[] { new PopupRun(p.RequiredText, Colors.White) };
        var labelSize = PixelGlyphFont.Measure(labelRuns, 3);
        var valueSize = PixelGlyphFont.Measure(valueRuns, 6);
        var totalWidth = labelSize.X + 10f + valueSize.X;
        var startX = x + (w - totalWidth) * 0.5f;
        PixelGlyphFont.Draw(this, new Vector2(startX + labelSize.X * 0.5f, y + 62f), labelRuns, 3, alpha);
        PixelGlyphFont.Draw(this, new Vector2(startX + labelSize.X + 10f + valueSize.X * 0.5f, y + 62f), valueRuns, 6, alpha);
    }

    private void DrawFloat(DiceRollPresentation p, float u, float fade)
    {
        var origin = new Vector2(_floatPlacement.X, _floatPlacement.Y);
        var fs = _floatPlacement.Scale;
        Vector2 Map(float lx, float ly) => origin + new Vector2(lx * fs, ly * fs);
        var baseW = DiceRollLogic.FloatBaseWidth;
        var mainY = DiceRollLogic.FloatMainY;

        // 主数字阶段判定
        var scrambleStart = _schedule.ScrambleStartMs;
        var settleMs = _schedule.SettleMs;
        var bonusStart = _schedule.BonusStartMs;
        var bonusesDone = _schedule.BonusesDoneMs;
        var resultMs = _schedule.ResultMs;

        if (u < scrambleStart) return; // 乱码开始前不显示悬浮数字

        // 已完成的加值累计
        var runningTotal = p.D20;
        DiceRollBonus? activeBonus = null;
        var activeBonusIndex = -1;
        float bonusPhase = 0f; // 0 fade, 1 merge
        float bonusProgress = 0f;
        for (var i = 0; i < p.Bonuses.Count; i++)
        {
            var window = _schedule.Bonuses[i];
            if (u >= window.EndMs)
            {
                runningTotal += p.Bonuses[i].Value;
            }
            else if (u >= window.StartMs)
            {
                activeBonus = p.Bonuses[i];
                activeBonusIndex = i;
                if (u < window.FadeEndMs)
                {
                    bonusPhase = 0f;
                    bonusProgress = Mathf.Clamp((u - window.StartMs) / Mathf.Max(1f, window.FadeEndMs - window.StartMs), 0f, 1f);
                }
                else
                {
                    bonusPhase = 1f;
                    bonusProgress = Mathf.Clamp((u - window.FadeEndMs) / Mathf.Max(1f, window.EndMs - window.FadeEndMs), 0f, 1f);
                }
                break;
            }
            else
            {
                break;
            }
        }

        // 主数字文本/颜色/缩放
        var numberColor = Colors.White;
        if (u >= resultMs)
        {
            var lerp = Mathf.Clamp((u - resultMs) / Mathf.Max(1f, 260f), 0f, 1f);
            numberColor = Colors.White.Lerp(p.RollColor, lerp);
        }
        var numberScale = 1f;
        var numberText = DiceRollLogic.DiceRollValueText(runningTotal);
        float jitterX = 0f, jitterY = 0f;
        var drawAlpha = fade;
        if (u < settleMs)
        {
            // 乱码跳动：按 tick 固定伪随机，避免逐帧闪烁
            var settleSpan = Mathf.Max(1f, settleMs - scrambleStart);
            var tickFloat = (u - scrambleStart) / (settleSpan / ScrambleTicks);
            var tick = Mathf.Clamp((int)Mathf.Floor(tickFloat), 0, ScrambleTicks - 1);
            var c0 = ScrambleChars[(tick * 7 + 3) % ScrambleChars.Length];
            var c1 = ScrambleChars[(tick * 13 + 11) % ScrambleChars.Length];
            numberText = $"{c0}{c1}";
            numberColor = Colors.White;
            jitterX = (Hash(tick, 1) - 0.5f) * 6f;
            jitterY = (Hash(tick, 2) - 0.5f) * 10f;
            numberScale = 0.94f + Hash(tick, 3) * 0.12f;
        }
        else if (u < settleMs + 200f)
        {
            var t = Mathf.Clamp((u - settleMs) / Mathf.Max(1f, 200f), 0f, 1f);
            numberScale = 0.5f + 0.5f * EaseOutBack(t);
        }
        else if (jitterX == 0f && jitterY == 0f)
        {
            numberScale = 1f;
        }
        // 加值融入后主数字弹一下
        if (activeBonus == null)
        {
            foreach (var window in _schedule.Bonuses)
            {
                var since = u - window.EndMs;
                if (since >= 0f && since < 180f)
                {
                    var t = since / Mathf.Max(1f, 180f);
                    numberScale = 0.82f + 0.18f * EaseOutBack(t);
                    break;
                }
            }
        }
        var numRuns = new[] { new PopupRun(numberText, numberColor) };
        var numCenter = Map(baseW * 0.5f + jitterX, mainY + jitterY);
        PixelGlyphFont.Draw(this, numCenter, numRuns, NumberBlock, drawAlpha, fs * numberScale);

        // 当前加值标签
        if (activeBonus != null)
        {
            DrawBonusTag(activeBonus, activeBonusIndex, bonusPhase, bonusProgress, fs, origin, baseW, mainY, fade);
        }

        // TOTAL 小标
        var totalAlpha = Mathf.Clamp((u - bonusesDone) / Mathf.Max(1f, 160f), 0f, 1f) * fade;
        if (totalAlpha > 0f)
        {
            PixelGlyphFont.Draw(this, Map(baseW * 0.5f, DiceRollLogic.FloatCaptionY), "TOTAL", Color.FromHtml("#c9b998"), CaptionBlock, totalAlpha, fs);
        }
        // 结果
        var resultAlpha = Mathf.Clamp((u - resultMs) / Mathf.Max(1f, 200f), 0f, 1f) * fade;
        if (resultAlpha > 0f)
        {
            PixelGlyphFont.Draw(this, Map(baseW * 0.5f, DiceRollLogic.FloatResultY), p.ResultText, p.ResultColor, ResultBlock, resultAlpha, fs);
        }
    }

    private void DrawBonusTag(DiceRollBonus bonus, int index, float phase, float progress, float fs, Vector2 origin, float baseW, float mainY, float fade)
    {
        _ = index;
        var label = TruncateLabel(bonus.Label);
        var valueColor = bonus.Value >= 0 ? Color.FromHtml(DiceRollLogic.BonusPositiveHex) : Color.FromHtml(DiceRollLogic.BonusNegativeHex);
        var valueRuns = new[] { new PopupRun(bonus.SignedText, valueColor) };
        var valueTex = PixelGlyphFont.GetTexture(valueRuns, 2);
        var valueSize = valueTex != null ? valueTex.GetSize() : Vector2.Zero;
        var labelSize = TacticsTheme.BodyFont.GetStringSize(label, HorizontalAlignment.Left, -1, 14);
        var labelW = labelSize.X;
        var valueW = valueSize.X;
        var gap = 6f;
        var contentWidth = labelW + gap + valueW;

        float containerX;
        float y;
        float alpha;
        float tagScale;
        if (phase <= 0f)
        {
            var e = EaseOutCubic(progress);
            alpha = progress;
            y = Mathf.Lerp(DiceRollLogic.FloatTagStartY - 8f, DiceRollLogic.FloatTagStartY, e);
            containerX = baseW * 0.5f - contentWidth * 0.5f;
            tagScale = 1f;
        }
        else
        {
            var e = progress * progress; // Cubic.easeIn
            alpha = 1f - progress;
            containerX = Mathf.Lerp(baseW * 0.5f - contentWidth * 0.5f, baseW * 0.5f - contentWidth * 0.55f * 0.5f, e);
            y = Mathf.Lerp(DiceRollLogic.FloatTagStartY, mainY, e);
            tagScale = Mathf.Lerp(1f, 0.55f, e);
        }
        var totalScale = fs * tagScale;
        var fontSize = Mathf.Max(1, Mathf.RoundToInt(14f * totalScale));
        var screenX = origin.X + containerX * fs;
        var screenY = origin.Y + y * fs;
        var outlineColor = new Color(21f / 255f, 15f / 255f, 11f / 255f, alpha * fade);
        DrawString(TacticsTheme.BodyFont, new Vector2(screenX, screenY + 2f * totalScale), label,
            HorizontalAlignment.Left, -1, fontSize, new Color(8f / 255f, 5f / 255f, 3f / 255f, 0.7f * alpha * fade));
        DrawStringOutline(TacticsTheme.BodyFont, new Vector2(screenX, screenY), label,
            HorizontalAlignment.Left, -1, fontSize, Mathf.Max(1, Mathf.RoundToInt(4f * totalScale)), outlineColor);
        DrawString(TacticsTheme.BodyFont, new Vector2(screenX, screenY), label,
            HorizontalAlignment.Left, -1, fontSize, new Color(0.945f, 0.89f, 0.776f, alpha * fade));
        if (valueTex != null)
        {
            var valueCenter = new Vector2(
                origin.X + (containerX + (labelW + gap) * tagScale) * fs + valueW * totalScale * 0.5f,
                screenY);
            var size = valueSize * totalScale;
            DrawTextureRect(valueTex, new Rect2(valueCenter - size * 0.5f, size), false, new Color(1, 1, 1, alpha * fade));
        }
    }

    private static float Hash(int tick, int salt)
    {
        unchecked
        {
            var x = (uint)(tick * 374761393 + salt * 668265263);
            x = (x ^ (x >> 13)) * 1274126177u;
            x ^= x >> 16;
            return (x & 0xFFFFFF) / (float)0x1000000;
        }
    }

    private static float EaseOutCubic(float t)
    {
        var u = 1f - Mathf.Clamp(t, 0f, 1f);
        return 1f - u * u * u;
    }

    private static float EaseOutBack(float t)
    {
        t = Mathf.Clamp(t, 0f, 1f);
        const float c1 = 1.70158f;
        const float c3 = c1 + 1f;
        var u = t - 1f;
        return 1f + c3 * u * u * u + c1 * u * u;
    }

    private static string TruncateLabel(string label)
    {
        var list = new List<string>();
        var enumerator = StringInfo.GetTextElementEnumerator(label);
        while (enumerator.MoveNext()) list.Add(enumerator.GetTextElement());
        if (list.Count <= BonusTagMaxChars) return label;
        return string.Join("", list.GetRange(0, BonusTagMaxChars - 1)) + "…";
    }
}
