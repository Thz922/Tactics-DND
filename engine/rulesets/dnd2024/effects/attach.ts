import type { EffectRegistry } from '../../../core/effects/contract.ts';
import type { GameState } from '../../../../shared/state.ts';

export type AttachEffectResult =
  | { ok: true; state: GameState; id: string }
  | { ok: false; reason: string };

/**
 * 将已加载的 Effect 定义挂载到单位（owner）的 effects 列表。
 * 复用现有 unit.effects 与 GameState.effectSeq；本阶段不做物品/装备自动挂载。
 */
export function attachEffect(
  state: GameState,
  registry: EffectRegistry,
  effectId: string,
  ownerId: string,
  sourceId: string | null = null,
): AttachEffectResult {
  const definition = registry.get(effectId);
  if (!definition) {
    return { ok: false, reason: `UNKNOWN_EFFECT:${effectId}` };
  }
  const owner = state.units.find((unit) => unit.id === ownerId);
  if (!owner) {
    return { ok: false, reason: `OWNER_NOT_FOUND:${ownerId}` };
  }
  const seq = state.effectSeq + 1;
  const id = `effect:${seq}`;
  const instance = {
    id,
    effectId,
    sourceId,
    modifiers: [],
  };
  const units = state.units.map((unit) =>
    unit.id === ownerId ? { ...unit, effects: [...unit.effects, instance] } : unit,
  );
  return {
    ok: true,
    id,
    state: { ...state, effectSeq: seq, units },
  };
}
