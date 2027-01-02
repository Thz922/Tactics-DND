using System;
using System.Collections.Generic;
using System.IO;
using System.Text.Json;
using System.Threading.Tasks;
using Godot;
using TacticsDnd.Logic;
using TacticsDnd.Models;
using TacticsDnd.Net;

namespace TacticsDnd.App;

public partial class App
{
    private async Task<bool> WaitForResult(GameSession session, int before, int timeoutMs, string label)
    {
        var ok = await WaitUntil(() => _session != null && _session.ResultCount > before, timeoutMs, label);
        if (!ok) return false;
        if (!session.LastResultAccepted)
        {
            throw new InvalidOperationException($"{label} 被拒绝：{session.LastResultReason}");
        }
        return true;
    }

    private static CellPos? PickAdjacentMoveCell(GameSession session)
    {
        var snapshot = session.Snapshot;
        var legal = session.Legal;
        if (snapshot == null || legal == null) return null;
        var actor = snapshot.FindUnit(legal.ActorId);
        if (actor == null) return null;
        CellPos? best = null;
        var bestDistance = int.MaxValue;
        foreach (var cell in legal.MoveCells)
        {
            var normalized = cell.Normalized();
            if (normalized.Same(actor.Position)) continue;
            var minEnemyDist = int.MaxValue;
            foreach (var unit in snapshot.Units)
            {
                if (unit.Faction == "party" || unit.Status != "active") continue;
                var dist = Math.Max(Math.Abs(unit.Position.X - normalized.X), Math.Abs(unit.Position.Y - normalized.Y));
                if (dist < minEnemyDist) minEnemyDist = dist;
            }
            if (minEnemyDist < bestDistance)
            {
                bestDistance = minEnemyDist;
                best = normalized;
                if (bestDistance <= 1) break;
            }
        }
        return best;
    }

    private async Task<bool> TryAttack(GameSession session)
    {
        var legal = session.Legal;
        if (legal == null) return false;
        AttackOption? option = null;
        foreach (var entry in legal.AttackOptions)
        {
            if (entry.Available && entry.Aims.Count > 0) { option = entry; break; }
        }
        if (option == null) return false;
        AimOption? chosenAim = null;
        foreach (var aim in option.Aims)
        {
            foreach (var targetId in aim.TargetIds)
            {
                var target = session.Snapshot?.FindUnit(targetId);
                if (target != null && target.Faction != "party")
                {
                    chosenAim = aim;
                    break;
                }
            }
            if (chosenAim != null) break;
        }
        chosenAim ??= option.Aims[0];
        session.EnterMode("attack");
        session.SelectAttackOption(option.ActionId);
        session.HandleCellClick(chosenAim.Requested.ToCell());
        if (session.AttackTarget == null) return false;
        var before = session.ResultCount;
        session.ConfirmAttack();
        var ok = await WaitForResult(session, before, 10000, "Attack");
        if (!ok) throw new InvalidOperationException("Attack 未收到 Result");
        return true;
    }

    private async Task<bool> TryCastSpell(GameSession session)
    {
        var legal = session.Legal;
        if (legal == null) return false;
        var optionIndex = -1;
        for (var i = 0; i < legal.SpellOptions.Count; i++)
        {
            var candidate = legal.SpellOptions[i];
            if (!candidate.Available) continue;
            var hasSlot = false;
            foreach (var slot in candidate.SlotOptions)
            {
                if (slot.Available) { hasSlot = true; break; }
            }
            if (!hasSlot) continue;
            if (candidate.Targeting.Kind == "self" ||
                candidate.Aims.Count > 0 ||
                (candidate.Targeting.Kind == "area" && (candidate.Area?.OriginKind != "selected" || candidate.AreaOrigins.Count > 0)))
            {
                optionIndex = i;
                break;
            }
        }
        if (optionIndex < 0) return false;
        var option = legal.SpellOptions[optionIndex];
        session.EnterMode("spell");
        session.SelectSpellOption(optionIndex);
        if (option.Targeting.Kind == "unit" || option.Targeting.Kind == "units")
        {
            AimOption? aim = null;
            foreach (var entry in option.Aims)
            {
                if (entry.TargetIds.Count > 0) { aim = entry; break; }
            }
            aim ??= option.Aims.Count > 0 ? option.Aims[0] : null;
            if (aim == null) return false;
            session.HandleCellClick(aim.Requested.ToCell());
            if (session.SpellAims.Count == 0) return false;
        }
        else if (option.Targeting.Kind == "area")
        {
            if (option.Area?.OriginKind == "selected")
            {
                if (option.AreaOrigins.Count == 0) return false;
                session.HandleCellClick(option.AreaOrigins[0].Normalized());
                if (session.SpellAreaOrigin == null) return false;
            }
            if (option.Area?.AxisMode == "aimed")
            {
                session.SetSpellAreaAxisDeg(0);
            }
        }
        var before = session.ResultCount;
        session.ConfirmSpell();
        var ok = await WaitForResult(session, before, 10000, "CastSpell");
        if (!ok) throw new InvalidOperationException("CastSpell 未收到 Result");
        return true;
    }

    private async Task RunPhase2SelfTestAsync()
    {
        var start = Time.GetTicksMsec();
        try
        {
            if (Catalog == null) throw new InvalidOperationException($"战役目录加载失败：{CatalogError}");
            var defaultId = Catalog.DefaultCampaignId;
            if (Catalog.FindCampaign(defaultId) == null) throw new InvalidOperationException("缺少默认战役");
            await StartSolo(defaultId, 20261212, playerControlsEnemies: true);
            var session = _session;
            if (session == null || session.Status != "ready" || session.Snapshot == null || session.Map == null || session.Legal == null)
            {
                throw new InvalidOperationException($"solo 未就绪：{MenuError} / {session?.Status} / {session?.Notice}");
            }
            if (session.Map.Width != 12 || session.Map.Height != 12 || session.Map.Layers.Count < 1)
            {
                throw new InvalidOperationException("地图投影解析异常");
            }
            if (session.Snapshot.Units.Count < 2 || session.Legal.MoveCells.Count == 0)
            {
                throw new InvalidOperationException("快照/合法动作解析异常");
            }
            if (session.Fog == null || session.Fog.Cells.Count == 0)
            {
                throw new InvalidOperationException("迷雾视图解析异常");
            }

            // 1) 移动：选择最接近敌人的合法落点（优先相邻）。
            var actorId = session.Legal.ActorId ?? "";
            var moveCell = PickAdjacentMoveCell(session);
            if (moveCell == null) throw new InvalidOperationException("没有可选移动格");
            session.HandleCellClick(moveCell);
            if (session.MovePreview == null) throw new InvalidOperationException("移动预览未建立");
            var moveBefore = session.ResultCount;
            session.ConfirmMove();
            if (!await WaitForResult(session, moveBefore, 10000, "Move")) throw new InvalidOperationException("Move 未收到 Result");
            var movedActor = session.Snapshot?.FindUnit(actorId);
            if (movedActor == null || !movedActor.Position.Normalized().Same(moveCell))
            {
                throw new InvalidOperationException($"移动后位置不一致：{movedActor?.Position.X},{movedActor?.Position.Y} vs {moveCell.X},{moveCell.Y}");
            }

            // 2) 攻击：移动后若可达则攻击；否则结束回合寻找可攻击行动者。
            var attacked = await TryAttack(session);
            var attackFallbackTurns = 0;
            while (!attacked && attackFallbackTurns < 6)
            {
                var before = session.ResultCount;
                session.EndTurn();
                if (!await WaitForResult(session, before, 10000, "EndTurn")) break;
                attackFallbackTurns++;
                attacked = await TryAttack(session);
            }

            // 3) 法术：若当前行动者无法术选项，则结束回合直到可施法。
            var casted = await TryCastSpell(session);
            var turnCount = 0;
            while (!casted && turnCount < 10)
            {
                var before = session.ResultCount;
                session.EndTurn();
                if (!await WaitForResult(session, before, 10000, "EndTurn")) break;
                turnCount++;
                casted = await TryCastSpell(session);
            }
            if (!attacked && !casted)
            {
                throw new InvalidOperationException("未能执行攻击或法术命令");
            }
            if (session.Log.Count == 0) throw new InvalidOperationException("事件日志为空");

            // 4) 回放导出。
            session.RequestReplay();
            var gotReplay = await WaitUntil(
                () => _session != null && (_session.LastReplayPath.Length > 0 || _session.ReplayNotice.StartsWith("回放保存失败")),
                10000,
                "GetReplay");
            if (!gotReplay || session.LastReplayPath.Length == 0 || !File.Exists(session.LastReplayPath))
            {
                throw new InvalidOperationException($"回放导出失败：{session.ReplayNotice}");
            }
            using (var doc = JsonDocument.Parse(File.ReadAllText(session.LastReplayPath)))
            {
                if (!doc.RootElement.TryGetProperty("formatVersion", out _) || !doc.RootElement.TryGetProperty("steps", out _))
                {
                    throw new InvalidOperationException("回放文件缺少 formatVersion/steps");
                }
            }

            // 5) 多目标迷雾开关（本地视图）不影响引擎：关闭全图视野后仍能继续正常操作。
            ApplyViewOptions(session);
            session.SetViewOptions(false, false);
            if (!session.FullVision && session.Fog == null) throw new InvalidOperationException("迷雾视图缺失");
            session.SetViewOptions(true, false);

            var rounds = session.Snapshot?.Round ?? 0;
            var events = session.EventCount;
            var replay = session.LastReplayPath;
            var summary = $"move={moveCell.X},{moveCell.Y} attack={attacked} spell={casted} turns={attackFallbackTurns + turnCount} round={rounds} events={events}";

            await BackToMenu();
            if (_session != null || _csharp.GetStatus().Running) throw new InvalidOperationException("返回主菜单后会话或引擎未停止");

            // 6) 联机回归：主机房间 + UDP 房间号发现 + 加入握手。
            await CreateHost(defaultId, 20261212);
            var host = HostRoom;
            if (host == null || host.RoomCode.Length != 4) throw new InvalidOperationException($"创建主机房间失败：{MenuError}");
            var resolved = await AwaitTask(RoomDiscovery.ResolveAsync(host.RoomCode), 5000, "房间号发现");
            if (resolved == null || string.IsNullOrEmpty(resolved.Url)) throw new InvalidOperationException("房间号发现无结果");
            var joinSession = new GameSession(resolved.Url, "join", "", "", "Phase2Smoke", null, resolved.RoomCode, Paths.DataDir);
            joinSession.Connect();
            var settled = await WaitUntil(() =>
            {
                joinSession.Poll();
                return joinSession.Status != "connecting";
            }, 10000, "加入主机房间");
            if (!settled || joinSession.Status != "ready" || joinSession.Snapshot == null)
            {
                var detail = joinSession.Notice;
                joinSession.Close();
                throw new InvalidOperationException($"加入主机房间失败：{joinSession.Status} {detail}");
            }
            joinSession.Close();
            await BackToMenu();
            if (_csharp.GetStatus().Running) throw new InvalidOperationException("自测结束引擎仍在运行");

            var elapsed = Time.GetTicksMsec() - start;
            GD.Print($"PHASE2_SMOKE_OK {summary} replay={replay} hostRoom={host.RoomCode} elapsedMs={elapsed}");
            GetTree().Quit(0);
        }
        catch (Exception error)
        {
            GD.Print($"PHASE2_SMOKE_FAIL {error.GetType().Name}: {error.Message}");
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
