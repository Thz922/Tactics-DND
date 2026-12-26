import type {
  CampaignResources,
  CampaignSummary,
  CatalogResourcePack,
  EngineCatalog,
  VictoryObjective,
} from '../../shared/catalog.ts';
import { CATALOG_SCHEMA_VERSION } from '../../shared/catalog.ts';
import {
  DEFAULT_CAMPAIGN_ID,
  RULES_VERSION,
  RULESET,
  SCENARIO_VERSION,
} from '../../shared/ruleset.ts';
import type { PackContent } from './pack-content.ts';

function authorOf(
  campaign: {
    author?: string;
    presentation?: Record<string, unknown>;
  },
  content: PackContent,
): string {
  const explicit = campaign.author?.trim();
  if (explicit) {
    return explicit;
  }
  // 兼容旧包：presentation.author 仍可作为回退。
  const legacy = campaign.presentation?.author;
  if (typeof legacy === 'string' && legacy.trim().length > 0) {
    return legacy.trim();
  }
  return content.pack.authors.join(', ');
}

function victoryObjectiveOf(
  presentation: Record<string, unknown> | undefined,
): VictoryObjective {
  const raw = presentation?.objective;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const record = raw as Record<string, unknown>;
    const kind =
      typeof record.kind === 'string' && record.kind.trim().length > 0
        ? record.kind.trim()
        : 'defeat_all';
    const text =
      typeof record.text === 'string' && record.text.trim().length > 0
        ? record.text.trim()
        : null;
    return { kind, text };
  }
  return { kind: 'defeat_all', text: null };
}

function resourcesOf(
  requirements: ReadonlyArray<{ id: string; version: string }>,
  content: PackContent,
): CampaignResources {
  const packs: CatalogResourcePack[] = [
    {
      id: content.pack.id,
      name: content.pack.name,
      version: content.pack.version,
      status: 'loaded',
      source: 'builtin',
    },
  ];
  for (const requirement of requirements) {
    if (requirement.id === content.pack.id) {
      continue;
    }
    packs.push({
      id: requirement.id,
      version: requirement.version,
      requiredVersion: requirement.version,
      status: 'loaded',
      source: 'required',
    });
  }
  return {
    allLoaded: packs.every((pack) => pack.status === 'loaded'),
    packs,
  };
}

/** 从已加载的 PackContent 生成 UI/Tauri 使用的战役目录（不读文件）。 */
export function buildEngineCatalog(content: PackContent): EngineCatalog {
  const campaigns: CampaignSummary[] = [];
  for (const id of content.campaigns.ids()) {
    const campaign = content.campaigns.get(id);
    if (!campaign) {
      continue;
    }
    const map = content.maps.get(campaign.map.mapId);
    if (!map) {
      continue;
    }
    campaigns.push({
      id: campaign.id,
      name: campaign.name,
      description: campaign.description ?? '',
      author: authorOf(campaign, content),
      ruleset: campaign.ruleset ?? RULESET,
      tags: [...(campaign.tags ?? [])],
      map: {
        id: map.definition.id,
        name: map.definition.name,
        width: map.width,
        height: map.height,
        tileFt: map.tileFt,
      },
      playerCount: campaign.players.length,
      enemyCount: campaign.enemies.length,
      hideEnemyCount: campaign.presentation?.hideEnemyCount === true,
      victoryObjective: victoryObjectiveOf(campaign.presentation),
      resources: resourcesOf(campaign.requirements.packs, content),
    });
  }
  return {
    schemaVersion: CATALOG_SCHEMA_VERSION,
    defaultCampaignId: DEFAULT_CAMPAIGN_ID,
    rulesets: [
      {
        id: RULESET,
        label: '2024 规则（SRD 5.2.1 子集）',
        rulesVersion: RULES_VERSION,
        scenarioVersion: SCENARIO_VERSION,
      },
    ],
    campaigns,
  };
}
