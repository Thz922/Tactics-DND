import type { GameEvent, UnitState } from '../../shared/state.ts';
import { damageTypeLabel } from '../content/combatText.ts';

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
      return `${name(event.unitId)} 移动 ${event.costFt} 尺`;
    case 'AttackRolled':
      return `${name(event.attackerId)} 攻击 ${name(event.targetId)}：d20=${event.d20}，总计 ${event.total} vs AC ${event.ac}，${
        event.critical ? '暴击' : event.hit ? '命中' : '未命中'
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
        event.critical ? '暴击' : event.hit ? '命中' : '未命中'
      }`;
    case 'SavingThrowRolled':
      return `${name(event.targetId)} ${event.ability.toUpperCase()} 豁免 d20=${event.d20}，总计 ${event.total} vs DC ${event.dc}，${
        event.success ? '成功' : '失败'
      }`;
    default: {
      const unknown = event as { kind?: string };
      return `[${unknown.kind ?? 'UnknownEvent'}] ${JSON.stringify(event)}`;
    }
  }
}
