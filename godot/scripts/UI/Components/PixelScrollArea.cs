using System;
using Godot;

namespace TacticsDnd.UI.Components;

/// <summary>
/// 隐藏原生滚动条的滚动区域：本身即 ScrollContainer（滚轮/触控板原生滚动、场景节点路径不变），
/// 最上层 9px 轨道自绘矩形 thumb（最小 24px），支持拖动与轨道点击跳转，不占布局宽度。
/// 对应原 src/components/PixelScrollArea.tsx。
/// </summary>
public partial class PixelScrollArea : ScrollContainer
{
    public const float TrackWidth = 9f;
    public const float MinThumbPx = 24f;

    private ScrollOverlay? _overlay;

    /// <summary>是否绘制 overlay 轨道/thumb（检查器等区域按原样式隐藏轨道但保留滚轮）。</summary>
    public bool ShowTrack { get; set; } = true;

    /// <summary>兼容旧调用：返回自身 ScrollContainer。</summary>
    public ScrollContainer Viewport => this;

    public PixelScrollArea()
    {
        HorizontalScrollMode = ScrollMode.Disabled;
        VerticalScrollMode = ScrollMode.ShowNever;
        SizeFlagsHorizontal = SizeFlags.ExpandFill;
        SizeFlagsVertical = SizeFlags.ExpandFill;
        _overlay = new ScrollOverlay(this)
        {
            TopLevel = true,
            MouseFilter = MouseFilterEnum.Ignore,
            ClipContents = true,
        };
        AddChild(_overlay);
        SetProcess(true);
    }

    public override void _Ready()
    {
        TreeEntered += SyncOverlay;
        Resized += SyncOverlay;
        CallDeferred(nameof(SyncOverlay));
    }

    private void SyncOverlay()
    {
        if (_overlay == null) return;
        _overlay.GlobalPosition = GlobalPosition;
        _overlay.Size = Size;
        _overlay.Visible = IsVisibleInTree();
    }

    public override void _Process(double delta)
    {
        if (_overlay == null) return;
        if (_overlay.GetIndex() != GetChildCount() - 1)
        {
            MoveChild(_overlay, GetChildCount() - 1);
        }
        _overlay.Visible = IsVisibleInTree();
        if (!_overlay.Visible) return;
        var target = GlobalPosition;
        if (_overlay.GlobalPosition != target || _overlay.Size != Size)
        {
            _overlay.GlobalPosition = target;
            _overlay.Size = Size;
        }
    }

    public void AddContent(Control content, bool expandHorizontal = true)
    {
        if (expandHorizontal)
        {
            content.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        }
        AddChild(content);
    }

    public void SetContent(Control content, bool expandHorizontal = true)
    {
        foreach (var child in GetChildren())
        {
            if (child == _overlay) continue;
            RemoveChild(child);
            child.QueueFree();
        }
        AddContent(content, expandHorizontal);
    }

    public ScrollBarMetrics VerticalMetrics()
    {
        var client = Size.Y;
        var bar = GetVScrollBar();
        var scrollSize = bar.MaxValue;
        var range = scrollSize - bar.Page;
        if (client <= 0 || range <= 1)
        {
            return ScrollBarMetrics.Empty;
        }
        var size = Mathf.Min(client, Mathf.Max(MinThumbPx, (float)(client / scrollSize * client)));
        var offset = (float)(Mathf.Clamp(bar.Value, 0, range) / range * (client - size));
        return new ScrollBarMetrics(true, size, offset, (float)range, client);
    }

    public void ScrollToOffset(float offset)
    {
        var vbar = GetVScrollBar();
        vbar.Value = offset;
    }

    public void ScrollBy(float delta)
    {
        ScrollToOffset((float)GetVScrollBar().Value + delta);
    }

    public void SetScrollFraction(float fraction)
    {
        var metrics = VerticalMetrics();
        if (!metrics.Visible) return;
        ScrollToOffset(Mathf.Clamp(fraction, 0f, 1f) * metrics.ScrollRange);
    }

    public readonly record struct ScrollBarMetrics(bool Visible, float Size, float Offset, float ScrollRange, float ClientSize)
    {
        public static readonly ScrollBarMetrics Empty = new(false, 0f, 0f, 0f, 0f);
    }

    private sealed partial class ScrollOverlay : Control
    {
        private readonly PixelScrollArea _area;
        private Gutter? _gutter;
        private ScrollBarMetrics _last = ScrollBarMetrics.Empty;

        public ScrollOverlay(PixelScrollArea area)
        {
            _area = area;
            SetProcess(true);
        }

        public override void _Ready()
        {
            _gutter = new Gutter(_area);
            AddChild(_gutter);
            _gutter.SetAnchorsAndOffsetsPreset(LayoutPreset.TopRight);
            _gutter.AnchorBottom = 1f;
            _gutter.OffsetLeft = -PixelScrollArea.TrackWidth;
            _gutter.OffsetTop = 0;
            _gutter.OffsetRight = 0;
            _gutter.OffsetBottom = 0;
            _gutter.SizeFlagsHorizontal = SizeFlags.ShrinkEnd;
        }

        public override void _Process(double delta)
        {
            if (_gutter == null) return;
            if (!_area.ShowTrack)
            {
                _gutter.Visible = false;
                _gutter.MouseFilter = MouseFilterEnum.Ignore;
                return;
            }
            var metrics = _area.VerticalMetrics();
            if (metrics.Visible != _last.Visible || Mathf.Abs(metrics.Size - _last.Size) > 0.25f ||
                Mathf.Abs(metrics.Offset - _last.Offset) > 0.25f ||
                Mathf.Abs(metrics.ClientSize - _last.ClientSize) > 0.5f)
            {
                _last = metrics;
                _gutter.Visible = metrics.Visible;
                _gutter.MouseFilter = metrics.Visible ? MouseFilterEnum.Stop : MouseFilterEnum.Ignore;
                _gutter.QueueRedraw();
            }
        }

        private sealed partial class Gutter : Control
        {
            private readonly PixelScrollArea _area;
            private bool _dragging;
            private float _dragStartY;
            private float _dragStartScroll;
            private float _dragThumbRange;
            private float _dragScrollRange;
            private bool _hoverThumb;
            private ScrollBarMetrics _metrics = ScrollBarMetrics.Empty;

            public Gutter(PixelScrollArea area)
            {
                _area = area;
                MouseFilter = MouseFilterEnum.Ignore;
                SetProcess(true);
            }

            public override void _Process(double delta)
            {
                if (!_area.ShowTrack) return;
                var metrics = _area.VerticalMetrics();
                var changed = metrics.Visible != _metrics.Visible ||
                    Mathf.Abs(metrics.Size - _metrics.Size) > 0.25f ||
                    Mathf.Abs(metrics.Offset - _metrics.Offset) > 0.25f ||
                    Mathf.Abs(metrics.ClientSize - _metrics.ClientSize) > 0.5f;
                _metrics = metrics;
                // 只需相对 overlay 的局部位置与高度（overlay 已与 ScrollContainer 等大）。
                var track = PixelScrollArea.TrackWidth;
                var targetPos = new Vector2(_area.Size.X - track, 0);
                var targetSize = new Vector2(track, _area.Size.Y);
                var layoutChanged = false;
                if (Position != targetPos) { Position = targetPos; layoutChanged = true; }
                if (Size != targetSize) { Size = targetSize; layoutChanged = true; }
                if (changed || layoutChanged)
                {
                    QueueRedraw();
                }
            }

            public override void _Draw()
            {
                if (!_metrics.Visible) return;
                var thumb = new Rect2(1, _metrics.Offset, 7, _metrics.Size);
                DrawRect(new Rect2(thumb.Position + new Vector2(2, 2), thumb.Size), new Color(0, 0, 0, 0.45f));
                var color = _dragging
                    ? ThemeTokens.GoldLight
                    : _hoverThumb ? ThemeTokens.Gold : ThemeTokens.GoldDark;
                DrawRect(thumb, color);
                DrawRect(thumb, ThemeTokens.WoodDark, false, 1f);
            }

            public override void _GuiInput(InputEvent @event)
            {
                if (!_metrics.Visible) return;
                if (@event is InputEventMouseButton button)
                {
                    if (button.ButtonIndex == MouseButton.WheelUp && button.Pressed)
                    {
                        _area.ScrollBy(-64f);
                        AcceptEvent();
                        return;
                    }
                    if (button.ButtonIndex == MouseButton.WheelDown && button.Pressed)
                    {
                        _area.ScrollBy(64f);
                        AcceptEvent();
                        return;
                    }
                    if (button.ButtonIndex == MouseButton.Left)
                    {
                        if (button.Pressed)
                        {
                            var thumbRect = new Rect2(1, _metrics.Offset, 7, _metrics.Size);
                            if (thumbRect.HasPoint(button.Position))
                            {
                                _dragging = true;
                                _dragStartY = (float)button.GlobalPosition.Y;
                                _dragStartScroll = (float)_area.GetVScrollBar().Value;
                                _dragThumbRange = Mathf.Max(0f, _metrics.ClientSize - _metrics.Size);
                                _dragScrollRange = _metrics.ScrollRange;
                            }
                            else
                            {
                                var maxOffset = Mathf.Max(0.001f, _metrics.ClientSize - _metrics.Size);
                                var start = Mathf.Clamp((float)button.Position.Y - _metrics.Size / 2f, 0f, maxOffset);
                                _area.ScrollToOffset(start / maxOffset * _metrics.ScrollRange);
                            }
                        }
                        else
                        {
                            _dragging = false;
                        }
                        QueueRedraw();
                        AcceptEvent();
                        return;
                    }
                }
                if (@event is InputEventMouseMotion motion)
                {
                    if (_dragging)
                    {
                        var deltaY = (float)motion.GlobalPosition.Y - _dragStartY;
                        var scrollDelta = _dragThumbRange > 0 ? deltaY / _dragThumbRange * _dragScrollRange : 0f;
                        _area.ScrollToOffset(_dragStartScroll + scrollDelta);
                        AcceptEvent();
                        return;
                    }
                    var hover = new Rect2(1, _metrics.Offset, 7, _metrics.Size).HasPoint(motion.Position);
                    if (hover != _hoverThumb)
                    {
                        _hoverThumb = hover;
                        QueueRedraw();
                    }
                }
            }

            public override void _Notification(int what)
            {
                if (what == NotificationMouseExit && _hoverThumb)
                {
                    _hoverThumb = false;
                    QueueRedraw();
                }
            }
        }
    }
}
