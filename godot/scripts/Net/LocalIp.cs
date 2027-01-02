using System;
using System.Net;
using System.Net.Sockets;

namespace TacticsDnd.Net;

public static class LocalIp
{
    public static string Detect()
    {
        try
        {
            using var socket = new Socket(AddressFamily.InterNetwork, SocketType.Dgram, ProtocolType.Udp);
            socket.Connect("8.8.8.8", 80);
            if (socket.LocalEndPoint is IPEndPoint endPoint)
            {
                return endPoint.Address.ToString();
            }
        }
        catch
        {
            // 无外网路由时回退环回。
        }
        return "127.0.0.1";
    }

    public static string LocalConnectUrl(string url)
    {
        return url.Replace("://0.0.0.0:", "://127.0.0.1:").Replace("://[::]:", "://127.0.0.1:");
    }

    public static string LanUrlFor(string url, string localIp)
    {
        if (Uri.TryCreate(url, UriKind.Absolute, out var uri))
        {
            var port = uri.IsDefaultPort ? 80 : uri.Port;
            return $"ws://{localIp}:{port}";
        }
        return url;
    }
}
