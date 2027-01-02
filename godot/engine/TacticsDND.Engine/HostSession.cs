using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Engine;

public sealed class RoomDiscoveryResponder : IDisposable
{
    private readonly string _roomCode;
    private readonly int _wsPort;
    private readonly int _port;
    private Socket? _socket;
    private Thread? _thread;
    private volatile bool _stopped;
    private int _actualPort;

    public int Port => _actualPort;

    public RoomDiscoveryResponder(string roomCode, int wsPort, int port = Constants.RoomDiscoveryPort)
    {
        _roomCode = roomCode.ToUpperInvariant();
        _wsPort = wsPort;
        _port = port;
    }

    public void Start()
    {
        var socket = new Socket(AddressFamily.InterNetwork, SocketType.Dgram, ProtocolType.Udp);
        socket.SetSocketOption(SocketOptionLevel.Socket, SocketOptionName.ReuseAddress, true);
        socket.Bind(new IPEndPoint(IPAddress.Any, _port));
        socket.ReceiveTimeout = 250;
        _socket = socket;
        _actualPort = ((IPEndPoint)socket.LocalEndPoint!).Port;
        _stopped = false;
        _thread = new Thread(Loop) { IsBackground = true, Name = "RoomDiscovery" };
        _thread.Start();
    }

    private void Loop()
    {
        var buffer = new byte[2048];
        while (!_stopped)
        {
            EndPoint remote = new IPEndPoint(IPAddress.Any, 0);
            int received;
            try
            {
                received = _socket!.ReceiveFrom(buffer, ref remote);
            }
            catch (SocketException error) when (error.SocketErrorCode is SocketError.TimedOut or SocketError.WouldBlock or SocketError.ConnectionReset)
            {
                continue;
            }
            catch
            {
                if (_stopped) break;
                continue;
            }
            try
            {
                var text = Encoding.UTF8.GetString(buffer, 0, received);
                var query = JsJson.Parse(text) as JsonObject;
                if (query is null) continue;
                if (J.StrOrNull(query, "magic") != "tactical5e.discover") continue;
                if (J.Int(query, "version", int.MinValue) != Constants.RoomDiscoveryVersion) continue;
                if (J.StrOrNull(query, "roomCode") != _roomCode) continue;
                var reply = new JsonObject
                {
                    ["magic"] = "tactical5e.room",
                    ["version"] = Constants.RoomDiscoveryVersion,
                    ["roomCode"] = _roomCode,
                    ["wsPort"] = _wsPort,
                    ["protocolVersion"] = Constants.ProtocolVersion,
                };
                var bytes = Encoding.UTF8.GetBytes(JsJson.Canonical(reply));
                _socket!.SendTo(bytes, remote);
            }
            catch
            {
                // 忽略非本协议报文。
            }
        }
    }

    public void Dispose()
    {
        _stopped = true;
        try { _socket?.Close(); } catch { }
        try { _thread?.Join(500); } catch { }
        _socket = null;
    }
}

public sealed class HostSession : IDisposable
{
    private sealed class PeerConn
    {
        public WebSocketConnection Connection { get; init; } = null!;
        public ServerEnvelopeWriter Writer { get; init; } = new();
        public bool Joined { get; set; }
    }

    private readonly GameHub _hub;
    private readonly string _bind;
    private readonly int _port;
    private readonly string? _roomCode;
    private readonly Dictionary<string, PeerConn> _peers = new();
    private readonly object _gate = new();
    private WebSocketServer? _server;
    private RoomDiscoveryResponder? _discovery;

    public GameHub Hub => _hub;
    public int Port => _server?.Port ?? 0;

    public HostSession(GameHub hub, string bind, int port, string? roomCode = null)
    {
        _hub = hub;
        _bind = bind;
        _port = port;
        _roomCode = roomCode;
    }

    public void Start()
    {
        var server = new WebSocketServer(_bind, _port);
        server.Connected += OnConnected;
        server.TextReceived += OnText;
        server.Disconnected += OnDisconnected;
        server.Start();
        _server = server;
        if (!string.IsNullOrEmpty(_roomCode))
        {
            try
            {
                var discovery = new RoomDiscoveryResponder(_roomCode!, server.Port);
                discovery.Start();
                _discovery = discovery;
            }
            catch
            {
                // 发现端口占用时主机仍可运行（与 Node 实现一致）。
            }
        }
    }

    private void OnConnected(WebSocketConnection connection)
    {
        lock (_gate) _peers[connection.Id] = new PeerConn { Connection = connection };
    }

    private void OnDisconnected(WebSocketConnection connection)
    {
        lock (_gate) _peers.Remove(connection.Id);
        _hub.RemovePeer(connection.Id);
    }

    private void SendRejected(PeerConn peer, string reason, string detail)
    {
        var payload = new JsonObject
        {
            ["reason"] = reason,
            ["mismatches"] = new JsonArray(),
            ["detail"] = detail,
        };
        SendBody(peer, new JsonObject { ["kind"] = "Rejected", ["payload"] = payload });
    }

    private void SendBody(PeerConn peer, JsonObject body)
    {
        var kind = J.Str(body, "kind");
        var payload = body["payload"];
        var envelope = peer.Writer.Envelope(kind, payload);
        _server?.Send(peer.Connection, JsJson.Canonical(envelope));
    }

    private void OnText(WebSocketConnection connection, string text)
    {
        PeerConn? peer;
        lock (_gate) _peers.TryGetValue(connection.Id, out peer);
        if (peer is null) return;
        var parsed = ProtocolCodec.ParseClientMessage(text);
        if (!parsed.Ok)
        {
            SendRejected(peer, parsed.RejectReason, parsed.RejectDetail);
            return;
        }
        peer.Writer.SetAck(parsed.Seq);
        if (parsed.Kind == "Join")
        {
            var outcome = _hub.Join(connection.Id, body => SendBody(peer, body), parsed.Payload);
            if (outcome.Ok)
            {
                peer.Joined = true;
            }
            else
            {
                SendBody(peer, new JsonObject { ["kind"] = "Rejected", ["payload"] = outcome.Rejected?.DeepClone() });
            }
            return;
        }
        if (!peer.Joined)
        {
            SendRejected(peer, "BAD_TOKEN", "not joined");
            return;
        }
        _hub.Handle(connection.Id, new JsonObject { ["kind"] = parsed.Kind, ["payload"] = parsed.Payload.DeepClone() });
    }

    public void Dispose()
    {
        _discovery?.Dispose();
        _discovery = null;
        _server?.Dispose();
        _server = null;
        lock (_gate) _peers.Clear();
    }
}
