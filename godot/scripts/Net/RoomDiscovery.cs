using System;
using System.Collections.Generic;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using System.Threading.Tasks;

namespace TacticsDnd.Net;

public sealed record ResolvedRoom(string RoomCode, string Url);

/// <summary>局域网房间号发现（UDP 47891），查询/回复格式与 engine/net/discovery.ts 和 Tauri resolve_room 一致。</summary>
public static class RoomDiscovery
{
    public const int DiscoveryPort = 47891;
    public const int DiscoveryVersion = 1;

    public static string NormalizeRoomCode(string input)
    {
        var builder = new StringBuilder();
        foreach (var ch in input.Trim().ToUpperInvariant())
        {
            if ((ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9'))
            {
                builder.Append(ch);
            }
        }
        return builder.ToString();
    }

    public static Task<ResolvedRoom> ResolveAsync(string roomCode, int timeoutMs = 2200)
    {
        return Task.Run(() => Resolve(roomCode, timeoutMs));
    }

    private static ResolvedRoom Resolve(string roomCode, int timeoutMs)
    {
        var code = NormalizeRoomCode(roomCode);
        if (code.Length != 4)
        {
            throw new ArgumentException("房间号必须为 4 位字母或数字");
        }

        UdpClient udp;
        try
        {
            udp = new UdpClient(new IPEndPoint(IPAddress.Any, 0));
            udp.EnableBroadcast = true;
            udp.Client.ReceiveTimeout = 180;
        }
        catch (Exception error)
        {
            throw new InvalidOperationException($"无法创建房间发现套接字：{error.Message}");
        }

        using (udp)
        {
            var query = $"{{\"magic\":\"tactical5e.discover\",\"version\":{DiscoveryVersion},\"roomCode\":\"{code}\"}}";
            var queryBytes = Encoding.UTF8.GetBytes(query);
            var targets = DiscoveryTargets();
            var deadline = Environment.TickCount64 + timeoutMs;
            var buffer = new byte[2048];

            while (Environment.TickCount64 < deadline)
            {
                foreach (var target in targets)
                {
                    try
                    {
                        udp.Send(queryBytes, queryBytes.Length, target);
                    }
                    catch
                    {
                        // 广播失败继续尝试其他目标。
                    }
                }
                var readUntil = Math.Min(deadline, Environment.TickCount64 + 180);
                while (Environment.TickCount64 < readUntil)
                {
                    try
                    {
                        IPEndPoint remote = new(IPAddress.Any, 0);
                        var received = udp.Receive(ref remote);
                        if (TryParseReply(received, remote, code, out var resolved))
                        {
                            return resolved;
                        }
                    }
                    catch (SocketException error) when (
                        error.SocketErrorCode is SocketError.TimedOut or SocketError.WouldBlock or
                            SocketError.ConnectionReset or SocketError.ConnectionAborted or
                            SocketError.ConnectionRefused or SocketError.MessageSize)
                    {
                        break;
                    }
                    catch (ObjectDisposedException)
                    {
                        break;
                    }
                }
            }
        }

        throw new InvalidOperationException(
            $"未在本机/局域网找到房间 {code}；跨网络加入需要内网穿透（当前搁置）");
    }

    private static bool TryParseReply(byte[] raw, IPEndPoint remote, string code, out ResolvedRoom resolved)
    {
        resolved = new ResolvedRoom(code, "");
        try
        {
            using var document = JsonDocument.Parse(raw);
            var root = document.RootElement;
            if (root.ValueKind != JsonValueKind.Object)
            {
                return false;
            }
            if (!root.TryGetProperty("magic", out var magic) || magic.ValueKind != JsonValueKind.String ||
                magic.GetString() != "tactical5e.room")
            {
                return false;
            }
            if (!root.TryGetProperty("version", out var version) || version.ValueKind != JsonValueKind.Number ||
                !version.TryGetInt32(out var versionNumber) || versionNumber != DiscoveryVersion)
            {
                return false;
            }
            if (!root.TryGetProperty("roomCode", out var roomCode) || roomCode.ValueKind != JsonValueKind.String ||
                roomCode.GetString() != code)
            {
                return false;
            }
            if (!root.TryGetProperty("wsPort", out var wsPort) || wsPort.ValueKind != JsonValueKind.Number ||
                !wsPort.TryGetInt32(out var port) || port <= 0 || port > 65535)
            {
                return false;
            }
            var address = remote.Address;
            if (address.Equals(IPAddress.Any) || address.Equals(IPAddress.IPv6Any))
            {
                address = IPAddress.Loopback;
            }
            var host = address.AddressFamily == AddressFamily.InterNetworkV6
                ? $"[{address}]"
                : address.ToString();
            resolved = new ResolvedRoom(code, $"ws://{host}:{port}");
            return true;
        }
        catch
        {
            return false;
        }
    }

    private static List<IPEndPoint> DiscoveryTargets()
    {
        var targets = new List<IPEndPoint>
        {
            new(IPAddress.Loopback, DiscoveryPort),
            new(IPAddress.Broadcast, DiscoveryPort),
        };
        var local = LocalIp.Detect();
        if (IPAddress.TryParse(local, out var ip) && ip.AddressFamily == AddressFamily.InterNetwork && !IPAddress.IsLoopback(ip))
        {
            var octets = ip.GetAddressBytes();
            var subnetBroadcast = new IPAddress(new[] { octets[0], octets[1], octets[2], (byte)255 });
            var endpoint = new IPEndPoint(subnetBroadcast, DiscoveryPort);
            if (!targets.Contains(endpoint))
            {
                targets.Add(endpoint);
            }
        }
        return targets;
    }
}
