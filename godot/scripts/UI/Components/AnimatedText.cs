using System;
using System.Globalization;
using Godot;

namespace TacticsDnd.UI.Components;

/// <summary>乱码解密文本（移植 src/hooks/useDecodeText.ts 的 useDecodeText）。</summary>
public partial class DecodeLabel : Label
{
    public const string ScrambleGlyphs = "▓▒░█#%&@$ABCDEFGHJKLMNPQRSTUVWXYZ0123456789";
    public const int IntervalMs = 42;

    private string _targetText = "";
    private string[] _chars = Array.Empty<string>();
    private bool _reducedMotion;
    private bool _active;
    private ulong _startedMs;
    private int _progress;
    private int _tick;

    public bool ReducedMotion
    {
        get => _reducedMotion;
        set => _reducedMotion = value;
    }

    public string TargetText => _targetText;

    public void SetTarget(string text, bool animate)
    {
        text ??= "";
        if (text == _targetText && (animate || !_active))
        {
            if (!animate && _active)
            {
                Finish();
            }
            else if (text == _targetText && TargetIsShown(text))
            {
                return;
            }
        }
        if (text == _targetText && _active) return;
        _targetText = text;
        _chars = SplitRunes(text);
        if (!animate || _reducedMotion || _chars.Length == 0)
        {
            Finish();
            return;
        }
        _active = true;
        _progress = 0;
        _tick = 0;
        _startedMs = Time.GetTicksMsec();
        ApplyScramble(0);
        SetProcess(true);
    }

    private bool TargetIsShown(string text) => Text == text && !_active;

    private static string[] SplitRunes(string value)
    {
        var list = new System.Collections.Generic.List<string>();
        var enumerator = StringInfo.GetTextElementEnumerator(value);
        while (enumerator.MoveNext())
        {
            list.Add(enumerator.GetTextElement());
        }
        return list.ToArray();
    }

    private void Finish()
    {
        _active = false;
        _progress = _chars.Length;
        Text = _targetText;
        SetProcess(false);
    }

    public override void _Process(double delta)
    {
        if (!_active) return;
        var elapsed = (long)(Time.GetTicksMsec() - _startedMs);
        var totalFrames = Mathf.Max(_chars.Length + 6, 14);
        var frame = (int)Mathf.Floor(elapsed / (float)IntervalMs);
        if (frame != _tick)
        {
            _tick = frame;
            _progress = Mathf.Min(_chars.Length, (int)Mathf.Floor((float)frame / totalFrames * _chars.Length));
            ApplyScramble(frame);
        }
        if (frame >= totalFrames)
        {
            Finish();
        }
    }

    private void ApplyScramble(int frame)
    {
        if (_progress >= _chars.Length)
        {
            Finish();
            return;
        }
        var sb = new System.Text.StringBuilder();
        for (var i = 0; i < _chars.Length; i++)
        {
            var ch = _chars[i];
            if (i < _progress || ch == " " || ch == "\n" || ch == "\t")
            {
                sb.Append(ch);
                continue;
            }
            var glyphIndex = (i * 7 + frame * 13 + i * frame) % ScrambleGlyphs.Length;
            sb.Append(ScrambleGlyphs[glyphIndex]);
        }
        Text = sb.ToString();
    }
}

/// <summary>打字机逐字文本（100 字/秒，带金色闪烁光标；移植 useTypewriterText）。</summary>
public partial class TypewriterLabel : RichTextLabel
{
    public const float CharsPerSecond = 100f;
    public const int CursorBlinkMs = 900;

    private string _targetText = "";
    private string[] _chars = Array.Empty<string>();
    private bool _reducedMotion;
    private bool _active;
    private ulong _startedMs;
    private int _shownCount;
    private Color _textColor = ThemeTokens.Parchment;

    public bool ReducedMotion
    {
        get => _reducedMotion;
        set => _reducedMotion = value;
    }

    public Color TextColor
    {
        get => _textColor;
        set
        {
            _textColor = value;
            AddThemeColorOverride("default_color", value);
        }
    }

    public TypewriterLabel()
    {
        BbcodeEnabled = true;
        FitContent = true;
        ScrollActive = false;
        SelectionEnabled = false;
        AutowrapMode = TextServer.AutowrapMode.WordSmart;
        SizeFlagsHorizontal = SizeFlags.ExpandFill;
        MouseFilter = MouseFilterEnum.Ignore;
        AddThemeFontOverride("normal_font", TacticsTheme.BodyFont);
        AddThemeColorOverride("default_color", _textColor);
        SetProcess(false);
    }

    public void SetTextSize(int size)
    {
        AddThemeFontSizeOverride("normal_font_size", size);
    }

    public void SetTarget(string text, bool animate)
    {
        text ??= "";
        if (text == _targetText)
        {
            if (!animate && _active)
            {
                Finish();
            }
            return;
        }
        _targetText = text;
        _chars = SplitRunes(text);
        if (!animate || _reducedMotion || _chars.Length == 0)
        {
            Finish();
            return;
        }
        _active = true;
        _shownCount = 0;
        _startedMs = Time.GetTicksMsec();
        Apply(0);
        SetProcess(true);
    }

    private static string[] SplitRunes(string value)
    {
        var list = new System.Collections.Generic.List<string>();
        var enumerator = StringInfo.GetTextElementEnumerator(value);
        while (enumerator.MoveNext())
        {
            list.Add(enumerator.GetTextElement());
        }
        return list.ToArray();
    }

    private static string EscapeBbcode(string value)
    {
        return value.Replace("[", "[lb]");
    }

    private void Finish()
    {
        _active = false;
        _shownCount = _chars.Length;
        Text = EscapeBbcode(_targetText);
        SetProcess(false);
    }

    public override void _Process(double delta)
    {
        if (!_active) return;
        var elapsed = (long)(Time.GetTicksMsec() - _startedMs);
        var revealed = Mathf.Min(_chars.Length, (int)Mathf.Floor(elapsed / 1000f * CharsPerSecond));
        if (revealed != _shownCount)
        {
            _shownCount = revealed;
        }
        Apply(elapsed);
        if (revealed >= _chars.Length)
        {
            Finish();
        }
    }

    private void Apply(long elapsedMs)
    {
        var sb = new System.Text.StringBuilder();
        for (var i = 0; i < _shownCount && i < _chars.Length; i++)
        {
            sb.Append(EscapeBbcode(_chars[i]));
        }
        if (_shownCount < _chars.Length)
        {
            var cursorOn = ((elapsedMs / CursorBlinkMs) % 2) == 0;
            if (cursorOn)
            {
                sb.Append("[color=#f0d98a]▌[/color]");
            }
        }
        Text = sb.ToString();
    }
}
