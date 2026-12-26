import type { GameEvent, UnitState } from '../../shared/state.ts';
import { formatRuntimeDuration } from '../../shared/duration.ts';
import { aimBlockerLabel, damageTypeLabel, formatAimPoint } from '../content/combatText.ts';

export function formatEvent(event: GameEvent, units: UnitState[]): string {
  const name = (id: string): string => units.find((unit) => unit.id === id)?.name ?? id;

  switch (event.kind) {
    case 'EncounterStarted':
      return '战斗开始';
    case 'InitiativeRolled':
      return `先攻：${event.rolls
        .map((roll) => `${name(roll.unitId)} ${roll.total}`)
        .join('，')}`;
    case 'TurnStarted':
      return `第 ${event.round} 轮 · ${name(event.unitId)} 的回合`;
    case 'Moved':
      return event.forced === true
        ? `${name(event.unitId)} 被推动 ${event.distanceFt} 尺`
        : `${name(event.unitId)} 移动 ${event.costFt} 尺`;
    case 'AttackAimed': {
      const aim = event.aim;
      const requested = formatAimPoint(aim.requested);
      const impact = formatAimPoint(aim.impact);
      const blocker = aim.blockedBy ? aimBlockerLabel(aim.blockedBy) : null;
      if (event.resultHidden) {
        return `${name(event.attackerId)} 向 ${requested} 发起攻击，结果未知（视野受限）`;
      }
      if (!event.targetId) {
        return blocker
          ? `${name(event.attackerId)} 攻击 ${requested}，${blocker}，落点修正为 ${impact}，未命中目标`
          : `${name(event.attackerId)} 攻击落点 ${impact}，未确认命中目标`;
      }
      return blocker
        ? `${name(event.attackerId)} 攻击 ${requested}，${blocker}，落点修正为 ${impact}`
        : `${name(event.attackerId)} 攻击落点 ${impact}`;
    }
    case 'AttackRolled':
      return `${name(event.attackerId)} 攻击 ${name(event.targetId)}：d20=${event.d20}，总计 ${event.total} vs AC ${event.ac}，${
        event.d20 === 1
          ? '大失败'
          : event.critical
            ? '暴击'
            : event.hit
              ? '命中'
              : '未命中'
      }`;
    case 'DamageDealt':
      return `${name(event.targetId)} 受到 ${event.amount} 点${damageTypeLabel(event.damageType)}伤害（剩余 ${event.hpAfter}）`;
    case 'HealingDone':
      return `${name(event.targetId)} 恢复 ${event.amount} 点生命（当前 ${event.hpAfter}）`;
    case 'UnitDied':
      return `${name(event.unitId)} 倒下`;
    case 'TurnEnded':
      return `${name(event.unitId)} 结束回合`;
    case 'RoundStarted':
      return `第 ${event.round} 轮开始`;
    case 'RoundEnded':
      return `第 ${event.round} 轮结束`;
    case 'EncounterEnded':
      return event.outcome === 'victory' ? '战斗胜利' : event.outcome === 'defeat' ? '战斗失败' : '撤退';
    case 'ProbeSkipped':
      return `Probe 跳过：${event.definitionId ?? event.probeId ?? 'unknown'}（${event.reason}）`;
    case 'EffectSkipped':
      return `Effect 跳过：${event.effectId}（${event.reason}）`;
    case 'SpellCast':
      return `${name(event.casterId)} 施放 ${event.spellId}（环位 ${event.slotLevel}）`;
    case 'SpellAttackRolled':
      return `${name(event.casterId)} 法术攻击 ${name(event.targetId)}：d20=${event.d20}，总计 ${event.total} vs AC ${event.ac}，${
        event.d20 === 1
          ? '大失败'
          : event.critical
            ? '暴击'
            : event.hit
              ? '命中'
              : '未命中'
      }`;
    case 'SavingThrowRolled':
      return `${name(event.targetId)} ${event.ability.toUpperCase()} 豁免 d20=${event.d20}，总计 ${event.total} vs DC ${event.dc}，${
        event.d20 === 1 ? '大失败' : event.success ? '成功' : '失败'
      }`;
    case 'ConditionApplied': {
      const level = event.level > 1 ? ` Lv.${event.level}` : '';
      return `${name(event.unitId)} 获得状态 ${event.conditionName}${level}`;
    }
    case 'ConditionLevelChanged':
      return `${name(event.unitId)} 的 ${event.conditionName} 变为 Lv.${event.toLevel}/${event.maxLevel}`;
    case 'ConditionRemoved': {
      const reason =
        event.reason === 'expired'
          ? '已到期'
          : event.reason === 'replaced'
            ? '被替换'
            : event.reason === 'level_zero'
              ? '等级归零'
              : '已解除';
      return `${name(event.unitId)} 的 ${event.conditionName} ${reason}`;
    }
    case 'AreaEffectCreated':
      return `出现区域效果：${event.areaName}（${event.cells.length} 格，${formatRuntimeDuration(event.duration)}）`;
    case 'AreaEffectMoved':
      return `区域效果 ${event.areaName} 移动到 ${event.cells.length} 格`;
    case 'AreaEffectRemoved': {
      const reason =
        event.reason === 'expired'
          ? '到期消散'
          : event.reason === 'dispersed'
            ? '被吹散'
            : '被移除';
      return `区域效果 ${event.areaName} ${reason}`;
    }
    case 'AreaEntered':
      return event.unitId
        ? `${name(event.unitId)} 进入 ${event.areaName}`
        : `物件进入 ${event.areaName}`;
    case 'AreaLeft':
      return event.unitId
        ? `${name(event.unitId)} 离开 ${event.areaName}`
        : `物件离开 ${event.areaName}`;
    case 'AreaOverlapped':
      return `${event.areaName} 与 ${event.otherAreaName} 重叠`;
    case 'ObjectDamaged':
      return `物件 ${event.objectId.split('.').at(-1) ?? event.objectId} 受到 ${event.amount} 点${damageTypeLabel(event.damageType)}伤害（剩余 ${event.hpAfter}）`;
    case 'ObjectDestroyed':
      return `物件 ${event.objectId.split('.').at(-1) ?? event.objectId} 被摧毁`;
    default: {
      const unknown = event as { kind?: string };
      return `[${unknown.kind ?? 'UnknownEvent'}] ${JSON.stringify(event)}`;
    }
  }
}
