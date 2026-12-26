import type { ConditionDefinition } from '../../../shared/condition.ts';

export interface ConditionRegistry {
  get(id: string): ConditionDefinition | undefined;
  ids(): readonly string[];
}

export function createConditionRegistry(
  definitions: readonly ConditionDefinition[],
): ConditionRegistry {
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
