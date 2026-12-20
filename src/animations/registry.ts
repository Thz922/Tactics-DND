import type {
  AnimationDefinition,
  AnimationSourceKind,
} from '../../shared/animation.ts';

export interface AnimationRegistry {
  get(id: string): AnimationDefinition | undefined;
  findBinding(kind: AnimationSourceKind, id: string): AnimationDefinition | undefined;
  list(): AnimationDefinition[];
}

function bindingKey(kind: AnimationSourceKind, id: string): string {
  return `${kind}\u0000${id}`;
}

export function createAnimationRegistry(
  definitions: readonly AnimationDefinition[],
): AnimationRegistry {
  const byId = new Map<string, AnimationDefinition>();
  const byBinding = new Map<string, AnimationDefinition>();
  for (const definition of definitions) {
    if (!byId.has(definition.id)) {
      byId.set(definition.id, definition);
    }
    for (const binding of definition.bindings ?? []) {
      const key = bindingKey(binding.kind, binding.id);
      if (!byBinding.has(key)) {
        byBinding.set(key, definition);
      }
    }
  }
  return {
    get(id) {
      return byId.get(id);
    },
    findBinding(kind, id) {
      return byBinding.get(bindingKey(kind, id));
    },
    list() {
      return [...byId.values()];
    },
  };
}

/** 按来源绑定找专属动画；未绑定时返回 undefined，由调用方使用默认攻击射线。 */
export function animationForSource(
  registry: AnimationRegistry,
  kind: AnimationSourceKind,
  sourceId: string,
): AnimationDefinition | undefined {
  return registry.findBinding(kind, sourceId);
}
