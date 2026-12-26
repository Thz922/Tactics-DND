import type { AreaEffectState } from '../../../../shared/area-effect.ts';
import type { GameEvent, GameState } from '../../../../shared/state.ts';
import type { AreaEffectRegistry } from '../../../core/areas/contract.ts';
import { areaContainsCell } from './members.ts';

type MovedEvent = Extract<GameEvent, { kind: 'Moved' }>;

/**
 * 单位移动（含强制推移）路径逐格跨越区域云边界时，生成 AreaEntered/AreaLeft。
 * 仅对发生成员变化的云发事件；顺序：map.areas 顺序 → 路径顺序。
 */
export function syncAreaCrossings(
  state: GameState,
  registry: AreaEffectRegistry | undefined,
  event: MovedEvent,
): GameEvent[] {
  void state;
  const areas = state.map.areas ?? [];
  if (areas.length === 0) {
    return [];
  }
  const events: GameEvent[] = [];
  const forced = event.forced === true;
  for (const area of areas) {
    emitCrossingEvents(state, registry, area, event, forced, events);
  }
  return events;
}

function emitCrossingEvents(
  state: GameState,
  registry: AreaEffectRegistry | undefined,
  area: AreaEffectState,
  event: MovedEvent,
  forced: boolean,
  out: GameEvent[],
): void {
  void state;
  const areaName = registry?.get(area.areaId)?.name ?? area.areaId;
  let wasInside = areaContainsCell(area, {
    x: event.from.x,
    y: event.from.y,
    z: event.from.z ?? 1,
  });
  const push = (
    kind: 'AreaEntered' | 'AreaLeft',
    cell: { x: number; y: number; z: number },
  ): void => {
    out.push({
      kind,
      areaInstanceId: area.id,
      areaId: area.areaId,
      areaName,
      unitId: event.unitId,
      objectId: null,
      material: null,
      cell,
      forced,
    });
  };
  for (const step of event.path) {
    const cell = { x: step.x, y: step.y, z: step.z ?? 1 };
    const inside = areaContainsCell(area, cell);
    if (wasInside && !inside) {
      push('AreaLeft', cell);
    } else if (!wasInside && inside) {
      push('AreaEntered', cell);
    }
    wasInside = inside;
  }
}
