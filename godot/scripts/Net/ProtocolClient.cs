using System;
using System.Text;
using System.Text.Json.Nodes;
using Godot;

namespace TacticsDnd.Net;

public enum TransportStatus
{
    Idle,
    Connecting,
    Ready,
    Rejected,
    Closed,
}

/// <summary>
/// WebSocket + JSON 信封客户端（协议 25），在 Godot 主线程每帧 Poll。
/// 只负责连接、信封、序号与消息分发；规则与合法动作全部由引擎决定。
/// </summary>
public sealed class ProtocolClient : IProtocolClient
{
    private WebSocketPeer? _peer;
    private string _playerName = "Hotseat";
    private string _ruleset = ContentHash.Ruleset;
    private bool _joined;
    private int _seq;
    private int _commandSeq;
    private bool _closedNotified;

    public TransportStatus Status { get; private set; } = TransportStatus.Idle;
    public string Detail { get; private set; } = "";
    public string Url { get; private set; } = "";

    public event Action<TransportStatus, string>? StatusChanged;
    public event Action<JsonObject>? WelcomeReceived;
    public event Action<JsonObject>? ResultReceived;
    public event Action<JsonObject>? SnapshotReceived;
    public event Action<JsonObject>? RejectedReceived;
    public event Action<JsonObject>? ReplayReceived;
    public event Action<JsonObject>? ByeReceived;

    public void Connect(string url, string playerName, string ruleset = ContentHash.Ruleset)
    {
        Url = url;
        _playerName = string.IsNullOrWhiteSpace(playerName) ? "Hotseat" : playerName.Trim();
        _ruleset = ruleset;
        _joined = false;
        _seq = 0;
        _commandSeq = 0;
        _closedNotified = false;
        var peer = new WebSocketPeer
        {
            InboundBufferSize = 16 * 1024 * 1024,
            OutboundBufferSize = 16 * 1024 * 1024,
            MaxQueuedPackets = 4096,
        };
        _peer = peer;
        SetStatus(TransportStatus.Connecting, "");
        var error = peer.ConnectToUrl(url);
        if (error != Error.Ok)
        {
            _peer = null;
            SetStatus(TransportStatus.Closed, "socket error");
        }
    }

    public void Poll()
    {
        var peer = _peer;
        if (peer == null)
        {
            return;
        }
        peer.Poll();
        var state = peer.GetReadyState();
        if (state == WebSocketPeer.State.Open)
        {
            if (!_joined)
            {
                _joined = true;
                SendJoin();
            }
            while (_peer == peer && peer.GetAvailablePacketCount() > 0)
            {
                var packet = peer.GetPacket();
                if (packet.Length == 0)
                {
                    break;
                }
                HandleText(Encoding.UTF8.GetString(packet));
            }
        }
        else if (state == WebSocketPeer.State.Closed)
        {
            _peer = null;
            if (!_closedNotified && Status != TransportStatus.Rejected)
            {
                _closedNotified = true;
                var reason = peer.GetCloseReason();
                SetStatus(TransportStatus.Closed, string.IsNullOrEmpty(reason) ? "" : reason);
            }
        }
    }

    public void SendCommand(JsonObject command)
    {
        var commandId = $"godot-{++_commandSeq}";
        Send("Command", new JsonObject
        {
            ["commandId"] = commandId,
            ["command"] = command,
        });
    }

    public void Resync()
    {
        Send("Resync", new JsonObject());
    }

    public void RequestReplay()
    {
        Send("GetReplay", new JsonObject());
    }

    public void Respond(string promptId, string optionId)
    {
        Send("Respond", new JsonObject
        {
            ["promptId"] = promptId,
            ["optionId"] = optionId,
        });
    }

    public void Close()
    {
        var peer = _peer;
        _peer = null;
        _joined = false;
        _closedNotified = true;
        peer?.Close();
        Status = TransportStatus.Closed;
    }

    private void SendJoin()
    {
        Send("Join", new JsonObject
        {
            ["protocolVersion"] = ContentHash.ProtocolVersion,
            ["clientVersion"] = ContentHash.ClientVersion,
            ["contentHash"] = ContentHash.ForRuleset(_ruleset),
            ["ruleset"] = _ruleset,
            ["playerName"] = _playerName,
        });
    }

    private void Send(string kind, JsonObject payload)
    {
        var peer = _peer;
        if (peer == null || peer.GetReadyState() != WebSocketPeer.State.Open)
        {
            return;
        }
        _seq++;
        var message = new JsonObject
        {
            ["v"] = ContentHash.ProtocolVersion,
            ["kind"] = kind,
            ["seq"] = _seq,
            ["ackSeq"] = 0,
            ["payload"] = payload,
        };
        peer.SendText(message.ToJsonString());
    }

    private void HandleText(string text)
    {
        JsonObject? root;
        try
        {
            root = JsonNode.Parse(text) as JsonObject;
        }
        catch
        {
            RejectMalformed("malformed json");
            return;
        }
        if (root == null || !TryGetEnvelope(root, out var kind, out var payload))
        {
            RejectMalformed("malformed server message");
            return;
        }

        switch (kind)
        {
            case "Welcome":
                SetStatus(TransportStatus.Ready, "");
                WelcomeReceived?.Invoke(payload);
                break;
            case "Result":
                ResultReceived?.Invoke(payload);
                break;
            case "Snapshot":
                SnapshotReceived?.Invoke(payload);
                break;
            case "Rejected":
                var reason = JsonUtil.GetString(payload, "reason") ?? "REJECTED";
                SetStatus(TransportStatus.Rejected, reason);
                RejectedReceived?.Invoke(payload);
                break;
            case "Replay":
                ReplayReceived?.Invoke(payload);
                break;
            case "Pong":
                break;
            case "Bye":
                var byeReason = JsonUtil.GetString(payload, "reason") ?? "";
                _closedNotified = true;
                SetStatus(TransportStatus.Closed, byeReason);
                ByeReceived?.Invoke(payload);
                break;
            default:
                RejectMalformed("malformed server message");
                break;
        }
    }

    private static bool TryGetEnvelope(JsonObject root, out string kind, out JsonObject payload)
    {
        kind = "";
        payload = null!;
        if (!TryGetInt(root, "v", out var version) || version <= 0)
        {
            return false;
        }
        if (!TryGetInt(root, "seq", out var seq) || seq <= 0)
        {
            return false;
        }
        if (!TryGetInt(root, "ackSeq", out var ackSeq) || ackSeq < 0)
        {
            return false;
        }
        if (!root.TryGetPropertyValue("kind", out var kindNode) ||
            kindNode is not JsonValue kindValue ||
            !kindValue.TryGetValue<string>(out var kindText) ||
            string.IsNullOrEmpty(kindText))
        {
            return false;
        }
        if (!root.TryGetPropertyValue("payload", out var payloadNode) || payloadNode is not JsonObject payloadObject)
        {
            return false;
        }
        kind = kindText;
        payload = payloadObject;
        return true;
    }

    private static bool TryGetInt(JsonObject obj, string key, out int value)
    {
        value = 0;
        if (!obj.TryGetPropertyValue(key, out var node) || node is not JsonValue jsonValue)
        {
            return false;
        }
        if (jsonValue.TryGetValue<int>(out var intValue))
        {
            value = intValue;
            return true;
        }
        if (jsonValue.TryGetValue<long>(out var longValue) && longValue is >= int.MinValue and <= int.MaxValue)
        {
            value = (int)longValue;
            return true;
        }
        return false;
    }

    private void RejectMalformed(string detail)
    {
        var peer = _peer;
        _peer = null;
        _closedNotified = true;
        peer?.Close();
        SetStatus(TransportStatus.Rejected, detail);
    }

    private void SetStatus(TransportStatus status, string detail)
    {
        var changed = Status != status || Detail != detail;
        Status = status;
        Detail = detail;
        if (changed || status == TransportStatus.Ready)
        {
            StatusChanged?.Invoke(status, detail);
        }
    }
}
