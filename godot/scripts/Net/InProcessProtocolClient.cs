using System;
using System.Collections.Concurrent;
using System.Text.Json.Nodes;
using System.Threading;
using TacticsDND.Engine;

namespace TacticsDnd.Net;

/// <summary>
/// 进程内 C# 引擎适配器：不经过 socket，直接以同一 ClientMessageBody/ServerMessageBody
/// 结构与 GameHub 交互；对 GameSession 暴露与 WebSocket ProtocolClient 完全相同的事件与状态。
/// Join 与命令都在单一后台线程按序交给 GameHub（AI 泵也可能在此线程整段执行），
/// 服务端回调只入队，由主线程 Poll 排水，主线程不获取引擎锁、不执行引擎计算。
/// </summary>
public sealed class InProcessProtocolClient : IProtocolClient
{
    private readonly GameHub _hub;
    private readonly string _peerId;
    private readonly BlockingCollection<Action> _outbox = new();
    private readonly ConcurrentQueue<JsonObject> _inbox = new();
    private Thread? _worker;
    private volatile bool _joined;
    private volatile bool _closed;
    private bool _joinEnqueued;
    private int _commandSeq;
    private string _playerName = "Hotseat";
    private string _ruleset = ContentHash.Ruleset;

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

    public InProcessProtocolClient(GameHub hub, string? peerId = null)
    {
        _hub = hub;
        _peerId = string.IsNullOrEmpty(peerId) ? $"inproc-{Guid.NewGuid():N}" : peerId!;
    }

    public void Connect(string url, string playerName, string ruleset = ContentHash.Ruleset)
    {
        Url = url;
        _playerName = string.IsNullOrWhiteSpace(playerName) ? "Hotseat" : playerName.Trim();
        _ruleset = ruleset;
        _joined = false;
        _closed = false;
        _joinEnqueued = false;
        _commandSeq = 0;
        if (_worker == null)
        {
            _worker = new Thread(WorkerLoop)
            {
                IsBackground = true,
                Name = $"InProcessEngine-{_peerId}",
            };
            _worker.Start();
        }
        SetStatus(TransportStatus.Connecting, "");
    }

    public void Poll()
    {
        DrainInbox();
        if (_closed || _joinEnqueued || Status != TransportStatus.Connecting)
        {
            return;
        }
        _joinEnqueued = true;
        _joined = true;
        var payload = new JsonObject
        {
            ["protocolVersion"] = ContentHash.ProtocolVersion,
            ["clientVersion"] = ContentHash.ClientVersion,
            ["contentHash"] = ContentHash.ForRuleset(_ruleset),
            ["ruleset"] = _ruleset,
            ["playerName"] = _playerName,
        };
        if (!Enqueue(() => JoinWorker(payload)))
        {
            _joinEnqueued = false;
            _joined = false;
        }
        DrainInbox();
    }

    private void JoinWorker(JsonObject payload)
    {
        if (_closed)
        {
            return;
        }
        JoinOutcome outcome;
        try
        {
            outcome = _hub.Join(_peerId, OnServerBody, payload);
        }
        catch (Exception error)
        {
            outcome = new JoinOutcome
            {
                Ok = false,
                Rejected = new JsonObject { ["reason"] = "JOIN_FAILED", ["detail"] = error.Message },
            };
        }
        if (outcome.Ok)
        {
            return;
        }
        _joined = false;
        var rejected = outcome.Rejected ?? new JsonObject { ["reason"] = "BAD_TOKEN" };
        OnServerBody(new JsonObject { ["kind"] = "Rejected", ["payload"] = rejected });
    }

    private void WorkerLoop()
    {
        foreach (var action in _outbox.GetConsumingEnumerable())
        {
            try
            {
                action();
            }
            catch (Exception error)
            {
                Console.Error.WriteLine($"[inproc] engine error: {error.Message}");
            }
        }
    }

    private void DrainInbox()
    {
        if (_closed)
        {
            while (_inbox.TryDequeue(out _)) { }
            return;
        }
        while (_inbox.TryDequeue(out var body))
        {
            Dispatch(body);
        }
    }

    private void OnServerBody(JsonObject body)
    {
        if (_closed)
        {
            return;
        }
        // Hub 为每个 peer 发送的是独立消息对象，入队后不再被引擎改写，可直接传递避免整包复制。
        _inbox.Enqueue(body);
    }

    private void Dispatch(JsonObject body)
    {
        if (_closed)
        {
            return;
        }
        var kind = JsonUtil.GetString(body, "kind") ?? "";
        var payload = JsonUtil.AsObject(body["payload"]) ?? new JsonObject();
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
                SetStatus(TransportStatus.Rejected, JsonUtil.GetString(payload, "reason") ?? "REJECTED");
                RejectedReceived?.Invoke(payload);
                break;
            case "Replay":
                ReplayReceived?.Invoke(payload);
                break;
            case "Pong":
                break;
            case "Bye":
                SetStatus(TransportStatus.Closed, JsonUtil.GetString(payload, "reason") ?? "");
                ByeReceived?.Invoke(payload);
                break;
        }
    }

    private bool Enqueue(Action action)
    {
        if (_closed || _outbox.IsAddingCompleted)
        {
            return false;
        }
        try
        {
            _outbox.Add(action);
            return true;
        }
        catch (InvalidOperationException)
        {
            return false;
        }
    }

    private void Send(string kind, JsonObject payload)
    {
        if (_closed || !_joined || _outbox.IsAddingCompleted)
        {
            return;
        }
        var message = new JsonObject { ["kind"] = kind, ["payload"] = payload };
        Enqueue(() => _hub.Handle(_peerId, message));
    }

    public void SendCommand(JsonObject command)
    {
        var commandId = $"godot-{++_commandSeq}";
        Send("Command", new JsonObject { ["commandId"] = commandId, ["command"] = command });
    }

    public void Resync() => Send("Resync", new JsonObject());

    public void RequestReplay() => Send("GetReplay", new JsonObject());

    public void Respond(string promptId, string optionId)
    {
        Send("Respond", new JsonObject { ["promptId"] = promptId, ["optionId"] = optionId });
    }

    public void Close()
    {
        if (_closed)
        {
            return;
        }
        var joined = _joined;
        _joined = false;
        if (joined && !_outbox.IsAddingCompleted)
        {
            var bye = new JsonObject { ["kind"] = "Bye", ["payload"] = new JsonObject() };
            Enqueue(() => _hub.Handle(_peerId, bye));
        }
        _closed = true;
        try
        {
            _outbox.CompleteAdding();
        }
        catch (ObjectDisposedException)
        {
            // ignore
        }
        Status = TransportStatus.Closed;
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
