import { useState, type ReactNode } from 'react';

import type { CampaignSummary } from '../../shared/catalog.ts';
import { useDecodeText, useTypewriterText } from '../hooks/useDecodeText.ts';
import { PixelButton } from './Pixel.tsx';

export interface ExpeditionPrepCardProps {
  mode: 'campaign' | 'room' | 'announce';
  campaign: CampaignSummary | null;
  seed?: number | null;
  seedInput?: string;
  onSeedInputChange?: (value: string) => void;
  seedError?: string;
  onRandomSeed?: () => void;
  decode?: boolean;
  reducedMotion?: boolean;
  completed?: boolean;
  onResetCompletion?: () => void;
  waiting?: boolean;
  className?: string;
  children?: ReactNode;
}

function DecodedText({
  text,
  decode,
  reducedMotion,
}: {
  text: string;
  decode: boolean;
  reducedMotion: boolean;
}) {
  const output = useDecodeText(text, { enabled: decode, reducedMotion });
  return <>{output}</>;
}

function TypewriterText({
  text,
  enabled,
  reducedMotion,
}: {
  text: string;
  enabled: boolean;
  reducedMotion: boolean;
}) {
  const output = useTypewriterText(text, {
    enabled,
    reducedMotion,
    charsPerSecond: 100,
  });
  return (
    <>
      {output.text}
      {enabled && !reducedMotion && !output.done ? (
        <span className="prep-typewriter-cursor" aria-hidden="true" />
      ) : null}
    </>
  );
}

function packStatusLabel(status: string): string {
  if (status === 'loaded') {
    return '已加载';
  }
  if (status === 'version_mismatch') {
    return '版本不匹配';
  }
  return '缺失';
}

export function ExpeditionPrepCard({
  mode,
  campaign,
  seed,
  seedInput = '',
  onSeedInputChange,
  seedError = '',
  onRandomSeed,
  decode = false,
  reducedMotion = false,
  completed = false,
  onResetCompletion,
  waiting = false,
  className = '',
  children,
}: ExpeditionPrepCardProps) {
  const [resourcesExpanded, setResourcesExpanded] = useState(false);
  const hasCampaign = Boolean(campaign);

  const title = campaign ? campaign.name : '---';
  const description = campaign ? campaign.description || '---' : '---';
  const mapSize = campaign ? `${campaign.map.width}×${campaign.map.height}` : '---';
  const tileFt = campaign ? `${campaign.map.tileFt} ft/block` : '---';
  const playerCount = campaign
    ? `${campaign.playerCount} ${campaign.playerCount === 1 ? 'player' : 'players'}`
    : '---';
  const enemyCountHidden = Boolean(campaign?.hideEnemyCount);
  const enemyCount = campaign
    ? enemyCountHidden
      ? '?'
      : `${campaign.enemyCount} ${campaign.enemyCount === 1 ? 'enemy' : 'enemies'}`
    : '---';
  const rulesetLabel = campaign ? `5E-${campaign.ruleset}` : '---';
  const author = campaign ? campaign.author : '---';
  const resourceSummary = campaign
    ? campaign.resources.allLoaded
      ? `已加载（${campaign.resources.packs.length} 个）`
      : '存在缺失项'
    : '---';

  const decoded = (text: string) => (
    <DecodedText text={text} decode={decode && hasCampaign} reducedMotion={reducedMotion} />
  );

  const roomTyped = (text: string) =>
    mode === 'room' && decode && hasCampaign ? (
      <TypewriterText
        text={text}
        enabled={Boolean(decode && hasCampaign)}
        reducedMotion={reducedMotion}
      />
    ) : (
      decoded(text)
    );

  return (
    <section
      className={`prep-card prep-card-${mode}${className ? ` ${className}` : ''}`}
      data-testid="expedition-prep-card"
    >
      <header className="prep-banner">
        <div className="prep-banner-art" aria-hidden="true">
          <span className="prep-banner-sun" />
          <span className="prep-banner-ridge prep-banner-ridge-back" />
          <span className="prep-banner-ridge prep-banner-ridge-front" />
          <span className="prep-banner-shine" />
        </div>
        <div className="prep-banner-content">
          <p className="prep-kicker">
            {mode === 'room' ? '出征准备 · ROOM BRIEFING' : '出征准备 · EXPEDITION'}
          </p>
          <h2 className="prep-title" data-testid="prep-campaign-name">
            {decoded(title)}
          </h2>
        </div>
      </header>
      <div className="prep-divider" aria-hidden="true">
        <span className="prep-divider-gem" />
      </div>

      <div className="prep-body">
        <p className="prep-description prep-description-body">
          {mode === 'room' && decode && hasCampaign ? (
            <TypewriterText
              text={description}
              enabled={Boolean(decode && hasCampaign)}
              reducedMotion={reducedMotion}
            />
          ) : (
            decoded(description)
          )}
        </p>
        <dl className="prep-stats-grid">
          <div className="prep-stat">
            <dt>地图尺寸</dt>
            <dd>{decoded(mapSize)}</dd>
          </div>
          <div className="prep-stat">
            <dt>格距</dt>
            <dd>{decoded(tileFt)}</dd>
          </div>
          <div className="prep-stat prep-stat-players">
            <dt>玩家数</dt>
            <dd className="prep-value-players">{decoded(playerCount)}</dd>
          </div>
          <div className="prep-stat prep-stat-enemies">
            <dt>敌人数</dt>
            <dd className="prep-value-enemies">
              {campaign && enemyCountHidden ? '?' : decoded(enemyCount)}
            </dd>
          </div>
        </dl>

        <section className="prep-section" aria-label="对局信息">
          <h3 className="prep-section-title">对局信息</h3>
          <dl className="prep-info-list">
            <div>
              <dt>使用规则</dt>
              <dd>{roomTyped(rulesetLabel)}</dd>
            </div>
            <div>
              <dt>战役作者</dt>
              <dd>{roomTyped(author)}</dd>
            </div>
            <div>
              <dt>必要资源包</dt>
              <dd className="prep-resource-summary">
                <span>{roomTyped(resourceSummary)}</span>
                {campaign ? (
                  <PixelButton
                    className="prep-details-button"
                    onClick={() => setResourcesExpanded((value) => !value)}
                    aria-expanded={resourcesExpanded}
                  >
                    {resourcesExpanded ? '收起详情' : '展开详情'}
                  </PixelButton>
                ) : null}
              </dd>
            </div>
          </dl>
          {campaign && resourcesExpanded ? (
            <ul className="prep-resource-list" data-testid="prep-resource-list">
              {campaign.resources.packs.map((pack) => (
                <li key={`${pack.source}-${pack.id}`}>
                  <span className="prep-resource-name">{pack.name ?? pack.id}</span>
                  <span className="prep-resource-meta">
                    {pack.id}@{pack.version} · {pack.source === 'builtin' ? '内置' : '依赖'} ·{' '}
                    {packStatusLabel(pack.status)}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </section>

        {mode === 'campaign' ? (
          <>
            <div className="prep-seed-field">
              <label htmlFor="campaign-seed-input">随机种子</label>
              <div className="prep-seed-row">
                <input
                  id="campaign-seed-input"
                  className="pixel-input prep-seed-input"
                  value={seedInput}
                  inputMode="numeric"
                  onChange={(event) =>
                    onSeedInputChange?.(event.target.value.replace(/[^0-9]/g, ''))
                  }
                />
                <PixelButton onClick={onRandomSeed}>掷骰</PixelButton>
              </div>
              {seedError ? (
                <p className="prep-seed-hint is-error">{seedError}</p>
              ) : null}
            </div>
            <div className="prep-card-footer">
              {children}
              <PixelButton
                variant="ghost"
                className="prep-reset-button"
                disabled={!hasCampaign || !completed || !onResetCompletion}
                onClick={onResetCompletion}
                title={
                  completed
                    ? '仅重置当前选中战役的通关状态'
                    : '当前战役尚未通关，无需重置'
                }
              >
                {completed ? '重置通关状态' : '重置通关状态（未通关）'}
              </PixelButton>
            </div>
          </>
        ) : null}

        {mode === 'room' ? (
          <>
            <dl className="prep-info-list prep-room-seed" aria-label="房间种子">
              <div>
                <dt>随机种子</dt>
                <dd>{decoded(seed !== null && seed !== undefined ? String(seed) : '---')}</dd>
              </div>
            </dl>
            <div className="prep-card-footer">{children}</div>
          </>
        ) : null}

        {mode === 'announce' ? (
          <div className="prep-announce" data-testid="battle-start-announce">
            <span className="prep-announce-kicker">THE BATTLE BEGINS</span>
            <strong className="prep-announce-title">战役开始</strong>
            <span className="prep-announce-subtitle">{title}</span>
            <span className="prep-announce-status">
              {waiting ? '正在部署战场…' : '正在进入战场…'}
            </span>
          </div>
        ) : null}
      </div>
    </section>
  );
}
