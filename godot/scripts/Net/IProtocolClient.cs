using System;
using System.Text.Json.Nodes;

namespace TacticsDnd.Net;

/// <summary>协议客户端抽象：WebSocket 外置引擎与进程内 C# 引擎共用同一信封/事件语义。</summary>
public interface IProtocolClient
{
    TransportStatus Status { get; }
    string Detail { get; }
    string Url { get; }

    event Action<TransportStatus, string>? StatusChanged;
    event Action<JsonObject>? WelcomeReceived;
    event Action<JsonObject>? ResultReceived;
    event Action<JsonObject>? SnapshotReceived;
    event Action<JsonObject>? RejectedReceived;
    event Action<JsonObject>? ReplayReceived;
    event Action<JsonObject>? ByeReceived;

    void Connect(string url, string playerName, string ruleset = ContentHash.Ruleset);
    void Poll();
    void SendCommand(JsonObject command);
    void Resync();
    void RequestReplay();
    void Respond(string promptId, string optionId);
    void Close();
}
