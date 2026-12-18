import type { SpellDefinition } from '../../../shared/spell.ts';

export interface SpellRegistry {
  get(id: string): SpellDefinition | undefined;
  ids(): readonly string[];
}

export function createSpellRegistry(
  definitions: readonly SpellDefinition[],
): SpellRegistry {
  const byId = new Map<string, SpellDefinition>();
  for (const definition of definitions) {
    byId.set(definition.id, definition);
  }
  return {
    get(id) {
      return byId.get(id);
    },
    ids() {
      return [...byId.keys()].sort();
    },
  };
}
