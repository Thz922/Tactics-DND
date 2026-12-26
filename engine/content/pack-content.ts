import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  AnimationLoadError,
  loadAnimationDefinitionsFromDirectory,
} from './animation-loader.ts';
import {
  loadAreaEffectDefinitionsFromDirectory,
} from './area-effect-loader.ts';
import {
  loadConditionDefinitionsFromDirectory,
} from './condition-loader.ts';
import {
  loadCharacterRegistryFromDirectory,
  loadUnitRegistryFromDirectory,
} from './actor-loader.ts';
import { loadCampaignRegistryFromDirectory } from './campaign-loader.ts';
import { loadEffectRegistryFromDirectory, type LoadEffectsOptions } from './effect-loader.ts';
import { loadItemRegistryFromDirectory } from './item-loader.ts';
import { loadMapRegistryFromDirectory } from './map-loader.ts';
import {
  createObjectRegistry,
  loadObjectDefinitionsFromDirectory,
  ObjectLoadError,
} from './object-loader.ts';
import { loadSpellRegistryFromDirectory } from './spell-loader.ts';
import type {
  CharacterRegistry,
  ItemRegistry,
  UnitRegistry,
} from '../core/actors/contract.ts';
import type { CampaignRegistry } from '../core/campaigns/contract.ts';
import type { AreaEffectRegistry } from '../core/areas/contract.ts';
import { createAreaEffectRegistry } from '../core/areas/contract.ts';
import type { ConditionRegistry } from '../core/conditions/contract.ts';
import { createConditionRegistry } from '../core/conditions/contract.ts';
import type { EffectRegistry } from '../core/effects/contract.ts';
import type { MapRegistry } from '../core/map/contract.ts';
import type { SpellRegistry } from '../core/spells/contract.ts';
import type { ObjectDefinition } from '../../shared/object.ts';
import type { AnimationDefinition } from '../../shared/animation.ts';
import type { ObjectRegistry } from './object-loader.ts';
import { BUILTIN_PACK_DIR, resolvePackDir } from './pack-path.ts';

export { BUILTIN_PACK_DIR } from './pack-path.ts';

export interface PackMetadata {
  id: string;
  version: string;
  name: string;
  authors: string[];
}

export interface PackContent {
  pack: PackMetadata;
  effects: EffectRegistry;
  conditions: ConditionRegistry;
  areaEffects: AreaEffectRegistry;
  items: ItemRegistry;
  units: UnitRegistry;
  characters: CharacterRegistry;
  spells: SpellRegistry;
  objects: ObjectRegistry;
  maps: MapRegistry;
  campaigns: CampaignRegistry;
  animations: AnimationDefinition[];
}

export interface LoadPackContentOptions extends LoadEffectsOptions {
  /** 已安装资源包 id → version；缺省只含当前 pack。 */
  installedPacks?: ReadonlyMap<string, string>;
}

export interface LoadBuiltinContentOptions extends LoadPackContentOptions {
  /** 外置资源包目录；缺省读取 TACTICS_DND_PACK_DIR 或仓库内置示例包。 */
  packDirectory?: string;
}

function readPackIdentity(packDirectory: string): {
  id: string | null;
  version: string | null;
  name: string | null;
  authors: string[];
} {
  try {
    const raw = JSON.parse(readFileSync(join(packDirectory, 'pack.json'), 'utf8')) as {
      id?: unknown;
      version?: unknown;
      name?: unknown;
      authors?: unknown;
    };
    return {
      id: typeof raw.id === 'string' ? raw.id : null,
      version: typeof raw.version === 'string' ? raw.version : null,
      name: typeof raw.name === 'string' ? raw.name : null,
      authors: Array.isArray(raw.authors)
        ? raw.authors.filter((entry): entry is string => typeof entry === 'string')
        : [],
    };
  } catch {
    return { id: null, version: null, name: null, authors: [] };
  }
}

function checkBackpackItemRefs(
  definition: ObjectDefinition,
  itemIds: ReadonlySet<string>,
  effectIds: ReadonlySet<string>,
  errors: string[],
): void {
  const visit = (
    backpack: NonNullable<ObjectDefinition['backpack']>,
    path: string,
  ): void => {
    backpack.entries.forEach((entry, index) => {
      if (!itemIds.has(entry.itemId)) {
        errors.push(`${path}.entries[${index}].itemId: unknown item ${entry.itemId}`);
      }
      if (entry.container) {
        visit(entry.container, `${path}.entries[${index}].container`);
      }
    });
  };
  if (definition.backpack) {
    visit(definition.backpack, `${definition.id}.backpack`);
  }
  (definition.interactions ?? []).forEach((interaction, index) => {
    if (!effectIds.has(interaction.effectId)) {
      errors.push(
        `${definition.id}.interactions[${index}].effectId: unknown effect ${interaction.effectId}`,
      );
    }
  });
}

/**
 * 读取一个内容包的 Effect/物品/角色/法术/物件/地图/campaign，并做跨实体引用校验。
 * 读文件只发生在 engine/content；规则集与核心循环只接收注册表。
 */
export function loadPackContent(
  packDirectory: string,
  options: LoadPackContentOptions = {},
): PackContent {
  if (!existsSync(join(packDirectory, 'pack.json'))) {
    throw new Error(`PACK_NOT_FOUND: ${packDirectory}`);
  }
  const areaDir = join(packDirectory, 'area_effects');
  const conditionDir = join(packDirectory, 'conditions');
  const preliminaryAreas = loadAreaEffectDefinitionsFromDirectory(areaDir, {
    probes: options.probes,
  });
  const areaIds = new Set(preliminaryAreas.map((definition) => definition.id));
  const conditionDefinitions = loadConditionDefinitionsFromDirectory(conditionDir, {
    probes: options.probes,
    areaEffectIds: areaIds,
  });
  const conditionIds = new Set(conditionDefinitions.map((definition) => definition.id));
  const areaDefinitions = loadAreaEffectDefinitionsFromDirectory(areaDir, {
    probes: options.probes,
    conditionIds,
    areaEffectIds: areaIds,
  });
  const areaEffects = createAreaEffectRegistry(areaDefinitions);
  const conditions = createConditionRegistry(conditionDefinitions);
  const effects = loadEffectRegistryFromDirectory(join(packDirectory, 'effects'), {
    ...options,
    conditionIds,
    areaEffectIds: areaIds,
  });
  const items = loadItemRegistryFromDirectory(join(packDirectory, 'items'), {
    effects,
  });
  const itemIds = new Set(items.ids());
  const itemTags = new Map<string, Set<string>>();
  for (const id of items.ids()) {
    const item = items.get(id);
    itemTags.set(id, new Set(item?.tags ?? []));
  }

  const spells = loadSpellRegistryFromDirectory(join(packDirectory, 'spells'), {
    effects,
    itemIds,
    itemTags,
    probes: options.probes,
    conditionIds,
    areaEffectIds: areaIds,
  });

  const units = loadUnitRegistryFromDirectory(join(packDirectory, 'units'), {
    items,
    spells,
  });
  const characters = loadCharacterRegistryFromDirectory(
    join(packDirectory, 'characters'),
    { items, spells },
    units,
  );

  const objectDefinitions = loadObjectDefinitionsFromDirectory(
    join(packDirectory, 'objects'),
  );
  const effectIds = new Set(effects.ids());
  const errors: string[] = [];
  for (const definition of objectDefinitions) {
    checkBackpackItemRefs(definition, itemIds, effectIds, errors);
  }
  if (errors.length > 0) {
    throw new ObjectLoadError(errors);
  }
  const objects = createObjectRegistry(objectDefinitions);

  const refs = new Set<string>([...units.ids(), ...characters.ids()]);
  const maps = loadMapRegistryFromDirectory(join(packDirectory, 'maps'), {
    objects,
    refs,
  });

  const identity = readPackIdentity(packDirectory);
  const installedPacks = new Map<string, string>(options.installedPacks ?? []);
  if (identity.id && identity.version) {
    installedPacks.set(identity.id, identity.version);
  }
  const campaigns = loadCampaignRegistryFromDirectory(
    join(packDirectory, 'campaigns'),
    {
      maps,
      units,
      characters,
      installedPacks,
    },
  );

  const animations = loadAnimationDefinitionsFromDirectory(
    join(packDirectory, 'assets', 'animations'),
  );
  const animationErrors: string[] = [];
  const spellIds = new Set(spells.ids());
  for (const animation of animations) {
    for (const [index, binding] of (animation.bindings ?? []).entries()) {
      if (binding.kind === 'spell' && !spellIds.has(binding.id)) {
        animationErrors.push(
          `${animation.id}.bindings[${index}]: unknown spell ${binding.id}`,
        );
      } else if (binding.kind === 'effect' && !effectIds.has(binding.id)) {
        animationErrors.push(
          `${animation.id}.bindings[${index}]: unknown effect ${binding.id}`,
        );
      } else if (binding.kind === 'item' && !itemIds.has(binding.id)) {
        animationErrors.push(
          `${animation.id}.bindings[${index}]: unknown item ${binding.id}`,
        );
      }
    }
  }
  if (animationErrors.length > 0) {
    throw new AnimationLoadError(animationErrors);
  }

  return {
    pack: {
      id: identity.id ?? 'unknown',
      version: identity.version ?? '0.0.0',
      name: identity.name ?? identity.id ?? 'Unknown Pack',
      authors: identity.authors.length > 0 ? identity.authors : ['Unknown'],
    },
    effects,
    conditions,
    areaEffects,
    items,
    units,
    characters,
    spells,
    objects,
    maps,
    campaigns,
    animations,
  };
}

export function loadBuiltinContent(
  options: LoadBuiltinContentOptions = {},
): PackContent {
  const { packDirectory, ...loadOptions } = options;
  const directory = packDirectory ? resolvePackDir(packDirectory) : BUILTIN_PACK_DIR;
  return loadPackContent(directory, loadOptions);
}
