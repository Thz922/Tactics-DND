using System.Collections.Generic;
using System.Text.Json.Nodes;
using TacticsDnd.Models;
using TacticsDnd.Net;

namespace TacticsDnd.Logic;

/// <summary>将引擎事件转为中文日志文本，对应 src/sequencer/eventText.ts。</summary>
public static class EventFormatter
{
    private static string S(JsonObject ev, string key) => JsonUtil.GetString(ev, key) ?? "";
    private static int I(JsonObject ev, string key) => JsonUtil.GetInt(ev, key) ?? 0;
    private static bool B(JsonObject ev, string key) => JsonUtil.GetBool(ev, key, false);

    public static string FormatEvent(JsonObject ev, IReadOnlyList<UnitState> units)
    {
        var kind = S(ev, "kind");
        string Name(string? id)
        {
            if (string.IsNullOrEmpty(id)) return "";
            foreach (var unit in units)
            {
                if (unit.Id == id) return unit.Name;
            }
            return id!;
        }

        switch (kind)
        {
            case "EncounterStarted":
                return "战斗开始";
            case "InitiativeRolled":
            {
                var rolls = JsonUtil.GetArray(ev, "rolls");
                var parts = new List<string>();
                if (rolls != null)
                {
                    foreach (var node in rolls)
                    {
                        if (node is JsonObject roll)
                        {
                            parts.Add($"{Name(S(roll, "unitId"))} {I(roll, "total")}");
                        }
                    }
                }
                return $"先攻：{string.Join("，", parts)}";
            }
            case "TurnStarted":
                return $"第 {I(ev, "round")} 轮 · {Name(S(ev, "unitId"))} 的回合";
            case "Moved":
                return B(ev, "forced")
                    ? $"{Name(S(ev, "unitId"))} 被推动 {I(ev, "distanceFt")} 尺"
                    : $"{Name(S(ev, "unitId"))} 移动 {I(ev, "costFt")} 尺";
            case "AttackAimed":
            {
                var aim = JsonUtil.GetObject(ev, "aim");
                var requested = aim != null ? FormatAimPoint(JsonModel.FromNode<AimPoint>(aim["requested"]) ?? new AimPoint()) : "(?)";
                var impact = aim != null ? FormatAimPoint(JsonModel.FromNode<AimPoint>(aim["impact"]) ?? new AimPoint()) : "(?)";
                var blocker = aim != null ? JsonModel.FromNode<AimBlocker>(aim["blockedBy"]) : null;
                var blockerLabel = blocker != null ? CombatText.AimBlockerLabel(blocker) : null;
                var attacker = Name(S(ev, "attackerId"));
                var targetId = JsonUtil.GetString(ev, "targetId");
                if (B(ev, "resultHidden"))
                {
                    return $"{attacker} 向 {requested} 发起攻击，结果未知（视野受限）";
                }
                if (string.IsNullOrEmpty(targetId))
                {
                    return !string.IsNullOrEmpty(blockerLabel)
                        ? $"{attacker} 攻击 {requested}，{blockerLabel}，落点修正为 {impact}，未命中目标"
                        : $"{attacker} 攻击落点 {impact}，未确认命中目标";
                }
                return !string.IsNullOrEmpty(blockerLabel)
                    ? $"{attacker} 攻击 {requested}，{blockerLabel}，落点修正为 {impact}"
                    : $"{attacker} 攻击落点 {impact}";
            }
            case "AttackRolled":
            case "SpellAttackRolled":
            {
                var actorKey = kind == "AttackRolled" ? "attackerId" : "casterId";
                var actor = Name(S(ev, actorKey));
                var verb = kind == "AttackRolled" ? "攻击" : (JsonUtil.GetString(ev, "itemId") != null ? "物品攻击" : "法术攻击");
                var outcome = I(ev, "d20") == 1 ? "大失败" : B(ev, "critical") ? "暴击" : B(ev, "hit") ? "命中" : "未命中";
                return $"{actor} {verb} {Name(S(ev, "targetId"))}：d20={I(ev, "d20")}，总计 {I(ev, "total")} vs AC {I(ev, "ac")}，{outcome}";
            }
            case "DamageDealt":
                return $"{Name(S(ev, "targetId"))} 受到 {I(ev, "amount")} 点{CombatText.DamageTypeLabel(JsonUtil.GetString(ev, "damageType"))}伤害（剩余 {I(ev, "hpAfter")}）";
            case "HealingDone":
                return $"{Name(S(ev, "targetId"))} 恢复 {I(ev, "amount")} 点生命（当前 {I(ev, "hpAfter")}）";
            case "UnitDied":
                return $"{Name(S(ev, "unitId"))} 倒下";
            case "TurnEnded":
                return $"{Name(S(ev, "unitId"))} 结束回合";
            case "RoundStarted":
                return $"第 {I(ev, "round")} 轮开始";
            case "RoundEnded":
                return $"第 {I(ev, "round")} 轮结束";
            case "EncounterEnded":
            {
                var outcome = S(ev, "outcome");
                return outcome == "victory" ? "战斗胜利" : outcome == "defeat" ? "战斗失败" : "撤退";
            }
            case "ProbeSkipped":
                return $"Probe 跳过：{JsonUtil.GetString(ev, "definitionId") ?? JsonUtil.GetString(ev, "probeId") ?? "unknown"}（{S(ev, "reason")}）";
            case "EffectSkipped":
                return $"Effect 跳过：{S(ev, "effectId")}（{S(ev, "reason")}）";
            case "SpellCast":
                return $"{Name(S(ev, "casterId"))} 施放 {S(ev, "spellId")}（环位 {I(ev, "slotLevel")}）";
            case "ItemUsed":
            {
                var text = $"{Name(S(ev, "unitId"))} 使用物品 {JsonUtil.GetString(ev, "itemName") ?? S(ev, "itemId")}";
                if (B(ev, "broken")) text += "（已损坏）";
                else if (B(ev, "consumed")) text += "（已消耗）";
                return text;
            }
            case "SavingThrowRolled":
            {
                var outcome = I(ev, "d20") == 1 ? "大失败" : B(ev, "success") ? "成功" : "失败";
                return $"{Name(S(ev, "targetId"))} {S(ev, "ability").ToUpperInvariant()} 豁免 d20={I(ev, "d20")}，总计 {I(ev, "total")} vs DC {I(ev, "dc")}，{outcome}";
            }
            case "ConditionApplied":
            {
                var level = I(ev, "level") > 1 ? $" Lv.{I(ev, "level")}" : "";
                return $"{Name(S(ev, "unitId"))} 获得状态 {S(ev, "conditionName")}{level}";
            }
            case "ConditionLevelChanged":
                return $"{Name(S(ev, "unitId"))} 的 {S(ev, "conditionName")} 变为 Lv.{I(ev, "toLevel")}/{I(ev, "maxLevel")}";
            case "ConditionRemoved":
            {
                var reason = S(ev, "reason") switch
                {
                    "expired" => "已到期",
                    "replaced" => "被替换",
                    "level_zero" => "等级归零",
                    _ => "已解除",
                };
                return $"{Name(S(ev, "unitId"))} 的 {S(ev, "conditionName")} {reason}";
            }
            case "AreaEffectCreated":
            {
                var cells = JsonUtil.GetArray(ev, "cells");
                var duration = JsonModel.FromNode<RuntimeDuration>(ev["duration"]) ?? new RuntimeDuration();
                return $"出现区域效果：{S(ev, "areaName")}（{cells?.Count ?? 0} 格，{CombatText.FormatRuntimeDuration(duration)}）";
            }
            case "AreaEffectMoved":
                return $"区域效果 {S(ev, "areaName")} 移动到 {JsonUtil.GetArray(ev, "cells")?.Count ?? 0} 格";
            case "AreaEffectRemoved":
            {
                var reason = S(ev, "reason") switch
                {
                    "expired" => "到期消散",
                    "dispersed" => "被吹散",
                    _ => "被移除",
                };
                return $"区域效果 {S(ev, "areaName")} {reason}";
            }
            case "AreaEntered":
            {
                var unitId = JsonUtil.GetString(ev, "unitId");
                return string.IsNullOrEmpty(unitId)
                    ? $"物件进入 {S(ev, "areaName")}"
                    : $"{Name(unitId)} 进入 {S(ev, "areaName")}";
            }
            case "AreaLeft":
            {
                var unitId = JsonUtil.GetString(ev, "unitId");
                return string.IsNullOrEmpty(unitId)
                    ? $"物件离开 {S(ev, "areaName")}"
                    : $"{Name(unitId)} 离开 {S(ev, "areaName")}";
            }
            case "AreaOverlapped":
                return $"{S(ev, "areaName")} 与 {S(ev, "otherAreaName")} 重叠";
            case "ObjectDamaged":
            {
                var objectId = S(ev, "objectId");
                var shortId = objectId.Split('.').Length > 0 ? objectId[(objectId.LastIndexOf('.') + 1)..] : objectId;
                return $"物件 {shortId} 受到 {I(ev, "amount")} 点{CombatText.DamageTypeLabel(JsonUtil.GetString(ev, "damageType"))}伤害（剩余 {I(ev, "hpAfter")}）";
            }
            case "ObjectDestroyed":
            {
                var objectId = S(ev, "objectId");
                var shortId = objectId[(objectId.LastIndexOf('.') + 1)..];
                return $"物件 {shortId} 被摧毁";
            }
            default:
                return $"[{kind}] {ev.ToJsonString()}";
        }
    }

    private static string FormatAimPoint(AimPoint point) => CombatText.FormatAimPoint(point);
}
