import type { AreaEffectDefinition } from '../../../shared/area-effect.ts';

export interface AreaEffectRegistry {
  get(id: string): AreaEffectDefinition | undefined;
  ids(): readonly string[];
}

export function createAreaEffectRegistry(
  definitions: readonly AreaEffectDefinition[],
): AreaEffectRegistry {
  const byId = new Map(definitions.map((definition) => [definition.id, definition]));
  return {
    get(id) {
      return byId.get(id);
    },
    ids() {
      return [...byId.keys()].sort();
    },
  };
}
