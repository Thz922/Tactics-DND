using System;
using System.IO;
using System.Threading.Tasks;
using TacticsDND.Content;
using TacticsDND.Core;
using TacticsDND.Engine;
using TacticsDnd.Net;

namespace TacticsDnd.App;

public sealed class EngineStatus
{
    public string? Url { get; init; }
    public string? Error { get; init; }
    public string? RoomCode { get; init; }
    public long? Seed { get; init; }
    public bool Running { get; init; }
}

/// <summary>在后台线程构建完成、尚未安装到宿主的单人引擎。</summary>
public sealed class SoloEngineBuild
{
    public LocalEngine? Engine { get; init; }
    public EngineStatus Status { get; init; } = new();
    public bool AutoBattle { get; init; }
}

/// <summary>在后台线程构建完成、尚未安装到宿主的房间引擎。</summary>
public sealed class HostEngineBuild
{
    public LocalEngine? Engine { get; init; }
    public EngineStatus Status { get; init; } = new();
    public string RoomCode { get; init; } = "";
    public long? Seed { get; init; }
}

/// <summary>
/// 进程内 C# 引擎宿主：单机直接在同一进程创建 GameHub；主机模式额外启动
/// WebSocket 服务端与 UDP 发现响应器，本机玩家经进程内适配器加入同一房间。
/// </summary>
public sealed class CSharpEngineHost
{
    private static readonly char[] RoomAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789".ToCharArray();

    private readonly ExternalPaths _paths;
    private LocalEngine? _solo;
    private LocalEngine? _host;
    private HostSession? _hostSession;
    private EngineStatus _status = new();
    private bool _soloAutoBattle;

    public CSharpEngineHost(ExternalPaths paths)
    {
        _paths = paths;
    }

    public EngineStatus GetStatus() => _status;

    public string CreateLocalHostClientUrl(string roomCode) => $"inproc://host/{roomCode}";

    private int ResolveSeed(long? seed)
    {
        if (seed is not null)
        {
            return unchecked((int)seed.Value);
        }
        return Random.Shared.Next(0, 2_147_483_647);
    }

    private static string RandomRoomCode()
    {
        var chars = new char[4];
        for (var i = 0; i < 4; i++)
        {
            chars[i] = RoomAlphabet[Random.Shared.Next(RoomAlphabet.Length)];
        }
        return new string(chars);
    }

    private string? ValidatePack(PackContent? preparedContent)
    {
        if (preparedContent is null && !File.Exists(Path.Combine(_paths.PackDir, "pack.json")))
        {
            return $"未找到外置资源包：{_paths.PackDir}";
        }
        return null;
    }

    /// <summary>
    /// 构建单人引擎；只读已加载内容/磁盘资源，不修改宿主字段，可安全在后台线程调用。
    /// preparedContent 为空时在该线程加载资源包。
    /// </summary>
    public SoloEngineBuild BuildSolo(PackContent? preparedContent, System.Text.Json.Nodes.JsonObject? preparedCatalog, string campaignId, long? seed, bool autoBattle = false, bool playerControlsEnemies = false, bool viewAiDecisions = false)
    {
        try
        {
            var missing = ValidatePack(preparedContent);
            if (missing is not null)
            {
                return new SoloEngineBuild { Status = new EngineStatus { Error = missing } };
            }
            var content = preparedContent ?? PackLoader.LoadPack(_paths.PackDir);
            var actualSeed = ResolveSeed(seed);
            var roomCode = RandomRoomCode();
            var engine = LocalEngine.Create(content, preparedCatalog, actualSeed, roomCode, "solo", campaignId, autoBattle, playerControlsEnemies, true, viewAiDecisions);
            return new SoloEngineBuild
            {
                Engine = engine,
                AutoBattle = autoBattle,
                Status = new EngineStatus
                {
                    Url = $"inproc://solo/{roomCode}",
                    RoomCode = roomCode,
                    Seed = actualSeed,
                    Running = true,
                },
            };
        }
        catch (Exception error)
        {
            return new SoloEngineBuild { Status = new EngineStatus { Error = $"无法启动 C# 引擎：{error.Message}" } };
        }
    }

    /// <summary>在主线程安装后台构建好的单人引擎。</summary>
    public EngineStatus InstallSolo(SoloEngineBuild build)
    {
        Stop();
        if (build.Engine is null)
        {
            _status = build.Status;
            return _status;
        }
        _solo = build.Engine;
        _soloAutoBattle = build.AutoBattle;
        _status = build.Status;
        return _status;
    }

    public EngineStatus StartSolo(string campaignId, long? seed, bool autoBattle = false, bool playerControlsEnemies = false, bool viewAiDecisions = false)
    {
        return InstallSolo(BuildSolo(null, null, campaignId, seed, autoBattle, playerControlsEnemies, viewAiDecisions));
    }

    public bool SoloAutoBattle => _soloAutoBattle;

    public void SetSoloAutoBattle(bool enabled)
    {
        _soloAutoBattle = enabled;
        if (_solo != null) _solo.Hub.AutoBattle = enabled;
    }

    public TacticsDND.Engine.AiDebugSnapshot? BuildSoloAiDebugSnapshot()
    {
        return _solo?.Hub.BuildAiDebugSnapshot();
    }

    public InProcessProtocolClient CreateSoloClient()
    {
        if (_solo == null)
        {
            throw new InvalidOperationException("C# 单机引擎尚未启动");
        }
        return new InProcessProtocolClient(_solo.Hub, $"local-solo-{_solo.Hub.GetHashCode():x}");
    }

    /// <summary>构建房间引擎（不绑定端口/不修改宿主字段），可安全在后台线程调用。</summary>
    public HostEngineBuild BuildHost(PackContent? preparedContent, System.Text.Json.Nodes.JsonObject? preparedCatalog, string campaignId, long? seed)
    {
        try
        {
            var missing = ValidatePack(preparedContent);
            if (missing is not null)
            {
                return new HostEngineBuild { Status = new EngineStatus { Error = missing } };
            }
            var content = preparedContent ?? PackLoader.LoadPack(_paths.PackDir);
            var actualSeed = ResolveSeed(seed);
            var roomCode = RandomRoomCode();
            var engine = LocalEngine.Create(content, preparedCatalog, actualSeed, roomCode, "host", campaignId);
            return new HostEngineBuild
            {
                Engine = engine,
                RoomCode = roomCode,
                Seed = actualSeed,
            };
        }
        catch (Exception error)
        {
            return new HostEngineBuild { Status = new EngineStatus { Error = $"无法启动 C# 主机：{error.Message}" } };
        }
    }

    /// <summary>在主线程安装房间引擎并启动 WebSocket/UDP 服务。</summary>
    public EngineStatus InstallHost(HostEngineBuild build, string bind = "0.0.0.0", int port = 0)
    {
        Stop();
        if (build.Engine is null)
        {
            _status = build.Status;
            return _status;
        }
        try
        {
            _host = build.Engine;
            _hostSession = new HostSession(_host.Hub, string.IsNullOrWhiteSpace(bind) ? "0.0.0.0" : bind, port, build.RoomCode);
            _hostSession.Start();
            _status = new EngineStatus
            {
                Url = $"ws://127.0.0.1:{_hostSession.Port}",
                RoomCode = build.RoomCode,
                Seed = build.Seed,
                Running = true,
            };
            return _status;
        }
        catch (Exception error)
        {
            Stop();
            _status = new EngineStatus { Error = $"无法启动 C# 主机：{error.Message}" };
            return _status;
        }
    }

    public EngineStatus StartHost(string campaignId, long? seed, string bind = "0.0.0.0", int port = 0)
    {
        return InstallHost(BuildHost(null, null, campaignId, seed), bind, port);
    }

    public InProcessProtocolClient CreateHostLocalClient()
    {
        if (_host == null)
        {
            throw new InvalidOperationException("C# 主机引擎尚未启动");
        }
        return new InProcessProtocolClient(_host.Hub, $"local-host-{_host.Hub.GetHashCode():x}");
    }

    public string GetHostLanUrl()
    {
        if (_hostSession == null || string.IsNullOrEmpty(_status.Url))
        {
            return "";
        }
        var local = LocalIp.LocalConnectUrl(_status.Url);
        return LocalIp.LanUrlFor(local, LocalIp.Detect());
    }

    public void Stop()
    {
        try
        {
            _hostSession?.Dispose();
        }
        catch
        {
            // 忽略关闭错误。
        }
        _hostSession = null;
        _host = null;
        _solo = null;
        _soloAutoBattle = false;
        _status = new EngineStatus();
    }
}
