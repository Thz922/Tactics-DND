import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  CampaignDefinitionSchema,
  type CampaignDefinition,
} from '../../shared/campaign.ts';
import type {
  CharacterRegistry,
  UnitRegistry,
} from '../core/actors/contract.ts';
import {
  createCampaignRegistry,
  type CampaignRegistry,
} from '../core/campaigns/contract.ts';
import { resolveCampaignSpawn } from '../core/campaigns/spawn.ts';
import { layerOf, type MapRegistry } from '../core/map/contract.ts';

export interface LoadCampaignsOptions {
  maps: MapRegistry;
  units: UnitRegistry;
  characters: CharacterRegistry;
  /** 已安装资源包 id → version；至少应包含当前 pack。 */
  installedPacks: ReadonlyMap<string, string>;
}

export class CampaignLoadError extends Error {
  readonly errors: string[];

  constructor(errors: string[]) {
    super(`Campaign load failed:\n${errors.join('\n')}`);
    this.name = 'CampaignLoadError';
    this.errors = errors;
  }
}

function validateCampaign(
  campaign: CampaignDefinition,
  source: string,
  options: LoadCampaignsOptions,
): string[] {
  const errors: string[] = [];
  if (campaign.ruleset !== undefined && campaign.ruleset !== '2024') {
    errors.push(`${source}: unsupported ruleset ${campaign.ruleset}`);
  }

  const map = options.maps.get(campaign.map.mapId);
  const layer = map ? layerOf(map, campaign.map.layerZ) : undefined;
  if (!map) {
    errors.push(`${source}: map.mapId: unknown map ${campaign.map.mapId}`);
  } else if (!layer) {
    errors.push(`${source}: map.layerZ: layer z=${campaign.map.layerZ} not found`);
  }

  const actorIds = new Set<string>();
  const positions = new Set<string>();
  const checkActor = (
    kind: 'player' | 'enemy',
    index: number,
    actor: CampaignDefinition['players'][number] | CampaignDefinition['enemies'][number],
  ): void => {
    const actorPath = `${source}: ${kind === 'player' ? 'players' : 'enemies'}[${index}]`;
    if (actorIds.has(actor.id)) {
      errors.push(`${actorPath}.id: duplicate actor id ${actor.id}`);
    }
    actorIds.add(actor.id);
    if (kind === 'player') {
      const characterId = (actor as CampaignDefinition['players'][number]).characterId;
      if (!options.characters.get(characterId)) {
        errors.push(`${actorPath}.characterId: unknown character ${characterId}`);
      }
    } else {
      const unitId = (actor as CampaignDefinition['enemies'][number]).unitId;
      if (!options.units.get(unitId)) {
        errors.push(`${actorPath}.unitId: unknown unit ${unitId}`);
      }
    }
    if (map && layer) {
      const resolved = resolveCampaignSpawn(actor.spawn, map, layer);
      if (!resolved.ok) {
        errors.push(`${actorPath}.spawn: ${resolved.reason}`);
      } else {
        const key = `${resolved.x},${resolved.y},${resolved.z}`;
        if (positions.has(key)) {
          errors.push(`${actorPath}.spawn: duplicate actor position ${key}`);
        }
        positions.add(key);
      }
    }
  };
  campaign.players.forEach((actor, index) => checkActor('player', index, actor));
  campaign.enemies.forEach((actor, index) => checkActor('enemy', index, actor));

  for (const [index, requirement] of campaign.requirements.packs.entries()) {
    const installed = options.installedPacks.get(requirement.id);
    if (installed === undefined) {
      errors.push(
        `${source}: requirements.packs[${index}]: missing pack ${requirement.id}@${requirement.version}`,
      );
    } else if (installed !== requirement.version) {
      errors.push(
        `${source}: requirements.packs[${index}]: pack ${requirement.id} version mismatch (installed ${installed}, required ${requirement.version})`,
      );
    }
  }
  const downloadIds = new Set<string>();
  campaign.requirements.downloads.forEach((download, index) => {
    if (downloadIds.has(download.id)) {
      errors.push(`${source}: requirements.downloads[${index}].id: duplicate download id ${download.id}`);
    }
    downloadIds.add(download.id);
  });

  return errors;
}

export function loadCampaignDefinitionsFromDirectory(
  directory: string,
  options: LoadCampaignsOptions,
): CampaignDefinition[] {
  if (!existsSync(directory)) {
    return [];
  }
  const files = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => entry.name)
    .sort();

  const errors: string[] = [];
  const definitions: CampaignDefinition[] = [];
  const seen = new Map<string, string>();
  for (const file of files) {
    const path = join(directory, file);
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(path, 'utf8'));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push(`${file}: invalid JSON (${message})`);
      continue;
    }
    const parsed = CampaignDefinitionSchema.safeParse(raw);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const location = issue.path.length > 0 ? issue.path.join('.') : '<root>';
        errors.push(`${file}: ${location}: ${issue.message}`);
      }
      continue;
    }
    const definition = parsed.data;
    const duplicate = seen.get(definition.id);
    if (duplicate) {
      errors.push(`${file}: duplicate campaign id ${definition.id} (also in ${duplicate})`);
      continue;
    }
    seen.set(definition.id, file);
    errors.push(...validateCampaign(definition, file, options));
    definitions.push(definition);
  }
  if (errors.length > 0) {
    throw new CampaignLoadError(errors);
  }
  return definitions;
}

export function loadCampaignRegistryFromDirectory(
  directory: string,
  options: LoadCampaignsOptions,
): CampaignRegistry {
  return createCampaignRegistry(
    loadCampaignDefinitionsFromDirectory(directory, options),
  );
}
