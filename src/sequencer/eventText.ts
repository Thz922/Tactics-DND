import type { GameEvent, UnitState } from '../../shared/state.ts';

export function formatEvent(event: GameEvent, units: UnitState[]): string {
  const name = (id: string): string => units.find((unit) => unit.id === id)?.name ?? id;

  switch (event.kind) {
    case 'TurnStarted':
      return `第 ${event.round} 轮 · ${name(event.unitId)} 的回合`;
    case 'Moved':
      return `${name(event.unitId)} 移动 ${event.costFt} 尺`;
    case 'AttackRolled':
      return `${name(event.attackerId)} 攻击 ${name(event.targetId)}：d20=${event.d20}，总计 ${event.total} vs AC ${event.ac}，${
        event.critical ? '暴击' : event.hit ? '命中' : '未命中'
      }`;
    case 'DamageDealt':
      return `${name(event.targetId)} 受到 ${event.amount} 点伤害（剩余 ${event.hpAfter}）`;
    case 'UnitDied':
      return `${name(event.unitId)} 倒下`;
    case 'TurnEnded':
      return `${name(event.unitId)} 结束回合`;
    case 'RoundStarted':
      return `第 ${event.round} 轮开始`;
  }
}
