import { useEffect, useMemo, useRef, useState } from 'react';

import type { CampaignSummary } from '../../shared/catalog.ts';
import { normalizeRoomCode } from '../../shared/room.ts';
import { PROTOCOL_VERSION } from '../../shared/protocol.ts';
import { CLIENT_VERSION, DEFAULT_CAMPAIGN_ID } from '../../shared/ruleset.ts';
import type { UiSettings } from '../state/settings.ts';
import { SETTING_DESCRIPTORS } from '../state/settings.ts';
import { randomSeed, type AppFlow, type TransitionOrigin } from '../app/useAppFlow.ts';
import { ExpeditionPrepCard } from '../components/ExpeditionPrepCard.tsx';
import { PixelButton, PixelCrest, PixelPanel } from '../components/Pixel.tsx';
import { PixelScrollArea } from '../components/PixelScrollArea.tsx';
import { RULEBOOKS, findRulebook } from '../content/rulebooks.ts';

type MenuTab = 'campaign' | 'multiplayer' | 'rules' | 'settings';

const TABS = [
  { id: 'campaign', label: '战役', hint: '选择关卡与种子' },
  { id: 'multiplayer', label: '联机', hint: '创建或加入本地房间' },
  { id: 'rules', label: '规则', hint: '规则集索引与预留调整项' },
  { id: 'settings', label: '设置', hint: '界面与动画偏好' },
];

function CompletionMedal() {
  return (
    <span className="campaign-medal" role="img" aria-label="已通关" title="已通关">
      <svg
        width="22"
        height="26"
        viewBox="0 0 22 26"
        shapeRendering="crispEdges"
        aria-hidden="true"
      >
        <rect x="7" y="0" width="2" height="8" fill="#2f6b34" />
        <rect x="13" y="0" width="2" height="8" fill="#244f28" />
        <rect x="4" y="3" width="14" height="13" fill="#4f9a45" />
        <rect x="6" y="5" width="10" height="9" fill="#3d7c38" />
        <rect x="10" y="6" width="2" height="7" fill="#d9f0b0" />
        <rect x="8" y="8" width="6" height="2" fill="#d9f0b0" />
        <rect x="4" y="16" width="14" height="2" fill="#2f6b34" />
        <rect x="7" y="18" width="8" height="2" fill="#244f28" />
      </svg>
    </span>
  );
}

function rulesetName(ruleset: string): string {
  return `5E-${ruleset}`;
}

export function MainMenuScreen({ flow }: { flow: AppFlow }) {
  const [tab, setTab] = useState<MenuTab>('campaign');
  const [campaignId, setCampaignId] = useState(DEFAULT_CAMPAIGN_ID);
  const [seed, setSeed] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [joinName, setJoinName] = useState(flow.settings.playerName);
  const [copyNotice, setCopyNotice] = useState('');
  const [rulebookId, setRulebookId] = useState('2024');
  const prepCardRef = useRef<HTMLDivElement>(null);

  const campaign = useMemo(
    () => flow.catalog?.campaigns.find((entry) => entry.id === campaignId) ?? null,
    [campaignId, flow.catalog],
  );

  useEffect(() => {
    if (!flow.catalog) {
      return;
    }
    const exists = flow.catalog.campaigns.some((entry) => entry.id === campaignId);
    if (!exists && flow.catalog.campaigns[0]) {
      setCampaignId(flow.catalog.defaultCampaignId || flow.catalog.campaigns[0].id);
    }
  }, [campaignId, flow.catalog]);

  useEffect(() => {
    setJoinName(flow.settings.playerName);
  }, [flow.settings.playerName]);

  const trimmedSeed = seed.trim();
  const seedFilled = trimmedSeed.length > 0;
  const parsedSeed = Number(trimmedSeed);
  const seedValid =
    !seedFilled ||
    (Number.isInteger(parsedSeed) && parsedSeed >= 0 && parsedSeed <= 2_147_483_647);
  const startSeed = seedFilled && seedValid ? parsedSeed : undefined;
  const seedError = seedFilled && !seedValid ? '请输入 0..2147483647 的整数。' : '';
  const canStart = Boolean(campaign) && seedValid && !flow.menuBusy;

  const hostRoom = flow.hostRoom;
  const joinedRoom = flow.joinedRoom;
  const activeRoom: {
    kind: 'host' | 'join';
    campaign: CampaignSummary;
    seed: number | null;
    roomCode: string;
  } | null = hostRoom
    ? {
        kind: 'host',
        campaign: hostRoom.campaign,
        seed: hostRoom.seed,
        roomCode: hostRoom.roomCode,
      }
    : joinedRoom
      ? {
          kind: 'join',
          campaign: joinedRoom.campaign,
          seed: joinedRoom.seed,
          roomCode: joinedRoom.roomCode,
        }
      : null;
  const joinConnecting =
    flow.connection?.mode === 'join' &&
    !joinedRoom &&
    flow.session.status === 'connecting';

  const currentRulebook = findRulebook(rulebookId);
  const activeRuleset =
    currentRulebook.id === '2024' ? (flow.catalog?.rulesets[0] ?? null) : null;
  const completed = Boolean(campaign && flow.playerState.completedCampaigns[campaign.id]);

  const copyText = async (label: string, text: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
      setCopyNotice(`已复制${label}`);
    } catch {
      setCopyNotice(`${label}：${text}`);
    }
    window.setTimeout(() => setCopyNotice(''), 2400);
  };

  const applySetting = (key: keyof UiSettings, raw: string | boolean): void => {
    switch (key) {
      case 'animationSpeed':
        flow.updateSetting('animationSpeed', raw as UiSettings['animationSpeed']);
        break;
      case 'reducedMotion':
        flow.updateSetting('reducedMotion', Boolean(raw));
        break;
      case 'showCoordinates':
        flow.updateSetting('showCoordinates', Boolean(raw));
        break;
      case 'showGridBoundary':
        flow.updateSetting('showGridBoundary', Boolean(raw));
        break;
      case 'showHints':
        flow.updateSetting('showHints', Boolean(raw));
        break;
      case 'showAttackPath':
        flow.updateSetting('showAttackPath', Boolean(raw));
        break;
      case 'diceRollInteraction':
        flow.updateSetting('diceRollInteraction', Boolean(raw));
        break;
      case 'playerName':
        flow.updateSetting('playerName', String(raw).slice(0, 32));
        break;
    }
  };

  const capturePrepRect = (): TransitionOrigin | null => {
    const rect = prepCardRef.current?.getBoundingClientRect();
    if (!rect) {
      return null;
    }
    return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
  };

  const handleStartSolo = (): void => {
    flow.actions.setTransitionOrigin(capturePrepRect());
    void flow.actions.startSolo(campaignId, startSeed);
  };

  const handleCreateHost = (): void => {
    void flow.actions.createHost(campaignId, startSeed);
  };

  const handleEnterHost = (): void => {
    flow.actions.setTransitionOrigin(capturePrepRect());
    flow.actions.enterHostRoom();
  };

  const handleJoinRoom = (): void => {
    void flow.actions.joinRoomByCode(joinCode, joinName);
  };

  const handleEnterJoined = (): void => {
    flow.actions.setTransitionOrigin(capturePrepRect());
    flow.actions.enterJoinedBattle();
  };

  const handleResetCompletion = (): void => {
    if (!campaign) {
      return;
    }
    const confirmed = window.confirm(
      `确认重置“${campaign.name}”的通关状态？\n此操作仅清除当前选中战役的绿色奖章。`,
    );
    if (confirmed) {
      void flow.actions.resetCampaignCompletion(campaign.id);
    }
  };

  const transitioning = Boolean(flow.battleTransition);

  const campaignPanel = (
    <>
      {flow.catalogLoading ? <p className="pixel-muted">正在读取战役目录…</p> : null}
      {flow.catalogError ? (
        <div className="pixel-error-box">
          <p>{flow.catalogError}</p>
          <PixelButton onClick={flow.reloadCatalog}>重试</PixelButton>
        </div>
      ) : null}
      {flow.catalogFallback ? (
        <p className="pixel-notice">
          浏览器开发回退目录：Tauri 中会读取引擎真实战役列表。
        </p>
      ) : null}
      <div className="campaign-list">
        {flow.catalog?.campaigns.map((entry) => {
          const isCompleted = Boolean(flow.playerState.completedCampaigns[entry.id]);
          return (
            <button
              key={entry.id}
              type="button"
              className={`campaign-card${entry.id === campaignId ? ' is-selected' : ''}`}
              onClick={() => setCampaignId(entry.id)}
              data-testid={`campaign-card-${entry.id}`}
            >
              {isCompleted ? <CompletionMedal /> : null}
              <span className="campaign-card-name">{entry.name}</span>
              <span className="campaign-card-desc">{entry.description}</span>
              <span className="campaign-card-meta">
                {entry.author} · {rulesetName(entry.ruleset)}
              </span>
            </button>
          );
        })}
      </div>
    </>
  );

  const prepCardSlotClass = `prep-card-slot${transitioning ? ' is-source-hidden' : ''}`;

  return (
    <main className={`menu-screen${transitioning ? ' is-transitioning' : ''}`}>
      <div className="menu-backdrop" aria-hidden="true" />
      <PixelScrollArea
        className="menu-scroll-area"
        contentClassName="menu-scroll-content"
        axis="vertical"
      >
        <div
          className="menu-interactive"
          inert={transitioning || undefined}
          aria-hidden={transitioning || undefined}
        >
        <header className="menu-hero">
          <div className="menu-crest-wrap">
            <PixelCrest size={76} />
          </div>
          <div>
            <p className="menu-kicker">DESKTOP COMBAT SIMULATION</p>
            <h1 className="menu-title">Tactics DND</h1>
            <p className="menu-subtitle">于战棋推演地城战斗</p>
          </div>
        </header>

        <div className="menu-shell">
          <nav className="menu-nav" role="tablist" aria-label="主菜单">
            {TABS.map((entry) => (
              <button
                key={entry.id}
                type="button"
                className={`menu-nav-item${tab === entry.id ? ' is-active' : ''}`}
                onClick={() => setTab(entry.id as MenuTab)}
                title={entry.hint}
              >
                <span className="menu-nav-mark">◆</span>
                {entry.label}
              </button>
            ))}
            <div className="menu-nav-footer">
              <p className="pixel-muted small">版本 {CLIENT_VERSION}</p>
            </div>
          </nav>

          <section className="menu-content">
            {flow.menuError ? <p className="pixel-error">{flow.menuError}</p> : null}
            {copyNotice ? <p className="pixel-notice">{copyNotice}</p> : null}

            {tab === 'campaign' ? (
              <div className="menu-grid-2">
                <PixelPanel title="选择战役" className="menu-grow">
                  {campaignPanel}
                </PixelPanel>

                <div ref={prepCardRef} className={prepCardSlotClass}>
                  <ExpeditionPrepCard
                    mode="campaign"
                    campaign={campaign}
                    seedInput={seed}
                    onSeedInputChange={setSeed}
                    seedError={seedError}
                    onRandomSeed={() => setSeed(String(randomSeed()))}
                    decode={Boolean(campaign)}
                    reducedMotion={flow.settings.reducedMotion}
                    completed={completed}
                    onResetCompletion={handleResetCompletion}
                  >
                    <PixelButton
                      variant="primary"
                      className="menu-cta"
                      disabled={!canStart}
                      onClick={handleStartSolo}
                    >
                      开始本地战斗
                    </PixelButton>
                  </ExpeditionPrepCard>
                </div>
              </div>
            ) : null}

            {tab === 'multiplayer' ? (
              <div className="menu-grid-2 multiplayer-grid">
                <div className="multiplayer-stack">
                  <PixelPanel title="创建房间">
                    <p className="pixel-muted small">
                      使用当前选择的战役与种子启动 host 引擎；同机或局域网玩家可通过房间号加入。
                      跨网络加入需要内网穿透，当前搁置（未实现）。
                    </p>
                    <p className="pixel-stat-line">
                      <span>战役</span>
                      <strong>{campaign?.name ?? campaignId}</strong>
                    </p>
                    <p className="pixel-stat-line">
                      <span>种子</span>
                      <strong>
                        {hostRoom
                          ? hostRoom.seed
                          : seedFilled && seedValid
                            ? parsedSeed
                            : '随机生成（创建房间时确定）'}
                      </strong>
                    </p>
                    {hostRoom ? (
                      <div className="host-room">
                        <p className="pixel-room-code" data-testid="host-room-code">
                          房间码 {hostRoom.roomCode || '—'}
                        </p>
                        <div className="pixel-button-row">
                          <PixelButton
                            onClick={() => void copyText('房间码', hostRoom.roomCode)}
                          >
                            复制房间码
                          </PixelButton>
                          <PixelButton
                            variant="danger"
                            onClick={() => void flow.actions.stopHostRoom()}
                            disabled={flow.menuBusy}
                          >
                            停止房间
                          </PixelButton>
                        </div>
                        <details className="host-room-details">
                          <summary>连接详情（本机 / 局域网地址）</summary>
                          <p className="pixel-stat-line">
                            <span>本机</span>
                            <strong>{hostRoom.url}</strong>
                          </p>
                          <p className="pixel-stat-line">
                            <span>局域网</span>
                            <strong>{hostRoom.lanUrl}</strong>
                          </p>
                          <p className="pixel-hint">
                            房间号通过 UDP 广播自动发现；若系统防火墙拦截，请允许本程序或 Node
                            引擎的局域网访问。
                          </p>
                        </details>
                      </div>
                    ) : (
                      <PixelButton
                        variant="primary"
                        className="menu-cta"
                        disabled={!canStart}
                        onClick={handleCreateHost}
                      >
                        {flow.menuBusy ? '正在创建房间…' : '创建主机房间'}
                      </PixelButton>
                    )}
                  </PixelPanel>

                  <PixelPanel title="加入房间">
                    <p className="pixel-muted small">
                      输入房主提供的 4 位房间号。仅支持本机 / 局域网自动发现；跨网络加入需要内网穿透，
                      当前搁置（未实现）。
                    </p>
                    <label className="pixel-field">
                      <span>房间号</span>
                      <input
                        className="pixel-input room-code-input"
                        value={joinCode}
                        maxLength={4}
                        placeholder="例如 A1B2"
                        autoCapitalize="characters"
                        onChange={(event) =>
                          setJoinCode(normalizeRoomCode(event.target.value))
                        }
                        data-testid="join-room-code"
                      />
                    </label>
                    <label className="pixel-field">
                      <span>玩家名</span>
                      <input
                        className="pixel-input"
                        value={joinName}
                        maxLength={32}
                        onChange={(event) => setJoinName(event.target.value)}
                      />
                    </label>
                    <div className="pixel-button-row">
                      <PixelButton
                        variant="primary"
                        disabled={
                          flow.menuBusy ||
                          joinConnecting ||
                          Boolean(joinedRoom) ||
                          joinCode.length !== 4
                        }
                        onClick={handleJoinRoom}
                      >
                        {joinConnecting ? '正在查找并连接…' : '查找并加入房间'}
                      </PixelButton>
                      {joinedRoom ? (
                        <PixelButton variant="ghost" onClick={flow.actions.leaveRoom}>
                          离开房间
                        </PixelButton>
                      ) : null}
                    </div>
                    {joinedRoom ? (
                      <p className="pixel-notice">
                        已加入房间 {joinedRoom.roomCode}，战役详情见右侧出征准备。
                      </p>
                    ) : null}
                  </PixelPanel>
                </div>

                <div ref={prepCardRef} className={prepCardSlotClass}>
                  <ExpeditionPrepCard
                    mode="room"
                    campaign={activeRoom?.campaign ?? null}
                    seed={activeRoom?.seed ?? null}
                    decode={Boolean(activeRoom)}
                    reducedMotion={flow.settings.reducedMotion}
                  >
                    {activeRoom?.kind === 'host' ? (
                      <PixelButton
                        variant="primary"
                        className="menu-cta"
                        disabled={flow.menuBusy}
                        onClick={handleEnterHost}
                      >
                        以房主身份进入（player#1）
                      </PixelButton>
                    ) : activeRoom?.kind === 'join' ? (
                      <PixelButton
                        variant="primary"
                        className="menu-cta"
                        disabled={flow.menuBusy}
                        onClick={handleEnterJoined}
                      >
                        加入战斗（player#2）
                      </PixelButton>
                    ) : (
                      <p className="pixel-muted small prep-empty-hint">
                        创建或加入房间后，此处会读取房间战役信息并解密显示。
                      </p>
                    )}
                  </ExpeditionPrepCard>
                </div>
              </div>
            ) : null}

            {tab === 'rules' ? (
              <div className="rules-pane">
                <PixelScrollArea
                  className="rulebook-index"
                  contentClassName="rulebook-index-content"
                  axis="horizontal"
                  role="tablist"
                  aria-label="大规则索引"
                  data-testid="rulebook-index"
                >
                  {RULEBOOKS.map((entry) => (
                    <button
                      key={entry.id}
                      type="button"
                      role="tab"
                      aria-selected={entry.id === currentRulebook.id}
                      className={`rulebook-tab${
                        entry.id === currentRulebook.id ? ' is-active' : ''
                      }`}
                      onClick={() => setRulebookId(entry.id)}
                      data-testid={`rulebook-tab-${entry.id}`}
                    >
                      <span className="rulebook-tab-label">{entry.label}</span>
                      <span className="rulebook-tab-title">{entry.title}</span>
                      <span
                        className={`rulebook-tab-status is-${entry.status}`}
                      >
                        {entry.status === 'active' ? '当前规则集' : '预留'}
                      </span>
                    </button>
                  ))}
                </PixelScrollArea>

                <p
                  className={
                    currentRulebook.status === 'active' ? 'pixel-hint' : 'pixel-notice'
                  }
                >
                  {currentRulebook.statusNote}
                </p>

                <div className="menu-grid-2">
                  <PixelPanel title="规则调整">
                    <div className="rule-adjust-list">
                      {currentRulebook.adjustments.map((card) => {
                        const stored =
                          flow.playerState.ruleOptions[currentRulebook.id]?.[card.id];
                        const value = stored ?? card.defaultValue;
                        return (
                          <article
                            key={card.id}
                            className="rule-adjust-card"
                            data-testid={`rule-adjust-${currentRulebook.id}-${card.id}`}
                          >
                            <header>
                              <h3>{card.label}</h3>
                              <span
                                className={
                                  card.implemented
                                    ? 'rule-reserved-badge is-active'
                                    : 'rule-reserved-badge'
                                }
                              >
                                {card.implemented ? '已实装' : '预留'}
                              </span>
                            </header>
                            <p>{card.description}</p>
                            {card.kind === 'toggle' ? (
                              <label className="rule-adjust-control rule-adjust-toggle">
                                <span>启用偏好</span>
                                <input
                                  type="checkbox"
                                  className="pixel-checkbox"
                                  checked={Boolean(value)}
                                  onChange={(event) =>
                                    void flow.actions.setRuleOption(
                                      currentRulebook.id,
                                      card.id,
                                      event.target.checked,
                                    )
                                  }
                                />
                              </label>
                            ) : null}
                            {card.kind === 'number' ? (
                              <label className="rule-adjust-control">
                                <span>数值</span>
                                <input
                                  type="number"
                                  className="pixel-input"
                                  value={
                                    typeof value === 'number'
                                      ? value
                                      : Number(card.defaultValue)
                                  }
                                  min={card.min}
                                  max={card.max}
                                  step={card.step ?? 1}
                                  onChange={(event) => {
                                    const next = Number(event.target.value);
                                    if (Number.isFinite(next)) {
                                      void flow.actions.setRuleOption(
                                        currentRulebook.id,
                                        card.id,
                                        next,
                                      );
                                    }
                                  }}
                                />
                              </label>
                            ) : null}
                            {card.kind === 'select' ? (
                              <label className="rule-adjust-control">
                                <span>选项</span>
                                <select
                                  className="pixel-select"
                                  value={String(value)}
                                  onChange={(event) =>
                                    void flow.actions.setRuleOption(
                                      currentRulebook.id,
                                      card.id,
                                      event.target.value,
                                    )
                                  }
                                >
                                  {card.options?.map((option) => (
                                    <option key={option.value} value={option.value}>
                                      {option.label}
                                    </option>
                                  ))}
                                </select>
                              </label>
                            ) : null}
                          </article>
                        );
                      })}
                    </div>
                    <p className="pixel-hint">
                      已实装项即时影响战斗展示；预留项仅保存选择状态。状态由本机后端持久化。
                    </p>
                  </PixelPanel>

                  <PixelPanel title={`${currentRulebook.label} 规则速览`}>
                    <p className="rule-overview">{currentRulebook.overview}</p>
                    <dl className="pixel-stats rule-version-stats">
                      <div>
                        <dt>规则集</dt>
                        <dd>
                          {activeRuleset?.label ?? `${currentRulebook.label}（预留）`}
                        </dd>
                      </div>
                      <div>
                        <dt>规则版本</dt>
                        <dd>{activeRuleset?.rulesVersion ?? '—'}</dd>
                      </div>
                      <div>
                        <dt>场景版本</dt>
                        <dd>{activeRuleset?.scenarioVersion ?? '—'}</dd>
                      </div>
                      <div>
                        <dt>内容版本</dt>
                        <dd>{activeRuleset ? 'schema 8 / ast 4' : '—'}</dd>
                      </div>
                      <div>
                        <dt>协议版本</dt>
                        <dd>{activeRuleset ? PROTOCOL_VERSION : '—'}</dd>
                      </div>
                    </dl>
                  </PixelPanel>
                </div>
              </div>
            ) : null}

            {tab === 'settings' ? (
              <PixelPanel title="界面与交互设置">
                <div className="settings-grid">
                  {SETTING_DESCRIPTORS.map((descriptor) => {
                    const value = flow.settings[descriptor.key];
                    if (descriptor.kind === 'boolean') {
                      return (
                        <label key={descriptor.key} className="setting-row">
                          <span className="setting-label">
                            {descriptor.label}
                            <small>{descriptor.hint}</small>
                          </span>
                          <input
                            type="checkbox"
                            className="pixel-checkbox"
                            checked={Boolean(value)}
                            onChange={(event) =>
                              applySetting(descriptor.key, event.target.checked)
                            }
                          />
                        </label>
                      );
                    }
                    if (descriptor.kind === 'select') {
                      return (
                        <label key={descriptor.key} className="setting-row">
                          <span className="setting-label">
                            {descriptor.label}
                            <small>{descriptor.hint}</small>
                          </span>
                          <select
                            className="pixel-select"
                            value={String(value)}
                            onChange={(event) =>
                              applySetting(descriptor.key, event.target.value)
                            }
                          >
                            {descriptor.options?.map((option) => (
                              <option key={option.value} value={option.value}>
                                {option.label}
                              </option>
                            ))}
                          </select>
                        </label>
                      );
                    }
                    return (
                      <label key={descriptor.key} className="setting-row">
                        <span className="setting-label">
                          {descriptor.label}
                          <small>{descriptor.hint}</small>
                        </span>
                        <input
                          className="pixel-input"
                          value={String(value)}
                          maxLength={descriptor.maxLength ?? 32}
                          onChange={(event) =>
                            applySetting(descriptor.key, event.target.value)
                          }
                        />
                      </label>
                    );
                  })}
                </div>
                <p className="pixel-hint">设置保存在本机 Tauri WebView 数据目录中，重启后仍生效。</p>
              </PixelPanel>
            ) : null}
          </section>
        </div>
      </div>
      </PixelScrollArea>
    </main>
  );
}
