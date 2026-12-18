import type {
  CampaignDefinition,
  CampaignDownload,
} from '../../../shared/campaign.ts';

export interface CampaignRegistry {
  get(id: string): CampaignDefinition | undefined;
  ids(): readonly string[];
}

export function createCampaignRegistry(
  definitions: readonly CampaignDefinition[],
): CampaignRegistry {
  const byId = new Map<string, CampaignDefinition>();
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

/** 返回 campaign 声明的下载需求（只读投影，不执行联网下载）。 */
export function downloadRequirements(
  campaign: CampaignDefinition,
): CampaignDownload[] {
  return campaign.requirements.downloads.map((entry) => ({ ...entry }));
}
