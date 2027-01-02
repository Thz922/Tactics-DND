using System;
using System.IO;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Godot;
using TacticsDnd.Content;
using TacticsDnd.Net;

namespace TacticsDnd.App;

public partial class App
{
    private async Task<bool> WaitUntil(Func<bool> predicate, int timeoutMs, string label)
    {
        var start = Time.GetTicksMsec();
        while (true)
        {
            if (predicate())
            {
                return true;
            }
            if (Time.GetTicksMsec() - start > (ulong)timeoutMs)
            {
                GD.Print($"[selftest] 超时：{label}");
                return false;
            }
            await ToSignal(GetTree(), SceneTree.SignalName.ProcessFrame);
        }
    }

    /// <summary>无头端到端自测：目录与握手、solo 引擎、EndTurn、Resync、回放导出、host 房间与 UDP 发现加入。</summary>
    private async Task RunSelfTestAsync()
    {
        try
        {
            var hash = ContentHash.ForRuleset("2024");
            if (hash != "8ac5137e")
            {
                throw new InvalidOperationException($"contentHash 不一致：{hash}");
            }
            if (Catalog == null)
            {
                throw new InvalidOperationException($"战役目录加载失败：{CatalogError}");
            }
            if (_args.Phase1Smoke && Catalog.Campaigns.Count != 3)
            {
                throw new InvalidOperationException($"战役数量异常：{Catalog.Campaigns.Count}");
            }
            var defaultId = Catalog.DefaultCampaignId;
            if (Catalog.FindCampaign(defaultId) == null)
            {
                throw new InvalidOperationException($"缺少默认战役：{defaultId}");
            }
            if (!File.Exists(Path.Combine(Paths.DataDir, "player-state.json")))
            {
                throw new InvalidOperationException("player-state.json 未创建");
            }
            if (!File.Exists(Path.Combine(Paths.DataDir, "ui-settings.json")))
            {
                throw new InvalidOperationException("ui-settings.json 未创建");
            }

            // 规则选项与界面设置的磁盘持久化回读（临时数据目录，不污染真实用户数据）。
            var originalFullVision = PlayerState.GetRuleBool("2024", "full_map_vision", true);
            var originalShowCoordinates = Settings.ShowCoordinates;
            SetRuleOption("2024", "full_map_vision", JsonValue.Create(!originalFullVision));
            UpdateSetting(s => s.ShowCoordinates = !originalShowCoordinates);
            var reloadedState = PlayerStateStore.Load(Paths.DataDir);
            if (reloadedState.GetRuleBool("2024", "full_map_vision", originalFullVision) != !originalFullVision)
            {
                throw new InvalidOperationException("规则选项持久化回读失败");
            }
            var reloadedSettings = TacticsDnd.Content.SettingsStore.Load(Paths.DataDir);
            if (reloadedSettings.Settings.ShowCoordinates != !originalShowCoordinates)
            {
                throw new InvalidOperationException("界面设置持久化回读失败");
            }
            SetRuleOption("2024", "full_map_vision", JsonValue.Create(originalFullVision));
            UpdateSetting(s => s.ShowCoordinates = originalShowCoordinates);

            // 1) solo：启动、握手、EndTurn、Resync、回放。
            await StartSolo(defaultId, 20261212, playerControlsEnemies: true);
            var session = _session;
            if (session == null || session.Status != "ready" || session.Snapshot == null)
            {
                throw new InvalidOperationException(
                    $"solo 未就绪：{MenuError} / {session?.Status} / {session?.Notice}");
            }
            if (!session.CanEndTurn)
            {
                throw new InvalidOperationException("开局当前行动者不可结束回合");
            }
            var beforeHash = session.SnapshotHash;
            var beforeResultCount = session.ResultCount;
            session.EndTurn();
            var gotResult = await WaitUntil(
                () => _session != null && _session.ResultCount > beforeResultCount,
                8000,
                "EndTurn Result");
            if (!gotResult)
            {
                throw new InvalidOperationException("EndTurn 未收到 Result");
            }
            if (!session.LastResultAccepted)
            {
                throw new InvalidOperationException($"EndTurn 被拒绝：{session.LastResultReason}");
            }
            if (session.SnapshotHash == beforeHash)
            {
                throw new InvalidOperationException("EndTurn 后快照哈希未变化");
            }
            var roundAfter = _session?.Snapshot?.Round ?? 0;
            session.Resync();
            var gotResync = await WaitUntil(
                () => _session != null && _session.Log.Exists(entry => entry.Text.StartsWith("重同步完成")),
                5000,
                "Resync Snapshot");
            if (!gotResync)
            {
                throw new InvalidOperationException("Resync 未收到 Snapshot");
            }

            session.RequestReplay();
            var gotReplay = await WaitUntil(
                () => _session != null && (_session.LastReplayPath.Length > 0 || _session.ReplayNotice.StartsWith("回放保存失败")),
                10000,
                "GetReplay");
            if (!gotReplay || session.LastReplayPath.Length == 0)
            {
                throw new InvalidOperationException($"回放导出失败：{session.ReplayNotice}");
            }
            if (!File.Exists(session.LastReplayPath))
            {
                throw new InvalidOperationException($"回放文件不存在：{session.LastReplayPath}");
            }
            using (var replayDoc = JsonDocument.Parse(File.ReadAllText(session.LastReplayPath)))
            {
                var root = replayDoc.RootElement;
                if (!root.TryGetProperty("formatVersion", out _) || !root.TryGetProperty("steps", out _))
                {
                    throw new InvalidOperationException("回放文件缺少 formatVersion/steps");
                }
            }
            var replayPath = session.LastReplayPath;

            await BackToMenu();
            if (_session != null || _csharp.GetStatus().Running)
            {
                throw new InvalidOperationException("返回主菜单后会话或引擎未停止");
            }

            // 2) host 房间 + UDP 房间号发现 + 加入握手。
            await CreateHost(defaultId, 20261212);
            var host = HostRoom;
            if (host == null || host.RoomCode.Length != 4)
            {
                throw new InvalidOperationException($"创建主机房间失败：{MenuError}");
            }
            var resolveTask = RoomDiscovery.ResolveAsync(host.RoomCode);
            var resolved = await AwaitTask(resolveTask, 5000, "房间号发现");
            if (resolved == null || string.IsNullOrEmpty(resolved.Url))
            {
                throw new InvalidOperationException("房间号发现无结果");
            }
            var joinSession = new GameSession(
                resolved.Url,
                "join",
                "",
                "",
                "SmokeJoin",
                null,
                resolved.RoomCode,
                Paths.DataDir);
            joinSession.Connect();
            var settled = await WaitUntil(
                () =>
                {
                    joinSession.Poll();
                    return joinSession.Status != "connecting";
                },
                10000,
                "加入主机房间");
            if (!settled || joinSession.Status != "ready" || joinSession.Snapshot == null)
            {
                var detail = joinSession.Notice;
                joinSession.Close();
                throw new InvalidOperationException($"加入主机房间失败：{joinSession.Status} {detail}");
            }
            if (joinSession.RoomCode != host.RoomCode || string.IsNullOrEmpty(joinSession.SeatId))
            {
                throw new InvalidOperationException(
                    $"加入房间握手信息异常：room={joinSession.RoomCode} seat={joinSession.SeatId}");
            }
            var joinedSeat = joinSession.SeatId;
            joinSession.Close();

            await BackToMenu();
            if (_csharp.GetStatus().Running)
            {
                throw new InvalidOperationException("自测结束引擎仍在运行");
            }

            GD.Print(
                $"PHASE1_SMOKE_OK campaigns={Catalog.Campaigns.Count} soloRound={roundAfter} " +
                $"soloEvents={session.EventCount} replay={replayPath} room={host.RoomCode} seat={joinedSeat}");
            GetTree().Quit(0);
        }
        catch (Exception error)
        {
            GD.Print($"PHASE1_SMOKE_FAIL {error.GetType().Name}: {error.Message}");
            GD.PrintErr(error.ToString());
            try
            {
                CloseSession();
                _csharp.Stop();
            }
            catch
            {
                // ignore
            }
            GetTree().Quit(1);
        }
    }
}
