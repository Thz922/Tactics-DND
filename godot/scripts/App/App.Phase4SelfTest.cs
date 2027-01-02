using System;
using System.IO;
using System.Text.Json;
using System.Threading.Tasks;
using Godot;
using TacticsDnd.Net;

namespace TacticsDnd.App;

public partial class App
{
    /// <summary>
    /// Phase 4 无头自测：C# 进程内单机（EndTurn/Resync/回放）与 C# 主机
    /// （进程内本机席位 + 真实 WebSocket 远端加入、广播与哈希一致）。
    /// </summary>
    private async Task RunPhase4SelfTestAsync()
    {
        var start = Time.GetTicksMsec();
        try
        {
            var defaultId = Catalog?.DefaultCampaignId ?? ContentHash.DefaultCampaignId;

            // 1) C# 进程内单机
            await StartSolo(defaultId, 20261212, playerControlsEnemies: true);
            var solo = _session ?? throw new InvalidOperationException($"单机未就绪：{MenuError}");
            if (solo.Status != "ready" || solo.Snapshot == null) throw new InvalidOperationException($"单机未就绪：{solo.Status} {solo.Notice}");
            var soloHash0 = solo.SnapshotHash;
            var soloBefore = solo.ResultCount;
            solo.EndTurn();
            var soloDone = await WaitUntil(
                () => _session != null && _session.ResultCount > soloBefore && !_session.Busy && _session.Status == "ready",
                10000,
                "C# 单机 EndTurn");
            if (!soloDone) throw new InvalidOperationException("C# 单机 EndTurn 无结果");
            if (!solo.LastResultAccepted) throw new InvalidOperationException($"C# 单机 EndTurn 被拒绝：{solo.LastResultReason}");
            if (solo.SnapshotHash == soloHash0) throw new InvalidOperationException("C# 单机 EndTurn 后哈希未变化");
            solo.Resync();
            var resynced = await WaitUntil(
                () => _session != null && _session.Log.Exists(entry => entry.Text.StartsWith("重同步完成")),
                5000,
                "C# 单机 Resync");
            if (!resynced) throw new InvalidOperationException("C# 单机 Resync 无 Snapshot");
            solo.RequestReplay();
            var gotReplay = await WaitUntil(
                () => _session != null && (_session.LastReplayPath.Length > 0 || _session.ReplayNotice.StartsWith("回放保存失败")),
                10000,
                "C# 单机 GetReplay");
            if (!gotReplay || solo.LastReplayPath.Length == 0) throw new InvalidOperationException($"C# 单机回放导出失败：{solo.ReplayNotice}");
            var soloReplay = solo.LastReplayPath;
            if (!File.Exists(soloReplay)) throw new InvalidOperationException("C# 单机回放文件不存在");
            using (var doc = JsonDocument.Parse(File.ReadAllText(soloReplay)))
            {
                var root = doc.RootElement;
                if (!root.TryGetProperty("formatVersion", out var version) || version.GetInt32() != 5)
                {
                    throw new InvalidOperationException("C# 回放 formatVersion 不是 5");
                }
                if (!root.TryGetProperty("steps", out var steps) || steps.GetArrayLength() < 1)
                {
                    throw new InvalidOperationException("C# 回放 steps 为空");
                }
            }
            var soloHash = solo.SnapshotHash;
            await BackToMenu();
            if (_session != null || _csharp.GetStatus().Running)
            {
                throw new InvalidOperationException("返回主菜单后 C# 单机引擎未停止");
            }

            // 2) C# 主机：本机进程内席位 + 真实 WebSocket 加入，共享同一 GameHub。
            await CreateHost(defaultId, 20261212);
            var host = HostRoom ?? throw new InvalidOperationException($"创建 C# 主机失败：{MenuError}");
            if (host.RoomCode.Length != 4) throw new InvalidOperationException("C# 主机房间号无效");
            var resolved = await AwaitTask(RoomDiscovery.ResolveAsync(host.RoomCode), 5000, "C# 主机房间号发现");
            if (resolved == null || string.IsNullOrEmpty(resolved.Url)) throw new InvalidOperationException("C# 主机 UDP 发现无结果");

            var localClient = _csharp.CreateHostLocalClient();
            var localSession = new GameSession(host.Url, "host", host.CampaignId, host.CampaignName, "HostLocal", host.Seed, host.RoomCode, Paths.DataDir, localClient);
            var wsSession = new GameSession(resolved.Url, "join", "", "", "WsJoin", null, resolved.RoomCode, Paths.DataDir);
            localSession.Connect();
            wsSession.Connect();
            var bothReady = await WaitUntil(() =>
            {
                localSession.Poll();
                wsSession.Poll();
                return localSession.Status != "connecting" && wsSession.Status != "connecting";
            }, 10000, "C# 主机双端加入");
            if (!bothReady || localSession.Status != "ready" || wsSession.Status != "ready" ||
                localSession.Snapshot == null || wsSession.Snapshot == null)
            {
                throw new InvalidOperationException(
                    $"C# 主机双端未就绪：local={localSession.Status}/{localSession.Notice} ws={wsSession.Status}/{wsSession.Notice}");
            }
            if (localSession.SnapshotHash != wsSession.SnapshotHash)
            {
                throw new InvalidOperationException("C# 主机双端初始哈希不一致");
            }

            // 本机席位（seat-1）行动，远端 WS 席位应收到广播结果。
            var localBefore = localSession.ResultCount;
            var wsBefore = wsSession.ResultCount;
            localSession.EndTurn();
            var broadcast = await WaitUntil(() =>
            {
                localSession.Poll();
                wsSession.Poll();
                return localSession.ResultCount > localBefore && wsSession.ResultCount > wsBefore;
            }, 10000, "C# 主机命令广播");
            if (!broadcast) throw new InvalidOperationException("C# 主机命令未广播到 WS 客户端");
            if (!localSession.LastResultAccepted) throw new InvalidOperationException($"C# 主机命令被拒绝：{localSession.LastResultReason}");
            if (localSession.SnapshotHash != wsSession.SnapshotHash)
            {
                throw new InvalidOperationException("C# 主机命令后双端哈希不一致");
            }
            wsSession.Resync();
            var wsResynced = await WaitUntil(() =>
            {
                wsSession.Poll();
                return wsSession.Log.Exists(entry => entry.Text.StartsWith("重同步完成"));
            }, 5000, "C# 主机 WS Resync");
            if (!wsResynced) throw new InvalidOperationException("C# 主机 WS Resync 无 Snapshot");

            localSession.RequestReplay();
            var hostReplay = await WaitUntil(
                () =>
                {
                    localSession.Poll();
                    return localSession.LastReplayPath.Length > 0 || localSession.ReplayNotice.StartsWith("回放保存失败");
                },
                10000,
                "C# 主机 GetReplay");
            if (!hostReplay || localSession.LastReplayPath.Length == 0) throw new InvalidOperationException($"C# 主机回放导出失败：{localSession.ReplayNotice}");
            var hostHashAfter = localSession.SnapshotHash;
            localSession.Close();
            wsSession.Close();
            StopHostRoom();
            if (_csharp.GetStatus().Running)
            {
                throw new InvalidOperationException("停止 C# 主机后引擎仍在运行");
            }

            var elapsed = Time.GetTicksMsec() - start;
            GD.Print(
                $"PHASE4_SMOKE_OK soloHash={soloHash} hostRoom={host.RoomCode} hostHash={hostHashAfter} " +
                $"wsJoin={resolved.Url} replayBytes={new FileInfo(soloReplay).Length} elapsedMs={elapsed}");
            GetTree().Quit(0);
        }
        catch (Exception error)
        {
            GD.Print($"PHASE4_SMOKE_FAIL {error.GetType().Name}: {error.Message}");
            GD.PrintErr(error.ToString());
            try
            {
                CloseSession();
                StopEngines();
                HostRoom = null;
            }
            catch
            {
                // ignore
            }
            GetTree().Quit(1);
        }
    }
}
