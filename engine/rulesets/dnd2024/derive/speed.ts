import type { CreatureState, DerivedValue, SpeedMode } from '../../../../shared/state.ts';
import { combine, modifiersFor } from './modifiers.ts';

export function speedFor(unit: CreatureState, mode: SpeedMode): DerivedValue {
  const value = combine(
    unit.speed[mode],
    `${mode} 速度`,
    `speed.${mode}`,
    modifiersFor(unit, 'speed', mode),
  );
  return { ...value, final: Math.max(0, value.final) };
}
