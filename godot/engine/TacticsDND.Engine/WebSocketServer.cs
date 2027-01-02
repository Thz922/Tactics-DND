using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;

namespace TacticsDND.Engine;

/// <summary>最小 RFC6455 服务端（文本帧、掩码、分片/续帧、ping/pong、close、64 位长度）。</summary>
public sealed class WebSocketServer : IDisposable
{
    private const string Guid = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
    private readonly IPAddress _bindAddress;
    private readonly int _port;
    private TcpListener? _listener;
    private Thread? _acceptThread;
    private readonly List<WebSocketConnection> _connections = new();
    private readonly object _connectionsGate = new();
    private volatile bool _stopped;
    private int _connectionSerial;

    public int Port { get; private set; }
    public event Action<WebSocketConnection>? Connected;
    public event Action<WebSocketConnection, string>? TextReceived;
    public event Action<WebSocketConnection>? Disconnected;

    public WebSocketServer(string bindAddress, int port)
    {
        _bindAddress = bindAddress is "0.0.0.0" or "*" or "" ? IPAddress.Any : IPAddress.Parse(bindAddress);
        _port = port;
    }

    public void Start()
    {
        _listener = new TcpListener(_bindAddress, _port);
        _listener.Start();
        Port = ((IPEndPoint)_listener.LocalEndpoint).Port;
        _stopped = false;
        _acceptThread = new Thread(AcceptLoop) { IsBackground = true, Name = "WsAccept" };
        _acceptThread.Start();
    }

    private void AcceptLoop()
    {
        while (!_stopped)
        {
            TcpClient client;
            try
            {
                client = _listener!.AcceptTcpClient();
            }
            catch
            {
                if (_stopped) break;
                continue;
            }
            try
            {
                client.NoDelay = true;
                var stream = client.GetStream();
                if (!Handshake(stream))
                {
                    client.Close();
                    continue;
                }
                var connection = new WebSocketConnection($"ws-{Interlocked.Increment(ref _connectionSerial)}", client, stream);
                lock (_connectionsGate) _connections.Add(connection);
                Connected?.Invoke(connection);
                var reader = new Thread(() => ReadLoop(connection)) { IsBackground = true, Name = "WsRead" };
                reader.Start();
            }
            catch
            {
                try { client.Close(); } catch { }
            }
        }
    }

    private static bool Handshake(NetworkStream stream)
    {
        var buffer = new byte[16 * 1024];
        var length = 0;
        while (length < buffer.Length)
        {
            int read;
            try { read = stream.Read(buffer, length, buffer.Length - length); }
            catch { return false; }
            if (read <= 0) return false;
            length += read;
            var text = Encoding.ASCII.GetString(buffer, 0, length);
            var end = text.IndexOf("\r\n\r\n", StringComparison.Ordinal);
            if (end < 0) continue;
            var lines = text[..end].Split("\r\n");
            var headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            foreach (var line in lines.Skip(1))
            {
                var colon = line.IndexOf(':');
                if (colon <= 0) continue;
                headers[line[..colon].Trim()] = line[(colon + 1)..].Trim();
            }
            if (!lines[0].StartsWith("GET ", StringComparison.Ordinal) ||
                !headers.TryGetValue("Sec-WebSocket-Key", out var key) ||
                !headers.TryGetValue("Upgrade", out var upgrade) ||
                !upgrade.Equals("websocket", StringComparison.OrdinalIgnoreCase))
            {
                var bad = Encoding.ASCII.GetBytes("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
                try { stream.Write(bad, 0, bad.Length); } catch { }
                return false;
            }
            var accept = Convert.ToBase64String(SHA1.HashData(Encoding.ASCII.GetBytes(key + Guid)));
            var response = "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accept + "\r\n\r\n";
            var bytes = Encoding.ASCII.GetBytes(response);
            stream.Write(bytes, 0, bytes.Length);
            stream.Flush();
            return true;
        }
        return false;
    }

    private static bool ReadExact(NetworkStream stream, byte[] buffer, int offset, int count)
    {
        var read = 0;
        while (read < count)
        {
            int chunk;
            try { chunk = stream.Read(buffer, offset + read, count - read); }
            catch { return false; }
            if (chunk <= 0) return false;
            read += chunk;
        }
        return true;
    }

    private void ReadLoop(WebSocketConnection connection)
    {
        var stream = connection.Stream;
        var fragments = new MemoryStream();
        var fragmentOpcode = 0;
        try
        {
            while (!_stopped)
            {
                var header = new byte[2];
                if (!ReadExact(stream, header, 0, 2)) break;
                var fin = (header[0] & 0x80) != 0;
                var rsv = header[0] & 0x70;
                var opcode = header[0] & 0x0F;
                var masked = (header[1] & 0x80) != 0;
                long payloadLength = header[1] & 0x7F;
                if (rsv != 0) break;
                if (payloadLength == 126)
                {
                    var ext = new byte[2];
                    if (!ReadExact(stream, ext, 0, 2)) break;
                    payloadLength = (ext[0] << 8) | ext[1];
                }
                else if (payloadLength == 127)
                {
                    var ext = new byte[8];
                    if (!ReadExact(stream, ext, 0, 8)) break;
                    payloadLength = 0;
                    for (var i = 0; i < 8; i++) payloadLength = (payloadLength << 8) | ext[i];
                }
                if (payloadLength < 0 || payloadLength > 64L * 1024 * 1024) break;
                var mask = new byte[4];
                if (masked && !ReadExact(stream, mask, 0, 4)) break;
                var payload = new byte[(int)payloadLength];
                if (payloadLength > 0 && !ReadExact(stream, payload, 0, (int)payloadLength)) break;
                if (masked)
                {
                    for (var i = 0; i < payload.Length; i++) payload[i] ^= mask[i % 4];
                }
                if (opcode == 0x8)
                {
                    connection.SendFrame(0x8, payload);
                    break;
                }
                if (opcode == 0x9)
                {
                    connection.SendFrame(0xA, payload);
                    continue;
                }
                if (opcode == 0xA) continue;
                if (opcode == 0x1 || opcode == 0x0)
                {
                    if (opcode == 0x1)
                    {
                        fragments.SetLength(0);
                        fragmentOpcode = 0x1;
                    }
                    else if (fragmentOpcode != 0x1)
                    {
                        break;
                    }
                    fragments.Write(payload, 0, payload.Length);
                    if (fin)
                    {
                        var text = Encoding.UTF8.GetString(fragments.GetBuffer(), 0, (int)fragments.Length);
                        fragments.SetLength(0);
                        fragmentOpcode = 0;
                        TextReceived?.Invoke(connection, text);
                    }
                    continue;
                }
                if (opcode == 0x2) continue;
                break;
            }
        }
        catch
        {
            // 连接异常断开按关闭处理。
        }
        finally
        {
            connection.MarkClosed();
            lock (_connectionsGate) _connections.Remove(connection);
            Disconnected?.Invoke(connection);
        }
    }

    public void Send(WebSocketConnection connection, string text)
    {
        if (connection.Closed) return;
        try
        {
            connection.SendFrame(0x1, Encoding.UTF8.GetBytes(text));
        }
        catch
        {
            connection.MarkClosed();
        }
    }

    public void Dispose()
    {
        _stopped = true;
        try { _listener?.Stop(); } catch { }
        List<WebSocketConnection> copy;
        lock (_connectionsGate) copy = _connections.ToList();
        foreach (var connection in copy) connection.Close();
        lock (_connectionsGate) _connections.Clear();
    }
}

public sealed class WebSocketConnection
{
    private readonly TcpClient _client;
    private readonly NetworkStream _stream;
    private readonly object _writeGate = new();
    private volatile bool _closed;

    public string Id { get; }
    public NetworkStream Stream => _stream;
    public bool Closed => _closed;

    public WebSocketConnection(string id, TcpClient client, NetworkStream stream)
    {
        Id = id;
        _client = client;
        _stream = stream;
    }

    public void MarkClosed() => _closed = true;

    public void SendFrame(int opcode, byte[] payload)
    {
        lock (_writeGate)
        {
            if (_closed) return;
            var length = payload.Length;
            using var header = new MemoryStream();
            header.WriteByte((byte)(0x80 | opcode));
            if (length < 126)
            {
                header.WriteByte((byte)length);
            }
            else if (length <= 0xFFFF)
            {
                header.WriteByte(126);
                header.WriteByte((byte)(length >> 8));
                header.WriteByte((byte)(length & 0xFF));
            }
            else
            {
                header.WriteByte(127);
                for (var i = 7; i >= 0; i--) header.WriteByte((byte)((long)length >> (8 * i)));
            }
            var headerBytes = header.ToArray();
            _stream.Write(headerBytes, 0, headerBytes.Length);
            if (length > 0) _stream.Write(payload, 0, length);
            _stream.Flush();
        }
    }

    public void Close()
    {
        if (_closed) return;
        _closed = true;
        try { _client.Close(); } catch { }
    }
}
