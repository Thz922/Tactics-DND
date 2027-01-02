using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Godot;
using TacticsDnd.Content;
using TacticsDnd.Logic;
using TacticsDnd.Models;
using TacticsDnd.Net;
using TacticsDnd.UI;

namespace TacticsDnd.Board;

public sealed class ChoicePreview
{
    public string Kind { get; init; } = "attack";
    public string? ActionId { get; init; }
    public int? OptionIndex { get; init; }
}

/// <summary>
/// 棋盘渲染与输入：只消费引擎下发的快照/地图/合法动作/事件。
/// 世界坐标以格为单位（CELL=48、MARGIN=18），手动计算平移/缩放变换，分层即时绘制。
/// </summary>
public partial class BoardView : Control
{
    public const float CELL = 48f;
    public const float MARGIN = 18f;
    public const float MIN_ZOOM = 0.5f;
    public const float MAX_ZOOM = 3f;
    private const float DragThreshold = 5f;
    private const float ZoomWheelSensitivity = 0.0015f;
    private const double HigherLayerShadowRatio = 0.25;
    private const int HigherLayerShadowBands = 8;
    private const float HigherLayerShadowMaxAlpha = 0.55f;
    private const int AxisStepDeg = 10;

    private static readonly Color Wood = Color.FromHtml("#2d2118");
    private static readonly Color Ink = Color.FromHtml("#241a12");
    private static readonly Color Parchment = Color.FromHtml("#e8d5a8");
    private static readonly Color Gold = Color.FromHtml("#c9a23a");
    private static readonly Color GoldLight = Color.FromHtml("#f0d98a");
    private static readonly Color ParchmentDim = Color.FromHtml("#c9b37e");
    private static readonly Color AiWeightText = Color.FromHtml("#fff5df");
    private static readonly Color AiWeightLegendBorder = Color.FromHtml("#7c6524");
    private static readonly Color AiAttackDamageText = Color.FromHtml("#ffb066");
    private static readonly Color AiAttackKillText = Color.FromHtml("#8fe3ff");
    private static readonly Color AiAttackAllyText = Color.FromHtml("#ff7a7a");
    private static readonly Color AiAttackOtherText = Color.FromHtml("#ffd27a");
    private static readonly Color AiDecisionHighlight = Color.FromHtml("#fff2a8");
    private static readonly Color AiDecisionShadow = Color.FromHtml("#2a1b08");
    private static readonly Color[] AiWeightPalette =
    {
        Color.FromHtml("#3f5f9e"),
        Color.FromHtml("#3f8a8f"),
        Color.FromHtml("#5f8f4a"),
        Color.FromHtml("#c9a23a"),
        Color.FromHtml("#c85a3a"),
    };

    private sealed class AiAttackFactorDraw
    {
        public string Text { get; init; } = "";
        public Color Color { get; init; }
    }

    private sealed class AiWeightDrawCell
    {
        public int X { get; init; }
        public int Y { get; init; }
        public int Z { get; init; }
        public long Score { get; init; }
        public Color Fill { get; init; }
        public Color Border { get; init; }
        public List<AiAttackFactorDraw> Factors { get; init; } = new();
    }

    private GameSession? _session;
    private UiSettings _settings = new();
    private PackAssetResolver? _assets;
    private FogView? _fog;
    private bool _fullVision = true;
    private int? _focusLayerZ;
    private ChoicePreview? _hoverPreview;
    private bool _enabled = true;
    private bool _boardReadyNotified;
    private int _readyEmitPending;
    private string _mapKey = "";
    private int _lastStateRevision = -1;
    private string? _lastBoardInteractionKey;
    private List<MapViewLayer>? _sortedLayers;
    private SelectionVisualsData? _cachedVisuals;
    private string? _cachedVisualsKey;
    private readonly List<AiWeightDrawCell> _aiWeightCells = new();
    private long _aiWeightMin;
    private long _aiWeightMax;
    private string _aiWeightActorId = "";
    private bool _aiWeightHasFactors;
    private bool _hasAiDecision;
    private int _aiDecisionX;
    private int _aiDecisionY;
    private int _aiDecisionZ;
    private string _aiDecisionKind = "";

    private float _zoom = 1f;
    private float _scrollX;
    private float _scrollY;
    private CellPos? _hoverCell;
    private bool _mouseDown;
    private bool _dragging;
    private Vector2 _dragStart;
    private float _dragStartScrollX;
    private float _dragStartScrollY;

    private readonly List<PixelPopup> _popups = new();
    private readonly List<CellFlash> _cellFlashes = new();
    private readonly Dictionary<string, UnitMoveState> _unitMoves = new();
    private GameState? _motionSnapshot;

    private sealed class CellFlash
    {
        public CellPos Cell { get; init; } = new();
        public Color Color { get; init; }
        public float Alpha { get; init; }
        public int DurationMs { get; init; }
        public ulong StartMs { get; init; }
    }
    private readonly Dictionary<string, int> _popupLanes = new();
    private readonly AnimationRuntime _vfx = new();
    private List<JsonObject>? _loadedAnimations;
    private List<JsonObject>? _loadedAnimationSource;

    public event Action? BoardReady;

    private sealed class PixelPopup
    {
        public List<PopupRun> Runs { get; init; } = new();
        public Vector2 LocalAnchor { get; init; }
        public int Direction { get; init; }
        public ulong StartMs { get; init; }
        public int DurationMs { get; init; } = 700;
        /// <summary>0 = 单位弹跳，1 = 落点浮起，2 = 来源名。</summary>
        public int Kind { get; init; }
        public int Block { get; init; } = 2;
        public string? UnitId { get; init; }
        public bool ReducedMotion { get; init; }
    }

    private sealed class UnitRender
    {
        public string Id { get; init; } = "";
        public string ContentId { get; init; } = "";
        public string Name { get; init; } = "";
        public string Faction { get; init; } = "";
        public string Tier { get; init; } = "entity";
        public CellPos Position { get; init; } = new();
        public string Status { get; init; } = "active";
        public int Hp { get; init; }
        public int MaxHp { get; init; }
        public bool Ghost { get; init; }
    }

    private sealed class UnitMoveState
    {
        public string UnitId { get; init; } = "";
        public List<CellPos> Waypoints { get; init; } = new();
        public int WaypointIndex { get; set; }
        public Vector2 SegmentFrom { get; set; }
        public Vector2 TargetLocal { get; set; }
        public Vector2 CurrentLocal { get; set; }
        public int LayerZ { get; set; } = 1;
        public float StepMs { get; set; } = 90f;
        public float ElapsedMs { get; set; }
        public bool Done { get; set; }
        public TaskCompletionSource Completion { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
    }

    public override void _Ready()
    {
        MouseFilter = MouseFilterEnum.Stop;
        ClipContents = true;
        TextureFilter = TextureFilterEnum.Nearest;
        Resized += OnResized;
        MouseExited += OnMouseExited;
        SetProcess(true);
    }

    public void BindSession(GameSession session, UiSettings settings, PackAssetResolver assets)
    {
        if (_session != null)
        {
            _session.Changed -= OnSessionChanged;
        }
        ClearUnitMoves();
        _session = session;
        _settings = settings;
        _assets = assets;
        _fullVision = session.FullVision;
        _fog = session.Fog;
        _motionSnapshot = session.Snapshot;
        _lastStateRevision = -1;
        _lastBoardInteractionKey = null;
        _cachedVisuals = null;
        _cachedVisualsKey = null;
        _sortedLayers = null;
        ResetAiWeights(false);
        _session.Changed += OnSessionChanged;
        LoadAnimations(session);
        ApplyMapIfNeeded(session.Map);
        if (session.Map != null && session.Snapshot != null)
        {
            _readyEmitPending = 2;
        }
        QueueRedraw();
    }

    public void Unbind()
    {
        if (_session != null)
        {
            _session.Changed -= OnSessionChanged;
            _session.EventsReceived -= OnEventsReceived;
        }
        _session = null;
        ClearUnitMoves();
        _motionSnapshot = null;
        _lastStateRevision = -1;
        _lastBoardInteractionKey = null;
        _cachedVisuals = null;
        _cachedVisualsKey = null;
        _sortedLayers = null;
        ResetAiWeights(false);
        _popups.Clear();
        _popupLanes.Clear();
        _cellFlashes.Clear();
        _vfx.Clear();
        QueueRedraw();
    }

    public void SetSettings(UiSettings settings)
    {
        _settings = settings;
        QueueRedraw();
    }

    public void SetEnabled(bool enabled)
    {
        if (_enabled == enabled) return;
        _enabled = enabled;
        if (!_enabled)
        {
            _hoverCell = null;
        }
        QueueRedraw();
    }

    public void SetLayerFocus(int? layerZ)
    {
        if (_focusLayerZ == layerZ) return;
        _focusLayerZ = layerZ;
        QueueRedraw();
    }

    public void SetHoverPreview(ChoicePreview? preview)
    {
        if (SamePreview(_hoverPreview, preview))
        {
            _hoverPreview = preview;
            return;
        }
        _hoverPreview = preview;
        QueueRedraw();
    }

    public void SetAiWeights(AiWeightOverlay? overlay)
    {
        ResetAiWeights(false);
        if (overlay != null)
        {
            _aiWeightActorId = overlay.ActorId;
            if (overlay.DecisionX.HasValue && overlay.DecisionY.HasValue && overlay.DecisionZ.HasValue)
            {
                _hasAiDecision = true;
                _aiDecisionX = overlay.DecisionX.Value;
                _aiDecisionY = overlay.DecisionY.Value;
                _aiDecisionZ = overlay.DecisionZ.Value;
                _aiDecisionKind = overlay.DecisionKind;
            }
            if (overlay.Cells.Count > 0)
            {
                long min = long.MaxValue;
                long max = long.MinValue;
                foreach (var cell in overlay.Cells)
                {
                    if (cell.Score < min) min = cell.Score;
                    if (cell.Score > max) max = cell.Score;
                }
                _aiWeightMin = min;
                _aiWeightMax = max;
                foreach (var cell in overlay.Cells)
                {
                    var band = max > min
                        ? Mathf.Clamp((int)Math.Floor((cell.Score - min) / (double)(max - min) * AiWeightPalette.Length), 0, AiWeightPalette.Length - 1)
                        : 2;
                    var baseColor = AiWeightPalette[band];
                    var factors = new List<AiAttackFactorDraw>();
                    foreach (var factor in cell.Factors)
                    {
                        var glyph = AttackFactorGlyph(factor.Id);
                        if (glyph.Length == 0) continue;
                        factors.Add(new AiAttackFactorDraw
                        {
                            Text = $"{glyph}{FormatUtility(factor.Contribution)}",
                            Color = AttackFactorColor(factor.Id),
                        });
                    }
                    if (factors.Count > 0) _aiWeightHasFactors = true;
                    _aiWeightCells.Add(new AiWeightDrawCell
                    {
                        X = cell.X,
                        Y = cell.Y,
                        Z = cell.Z,
                        Score = cell.Score,
                        Fill = new Color(baseColor, 0.42f),
                        Border = new Color(baseColor.Lightened(0.3f), 0.95f),
                        Factors = factors,
                    });
                }
            }
        }
        QueueRedraw();
    }

    private static string AttackFactorGlyph(string id) => id switch
    {
        "damage_hostile" => "伤",
        "kill" => "杀",
        "damage_ally" => "友",
        _ => "",
    };

    private static Color AttackFactorColor(string id) => id switch
    {
        "damage_hostile" => AiAttackDamageText,
        "kill" => AiAttackKillText,
        "damage_ally" => AiAttackAllyText,
        _ => AiAttackOtherText,
    };

    private static string FormatUtility(long milli)
    {
        var value = milli / 1000.0;
        var text = value.ToString("0.00", CultureInfo.InvariantCulture);
        return text == "-0.00" ? "0.00" : text;
    }

    private static string DecisionKindLabel(string kind) => kind switch
    {
        "Move" => "移动",
        "Action" => "行动",
        "EndTurn" => "结束回合",
        _ => string.IsNullOrEmpty(kind) ? "决策" : kind,
    };

    private void ResetAiWeights(bool redraw)
    {
        _aiWeightCells.Clear();
        _aiWeightActorId = "";
        _aiWeightMin = 0;
        _aiWeightMax = 0;
        _aiWeightHasFactors = false;
        _hasAiDecision = false;
        _aiDecisionX = 0;
        _aiDecisionY = 0;
        _aiDecisionZ = 0;
        _aiDecisionKind = "";
        if (redraw)
        {
            QueueRedraw();
        }
    }

    private static bool SamePreview(ChoicePreview? a, ChoicePreview? b)
    {
        if (ReferenceEquals(a, b)) return true;
        if (a == null || b == null) return false;
        return a.Kind == b.Kind && a.ActionId == b.ActionId && a.OptionIndex == b.OptionIndex;
    }

    public void CenterCamera()
    {
        var map = _session?.Map;
        if (map == null) return;
        _zoom = 1f;
        _scrollX = MARGIN + map.Width * CELL / 2f;
        _scrollY = MARGIN + map.Height * CELL / 2f;
        ClampCamera();
        QueueRedraw();
    }

    private void ApplyMapIfNeeded(MapView? map)
    {
        if (map == null) return;
        var key = $"{map.Id}@{map.Version}:{map.Width}x{map.Height}:{string.Join(',', map.Layers.ConvertAll(l => l.Z))}";
        if (key == _mapKey) return;
        _mapKey = key;
        _sortedLayers = new List<MapViewLayer>(map.Layers);
        _sortedLayers.Sort((a, b) => a.Z.CompareTo(b.Z));
        _cachedVisuals = null;
        _cachedVisualsKey = null;
        _focusLayerZ = null;
        _hoverCell = null;
        _boardReadyNotified = false;
        CenterCamera();
    }

    private void OnSessionChanged()
    {
        var session = _session;
        if (session == null) return;
        var stateChanged = _lastStateRevision != session.StateRevision;
        var interactionKey = BoardInteractionKey(session);
        var interactionChanged = interactionKey != _lastBoardInteractionKey;
        _lastStateRevision = session.StateRevision;
        _lastBoardInteractionKey = interactionKey;
        _fog = session.Fog;
        _fullVision = session.FullVision;
        if (!ReferenceEquals(_motionSnapshot, session.Snapshot))
        {
            _motionSnapshot = session.Snapshot;
            ClearUnitMoves();
        }
        LoadAnimations(session);
        ApplyMapIfNeeded(session.Map);
        if (_focusLayerZ != null && session.Map != null && session.Map.LayerAt(_focusLayerZ.Value) == null)
        {
            _focusLayerZ = null;
        }
        if (stateChanged || interactionChanged)
        {
            QueueRedraw();
        }
        if (!_boardReadyNotified && session.Map != null && session.Snapshot != null)
        {
            _boardReadyNotified = true;
            BoardReady?.Invoke();
        }
    }

    private static string BoardInteractionKey(GameSession session)
    {
        var selected = session.Selected;
        return $"{selected?.Kind}:{selected?.UnitId}:{selected?.Position?.Key}|" +
            $"{session.InteractionMode}|{session.AttackOptionId}|{session.AttackTarget?.Key}|" +
            $"{session.SpellOptionIndex}|{session.SpellSlotIndex}|{session.SpellAreaOrigin?.Key}|{session.SpellAreaAxisDeg}|" +
            $"{session.ItemOptionIndex}|{session.ItemAreaOrigin?.Key}|{session.ItemAreaAxisDeg}|" +
            $"{string.Join(',', session.ItemAims.ConvertAll(a => a.Key))}|" +
            $"{string.Join(',', session.SpellAims.ConvertAll(a => a.Key))}|{session.MovePreview?.Key}|" +
            $"{session.FullVision}|{session.ShowAllInitiative}";
    }

    private void OnResized()
    {
        ClampCamera();
        QueueRedraw();
    }

    private void OnMouseExited()
    {
        if (_hoverCell != null)
        {
            _hoverCell = null;
            QueueRedraw();
        }
    }

    // ---------- 坐标变换 ----------

    private Vector2 WorldToScreen(float worldX, float worldY)
    {
        return new Vector2(
            Size.X / 2f + (worldX - _scrollX) * _zoom,
            Size.Y / 2f + (worldY - _scrollY) * _zoom);
    }

    private Vector2 WorldToScreen(Vector2 world) => WorldToScreen(world.X, world.Y);

    private Vector2 ScreenToWorld(float sx, float sy)
    {
        return new Vector2(
            _scrollX + (sx - Size.X / 2f) / _zoom,
            _scrollY + (sy - Size.Y / 2f) / _zoom);
    }

    private static Vector2 CellCenterWorld(CellPos pos) =>
        new(MARGIN + (pos.X + 0.5f) * CELL, MARGIN + (pos.Y + 0.5f) * CELL);

    private static Vector2 AimPointWorld(AimPoint point) =>
        new(MARGIN + (float)(point.X + 0.5) * CELL, MARGIN + (float)(point.Y + 0.5) * CELL);

    private Vector2 CellCenterScreen(CellPos pos) => WorldToScreen(CellCenterWorld(pos));

    private Rect2 CellRectScreen(CellPos pos)
    {
        var topLeft = WorldToScreen(MARGIN + pos.X * CELL, MARGIN + pos.Y * CELL);
        return new Rect2(topLeft, new Vector2(CELL * _zoom, CELL * _zoom));
    }

    private void ClampCamera()
    {
        var map = _session?.Map;
        if (map == null) return;
        var minX = MARGIN + CELL / 2f;
        var maxX = MARGIN + (map.Width - 0.5f) * CELL;
        var minY = MARGIN + CELL / 2f;
        var maxY = MARGIN + (map.Height - 0.5f) * CELL;
        _scrollX = minX > maxX ? (minX + maxX) / 2f : Mathf.Clamp(_scrollX, minX, maxX);
        _scrollY = minY > maxY ? (minY + maxY) / 2f : Mathf.Clamp(_scrollY, minY, maxY);
    }

    public void ZoomAt(float screenX, float screenY, float deltaY)
    {
        var map = _session?.Map;
        if (map == null || Mathf.IsZeroApprox(deltaY)) return;
        var oldZoom = _zoom;
        var nextZoom = Mathf.Clamp(oldZoom * Mathf.Exp(-deltaY * ZoomWheelSensitivity), MIN_ZOOM, MAX_ZOOM);
        if (Mathf.Abs(nextZoom - oldZoom) < 0.0001f) return;
        var anchor = ScreenToWorld(screenX, screenY);
        _zoom = nextZoom;
        _scrollX = anchor.X - (screenX - Size.X / 2f) / _zoom;
        _scrollY = anchor.Y - (screenY - Size.Y / 2f) / _zoom;
        ClampCamera();
        QueueRedraw();
    }

    public CellPos? CellAtPointer(Vector2 screen)
    {
        var map = _session?.Map;
        if (map == null || Size.X <= 0 || Size.Y <= 0) return null;
        var world = ScreenToWorld(screen.X, screen.Y);
        var x = (int)Mathf.Floor((world.X - MARGIN) / CELL);
        var y = (int)Mathf.Floor((world.Y - MARGIN) / CELL);
        if (x < 0 || y < 0 || x >= map.Width || y >= map.Height) return null;
        return new CellPos(x, y, PickLayerZAt(x, y));
    }

    private int PickLayerZAt(int x, int y)
    {
        var map = _session?.Map;
        if (map == null) return 1;
        if (_focusLayerZ != null) return _focusLayerZ.Value;
        var units = VisibleUnits();
        var layers = _sortedLayers;
        if (layers == null)
        {
            layers = new List<MapViewLayer>(map.Layers);
            layers.Sort((a, b) => a.Z.CompareTo(b.Z));
            _sortedLayers = layers;
        }
        var index = y * map.Width + x;
        for (var i = layers.Count - 1; i >= 0; i--)
        {
            var layer = layers[i];
            var tileIndex = index >= 0 && index < layer.Ground.Count ? layer.Ground[index] : -1;
            var tile = tileIndex >= 0 && tileIndex < map.GroundTiles.Count ? map.GroundTiles[tileIndex] : null;
            var hasUnit = units.Exists(u => u.Position.X == x && u.Position.Y == y && u.Position.Z == layer.Z);
            if ((tile != null && tile.IsOpaque) || hasUnit)
            {
                return layer.Z;
            }
        }
        return layers.Count > 0 ? layers[^1].Z : 1;
    }

    // ---------- 输入 ----------

    private bool AimedConeActive()
    {
        var session = _session;
        if (session == null || session.Status != "ready" || session.Busy || session.Prompt != null) return false;
        if (session.InteractionMode != InteractionMode.Spell || session.SpellOptionIndex == null) return false;
        var legal = session.Legal;
        if (legal == null) return false;
        var index = session.SpellOptionIndex.Value;
        if (index < 0 || index >= legal.SpellOptions.Count) return false;
        var option = legal.SpellOptions[index];
        return option.Targeting.Kind == "area" &&
            (option.Area?.Shape == "cone" || option.Area?.Shape == "line") &&
            option.Area?.AxisMode == "aimed";
    }

    public override void _GuiInput(InputEvent @event)
    {
        if (_session?.Map == null) return;
        switch (@event)
        {
            case InputEventMouseButton mouseButton:
                if (mouseButton.ButtonIndex == MouseButton.Left)
                {
                    if (mouseButton.Pressed)
                    {
                        _mouseDown = true;
                        _dragging = false;
                        _dragStart = mouseButton.Position;
                        _dragStartScrollX = _scrollX;
                        _dragStartScrollY = _scrollY;
                    }
                    else if (_mouseDown)
                    {
                        _mouseDown = false;
                        var wasDragging = _dragging;
                        _dragging = false;
                        if (!wasDragging)
                        {
                            HandleClick(mouseButton.Position);
                        }
                    }
                    AcceptEvent();
                }
                else if (mouseButton.Pressed && mouseButton.ButtonIndex is MouseButton.WheelUp or MouseButton.WheelDown)
                {
                    var up = mouseButton.ButtonIndex == MouseButton.WheelUp;
                    if (AimedConeActive())
                    {
                        var session = _session!;
                        var delta = up ? -AxisStepDeg : AxisStepDeg;
                        session.SetSpellAreaAxisDeg((session.SpellAreaAxisDeg ?? 0) + delta);
                    }
                    else if (_session!.Status == "ready")
                    {
                        ZoomAt(mouseButton.Position.X, mouseButton.Position.Y, up ? -100f : 100f);
                    }
                    AcceptEvent();
                }
                break;
            case InputEventMouseMotion motion:
                if (_mouseDown)
                {
                    var dx = motion.Position.X - _dragStart.X;
                    var dy = motion.Position.Y - _dragStart.Y;
                    if (!_dragging && Mathf.Sqrt(dx * dx + dy * dy) > DragThreshold)
                    {
                        _dragging = true;
                        _hoverCell = null;
                    }
                    if (_dragging)
                    {
                        _scrollX = _dragStartScrollX - dx / _zoom;
                        _scrollY = _dragStartScrollY - dy / _zoom;
                        ClampCamera();
                        QueueRedraw();
                    }
                    AcceptEvent();
                }
                else
                {
                    UpdateHover(CellAtPointer(motion.Position));
                }
                break;
        }
    }

    private void UpdateHover(CellPos? next)
    {
        if ((_hoverCell == null && next == null) ||
            (_hoverCell != null && next != null && _hoverCell.Same(next)))
        {
            return;
        }
        _hoverCell = next;
        QueueRedraw();
    }

    private void HandleClick(Vector2 position)
    {
        var session = _session;
        var cell = CellAtPointer(position);
        UpdateHover(cell);
        if (!_enabled || session == null || cell == null) return;
        var legal = session.Legal;
        var snapshot = session.Snapshot;
        if (legal == null || snapshot == null) return;
        var units = VisibleUnits();
        var normalized = cell.Normalized();
        var actorAvailable = FogLogic.ActorVisible(legal.ActorId, _fog, _fullVision);
        var moveCell = session.InteractionMode == InteractionMode.Inspect && actorAvailable &&
            legal.MoveCells.Exists(c => c.Normalized().Same(normalized));
        if (moveCell)
        {
            session.HandleCellClick(normalized);
            return;
        }
        string? unitId = null;
        foreach (var unit in units)
        {
            if (unit.Position.X == normalized.X && unit.Position.Y == normalized.Y && unit.Position.Z == normalized.Z)
            {
                unitId = unit.Id;
                break;
            }
        }
        SpellOption? option = null;
        if (session.InteractionMode == InteractionMode.Spell && session.SpellOptionIndex != null)
        {
            var index = session.SpellOptionIndex.Value;
            if (index >= 0 && index < legal.SpellOptions.Count) option = legal.SpellOptions[index];
        }
        var areaSpell = option?.Targeting.Kind == "area";
        if (unitId != null && !areaSpell)
        {
            session.HandleUnitClick(unitId);
        }
        else
        {
            session.HandleCellClick(normalized);
        }
    }

    // ---------- 数据视图 ----------

    private List<UnitRender> VisibleUnits()
    {
        var result = new List<UnitRender>();
        var session = _session;
        var snapshot = session?.Snapshot;
        if (snapshot == null) return result;
        var fogActive = !_fullVision && _fog != null;
        if (!fogActive)
        {
            var sheets = session!.Sheets;
            foreach (var unit in snapshot.Units)
            {
                var maxHp = unit.BaseMaxHp;
                foreach (var sheet in sheets)
                {
                    if (sheet.UnitId == unit.Id) { maxHp = sheet.MaxHp.Final; break; }
                }
                result.Add(new UnitRender
                {
                    Id = unit.Id,
                    ContentId = unit.ContentId,
                    Name = unit.Name,
                    Faction = unit.Faction,
                    Tier = unit.Tier,
                    Position = unit.Position.Normalized(),
                    Status = unit.Status,
                    Hp = unit.Hp,
                    MaxHp = maxHp,
                    Ghost = false,
                });
            }
            return result;
        }

        foreach (var entry in _fog!.Units)
        {
            var live = snapshot.FindUnit(entry.UnitId);
            if (entry.Knowledge == "visible" && live != null)
            {
                var maxHp = live.BaseMaxHp;
                foreach (var sheet in session!.Sheets)
                {
                    if (sheet.UnitId == live.Id) { maxHp = sheet.MaxHp.Final; break; }
                }
                result.Add(new UnitRender
                {
                    Id = live.Id,
                    ContentId = live.ContentId,
                    Name = live.Name,
                    Faction = live.Faction,
                    Tier = live.Tier,
                    Position = live.Position.Normalized(),
                    Status = live.Status,
                    Hp = live.Hp,
                    MaxHp = maxHp,
                    Ghost = false,
                });
            }
            else
            {
                result.Add(new UnitRender
                {
                    Id = entry.Profile.UnitId,
                    ContentId = entry.Profile.ContentId,
                    Name = entry.Profile.Name,
                    Faction = entry.Profile.Faction,
                    Tier = entry.Profile.Tier,
                    Position = entry.Profile.Position.Normalized(),
                    Status = entry.Profile.Status,
                    Hp = 0,
                    MaxHp = 1,
                    Ghost = true,
                });
            }
        }
        return result;
    }

    private bool UnitVisibleForEffects(string unitId)
    {
        if (_session?.Snapshot == null) return false;
        var unit = _session.Snapshot.FindUnit(unitId);
        if (unit == null) return false;
        var knowledge = FogLogic.KnowledgeOf(unit, _fog, _fullVision);
        return knowledge is not (UnitKnowledge.EnemyHidden or UnitKnowledge.EnemyRemembered);
    }

    private bool CellVisibleForEffects(CellPos cell)
    {
        if (_fullVision || _fog == null) return true;
        foreach (var entry in _fog.Cells)
        {
            if (entry.X == cell.X && entry.Y == cell.Y && entry.Z == cell.Z)
            {
                return entry.State == "visible" && entry.Coverage > 0;
            }
        }
        return false;
    }

    // ---------- 绘制 ----------

    public override void _Draw()
    {
        DrawRect(new Rect2(Vector2.Zero, Size), Ink);
        var session = _session;
        var map = session?.Map;
        if (session == null || map == null || session.Snapshot == null || Size.X < 2 || Size.Y < 2)
        {
            return;
        }
        DrawRect(new Rect2(Vector2.Zero, Size), Wood);
        var snapshot = session.Snapshot;
        var legal = session.Legal ?? new LegalActions();
        var fogActive = !_fullVision && _fog != null;

        var layers = _sortedLayers;
        if (layers == null)
        {
            layers = new List<MapViewLayer>(map.Layers);
            layers.Sort((a, b) => a.Z.CompareTo(b.Z));
            _sortedLayers = layers;
        }
        for (var layerIndex = 0; layerIndex < layers.Count; layerIndex++)
        {
            var layer = layers[layerIndex];
            if (_focusLayerZ != null && layer.Z > _focusLayerZ.Value) continue;
            if (layerIndex > 0)
            {
                DrawLayerShadow(layer, map);
            }
            DrawTerrain(layer, map);
            if (_settings.ShowGridBoundary)
            {
                DrawGridBoundary(layer, map);
            }
            DrawWalls(layer, map);
            if (_settings.ShowCoordinates)
            {
                DrawCoordinates(layer, map);
            }
            DrawAreas(snapshot, map, layer, fogActive);
            DrawObjects(snapshot, map, layer, fogActive);
            DrawUnits(layer, map);
            _vfx.DrawForLayer(this, layer.Z, LocalToScreenVfx, _zoom, _focusLayerZ);
            DrawCellFlashes(layer.Z);
            if (fogActive)
            {
                DrawFog(map, layer);
            }
            if (!_eventAnimationActive)
            {
                DrawAiWeights(layer);
            }
        }

        // 聚焦层时遮暗更低层。
        if (_focusLayerZ != null)
        {
            foreach (var layer in layers)
            {
                if (layer.Z < _focusLayerZ.Value)
                {
                    DrawMapOverlay(map, new Color(0, 0, 0, 0.55f));
                }
            }
        }

        if (!_eventAnimationActive)
        {
            DrawHighlights(session, snapshot, legal, map, fogActive);
            DrawAiDecisionMarker(map);
        }
        DrawPopups();
        if (!_eventAnimationActive)
        {
            DrawAiWeightsLegend();
        }
    }

    private void DrawAiWeights(MapViewLayer layer)
    {
        if (_aiWeightCells.Count == 0)
        {
            return;
        }
        var font = TacticsTheme.PixelFont;
        var cellPx = CELL * _zoom;
        var showText = cellPx >= 26f;
        var textSize = Mathf.Clamp(Mathf.RoundToInt(9f * _zoom), 7, 13);
        foreach (var cell in _aiWeightCells)
        {
            if (cell.Z != layer.Z)
            {
                continue;
            }
            var rect = CellRectScreen(new CellPos(cell.X, cell.Y, cell.Z)).Grow(-1f * _zoom);
            DrawRect(rect, cell.Fill);
            DrawRect(rect, cell.Border, false, Mathf.Max(1f, 1.2f * _zoom));
            if (!showText)
            {
                continue;
            }
            var center = rect.GetCenter();
            var factorLines = cell.Factors;
            var showFactors = factorLines.Count is > 0 and <= 2 && cellPx >= 38f;
            if (showFactors)
            {
                var innerWidth = rect.Size.X - 2f;
                foreach (var factor in factorLines)
                {
                    if (font.GetStringSize(factor.Text, HorizontalAlignment.Left, -1, textSize).X > innerWidth)
                    {
                        showFactors = false;
                        break;
                    }
                }
            }
            var text = FormatUtility(cell.Score);
            if (!showFactors)
            {
                DrawTextCentered(font, center + new Vector2(1f, 1f), text, textSize, new Color(0, 0, 0, 0.85f));
                DrawTextCentered(font, center, text, textSize, AiWeightText);
                continue;
            }
            // 上半格显示位置场效用点；下半格用相同字号逐行显示最佳攻击动作因子。
            var halfHeight = rect.Size.Y * 0.5f;
            var qCenter = new Vector2(center.X, rect.Position.Y + halfHeight * 0.5f);
            DrawTextCentered(font, qCenter + new Vector2(1f, 1f), text, textSize, new Color(0, 0, 0, 0.85f));
            DrawTextCentered(font, qCenter, text, textSize, AiWeightText);
            var splitY = rect.Position.Y + halfHeight;
            DrawLine(new Vector2(rect.Position.X + 4f, splitY), new Vector2(rect.End.X - 4f, splitY), new Color(0, 0, 0, 0.38f), 1f);
            var lineHeight = Mathf.Min(textSize + 1.5f, (halfHeight - 1f) / factorLines.Count);
            var blockHeight = lineHeight * factorLines.Count;
            var startY = splitY + (halfHeight - blockHeight) * 0.5f;
            for (var i = 0; i < factorLines.Count; i++)
            {
                var factorCenter = new Vector2(center.X, startY + (i + 0.5f) * lineHeight);
                DrawTextCentered(font, factorCenter + new Vector2(1f, 1f), factorLines[i].Text, textSize, new Color(0, 0, 0, 0.9f));
                DrawTextCentered(font, factorCenter, factorLines[i].Text, textSize, factorLines[i].Color);
            }
        }
    }

    private void DrawAiWeightsLegend()
    {
        if ((_aiWeightCells.Count == 0 && !_hasAiDecision) || Size.X < 40f || Size.Y < 40f)
        {
            return;
        }
        var font = TacticsTheme.PixelFont;
        var actorName = _session?.UnitName(_aiWeightActorId) ?? "";
        var title = string.IsNullOrEmpty(actorName) ? "AI 寻路权重" : $"AI 寻路权重 · {actorName}";
        var hasCells = _aiWeightCells.Count > 0;
        var rangeText = hasCells
            ? (_aiWeightMin == _aiWeightMax
                ? $"效用点：{FormatUtility(_aiWeightMin)}"
                : $"效用点：{FormatUtility(_aiWeightMin)} … {FormatUtility(_aiWeightMax)}")
            : "无参与计算格";
        var decisionText = _hasAiDecision ? $"金框 = AI 决策点（{DecisionKindLabel(_aiDecisionKind)}）" : "";
        var factorText = _aiWeightHasFactors ? "伤/杀/友 = 最佳攻击因子（效用点）" : "";
        const float pad = 8f;
        const float swatchW = 34f;
        const float swatchH = 9f;
        const float gap = 3f;
        var titleSize = font.GetStringSize(title, HorizontalAlignment.Left, -1, 10);
        var rangeSize = font.GetStringSize(rangeText, HorizontalAlignment.Left, -1, 9);
        var decisionSize = decisionText.Length > 0 ? font.GetStringSize(decisionText, HorizontalAlignment.Left, -1, 9) : Vector2.Zero;
        var factorSize = factorText.Length > 0 ? font.GetStringSize(factorText, HorizontalAlignment.Left, -1, 9) : Vector2.Zero;
        var barWidth = AiWeightPalette.Length * swatchW + (AiWeightPalette.Length - 1) * gap;
        var contentWidth = Mathf.Max(titleSize.X, Mathf.Max(rangeSize.X, Mathf.Max(decisionSize.X, factorSize.X)));
        var width = Mathf.Max(hasCells ? barWidth : 0f, contentWidth) + pad * 2f;
        var height = pad;
        height += 12f;
        if (hasCells)
        {
            height += swatchH + 4f;
        }
        height += 12f;
        if (decisionText.Length > 0)
        {
            height += 11f;
        }
        if (factorText.Length > 0)
        {
            height += 11f;
        }
        height += pad - 2f;
        var pos = new Vector2(Size.X - width - 8f, 8f);
        DrawRect(new Rect2(pos, new Vector2(width, height)), new Color(0.07f, 0.05f, 0.035f, 0.9f));
        DrawRect(new Rect2(pos, new Vector2(width, height)), AiWeightLegendBorder, false, 1f);
        var cursorY = pos.Y + pad;
        DrawString(font, new Vector2(pos.X + pad, cursorY + 10f), title, HorizontalAlignment.Left, -1, 10, GoldLight);
        cursorY += 12f;
        if (hasCells)
        {
            var sx = pos.X + pad;
            for (var i = 0; i < AiWeightPalette.Length; i++)
            {
                var swatch = new Rect2(sx + i * (swatchW + gap), cursorY, swatchW, swatchH);
                DrawRect(swatch, new Color(AiWeightPalette[i], 0.9f));
                DrawRect(swatch, new Color(0, 0, 0, 0.55f), false, 1f);
            }
            cursorY += swatchH + 4f;
        }
        DrawString(font, new Vector2(pos.X + pad, cursorY + 9f), rangeText, HorizontalAlignment.Left, -1, 9, Parchment);
        cursorY += 12f;
        if (decisionText.Length > 0)
        {
            DrawString(font, new Vector2(pos.X + pad, cursorY + 9f), decisionText, HorizontalAlignment.Left, -1, 9, AiDecisionHighlight);
            cursorY += 11f;
        }
        if (factorText.Length > 0)
        {
            DrawString(font, new Vector2(pos.X + pad, cursorY + 9f), factorText, HorizontalAlignment.Left, -1, 9, ParchmentDim);
        }
    }

    private void DrawAiDecisionMarker(MapView map)
    {
        if (!_hasAiDecision)
        {
            return;
        }
        if (map.LayerAt(_aiDecisionZ) == null) return;
        if (_focusLayerZ != null && _aiDecisionZ > _focusLayerZ.Value) return;
        var rect = CellRectScreen(new CellPos(_aiDecisionX, _aiDecisionY, _aiDecisionZ));
        var outer = rect.Grow(1f * _zoom);
        var outerWidth = Mathf.Max(4f, 4.5f * _zoom);
        var innerWidth = Mathf.Max(2.5f, 3f * _zoom);
        DrawRect(outer, AiDecisionShadow, false, outerWidth);
        DrawRect(rect, AiDecisionHighlight, false, innerWidth);
        var corner = Mathf.Clamp(rect.Size.X * 0.24f, 7f, 16f);
        var tick = Mathf.Max(2.5f, 3f * _zoom);
        var p0 = outer.Position;
        var p1 = outer.End;
        // 四角括线增强与普通色块/选中框的区分。
        DrawLine(p0, new Vector2(p0.X + corner, p0.Y), AiDecisionHighlight, tick);
        DrawLine(p0, new Vector2(p0.X, p0.Y + corner), AiDecisionHighlight, tick);
        DrawLine(new Vector2(p1.X, p0.Y), new Vector2(p1.X - corner, p0.Y), AiDecisionHighlight, tick);
        DrawLine(new Vector2(p1.X, p0.Y), new Vector2(p1.X, p0.Y + corner), AiDecisionHighlight, tick);
        DrawLine(new Vector2(p0.X, p1.Y), new Vector2(p0.X + corner, p1.Y), AiDecisionHighlight, tick);
        DrawLine(new Vector2(p0.X, p1.Y), new Vector2(p0.X, p1.Y - corner), AiDecisionHighlight, tick);
        DrawLine(p1, new Vector2(p1.X - corner, p1.Y), AiDecisionHighlight, tick);
        DrawLine(p1, new Vector2(p1.X, p1.Y - corner), AiDecisionHighlight, tick);
        var diamondCenter = new Vector2(rect.Position.X + 7f * _zoom, rect.Position.Y + 7f * _zoom);
        var r = Mathf.Clamp(4.5f * _zoom, 3.5f, 9f);
        var diamond = new[]
        {
            diamondCenter + new Vector2(0f, -r),
            diamondCenter + new Vector2(r, 0f),
            diamondCenter + new Vector2(0f, r),
            diamondCenter + new Vector2(-r, 0f),
        };
        DrawColoredPolygon(diamond, AiDecisionShadow);
        var r2 = r * 0.62f;
        DrawColoredPolygon(new[]
        {
            diamondCenter + new Vector2(0f, -r2),
            diamondCenter + new Vector2(r2, 0f),
            diamondCenter + new Vector2(0f, r2),
            diamondCenter + new Vector2(-r2, 0f),
        }, AiDecisionHighlight);
    }

    private Color TileBaseColor(MapGroundTile? tile, int x, int y)
    {
        var id = tile?.Id ?? "";
        if (id.Contains("grass", StringComparison.OrdinalIgnoreCase)) return Color.FromHtml("#506b3c");
        if (id.Contains("path", StringComparison.OrdinalIgnoreCase) || id.Contains("road", StringComparison.OrdinalIgnoreCase)) return Color.FromHtml("#a58a63");
        if (id.Contains("water", StringComparison.OrdinalIgnoreCase)) return Color.FromHtml("#3f5f7a");
        if (id.Contains("wood", StringComparison.OrdinalIgnoreCase) || id.Contains("floor", StringComparison.OrdinalIgnoreCase)) return Color.FromHtml("#5a4630");
        if (id.Contains("void", StringComparison.OrdinalIgnoreCase)) return Color.FromHtml("#120d09");
        if (id.Contains("rubble", StringComparison.OrdinalIgnoreCase)) return Color.FromHtml("#4a4740");
        if (id.Contains("stone", StringComparison.OrdinalIgnoreCase) || id.Contains("wall", StringComparison.OrdinalIgnoreCase)) return Color.FromHtml("#4a4740");
        return ((x + y) & 1) == 0 ? Color.FromHtml("#445a3a") : Color.FromHtml("#4a6140");
    }

    private void DrawTerrain(MapViewLayer layer, MapView map)
    {
        for (var y = 0; y < map.Height; y++)
        {
            for (var x = 0; x < map.Width; x++)
            {
                var index = y * map.Width + x;
                if (index < 0 || index >= layer.Ground.Count) continue;
                var tileIndex = layer.Ground[index];
                if (tileIndex < 0 || tileIndex >= map.GroundTiles.Count) continue;
                var tile = map.GroundTiles[tileIndex];
                if (!tile.IsOpaque) continue;
                var rect = CellRectScreen(new CellPos(x, y, layer.Z));
                var texture = _assets?.Resolve(tile.Texture);
                if (texture != null)
                {
                    DrawTextureRect(texture, rect, false, Colors.White);
                }
                else
                {
                    DrawProceduralTile(rect, tile, x, y);
                }
            }
        }
    }

    private void DrawProceduralTile(Rect2 rect, MapGroundTile tile, int x, int y)
    {
        _ = x;
        _ = y;
        var texture = PixelArtTextures.Tile(PixelArtTextures.TileKey(tile));
        DrawTextureRect(texture, rect, false, Colors.White);
    }

    private void DrawGridBoundary(MapViewLayer layer, MapView map)
    {
        var line = new Color(0, 0, 0, 0.22f);
        var light = new Color(0.92f, 0.85f, 0.65f, 0.06f);
        for (var y = 0; y < map.Height; y++)
        {
            for (var x = 0; x < map.Width; x++)
            {
                var index = y * map.Width + x;
                if (index < 0 || index >= layer.Ground.Count) continue;
                var tileIndex = layer.Ground[index];
                if (tileIndex < 0 || tileIndex >= map.GroundTiles.Count) continue;
                if (!map.GroundTiles[tileIndex].IsOpaque) continue;
                var rect = CellRectScreen(new CellPos(x, y, layer.Z));
                DrawRect(rect, line, false, 1f);
                DrawRect(new Rect2(rect.Position + new Vector2(1, 1), rect.Size - new Vector2(2, 2)), light, false, 1f);
            }
        }
    }

    private void DrawWalls(MapViewLayer layer, MapView map)
    {
        var color = Color.FromHtml("#17130f");
        var width = Mathf.Max(1.5f, 3f * _zoom);
        for (var y = 0; y <= map.Height; y++)
        {
            for (var x = 0; x < map.Width; x++)
            {
                var index = y * map.Width + x;
                if (index < 0 || index >= layer.HorizontalWalls.Count) continue;
                var wallIndex = layer.HorizontalWalls[index];
                if (wallIndex < 0 || wallIndex >= map.WallTiles.Count) continue;
                if (!map.WallTiles[wallIndex].BlocksMovement) continue;
                var a = WorldToScreen(MARGIN + x * CELL, MARGIN + y * CELL);
                var b = WorldToScreen(MARGIN + (x + 1) * CELL, MARGIN + y * CELL);
                DrawLine(a, b, color, width);
            }
        }
        for (var y = 0; y < map.Height; y++)
        {
            for (var x = 0; x <= map.Width; x++)
            {
                var index = y * (map.Width + 1) + x;
                if (index < 0 || index >= layer.VerticalWalls.Count) continue;
                var wallIndex = layer.VerticalWalls[index];
                if (wallIndex < 0 || wallIndex >= map.WallTiles.Count) continue;
                if (!map.WallTiles[wallIndex].BlocksMovement) continue;
                var a = WorldToScreen(MARGIN + x * CELL, MARGIN + y * CELL);
                var b = WorldToScreen(MARGIN + x * CELL, MARGIN + (y + 1) * CELL);
                DrawLine(a, b, color, width);
            }
        }
    }

    private void DrawCoordinates(MapViewLayer layer, MapView map)
    {
        if (layer.Z != map.Layers[0].Z && map.LayerAt(layer.Z) != map.Layers[0]) return;
        var size = Mathf.Max(8, (int)Mathf.Round(10 * _zoom));
        for (var x = 0; x < map.Width; x++)
        {
            var screen = WorldToScreen(MARGIN + (x + 0.5f) * CELL, MARGIN - MARGIN / 2f);
            DrawTextCentered(TacticsTheme.PixelFont, screen, x.ToString(), size, ParchmentDim);
        }
        for (var y = 0; y < map.Height; y++)
        {
            var screen = WorldToScreen(MARGIN - MARGIN / 2f, MARGIN + (y + 0.5f) * CELL);
            DrawTextCentered(TacticsTheme.PixelFont, screen, y.ToString(), size, ParchmentDim);
        }
    }

    private void DrawLayerShadow(MapViewLayer layer, MapView map)
    {
        var shadowWidth = CELL * (float)HigherLayerShadowRatio;
        var bandWidth = shadowWidth / HigherLayerShadowBands;
        var opaque = new bool[map.Width * map.Height];
        for (var y = 0; y < map.Height; y++)
        {
            for (var x = 0; x < map.Width; x++)
            {
                var index = y * map.Width + x;
                if (index < 0 || index >= layer.Ground.Count) continue;
                var tileIndex = layer.Ground[index];
                if (tileIndex >= 0 && tileIndex < map.GroundTiles.Count && map.GroundTiles[tileIndex].IsOpaque)
                {
                    opaque[index] = true;
                }
            }
        }
        bool IsOpaque(int px, int py) =>
            px >= 0 && py >= 0 && px < map.Width && py < map.Height && opaque[py * map.Width + px];

        for (var y = 0; y < map.Height; y++)
        {
            for (var x = 0; x < map.Width; x++)
            {
                if (!opaque[y * map.Width + x]) continue;
                for (var depth = 0; depth < HigherLayerShadowBands; depth++)
                {
                    var alpha = HigherLayerShadowMaxAlpha * Mathf.Pow(1f - depth / (float)HigherLayerShadowBands, 1.8f);
                    var color = new Color(0, 0, 0, alpha);
                    var offset = (depth + 1) * bandWidth;
                    var left = MARGIN + x * CELL;
                    var top = MARGIN + y * CELL;
                    if (!IsOpaque(x, y - 1))
                    {
                        DrawWorldRect(new Rect2(left, top - offset, CELL, bandWidth), color);
                    }
                    if (!IsOpaque(x, y + 1))
                    {
                        DrawWorldRect(new Rect2(left, top + CELL + depth * bandWidth, CELL, bandWidth), color);
                    }
                    if (!IsOpaque(x - 1, y))
                    {
                        DrawWorldRect(new Rect2(left - offset, top, bandWidth, CELL), color);
                    }
                    if (!IsOpaque(x + 1, y))
                    {
                        DrawWorldRect(new Rect2(left + CELL + depth * bandWidth, top, bandWidth, CELL), color);
                    }
                }
            }
        }
    }

    private void DrawWorldRect(Rect2 worldRect, Color color)
    {
        var topLeft = WorldToScreen(worldRect.Position);
        DrawRect(new Rect2(topLeft, worldRect.Size * _zoom), color);
    }

    private void DrawMapOverlay(MapView map, Color color)
    {
        DrawWorldRect(new Rect2(MARGIN, MARGIN, map.Width * CELL, map.Height * CELL), color);
    }

    private void DrawAreas(GameState snapshot, MapView map, MapViewLayer layer, bool fogActive)
    {
        var views = new Dictionary<string, AreaEffectViewData>();
        if (_session != null)
        {
            foreach (var view in _session.AreaEffectViews) views[view.Id] = view;
        }
        if (fogActive && _fog != null)
        {
            foreach (var area in _fog.Areas)
            {
                views.TryGetValue(area.AreaId, out var view);
                DrawAreaCells(area.Cells, view, layer);
            }
            return;
        }
        foreach (var area in snapshot.Map.Areas)
        {
            views.TryGetValue(area.AreaId, out var view);
            DrawAreaCells(area.Cells, view, layer);
        }
    }

    private void DrawAreaCells(List<CellPos> cells, AreaEffectViewData? view, MapViewLayer layer)
    {
        var presentation = view?.Presentation;
        var color = ParseColor(presentation?.Color, Color.FromHtml("#8a8a8a"));
        var accent = ParseColor(presentation?.Accent, Colors.White);
        var alpha = (float)(presentation?.Alpha ?? 0.36);
        var texture = _assets?.Resolve(presentation?.Texture ?? presentation?.Icon);
        foreach (var cell in cells)
        {
            if (cell.Z != layer.Z) continue;
            var rect = CellRectScreen(cell);
            if (texture != null)
            {
                DrawTextureRect(texture, rect, false, new Color(1, 1, 1, alpha));
            }
            else
            {
                DrawRect(rect.Grow(-1f), new Color(color, alpha));
                DrawRect(rect.Grow(-1f), new Color(accent, 0.55f), false, Mathf.Max(1f, 2f * _zoom));
            }
        }
    }

    private void DrawObjects(GameState snapshot, MapView map, MapViewLayer layer, bool fogActive)
    {
        if (fogActive && _fog != null)
        {
            foreach (var obj in _fog.Objects)
            {
                if (obj.Z != layer.Z) continue;
                DrawObject(obj.ObjectId, obj.X, obj.Y, obj.Edge, obj.Status);
            }
            return;
        }
        foreach (var obj in snapshot.Map.Objects)
        {
            if (obj.Z != layer.Z) continue;
            DrawObject(obj.ObjectId, obj.X, obj.Y, obj.Edge, obj.Status);
        }
    }

    private void DrawObject(string objectId, int x, int y, string? edge, string status)
    {
        _ = edge;
        var center = WorldToScreen(MARGIN + (x + 0.5f) * CELL, MARGIN + (y + 0.5f) * CELL);
        var size = (CELL - 10f) * _zoom;
        var alpha = status == "active" ? 1f : 0.5f;
        var texture = PixelArtTextures.Object(PixelArtTextures.ObjectKey(objectId));
        var rect = new Rect2(center - new Vector2(size, size) * 0.5f, new Vector2(size, size));
        DrawTextureRect(texture, rect, false, new Color(1, 1, 1, alpha));
    }

    private void DrawUnits(MapViewLayer layer, MapView map)
    {
        var units = VisibleUnits();
        foreach (var unit in units)
        {
            var hasMove = _unitMoves.TryGetValue(unit.Id, out var move);
            var unitLayer = hasMove ? move!.LayerZ : unit.Position.Z;
            if (unitLayer != layer.Z) continue;
            var center = hasMove ? LocalToScreenPoint(move!.CurrentLocal) : CellCenterScreen(unit.Position);
            var radius = (CELL - 12f) * 0.5f * _zoom;
            DrawCircle(center + new Vector2(2 * _zoom, 3 * _zoom), radius + 1f, new Color(0, 0, 0, 0.35f));
            var alpha = unit.Ghost ? 0.46f : unit.Status == "active" ? 1f : 0.42f;
            Texture2D? token = null;
            if (!unit.Ghost)
            {
                var live = _session?.Snapshot?.FindUnit(unit.Id);
                if (live != null) token = _assets?.TokenTexture(live);
            }
            if (token != null)
            {
                var rect = new Rect2(center - new Vector2(radius, radius), new Vector2(radius * 2, radius * 2));
                var modulate = unit.Ghost ? new Color(0.56f, 0.6f, 0.64f, alpha) : new Color(1, 1, 1, alpha);
                DrawTextureRect(token, rect, false, modulate);
            }
            else
            {
                var key = PixelArtTextures.UnitKey(unit.ContentId, unit.Name, unit.Faction);
                var pixelToken = PixelArtTextures.Unit(key);
                var rect = new Rect2(center - new Vector2(radius, radius), new Vector2(radius * 2, radius * 2));
                var modulate = unit.Ghost
                    ? new Color(0.56f, 0.6f, 0.64f, alpha)
                    : new Color(1, 1, 1, alpha);
                DrawTextureRect(pixelToken, rect, false, modulate);
            }
            var showHp = !unit.Ghost && unit.Faction == "party";
            if (showHp)
            {
                var width = (CELL - 14f) * _zoom;
                var bg = new Rect2(center.X - width / 2f - _zoom, center.Y + (CELL / 2f - 10f) * _zoom, width + 2 * _zoom, 6 * _zoom);
                DrawRect(bg, new Color(0.07f, 0.05f, 0.04f, 0.9f));
                var ratio = unit.MaxHp > 0 ? Mathf.Clamp(unit.Hp / (float)unit.MaxHp, 0f, 1f) : 0f;
                var fillColor = ratio > 0.5f ? Color.FromHtml("#6fbf5a") : ratio > 0.25f ? Color.FromHtml("#d4b562") : Color.FromHtml("#c05050");
                DrawRect(new Rect2(bg.Position.X + _zoom, bg.Position.Y + _zoom, (width) * ratio, 4 * _zoom), fillColor);
            }
            if (!unit.Ghost)
            {
                var sheet = _session?.SheetOf(unit.Id);
                if (sheet != null)
                {
                    var count = Mathf.Min(4, sheet.Conditions.Count);
                    for (var i = 0; i < count; i++)
                    {
                        var condition = sheet.Conditions[i];
                        var pos = center + new Vector2((-CELL / 2f + 4 + i * 14) * _zoom, (-CELL / 2f - 2) * _zoom);
                        var icon = _assets?.Resolve(condition.Icon);
                        if (icon != null)
                        {
                            DrawTextureRect(icon, new Rect2(pos, new Vector2(12 * _zoom, 12 * _zoom)), false, Colors.White);
                        }
                        else
                        {
                            DrawRect(new Rect2(pos, new Vector2(9 * _zoom, 9 * _zoom)), ParseColor(condition.Color, Color.FromHtml("#999999")));
                        }
                    }
                }
            }
        }
    }

    private static Color UnitColor(UnitRender unit)
    {
        if (unit.Faction == "party") return Color.FromHtml("#46588f");
        if (unit.Faction == "enemy") return Color.FromHtml("#6a3a2e");
        return Color.FromHtml("#4a4740");
    }

    private void DrawFog(MapView map, MapViewLayer layer)
    {
        if (_fog == null) return;
        var byKey = new Dictionary<string, FogCellView>();
        foreach (var cell in _fog.Cells) byKey[$"{cell.Z},{cell.Y},{cell.X}"] = cell;
        for (var y = 0; y < map.Height; y++)
        {
            for (var x = 0; x < map.Width; x++)
            {
                var alpha = 1f;
                if (byKey.TryGetValue($"{layer.Z},{y},{x}", out var cell))
                {
                    if (cell.State == "visible")
                    {
                        alpha = cell.Coverage >= 1 - 1e-9 ? 0f : (float)(1 - cell.Coverage) * 0.55f;
                    }
                    else if (cell.State == "remembered")
                    {
                        alpha = 0.6f;
                    }
                }
                if (alpha <= 0.001f) continue;
                var rect = CellRectScreen(new CellPos(x, y, layer.Z));
                DrawRect(rect.Grow(1f), new Color(0, 0, 0, alpha));
            }
        }
    }

    // ---------- 高亮选择 ----------

    private void DrawHighlights(GameSession session, GameState snapshot, LegalActions legal, MapView map, bool fogActive)
    {
        var style = new Dictionary<VisualCellTone, (Color fill, float alpha, Color stroke, float strokeAlpha)>
        {
            [VisualCellTone.Selectable] = (Color.FromHtml("#e4cf7a"), 0.28f, Color.FromHtml("#f0dc96"), 0.78f),
            [VisualCellTone.Affected] = (Color.FromHtml("#e4cf7a"), 0.34f, Color.FromHtml("#f0dc96"), 0.88f),
            [VisualCellTone.Poi] = (Color.FromHtml("#b8b6ac"), 0.24f, Color.FromHtml("#d0cec4"), 0.58f),
            [VisualCellTone.Uncertain] = (Color.FromHtml("#a8a184"), 0.14f, Color.FromHtml("#bcb492"), 0.9f),
        };
        var selectedMask = (Color.FromHtml("#e07a2f"), 0.52f, Color.FromHtml("#ffb65c"), 0.95f);

        void DrawCellMask(CellPos pos, Color fill, float alpha, Color? stroke = null, float strokeAlpha = 1f)
        {
            var rect = CellRectScreen(pos.Normalized()).Grow(-2f * _zoom);
            DrawRect(rect, new Color(fill, alpha));
            if (stroke != null)
            {
                DrawRect(rect, new Color(stroke.Value, strokeAlpha), false, Mathf.Max(1f, 2f * _zoom));
            }
        }

        void DrawDashedRect(Rect2 rect, Color color)
        {
            var dash = 6f * _zoom;
            var gap = 4f * _zoom;
            var width = Mathf.Max(1f, 2f * _zoom);
            void Dashed(Vector2 a, Vector2 b)
            {
                var length = a.DistanceTo(b);
                if (length <= 0) return;
                var dir = (b - a) / length;
                for (var start = 0f; start < length; start += dash + gap)
                {
                    var end = Mathf.Min(length, start + dash);
                    DrawLine(a + dir * start, a + dir * end, color, width);
                }
            }
            Dashed(rect.Position, rect.Position + new Vector2(rect.Size.X, 0));
            Dashed(rect.Position + new Vector2(rect.Size.X, 0), rect.Position + rect.Size);
            Dashed(rect.Position + rect.Size, rect.Position + new Vector2(0, rect.Size.Y));
            Dashed(rect.Position + new Vector2(0, rect.Size.Y), rect.Position);
        }

        void DrawUnitMask(CellPos pos, VisualUnitTone tone)
        {
            var (fill, alpha, stroke, strokeA) = tone == VisualUnitTone.Hostile
                ? (Color.FromHtml("#c85a5a"), 0.36f, Color.FromHtml("#e07c7c"), 0.86f)
                : (Color.FromHtml("#6fbf5a"), 0.34f, Color.FromHtml("#9ad47f"), 0.86f);
            DrawCellMask(pos, fill, alpha, stroke, strokeA);
        }

        void DrawRing(CellPos pos, Color color, float radiusPx, float strokeAlpha)
        {
            var center = CellCenterScreen(pos);
            DrawArc(center, radiusPx * _zoom, 0, Mathf.Tau, 28, new Color(color, strokeAlpha), Mathf.Max(1f, 2f * _zoom));
        }

        var units = VisibleUnits();
        var actorDrawn = !fogActive || FogLogic.ActorVisible(legal.ActorId, _fog, _fullVision);
        if (actorDrawn && session.InteractionMode == InteractionMode.Inspect)
        {
            // 查看单位 AI 决策模式下隐藏常规移动范围蓝色遮罩，避免遮挡叠加的决策数值；仍保留已选移动预览。
            if (!session.AiDecisionViewHint)
            {
                foreach (var cell in legal.MoveCells)
                {
                    DrawCellMask(cell.Normalized(), Color.FromHtml("#3f5b8a"), 0.34f, Color.FromHtml("#7fb3ff"), 0.82f);
                }
            }
            if (session.MovePreview != null)
            {
                var preview = session.MovePreview.Normalized();
                DrawCellMask(preview, Color.FromHtml("#4f86c6"), 0.52f, Color.FromHtml("#f0dc96"), 0.98f);
                DrawRing(preview, Color.FromHtml("#f0dc96"), CELL / 2f - 5f, 0.95f);
            }
        }

        var source = ResolveSelectionSource(session, legal);
        if (source != null)
        {
            var hovered = _hoverPreview != null ? null : _hoverCell;
            var selectedOrigin = session.InteractionMode == InteractionMode.Spell && session.SpellOptionIndex != null
                ? session.SpellAreaOrigin
                : session.InteractionMode == InteractionMode.Item && session.ItemOptionIndex != null
                    ? session.ItemAreaOrigin
                    : null;
            CellPos? selectedAim = session.InteractionMode == InteractionMode.Attack
                ? session.AttackTarget
                : session.InteractionMode == InteractionMode.Spell && session.SpellAims.Count > 0
                    ? session.SpellAims[^1]
                    : session.InteractionMode == InteractionMode.Item && session.ItemAims.Count > 0
                        ? session.ItemAims[^1]
                        : null;
            var itemKey = source.Value.Item == null ? "" : $"{source.Value.Item.ItemId}@{string.Join(',', source.Value.Item.EntryPath)}";
            var axisDeg = session.InteractionMode == InteractionMode.Item ? session.ItemAreaAxisDeg : session.SpellAreaAxisDeg;
            var visualsKey =
                $"{source.Value.Kind}|{source.Value.Attack?.ActionId}|{source.Value.Spell?.SpellId}|{source.Value.Spell?.SourceId}|{itemKey}|" +
                $"{session.StateRevision}|{map.Id}@{map.Version}|{_fullVision}|{axisDeg}|" +
                $"{selectedOrigin?.Key}|{selectedAim?.Key}|{(source.Value.Kind == "attack" ? "" : hovered?.Key)}|" +
                $"{_hoverPreview?.Kind}:{_hoverPreview?.ActionId}:{_hoverPreview?.OptionIndex}";
            SelectionVisualsData visuals;
            if (_cachedVisuals != null && _cachedVisualsKey == visualsKey)
            {
                visuals = _cachedVisuals;
            }
            else
            {
                var context = new SelectionVisualContext
                {
                    Map = map,
                    ActorId = legal.ActorId,
                    Units = snapshot.Units,
                    HoveredCell = hovered,
                    SelectedOrigin = selectedOrigin,
                    SelectedAim = selectedAim,
                    AxisDeg = session.InteractionMode == InteractionMode.Item ? session.ItemAreaAxisDeg : session.SpellAreaAxisDeg,
                    Fog = _fog,
                    FullVision = _fullVision,
                };
                visuals = source.Value.Kind == "attack"
                    ? SelectionVisuals.ForAttack(source.Value.Attack!, context)
                    : source.Value.Kind == "item"
                        ? SelectionVisuals.ForItem(source.Value.Item!, context)
                        : SelectionVisuals.ForSpell(source.Value.Spell!, context);
                _cachedVisuals = visuals;
                _cachedVisualsKey = visualsKey;
            }
            foreach (var group in visuals.Cells)
            {
                var cellStyle = style[group.Tone];
                foreach (var cell in group.Cells)
                {
                    if (group.Tone == VisualCellTone.Uncertain)
                    {
                        DrawCellMask(cell, cellStyle.fill, cellStyle.alpha);
                        DrawDashedRect(CellRectScreen(cell.Normalized()).Grow(-2f * _zoom), new Color(cellStyle.stroke, cellStyle.strokeAlpha));
                    }
                    else
                    {
                        DrawCellMask(cell, cellStyle.fill, cellStyle.alpha, cellStyle.stroke, cellStyle.strokeAlpha);
                    }
                }
            }
            if (visuals.ConeOutline != null)
            {
                var outline = visuals.ConeOutline;
                var center = CellCenterScreen(outline.Origin.Normalized());
                var radius = (float)outline.LengthCells * CELL * _zoom;
                var axis = outline.AxisDeg * Mathf.Pi / 180f;
                var half = outline.SpreadDeg / 2f * Mathf.Pi / 180f;
                var steps = Mathf.Max(8, Mathf.Min(72, Mathf.CeilToInt(outline.SpreadDeg)));
                var prev = center;
                for (var i = 0; i <= steps; i++)
                {
                    var angle = axis - half + 2 * half * i / steps;
                    var point = new Vector2(center.X + Mathf.Sin(angle) * radius, center.Y - Mathf.Cos(angle) * radius);
                    DrawLine(prev, point, new Color(GoldLight, 0.92f), Mathf.Max(1f, 2f * _zoom));
                    prev = point;
                }
                DrawLine(prev, center, new Color(GoldLight, 0.92f), Mathf.Max(1f, 2f * _zoom));
            }

            var selectedAims = new List<CellPos>();
            if (session.InteractionMode == InteractionMode.Attack && session.AttackTarget != null)
            {
                selectedAims.Add(session.AttackTarget.Normalized());
            }
            if (session.InteractionMode == InteractionMode.Spell)
            {
                foreach (var aim in session.SpellAims) selectedAims.Add(aim.Normalized());
            }
            if (session.InteractionMode == InteractionMode.Item)
            {
                foreach (var aim in session.ItemAims) selectedAims.Add(aim.Normalized());
            }
            if (selectedOrigin != null) selectedAims.Add(selectedOrigin.Normalized());
            var selectedAimKeys = new HashSet<string>();
            void AddSelectedAim(CellPos pos)
            {
                var n = pos.Normalized();
                if (!selectedAimKeys.Add(n.Key)) return;
                DrawCellMask(n, selectedMask.Item1, selectedMask.Item2, selectedMask.Item3, selectedMask.Item4);
            }
            foreach (var aim in visuals.Aims)
            {
                if (aim.Selected)
                {
                    AddSelectedAim(aim.Requested);
                }
                else
                {
                    var rect = CellRectScreen(aim.Requested.Normalized()).Grow(-2f * _zoom);
                    DrawRect(rect, new Color(0, 0, 0, 0), false, Mathf.Max(1f, 2f * _zoom));
                    DrawRect(rect, new Color(GoldLight, 0.95f), false, Mathf.Max(1f, 2f * _zoom));
                }
                if (_settings.ShowAttackPath && !aim.Concealed)
                {
                    DrawAimDebug(aim, session, units);
                }
            }
            foreach (var group in visuals.Units)
            {
                foreach (var unitId in group.UnitIds)
                {
                    var render = units.Find(u => u.Id == unitId && !u.Ghost);
                    if (render != null)
                    {
                        DrawUnitMask(render.Position, group.Tone);
                    }
                }
            }
            foreach (var pos in selectedAims) AddSelectedAim(pos);
        }
        else
        {
            foreach (var targetId in legal.AttackTargets)
            {
                var render = units.Find(u => u.Id == targetId && !u.Ghost);
                if (render != null) DrawUnitMask(render.Position, VisualUnitTone.Hostile);
            }
        }

        var actor = legal.ActorId != null ? units.Find(u => u.Id == legal.ActorId && !u.Ghost) : null;
        if (actor != null)
        {
            DrawRing(actor.Position, Color.FromHtml("#f0c75e"), CELL / 2f - 3f, 0.95f);
        }
        if (session.Selected?.Kind == "unit" && session.Selected.UnitId != null)
        {
            var selected = units.Find(u => u.Id == session.Selected.UnitId);
            if (selected != null) DrawRing(selected.Position, Color.FromHtml("#7fb3ff"), CELL / 2f - 2f, 0.95f);
        }
        if (session.Selected?.Kind == "tile" && session.Selected.Position != null)
        {
            var tile = session.Selected.Position.Normalized();
            var matchesPreview = session.MovePreview != null && session.MovePreview.Normalized().Same(tile);
            if (!matchesPreview)
            {
                var rect = CellRectScreen(tile).Grow(-2f * _zoom);
                DrawRect(rect, new Color(Gold, 0.95f), false, Mathf.Max(1f, 2f * _zoom));
            }
        }
    }

    private (string Kind, AttackOption? Attack, SpellOption? Spell, ItemOption? Item)? ResolveSelectionSource(GameSession session, LegalActions legal)
    {
        if (_hoverPreview != null)
        {
            if (_hoverPreview.Kind == "attack" && _hoverPreview.ActionId != null)
            {
                foreach (var option in legal.AttackOptions)
                {
                    if (option.ActionId == _hoverPreview.ActionId) return ("attack", option, null, null);
                }
            }
            else if (_hoverPreview.Kind == "spell" && _hoverPreview.OptionIndex != null)
            {
                var index = _hoverPreview.OptionIndex.Value;
                if (index >= 0 && index < legal.SpellOptions.Count) return ("spell", null, legal.SpellOptions[index], null);
            }
            return null;
        }
        if (session.InteractionMode == InteractionMode.Attack && session.AttackOptionId != null)
        {
            foreach (var option in legal.AttackOptions)
            {
                if (option.ActionId == session.AttackOptionId) return ("attack", option, null, null);
            }
        }
        if (session.InteractionMode == InteractionMode.Spell && session.SpellOptionIndex != null)
        {
            var index = session.SpellOptionIndex.Value;
            if (index >= 0 && index < legal.SpellOptions.Count) return ("spell", null, legal.SpellOptions[index], null);
        }
        if (session.InteractionMode == InteractionMode.Item && session.ItemOptionIndex != null)
        {
            var index = session.ItemOptionIndex.Value;
            if (index >= 0 && index < legal.ItemOptions.Count) return ("item", null, null, legal.ItemOptions[index]);
        }
        return null;
    }

    private void DrawAimDebug(AimPreviewVisual aim, GameSession session, List<UnitRender> units)
    {
        var points = new List<Vector2>();
        var actorId = session.Legal?.ActorId;
        if (actorId != null)
        {
            var actor = units.Find(u => u.Id == actorId && !u.Ghost);
            if (actor != null) points.Add(CellCenterWorld(actor.Position));
        }
        foreach (var point in aim.Trajectory)
        {
            var world = AimPointWorld(point);
            if (points.Count == 0 || points[^1].DistanceTo(world) > 0.01f) points.Add(world);
        }
        var impactWorld = AimPointWorld(aim.ImpactPoint);
        if (points.Count == 0 || points[^1].DistanceTo(impactWorld) > 0.01f) points.Add(impactWorld);
        for (var i = 1; i < points.Count; i++)
        {
            DrawLine(WorldToScreen(points[i - 1]), WorldToScreen(points[i]), new Color(1, 1, 1, 0.95f), Mathf.Max(1f, 2f * _zoom));
        }
        var impactScreen = WorldToScreen(impactWorld);
        DrawCircle(impactScreen, 5f * Mathf.Max(0.7f, _zoom), new Color(0.94f, 0.27f, 0.22f, 1f));
        DrawArc(impactScreen, 5f * Mathf.Max(0.7f, _zoom), 0, Mathf.Tau, 20, new Color(1, 1, 1, 0.95f), 1.5f);
        DrawTextCentered(TacticsTheme.PixelFont, impactScreen + new Vector2(26, -18),
            CombatText.FormatAimPoint(aim.ImpactPoint), 10, Colors.White);
    }

    // ---------- 弹窗反馈（M1 简化版） ----------

    private void OnEventsReceived(List<JsonObject> events)
    {
        // 事件动画与弹窗由 AnimationSequencer 统一编排；保留空处理器以兼容旧事件订阅。
        _ = events;
    }

    private void LoadAnimations(GameSession session)
    {
        if (ReferenceEquals(_loadedAnimationSource, session.Animations) && _loadedAnimations != null && _loadedAnimations.Count == session.Animations.Count)
        {
            return;
        }
        _loadedAnimationSource = session.Animations;
        _loadedAnimations = new List<JsonObject>(session.Animations);
        _vfx.SetDefinitions(session.Animations);
    }

    public AnimationRuntime Vfx => _vfx;

    public int PopupCount => _popups.Count;

    public int VfxPlayedCount => _vfx.PlayedCount;

    public bool VfxIdle => !_vfx.HasAny;

    public UiSettings CurrentSettings => _settings;

    public GameSession? CurrentSession => _session;

    public void SetEventAnimationActive(bool active)
    {
        _eventAnimationActive = active;
        if (active)
        {
            _hoverCell = null;
        }
        QueueRedraw();
    }

    private bool _eventAnimationActive;

    public Vector2 CellCenterLocal(CellPos position)
    {
        return new Vector2((position.X + 0.5f) * CELL, (position.Y + 0.5f) * CELL);
    }

    public Vector2? UnitLocalCenter(string? unitId)
    {
        if (!string.IsNullOrEmpty(unitId) && _unitMoves.TryGetValue(unitId, out var move))
        {
            return move.CurrentLocal;
        }
        if (string.IsNullOrEmpty(unitId) || _session?.Snapshot == null) return null;
        var unit = _session.Snapshot.FindUnit(unitId);
        if (unit == null) return null;
        return CellCenterLocal(unit.Position.Normalized());
    }

    public int MoveAnimationCount { get; private set; }

    /// <summary>
    /// 单位移动动画（对应旧 BoardScene.moveAlong）：沿事件 path 逐格线性移动，每格 90ms 按动画速度缩放；
    /// 快照提交（OnSessionChanged 检测到新快照）前保留最终位置，避免闪现回旧格。
    /// </summary>
    public Task MoveUnitAlongAsync(string unitId, IReadOnlyList<CellPos> path)
    {
        if (string.IsNullOrEmpty(unitId) || path == null || path.Count == 0)
        {
            return _vfx.WaitAsync(ScaledDuration(80f));
        }
        var unit = FindVisibleUnit(unitId);
        if (unit == null)
        {
            return _vfx.WaitAsync(ScaledDuration(80f));
        }
        var startLocal = UnitLocalCenter(unitId) ?? CellCenterLocal(unit.Position);
        if (_unitMoves.TryGetValue(unitId, out var existing) && !existing.Done)
        {
            existing.Done = true;
            existing.Completion.TrySetResult();
        }
        var waypoints = new List<CellPos>();
        foreach (var cell in path)
        {
            waypoints.Add(cell.Normalized());
        }
        var stepMs = Mathf.Round(90f * (float)_settings.AnimationScale());
        if (stepMs <= 0f)
        {
            var last = waypoints[^1];
            _unitMoves[unitId] = new UnitMoveState
            {
                UnitId = unitId,
                Waypoints = waypoints,
                CurrentLocal = CellCenterLocal(last),
                TargetLocal = CellCenterLocal(last),
                SegmentFrom = CellCenterLocal(last),
                LayerZ = last.Z,
                Done = true,
            };
            QueueRedraw();
            return Task.CompletedTask;
        }
        var first = waypoints[0];
        var state = new UnitMoveState
        {
            UnitId = unitId,
            Waypoints = waypoints,
            WaypointIndex = 0,
            SegmentFrom = startLocal,
            CurrentLocal = startLocal,
            TargetLocal = CellCenterLocal(first),
            LayerZ = first.Z,
            StepMs = stepMs,
            ElapsedMs = 0f,
        };
        _unitMoves[unitId] = state;
        MoveAnimationCount++;
        QueueRedraw();
        return state.Completion.Task;
    }

    private UnitRender? FindVisibleUnit(string unitId)
    {
        foreach (var unit in VisibleUnits())
        {
            if (unit.Id == unitId) return unit;
        }
        return null;
    }

    private void ClearUnitMoves()
    {
        if (_unitMoves.Count == 0) return;
        foreach (var state in _unitMoves.Values)
        {
            if (!state.Done)
            {
                state.Done = true;
                state.Completion.TrySetResult();
            }
        }
        _unitMoves.Clear();
        QueueRedraw();
    }

    private void TickUnitMoves(double deltaMs)
    {
        if (_unitMoves.Count == 0) return;
        var dirty = false;
        foreach (var state in new List<UnitMoveState>(_unitMoves.Values))
        {
            if (state.Done) continue;
            dirty = true;
            state.ElapsedMs += (float)deltaMs;
            while (state.ElapsedMs >= state.StepMs && !state.Done)
            {
                state.ElapsedMs -= state.StepMs;
                state.CurrentLocal = state.TargetLocal;
                state.WaypointIndex++;
                if (state.WaypointIndex >= state.Waypoints.Count)
                {
                    state.Done = true;
                    state.Completion.TrySetResult();
                    break;
                }
                state.SegmentFrom = state.CurrentLocal;
                var next = state.Waypoints[state.WaypointIndex];
                state.TargetLocal = CellCenterLocal(next);
                state.LayerZ = next.Z;
            }
            if (!state.Done)
            {
                var t = Mathf.Clamp(state.ElapsedMs / Mathf.Max(1f, state.StepMs), 0f, 1f);
                state.CurrentLocal = state.SegmentFrom.Lerp(state.TargetLocal, t);
            }
        }
        if (dirty)
        {
            QueueRedraw();
        }
    }

    public Vector2 AimImpactLocal(CellPos impact, AimEdge? edge)
    {
        if (edge == null) return CellCenterLocal(impact);
        if (edge.Axis == "vertical")
        {
            return new Vector2(edge.X * CELL, edge.Y * CELL + CELL / 2f);
        }
        return new Vector2(edge.X * CELL + CELL / 2f, edge.Y * CELL);
    }

    public Vector2 LocalToScreenPoint(Vector2 local)
    {
        return WorldToScreen(MARGIN + local.X, MARGIN + local.Y);
    }

    private Vector2 LocalToScreenVfx(Vector2 local)
    {
        return WorldToScreen(MARGIN + local.X, MARGIN + local.Y);
    }

    public bool IsUnitVisibleForEffects(string? unitId)
    {
        return !string.IsNullOrEmpty(unitId) && UnitVisibleForEffects(unitId);
    }

    public bool IsCellVisibleForEffects(CellPos cell) => CellVisibleForEffects(cell);

    public float BoardZoom => _zoom;

    public Vector2 CameraScroll => new(_scrollX, _scrollY);

    public Vector2 FocusScrollForLocal(Vector2 local, Vector2 screenPoint)
    {
        var world = new Vector2(MARGIN + local.X, MARGIN + local.Y);
        var zoom = Mathf.Max(0.01f, _zoom);
        return new Vector2(
            world.X - (screenPoint.X - Size.X * 0.5f) / zoom,
            world.Y - (screenPoint.Y - Size.Y * 0.5f) / zoom);
    }

    public Vector2 LocalToScreenWithScroll(Vector2 local, Vector2 scroll)
    {
        var world = new Vector2(MARGIN + local.X, MARGIN + local.Y);
        return new Vector2(
            Size.X * 0.5f + (world.X - scroll.X) * _zoom,
            Size.Y * 0.5f + (world.Y - scroll.Y) * _zoom);
    }

    public Rect2? UnitScreenRectAtScroll(string unitId, Vector2 scroll)
    {
        var local = UnitLocalCenter(unitId);
        if (local == null) return null;
        var center = LocalToScreenWithScroll(local.Value, scroll);
        var width = CELL * _zoom;
        return new Rect2(center - new Vector2(width, width) * 0.5f, new Vector2(width, width));
    }

    public async Task TweenCameraAsync(Vector2 targetScroll, float scaledMs)
    {
        if (scaledMs <= 0f)
        {
            _scrollX = targetScroll.X;
            _scrollY = targetScroll.Y;
            QueueRedraw();
            return;
        }
        var fromX = _scrollX;
        var fromY = _scrollY;
        var tween = CreateTween();
        tween.SetTrans(Tween.TransitionType.Cubic).SetEase(Tween.EaseType.Out);
        tween.TweenMethod(Callable.From<float>(progress =>
        {
            _scrollX = Mathf.Lerp(fromX, targetScroll.X, progress);
            _scrollY = Mathf.Lerp(fromY, targetScroll.Y, progress);
            QueueRedraw();
        }), 0f, 1f, scaledMs / 1000f);
        await ToSignal(tween, Tween.SignalName.Finished);
    }

    public void SetCameraScroll(Vector2 scroll, bool clamp = true)
    {
        _scrollX = scroll.X;
        _scrollY = scroll.Y;
        if (clamp) ClampCamera();
        QueueRedraw();
    }

    // ---------------- 战斗弹窗（5×7 像素点阵，顶层） ----------------

    private int ScaledDuration(float ms)
    {
        var scale = _settings.AnimationScale();
        return Mathf.Max(0, Mathf.RoundToInt(ms * (float)scale));
    }

    public void FlashAreaCells(IReadOnlyList<CellPos> cells, Color color, float alpha, int durationMs)
    {
        if (cells.Count == 0 || _settings.ReducedMotion) return;
        var scaled = ScaledDuration(durationMs);
        if (scaled <= 0) return;
        var now = Time.GetTicksMsec();
        foreach (var cell in cells)
        {
            _cellFlashes.Add(new CellFlash
            {
                Cell = cell.Normalized(),
                Color = color,
                Alpha = alpha,
                DurationMs = scaled,
                StartMs = now,
            });
        }
        QueueRedraw();
    }

    private void DrawCellFlashes(int layerZ)
    {
        if (_cellFlashes.Count == 0) return;
        var now = Time.GetTicksMsec();
        var baseSize = CELL - 4f;
        foreach (var flash in _cellFlashes)
        {
            if (flash.Cell.Z != layerZ) continue;
            var elapsed = now >= flash.StartMs ? now - flash.StartMs : 0;
            var t = flash.DurationMs > 0 ? Mathf.Clamp((float)elapsed / flash.DurationMs, 0f, 1f) : 1f;
            var alpha = flash.Alpha * (1f - t);
            if (alpha <= 0f) continue;
            var center = CellCenterScreen(flash.Cell);
            var size = baseSize * _zoom;
            DrawRect(new Rect2(center - new Vector2(size, size) * 0.5f, new Vector2(size, size)), new Color(flash.Color, alpha));
        }
    }

    public void PopupAtUnit(string unitId, IReadOnlyList<PopupRun> runs, int? direction = null, string? sourceId = null, bool emphasis = false)
    {
        if (_session?.Snapshot == null || !UnitVisibleForEffects(unitId)) return;
        var target = _session.Snapshot.FindUnit(unitId);
        if (target == null) return;
        var dir = direction;
        if (dir == null)
        {
            var source = !string.IsNullOrEmpty(sourceId) ? _session.Snapshot.FindUnit(sourceId) : null;
            dir = source != null
                ? CombatFeedback.HorizontalBounceDirection(source.Position.X, target.Position.X)
                : -1;
        }
        var totalMs = ScaledDuration(700f);
        if (totalMs <= 0) return;
        var lane = _popupLanes.TryGetValue(unitId, out var existing) ? existing : 0;
        _popupLanes[unitId] = lane + 1;
        var anchor = CellCenterLocal(target.Position.Normalized());
        anchor.Y -= CELL / 2f + 8f + (lane % 3) * 26f;
        _popups.Add(new PixelPopup
        {
            Runs = new List<PopupRun>(runs),
            LocalAnchor = anchor,
            Direction = dir.Value,
            StartMs = Time.GetTicksMsec(),
            DurationMs = _settings.ReducedMotion ? Mathf.Max(220, totalMs) : totalMs,
            Kind = 0,
            Block = emphasis ? 3 : 2,
            UnitId = unitId,
            ReducedMotion = _settings.ReducedMotion,
        });
        QueueRedraw();
    }

    public void PopupAtPoint(Vector2 localPoint, IReadOnlyList<PopupRun> runs, int durationMs = 650)
    {
        var scaled = ScaledDuration(durationMs);
        if (scaled <= 0) return;
        var anchor = new Vector2(localPoint.X, localPoint.Y - CELL / 2f - 8f);
        _popups.Add(new PixelPopup
        {
            Runs = new List<PopupRun>(runs),
            LocalAnchor = anchor,
            StartMs = Time.GetTicksMsec(),
            DurationMs = _settings.ReducedMotion ? Mathf.Max(220, scaled) : scaled,
            Kind = 1,
            ReducedMotion = _settings.ReducedMotion,
        });
        QueueRedraw();
    }

    public void SourceNamePopup(string unitId, string name)
    {
        if (_session?.Snapshot == null || string.IsNullOrWhiteSpace(name) || !UnitVisibleForEffects(unitId)) return;
        var anchor = UnitLocalCenter(unitId);
        if (anchor == null) return;
        var scaled = ScaledDuration(800f);
        if (scaled <= 0) return;
        _popups.Add(new PixelPopup
        {
            Runs = CombatFeedback.SourceNamePopup(name),
            LocalAnchor = new Vector2(anchor.Value.X, anchor.Value.Y - CELL / 2f - 24f),
            StartMs = Time.GetTicksMsec(),
            DurationMs = scaled,
            Kind = 2,
            ReducedMotion = _settings.ReducedMotion,
        });
        QueueRedraw();
    }

    private void ReleasePopupLane(PixelPopup popup)
    {
        if (popup.UnitId == null || popup.Kind != 0) return;
        if (!_popupLanes.TryGetValue(popup.UnitId, out var count)) return;
        if (count <= 1) _popupLanes.Remove(popup.UnitId);
        else _popupLanes[popup.UnitId] = count - 1;
    }

    private void DrawPopups()
    {
        if (_popups.Count == 0) return;
        var now = Time.GetTicksMsec();
        var zoom = _zoom;
        foreach (var popup in _popups)
        {
            var elapsed = now >= popup.StartMs ? now - popup.StartMs : 0;
            var t = popup.DurationMs > 0 ? Mathf.Clamp((float)elapsed / popup.DurationMs, 0f, 1f) : 1f;
            Vector2 screen;
            float alpha;
            float scale;
            if (popup.Kind == 0)
            {
                if (popup.ReducedMotion)
                {
                    screen = LocalToScreenPoint(popup.LocalAnchor);
                    alpha = 1f;
                    scale = 1f;
                }
                else
                {
                    var sample = CombatFeedback.SamplePopupMotion(t, popup.Direction);
                    screen = LocalToScreenPoint(popup.LocalAnchor + new Vector2(sample.OffsetX, -sample.OffsetY));
                    alpha = sample.Alpha;
                    scale = sample.Scale;
                }
            }
            else if (popup.Kind == 1)
            {
                if (popup.ReducedMotion)
                {
                    screen = LocalToScreenPoint(popup.LocalAnchor);
                    alpha = 1f;
                }
                else
                {
                    var rise = 10f * (1f - Mathf.Pow(1f - t, 2f));
                    alpha = t > 0.7f ? Mathf.Max(0f, 1f - (t - 0.7f) / 0.3f) : 1f;
                    screen = LocalToScreenPoint(new Vector2(popup.LocalAnchor.X, popup.LocalAnchor.Y - rise));
                }
                scale = 1f;
            }
            else
            {
                float rise;
                if (popup.ReducedMotion)
                {
                    alpha = 1f;
                    rise = 0f;
                }
                else
                {
                    alpha = t < 0.2f ? t / 0.2f : t > 0.75f ? 1f - (t - 0.75f) / 0.25f : 1f;
                    rise = 10f * (1f - Mathf.Pow(1f - t, 2f));
                }
                screen = LocalToScreenPoint(new Vector2(popup.LocalAnchor.X, popup.LocalAnchor.Y - rise));
                scale = 1f;
            }
            var texture = PixelGlyphFont.GetTexture(popup.Runs, popup.Block);
            if (texture == null) continue;
            var renderScale = scale * zoom;
            var size = texture.GetSize() * renderScale;
            DrawTextureRect(texture, new Rect2(screen - size * 0.5f, size), false, new Color(1, 1, 1, Mathf.Clamp(alpha, 0f, 1f)));
        }
    }

    public override void _Process(double delta)
    {
        if (_readyEmitPending > 0)
        {
            _readyEmitPending -= 1;
            if (_readyEmitPending == 0 && !_boardReadyNotified && _session?.Map != null && _session.Snapshot != null)
            {
                _boardReadyNotified = true;
                BoardReady?.Invoke();
            }
        }
        _vfx.Tick(delta);
        TickUnitMoves(delta * 1000.0);
        var dirty = false;
        if (_cellFlashes.Count > 0)
        {
            var nowFlash = Time.GetTicksMsec();
            var removedFlash = _cellFlashes.RemoveAll(f => nowFlash > f.StartMs + (ulong)Mathf.Max(1, f.DurationMs));
            if (removedFlash > 0 || _cellFlashes.Count > 0) dirty = true;
        }
        if (_popups.Count > 0)
        {
            var now = Time.GetTicksMsec();
            for (var i = _popups.Count - 1; i >= 0; i--)
            {
                var popup = _popups[i];
                if (now > popup.StartMs + (ulong)Mathf.Max(1, popup.DurationMs))
                {
                    ReleasePopupLane(popup);
                    _popups.RemoveAt(i);
                }
            }
            dirty = true;
        }
        if (_vfx.HasAny) dirty = true;
        if (dirty)
        {
            QueueRedraw();
        }
    }

    // ---------- 绘制辅助 ----------

    private static Color ParseColor(string? hex, Color fallback)
    {
        if (string.IsNullOrWhiteSpace(hex)) return fallback;
        var raw = hex.Trim();
        if (!raw.StartsWith('#')) raw = "#" + raw;
        try
        {
            return Color.FromHtml(raw);
        }
        catch
        {
            return fallback;
        }
    }

    private void DrawTextCentered(Font font, Vector2 center, string text, int fontSize, Color color)
    {
        var size = font.GetStringSize(text, HorizontalAlignment.Left, -1, fontSize);
        DrawString(font, new Vector2(center.X - size.X / 2f, center.Y + size.Y / 4f), text,
            HorizontalAlignment.Left, -1, fontSize, color);
    }
}
