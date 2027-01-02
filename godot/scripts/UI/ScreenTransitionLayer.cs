using System;
using Godot;
using TacticsDnd.UI.Components;

namespace TacticsDnd.UI;

/// <summary>
/// App 级屏幕过场：开局准备卡移动/宣告/幕布分幕，结算停顿/合幕/揭示。
/// 阶段与时长对齐 src/components/ScreenTransitionLayer.tsx、src/app/useAppFlow.ts。
/// </summary>
public partial class ScreenTransitionLayer : Control
{
    private enum Mode { None, BattleStart, BattleEnd }
    private enum Stage
    {
        None, Intro, AwaitingBoard, CardFade, CurtainOpen,
        EndSettle, EndClosing, EndCovered, EndRevealing,
    }

    private const int SlideDelayMs = 460;
    private const int CardMoveMs = 560;
    private const int AnnounceHoldMs = 620;
    private const int TailGapMs = 2000;
    private const int ReducedSlideMs = 70;
    private const int ReducedMoveMs = 160;
    private const int ReducedHoldMs = 120;

    private TransitionScrim _scrim = null!;
    private TransitionCurtain _curtain = null!;
    private Control _cardHolder = null!;
    private PrepCard _prepCard = null!;

    private Mode _mode = Mode.None;
    private Stage _stage = Stage.None;
    private double _timeMs;
    private double _stageMs;
    private bool _reduced;
    private TransitionTimings _timings;
    private int _transitionId;
    private Rect2? _origin;
    private Rect2 _targetRect;
    private Rect2 _startRect;
    private float _targetHeight;
    private int _slideDelayMs;
    private int _moveMs;
    private int _holdMs;
    private bool _announced;
    private bool _animationNotified;
    private bool _boardReady;
    private bool _coveredNotified;
    private bool _revealNotified;

    private Action<int>? _onAnimationDone;
    private Action<int>? _onStartComplete;
    private Action? _onCovered;
    private Action? _onReveal;
    private Action? _onEndComplete;

    public bool IsActive => _mode != Mode.None;

    public ScreenTransitionLayer()
    {
        SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect);
        MouseFilter = MouseFilterEnum.Stop;
        Visible = false;
        SetProcess(true);
        SetProcessInput(true);
        BuildNodes();
    }

    private void BuildNodes()
    {
        _scrim = new TransitionScrim { MouseFilter = MouseFilterEnum.Ignore };
        _scrim.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect);
        AddChild(_scrim);
        _curtain = new TransitionCurtain { MouseFilter = MouseFilterEnum.Ignore, Visible = false };
        _curtain.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect);
        AddChild(_curtain);
        _cardHolder = new Control { MouseFilter = MouseFilterEnum.Ignore };
        _cardHolder.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect);
        AddChild(_cardHolder);
        _prepCard = new PrepCard(PrepCardMode.Announce)
        {
            MouseFilter = MouseFilterEnum.Ignore,
        };
        _cardHolder.AddChild(_prepCard);
        _prepCard.Visible = false;
    }

    public override void _Ready()
    {
        SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect);
        Resized += OnResized;
    }

    private void OnResized()
    {
        if (_mode == Mode.BattleStart && _stage == Stage.Intro)
        {
            RecomputeTargetRect();
        }
    }

    public override void _Input(InputEvent @event)
    {
        if (_mode == Mode.None) return;
        if (@event is InputEventKey or InputEventMouseButton or InputEventMouseMotion or InputEventJoypadButton)
        {
            GetViewport().SetInputAsHandled();
        }
    }

    // ---------------- Battle Start ----------------

    public void ShowBattleStart(
        int transitionId,
        PrepCardData data,
        Rect2? origin,
        bool reducedMotion,
        bool decode,
        Action<int> onAnimationDone,
        Action<int> onStartComplete)
    {
        ResetInternal();
        _mode = Mode.BattleStart;
        _stage = Stage.Intro;
        _timeMs = 0;
        _stageMs = 0;
        _transitionId = transitionId;
        _origin = origin;
        _reduced = reducedMotion;
        _timings = TransitionTimings.For(reducedMotion);
        _onAnimationDone = onAnimationDone;
        _onStartComplete = onStartComplete;
        _slideDelayMs = reducedMotion ? ReducedSlideMs : SlideDelayMs;
        _moveMs = reducedMotion ? ReducedMoveMs : CardMoveMs;
        _holdMs = reducedMotion ? ReducedHoldMs : AnnounceHoldMs;
        _announced = false;
        _animationNotified = false;
        _boardReady = false;
        _scrim.Modulate = new Color(1, 1, 1, 0);
        _curtain.Visible = false;
        _curtain.Open = 0;
        _curtain.Modulate = new Color(1, 1, 1, 1);
        _cardHolder.Visible = true;
        _cardHolder.Modulate = new Color(1, 1, 1, 1);
        _prepCard.Visible = true;
        _prepCard.Modulate = new Color(1, 1, 1, 1);
        _prepCard.SetReducedMotion(reducedMotion);
        _prepCard.SetAnnouncing(false, reducedMotion);
        _prepCard.SetContent(data, decode);
        _prepCard.SetAnnouncing(false, reducedMotion);
        Visible = true;
        RecomputeTargetRect();
        _startRect = origin.HasValue && origin.Value.Size.X > 1 && origin.Value.Size.Y > 1
            ? origin.Value
            : _targetRect;
        _prepCard.Position = _startRect.Position;
        _prepCard.Size = _startRect.Size;
    }

    public void UpdateBattleCard(PrepCardData data, bool decode)
    {
        if (_mode != Mode.BattleStart) return;
        _prepCard.SetContent(data, decode);
        RecomputeTargetRect();
    }

    private void RecomputeTargetRect()
    {
        var w = Mathf.Clamp(Size.X - 48f, 360f, 560f);
        _prepCard.Size = new Vector2(w, 1);
        var h = Mathf.Max(220f, _prepCard.GetCombinedMinimumSize().Y);
        _targetHeight = h;
        _targetRect = new Rect2((Size.X - w) * 0.5f, (Size.Y - h) * 0.5f, w, h);
        if (_mode == Mode.BattleStart && _stage == Stage.AwaitingBoard)
        {
            // 等待阶段卡片已居中
            _prepCard.Size = new Vector2(w, h);
            _prepCard.Position = _targetRect.Position;
        }
    }

    /// <summary>App 已切到战斗界面，幕布落下遮住后方，等待棋盘首帧。</summary>
    public void MarkAwaitingBoard()
    {
        if (_mode != Mode.BattleStart) return;
        _stage = Stage.AwaitingBoard;
        _stageMs = 0;
        _curtain.Visible = true;
        _curtain.Open = 0;
        _curtain.Modulate = new Color(1, 1, 1, 1);
        _prepCard.Size = new Vector2(_targetRect.Size.X, _targetHeight);
        _prepCard.Position = _targetRect.Position;
        _scrim.Modulate = new Color(1, 1, 1, 1);
        if (_boardReady)
        {
            _stage = Stage.CardFade;
            _stageMs = 0;
        }
    }

    public void NotifyBoardReady()
    {
        if (_mode != Mode.BattleStart) return;
        _boardReady = true;
        if (_stage == Stage.AwaitingBoard)
        {
            _stage = Stage.CardFade;
            _stageMs = 0;
        }
    }

    // ---------------- Battle End ----------------

    public void ShowBattleEnd(bool reducedMotion, Action onCovered, Action onReveal, Action onEndComplete)
    {
        ResetInternal();
        _mode = Mode.BattleEnd;
        _stage = Stage.EndSettle;
        _stageMs = 0;
        _reduced = reducedMotion;
        _timings = TransitionTimings.For(reducedMotion);
        _onCovered = onCovered;
        _onReveal = onReveal;
        _onEndComplete = onEndComplete;
        _coveredNotified = false;
        _revealNotified = false;
        _curtain.Visible = true;
        _curtain.Open = 1;
        _curtain.Modulate = new Color(1, 1, 1, 0);
        _scrim.Visible = false;
        _cardHolder.Visible = false;
        Visible = true;
    }

    public void CancelAll()
    {
        ResetInternal();
    }

    private void ResetInternal()
    {
        _mode = Mode.None;
        _stage = Stage.None;
        _timeMs = 0;
        _stageMs = 0;
        Visible = false;
        _onAnimationDone = null;
        _onStartComplete = null;
        _onCovered = null;
        _onReveal = null;
        _onEndComplete = null;
        _prepCard.Visible = false;
        _prepCard.SetAnnouncing(false, true);
        _cardHolder.Visible = false;
        _curtain.Visible = false;
        _scrim.Visible = false;
        _scrim.Modulate = new Color(1, 1, 1, 0);
        _curtain.Modulate = new Color(1, 1, 1, 1);
        _curtain.Open = 0;
        _boardReady = false;
        _announced = false;
        _animationNotified = false;
    }

    public override void _Process(double delta)
    {
        if (_mode == Mode.None) return;
        var ms = delta * 1000.0;
        _stageMs += ms;
        switch (_mode)
        {
            case Mode.BattleStart:
                ProcessBattleStart(ms);
                break;
            case Mode.BattleEnd:
                ProcessBattleEnd(ms);
                break;
        }
    }

    private void ProcessBattleStart(double ms)
    {
        switch (_stage)
        {
            case Stage.Intro:
            {
                _timeMs += ms;
                var slideStart = _slideDelayMs;
                var slideEnd = _slideDelayMs + _moveMs;
                float scrimTarget = _timeMs >= slideStart ? 1f : 0f;
                var scrimStart = slideStart;
                var scrimU = Mathf.Clamp((float)((_timeMs - scrimStart) / 280.0), 0f, 1f);
                _scrim.Visible = true;
                _scrim.Modulate = new Color(1, 1, 1, scrimTarget <= 0f ? 0f : scrimU);
                if (_timeMs < slideStart)
                {
                    _startRect = _origin.HasValue && _origin.Value.Size.X > 1 && _origin.Value.Size.Y > 1
                        ? _origin.Value
                        : _targetRect;
                    _prepCard.Position = _startRect.Position;
                    _prepCard.Size = _startRect.Size;
                }
                else if (_timeMs < slideEnd)
                {
                    var u = (float)((_timeMs - slideStart) / Math.Max(1.0, _moveMs));
                    var e = CubicBezier(0.2f, 0.8f, 0.2f, 1f, u);
                    var start = _origin.HasValue && _origin.Value.Size.X > 1 && _origin.Value.Size.Y > 1
                        ? _origin.Value
                        : _targetRect;
                    _startRect = start;
                    var rect = LerpRect(start, _targetRect, e);
                    _prepCard.Position = rect.Position;
                    _prepCard.Size = rect.Size;
                }
                else
                {
                    _prepCard.Position = _targetRect.Position;
                    _prepCard.Size = _targetRect.Size;
                    if (!_announced)
                    {
                        _announced = true;
                        _prepCard.SetAnnouncing(true, _reduced);
                    }
                }
                if (!_animationNotified && _timeMs >= slideEnd + _holdMs + TailGapMs)
                {
                    _animationNotified = true;
                    _onAnimationDone?.Invoke(_transitionId);
                }
                break;
            }
            case Stage.AwaitingBoard:
                // 卡片保持在中央，幕布已合拢遮住后方战斗。
                break;
            case Stage.CardFade:
            {
                var u = Mathf.Clamp((float)(_stageMs / Mathf.Max(1, _timings.CardFade)), 0f, 1f);
                _cardHolder.Modulate = new Color(1, 1, 1, 1f - u);
                _scrim.Modulate = new Color(1, 1, 1, 1f - u);
                if (_stageMs >= _timings.CardFade)
                {
                    _cardHolder.Visible = false;
                    _scrim.Visible = false;
                    _stage = Stage.CurtainOpen;
                    _stageMs = 0;
                }
                break;
            }
            case Stage.CurtainOpen:
            {
                var u = Mathf.Clamp((float)(_stageMs / Mathf.Max(1, _timings.CurtainOpen)), 0f, 1f);
                _curtain.Open = CubicBezier(0.22f, 0.8f, 0.28f, 1f, u);
                if (_stageMs >= _timings.CurtainOpen)
                {
                    var id = _transitionId;
                    var done = _onStartComplete;
                    ResetInternal();
                    done?.Invoke(id);
                }
                break;
            }
        }
    }

    private void ProcessBattleEnd(double ms)
    {
        switch (_stage)
        {
            case Stage.EndSettle:
                if (_stageMs >= _timings.ResultSettle)
                {
                    _stage = Stage.EndClosing;
                    _stageMs = 0;
                    _curtain.Visible = true;
                    _curtain.Modulate = new Color(1, 1, 1, 1);
                    _curtain.Open = 1;
                }
                break;
            case Stage.EndClosing:
            {
                var u = Mathf.Clamp((float)(_stageMs / Mathf.Max(1, _timings.CurtainClose)), 0f, 1f);
                _curtain.Open = 1f - CubicBezier(0.22f, 0.8f, 0.28f, 1f, u);
                if (_stageMs >= _timings.CurtainClose)
                {
                    _curtain.Open = 0;
                    if (!_coveredNotified)
                    {
                        _coveredNotified = true;
                        _onCovered?.Invoke();
                    }
                    _stage = Stage.EndCovered;
                    _stageMs = 0;
                }
                break;
            }
            case Stage.EndCovered:
                if (_stageMs >= _timings.ResultCovered)
                {
                    _stage = Stage.EndRevealing;
                    _stageMs = 0;
                    if (!_revealNotified)
                    {
                        _revealNotified = true;
                        _onReveal?.Invoke();
                    }
                }
                break;
            case Stage.EndRevealing:
            {
                var u = Mathf.Clamp((float)(_stageMs / Mathf.Max(1, _timings.CurtainFadeOut)), 0f, 1f);
                _curtain.Modulate = new Color(1, 1, 1, 1f - u);
                var total = Math.Max(_timings.CurtainFadeOut, _timings.ResultContentFade);
                if (_stageMs >= total)
                {
                    var done = _onEndComplete;
                    ResetInternal();
                    done?.Invoke();
                }
                break;
            }
        }
    }

    private static Rect2 LerpRect(Rect2 a, Rect2 b, float t)
    {
        return new Rect2(
            a.Position.Lerp(b.Position, t),
            a.Size.Lerp(b.Size, t));
    }

    /// <summary>CSS cubic-bezier(x1,y1,x2,y2) 的 Y(x) 求值（二分求解参数 t）。</summary>
    public static float CubicBezier(float x1, float y1, float x2, float y2, float x)
    {
        x = Mathf.Clamp(x, 0f, 1f);
        if (x <= 0f) return 0f;
        if (x >= 1f) return 1f;
        var lo = 0f;
        var hi = 1f;
        for (var i = 0; i < 24; i++)
        {
            var mid = (lo + hi) * 0.5f;
            var bx = BezierAxis(mid, x1, x2);
            if (bx < x) lo = mid; else hi = mid;
        }
        return BezierAxis((lo + hi) * 0.5f, y1, y2);
    }

    private static float BezierAxis(float t, float p1, float p2)
    {
        var mt = 1f - t;
        return 3f * mt * mt * t * p1 + 3f * mt * t * t * p2 + t * t * t;
    }
}

/// <summary>开局暗色遮罩：径向金光 + 深色底。</summary>
public partial class TransitionScrim : Control
{
    public override void _Draw()
    {
        var w = Size.X;
        var h = Size.Y;
        if (w <= 0 || h <= 0) return;
        DrawRect(new Rect2(0, 0, w, h), new Color(9f / 255f, 6f / 255f, 4f / 255f, 0.9f));
        var center = new Vector2(w * 0.5f, h * 0.45f);
        var radius = Mathf.Sqrt(w * w + h * h) * 0.33f;
        var color = new Color(0.788f, 0.635f, 0.227f, 0.16f);
        const int rings = 20;
        for (var i = rings; i >= 1; i--)
        {
            var alpha = color.A * (2f * i - 1f) / (rings * rings);
            DrawCircle(center, radius * i / rings, new Color(color.R, color.G, color.B, alpha));
        }
    }
}

/// <summary>两半幕布：Open=0 合拢，Open=1 向两侧分开；中缝带金色渐变线。</summary>
public partial class TransitionCurtain : Control
{
    private float _open;

    public float Open
    {
        get => _open;
        set
        {
            if (Mathf.Abs(_open - value) < 0.0005f) return;
            _open = value;
            QueueRedraw();
        }
    }

    public override void _Draw()
    {
        var w = Size.X;
        var h = Size.Y;
        if (w <= 0 || h <= 0) return;
        var half = w * 0.5f + 1f;
        var offset = _open * (w * 0.5f + 2f);
        DrawHalf(new Rect2(-offset, 0, half, h), w, h, true, offset);
        DrawHalf(new Rect2(w * 0.5f + offset, 0, half, h), w, h, false, offset);
    }

    private void DrawHalf(Rect2 rect, float w, float h, bool left, float offset)
    {
        // 竖向渐变 #241a12 → #0b0806
        var top = Color.FromHtml("#241a12");
        var bottom = Color.FromHtml("#0b0806");
        const int bands = 24;
        for (var i = 0; i < bands; i++)
        {
            var t = (i + 0.5f) / bands;
            DrawRect(new Rect2(rect.Position.X, h * i / bands, rect.Size.X, h / bands + 1f), top.Lerp(bottom, t));
        }
        // 竖纹 rgba(255,255,255,0.025) 2px/12px
        for (var x = rect.Position.X; x < rect.Position.X + rect.Size.X; x += 12f)
        {
            var x0 = Mathf.Max(rect.Position.X, x);
            var x1 = Mathf.Min(rect.Position.X + rect.Size.X, x + 2f);
            if (x1 > x0)
            {
                DrawRect(new Rect2(x0, 0, x1 - x0, h), new Color(1, 1, 1, 0.025f));
            }
        }
        // 左半右缘金色中缝 2px（随幕布移动）
        if (left)
        {
            var seamX = rect.Position.X + rect.Size.X - 2f;
            var stops = new[]
            {
                (0f, new Color(0.788f, 0.635f, 0.227f, 0f)),
                (0.18f, new Color(0.788f, 0.635f, 0.227f, 0.72f)),
                (0.5f, new Color(0.788f, 0.635f, 0.227f, 0.72f)),
                (0.82f, new Color(0.788f, 0.635f, 0.227f, 0.72f)),
                (1f, new Color(0.788f, 0.635f, 0.227f, 0f)),
            };
            const int seamBands = 20;
            for (var i = 0; i < seamBands; i++)
            {
                var t = (i + 0.5f) / seamBands;
                Color c = stops[^1].Item2;
                for (var k = 0; k < stops.Length - 1; k++)
                {
                    if (t >= stops[k].Item1 && t <= stops[k + 1].Item1)
                    {
                        var u = (t - stops[k].Item1) / (stops[k + 1].Item1 - stops[k].Item1);
                        c = stops[k].Item2.Lerp(stops[k + 1].Item2, u);
                        break;
                    }
                }
                DrawRect(new Rect2(seamX, h * i / seamBands, 2, h / seamBands + 1f), c);
            }
        }
    }
}
