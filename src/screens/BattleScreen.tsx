import { useEffect, useRef, useState } from 'react';

import { playerTag } from '../app/players.ts';
import { OperationHelpContent } from '../components/OperationHelpContent.tsx';
import { PixelButton, PixelModal, PixelPanel } from '../components/Pixel.tsx';
import { PixelScrollArea } from '../components/PixelScrollArea.tsx';
import { TopbarActions, type TopbarAction } from '../components/TopbarActions.tsx';
import { ActionBar } from '../panels/ActionBar.tsx';
import { AttackPanel } from '../panels/AttackPanel.tsx';
import { InitiativePanel } from '../panels/InitiativePanel.tsx';
import { LogDrawer } from '../panels/LogDrawer.tsx';
import { PromptModal } from '../panels/PromptModal.tsx';
import { SelectedPanel } from '../panels/SelectedPanel.tsx';
import { SPELL_AXIS_STEP_DEG, SpellPanel } from '../panels/SpellPanel.tsx';
import { SpellSelectPanel } from '../panels/SpellSelectPanel.tsx';
import { VictoryObjectiveCard } from '../panels/VictoryObjectiveCard.tsx';
import { WeaponSelectPanel } from '../panels/WeaponSelectPanel.tsx';
import { useBattleBoard } from '../render/useBoard.ts';
import type { AppFlow } from '../app/useAppFlow.ts';
import type { ChoicePreview } from '../state/useBattleSession.ts';

const STATUS_TEXT: Record<string, string> = {
  idle: '未连接',
  connecting: '连接中',
  ready: '已就绪',
  rejected: '被拒绝',
  closed: '已断开',
};

function RoundBadge({ round }: { round: number }) {
  return (
    <span className="round-badge" data-testid="round-badge" title={`当前第 ${round} 轮`}>
      <span className="round-affix">第</span>
      <strong className="round-number">{round}</strong>
      <span className="round-affix">轮</span>
    </span>
  );
}

export function BattleScreen({ flow }: { flow: AppFlow }) {
  const boardRef = useRef<HTMLDivElement>(null);
  const { session, sessionActions, connection, settings } = flow;
  const [logOpen, setLogOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [hoverPreview, setHoverPreview] = useState<ChoicePreview | null>(null);
  const snapshot = session.snapshot;
  const legal = session.legal;
  const map = session.map;
  const activeId = snapshot ? (snapshot.order[snapshot.activeIndex] ?? null) : null;
  const weaponChoosing =
    session.interactionMode === 'attack' && session.attackOptionId === null;
  const spellChoosing =
    session.interactionMode === 'spell' && session.spellOptionIndex === null;
  const attackTargeting =
    session.interactionMode === 'attack' && session.attackOptionId !== null;
  const awaitingChoice = weaponChoosing || spellChoosing;
  const selectedAttackOption =
    session.attackOptionId !== null
      ? (legal?.attackOptions.find((option) => option.actionId === session.attackOptionId) ??
        null)
      : null;
  const locked = Boolean(session.prompt);
  const battleCampaign =
    session.campaign ??
    flow.catalog?.campaigns.find((entry) => entry.id === connection?.campaignId) ??
    null;
  const multiplayer = connection?.mode === 'host' || connection?.mode === 'join';
  const roomCode = session.roomCode || connection?.roomCode || '—';

  useBattleBoard(boardRef, {
    snapshot,
    map,
    legal,
    sheets: session.sheets,
    animations: session.animations,
    prompt: session.prompt,
    selected: session.selected,
    interactionMode: session.interactionMode,
    attackOptionId: session.attackOptionId,
    attackTargetId: session.attackTargetId,
    spellOptionIndex: session.spellOptionIndex,
    spellTargets: session.spellTargets,
    spellAreaOrigin: session.spellAreaOrigin,
    spellAreaAxisDeg: session.spellAreaAxisDeg,
    preview: hoverPreview,
    enabled:
      session.status === 'ready' &&
      !session.busy &&
      !session.prompt &&
      !helpOpen &&
      !awaitingChoice,
    actions: sessionActions,
    settings,
  }, {
    onBoardReady: flow.actions.markBoardReady,
  });

  useEffect(() => {
    setHoverPreview(null);
  }, [
    session.interactionMode,
    session.attackOptionId,
    session.spellOptionIndex,
    session.spellAreaAxisDeg,
  ]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.key === 'Escape') {
        if (helpOpen) {
          setHelpOpen(false);
        } else if (logOpen) {
          setLogOpen(false);
        } else {
          sessionActions.cancelMode();
        }
        return;
      }
      if (helpOpen) {
        return;
      }
      if (session.status !== 'ready' || session.busy || session.prompt || !legal) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === 'm') {
        sessionActions.enterMode('move');
      } else if (key === 'a') {
        sessionActions.enterMode('attack');
      } else if (key === 'c') {
        sessionActions.enterMode('spell');
      } else if (key === 'e') {
        sessionActions.endTurn();
      } else if (event.key === 'Enter' && session.interactionMode === 'spell') {
        sessionActions.confirmSpell();
      } else if (
        event.key === 'Enter' &&
        session.interactionMode === 'attack' &&
        session.attackOptionId !== null
      ) {
        sessionActions.confirmAttack();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    helpOpen,
    legal,
    logOpen,
    session.attackOptionId,
    session.busy,
    session.interactionMode,
    session.prompt,
    session.status,
    sessionActions,
    session.spellOptionIndex,
  ]);

  const spellOptions = legal?.spellOptions ?? [];
  const selectedSpellOption =
    session.spellOptionIndex !== null ? (spellOptions[session.spellOptionIndex] ?? null) : null;
  const selectedSpellSlot =
    selectedSpellOption && session.spellSlotIndex !== null
      ? (selectedSpellOption.slotOptions[session.spellSlotIndex] ?? null)
      : null;
  const spellTargeting =
    session.interactionMode === 'spell' && session.spellOptionIndex !== null;
  const aimedConeActive =
    spellTargeting &&
    selectedSpellOption?.area?.shape === 'cone' &&
    selectedSpellOption.area.axisMode === 'aimed' &&
    session.status === 'ready' &&
    !session.busy &&
    !locked &&
    !helpOpen;
  const canMove = Boolean(legal?.actorId && legal.moveCells.length > 0);
  const canAttack = Boolean(
    legal?.actorId &&
      legal.attackOptions.some((option) => option.available && option.targets.length > 0),
  );
  const canCast = spellOptions.some((option) => option.available);
  const canEndTurn = Boolean(legal?.canEndTurn);

  const topbarActions: TopbarAction[] = [
    {
      id: 'log',
      label: '>_',
      title: logOpen ? '收回事件编年史' : '拉出事件编年史',
      active: logOpen,
      testId: 'log-toggle',
      onClick: () => setLogOpen((value) => !value),
    },
    {
      id: 'help',
      label: '?',
      title: '操作帮助',
      active: helpOpen,
      testId: 'help-toggle',
      onClick: () => setHelpOpen(true),
    },
  ];

  const modeHint = (() => {
    if (session.prompt) {
      return '等待响应：借机攻击';
    }
    if (session.status !== 'ready') {
      return '正在连接引擎…';
    }
    if (session.busy) {
      return '结算中…';
    }
    if (session.interactionMode === 'move') {
      return '移动模式：点击高亮可达格（Esc 取消）';
    }
    if (session.interactionMode === 'attack') {
      if (weaponChoosing) {
        return '攻击模式：在右侧“选择武器”中选择武器（Esc 取消）';
      }
      const name = selectedAttackOption?.name ?? '武器';
      return `攻击模式：${name} · 点击淡红目标后确认（Esc 取消）`;
    }
    if (session.interactionMode === 'spell') {
      if (spellChoosing) {
        return '施法模式：在右侧“选择法术”中选择法术（Esc 取消）';
      }
      const levelLabel = selectedSpellSlot
        ? selectedSpellSlot.slotLevel === 0
          ? '戏法'
          : `${selectedSpellSlot.slotLevel} 环${
              selectedSpellSlot.upcast > 0 ? ` · 升环 +${selectedSpellSlot.upcast}` : ''
            }`
        : '';
      const name = selectedSpellOption
        ? `${selectedSpellOption.name}${levelLabel ? `（${levelLabel}）` : ''}`
        : '选择法术';
      return `施法模式：${name} · 在右侧确认目标/落点${
        aimedConeActive ? ` · 滚轮以 ${SPELL_AXIS_STEP_DEG}° 调整锥形朝向` : ''
      }（Esc 取消）`;
    }
    return '点击单位或地块查看属性；点击蓝色格移动，或使用右侧动作按钮。';
  })();

  return (
    <main className="battle-screen">
      <header className="battle-topbar">
        <div className="topbar-left">
          <PixelButton variant="nav" onClick={() => void flow.actions.backToMenu()}>
            ← 主菜单
          </PixelButton>
          <div className="topbar-title">
            <strong>
              {connection ? flow.campaignName(connection.campaignId) : '战斗'}
            </strong>
            <span className="topbar-meta">
              {multiplayer ? (
                <>
                  多人模式
                  <span className="topbar-meta-sep">·</span>
                  <span
                    title={connection?.lanUrl ? `局域网地址 ${connection.lanUrl}` : undefined}
                  >
                    Room ID {roomCode}
                  </span>
                  <span className="topbar-meta-sep">·</span>
                  {playerTag(session.seatId)}
                </>
              ) : (
                '单人模式'
              )}
            </span>
          </div>
        </div>
        <div className="topbar-center">
          {snapshot ? (
            <>
              <RoundBadge round={snapshot.round} />
              <span className="pixel-chip">{snapshot.phase}</span>
              <span className="pixel-chip" title="地图层（多层切换预留）">
                层 z={snapshot.map.layerZ}
              </span>
            </>
          ) : null}
          <span className={`pixel-chip status-${session.status}`} data-testid="app-status">
            {STATUS_TEXT[session.status] ?? session.status}
          </span>
          {session.snapshotHash ? (
            <span className="pixel-chip pixel-muted">hash {session.snapshotHash.slice(0, 8)}</span>
          ) : null}
        </div>
        <div className="topbar-right">
          {session.busy ? <span className="pixel-busy">⏳ 结算中</span> : null}
          <TopbarActions actions={topbarActions} />
        </div>
      </header>

      <div className="battle-layout">
        <PixelScrollArea
          as="aside"
          className="battle-left"
          axis="vertical"
          contentClassName="battle-column-content"
        >
          <VictoryObjectiveCard objective={battleCampaign?.victoryObjective ?? null} />
          {snapshot ? (
            <InitiativePanel
              snapshot={snapshot}
              sheets={session.sheets}
              activeId={activeId}
              selectedId={session.selected?.kind === 'unit' ? session.selected.unitId : null}
              onSelect={sessionActions.selectUnit}
            />
          ) : (
            <PixelPanel title="先攻进度">
              <p className="pixel-muted">等待先攻快照…</p>
            </PixelPanel>
          )}
        </PixelScrollArea>

        <section className="battle-center">
          <div
            className="board-shell"
            onWheel={(event) => {
              if (!aimedConeActive || event.deltaY === 0) {
                return;
              }
              const delta =
                event.deltaY > 0 ? SPELL_AXIS_STEP_DEG : -SPELL_AXIS_STEP_DEG;
              sessionActions.setSpellAreaAxisDeg((session.spellAreaAxisDeg ?? 0) + delta);
            }}
          >
            <div ref={boardRef} className="pixel-board" />
            <p className="board-hint" data-testid="mode-hint">
              {modeHint}
              {settings.showHints
                ? ' · 快捷键 M 移动 / A 攻击 / C 施法 / E 结束回合 · 长按拖动地图'
                : ''}
            </p>
            {session.status !== 'ready' || !snapshot || !map ? (
              <div className="battle-overlay" data-testid="connection-overlay">
                <div className="battle-overlay-card">
                  <h2>
                    {session.status === 'connecting' ? '正在连接引擎…' : '连接状态'}
                  </h2>
                  <p>{session.detail || session.notice || STATUS_TEXT[session.status]}</p>
                  {session.notice ? <p className="pixel-error">{session.notice}</p> : null}
                  <div className="pixel-button-row">
                    <PixelButton onClick={() => void flow.actions.backToMenu()}>
                      返回主菜单
                    </PixelButton>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        </section>

        <aside className="battle-right">
          <PixelPanel
            title={weaponChoosing ? '选择武器' : spellChoosing ? '选择法术' : '选中对象'}
            className="inspector-panel"
          >
            {weaponChoosing ? (
              <WeaponSelectPanel
                options={legal?.attackOptions ?? []}
                onSelect={sessionActions.selectAttackOption}
                onHover={setHoverPreview}
              />
            ) : spellChoosing ? (
              <SpellSelectPanel
                options={spellOptions}
                onSelect={sessionActions.selectSpellOption}
                onHover={setHoverPreview}
              />
            ) : snapshot ? (
              <SelectedPanel
                snapshot={snapshot}
                map={map}
                sheets={session.sheets}
                selection={session.selected}
                onSelectUnit={sessionActions.selectUnit}
              />
            ) : (
              <p className="pixel-muted">等待快照…</p>
            )}
          </PixelPanel>

          <div className="action-card-slot">
            <div
              className="action-card-base"
              inert={attackTargeting || spellTargeting || undefined}
              aria-hidden={attackTargeting || spellTargeting || undefined}
            >
              <PixelPanel title="行动" className="action-panel" scrollable={false}>
                <ActionBar
                  mode={session.interactionMode}
                  canMove={canMove}
                  canAttack={canAttack}
                  canCast={canCast}
                  canEndTurn={canEndTurn}
                  busy={session.busy}
                  locked={locked}
                  showHints={settings.showHints}
                  onMove={() => sessionActions.enterMode('move')}
                  onAttack={() => sessionActions.enterMode('attack')}
                  onCast={() => sessionActions.enterMode('spell')}
                  onEndTurn={sessionActions.endTurn}
                  onResync={sessionActions.resync}
                  onCancel={sessionActions.cancelMode}
                />
                {!attackTargeting && !spellTargeting && session.notice ? (
                  <p className="pixel-error" data-testid="notice">
                    {session.notice}
                  </p>
                ) : null}
              </PixelPanel>
            </div>

            {attackTargeting && snapshot ? (
              <div className="attack-panel-overlay" data-testid="attack-panel-overlay">
                <PixelPanel title="武器攻击" className="attack-panel-wrap" scrollable={false}>
                  <AttackPanel
                    option={selectedAttackOption}
                    targetId={session.attackTargetId}
                    units={snapshot.units}
                    busy={session.busy}
                    onConfirm={sessionActions.confirmAttack}
                    onCancel={sessionActions.cancelMode}
                  />
                </PixelPanel>
                {session.notice ? <p className="pixel-error">{session.notice}</p> : null}
              </div>
            ) : null}

            {spellTargeting && legal && snapshot ? (
              <div className="spell-panel-overlay" data-testid="spell-panel-overlay">
                <PixelPanel title="施法" className="spell-panel-wrap" scrollable={false}>
                  <SpellPanel
                    options={spellOptions}
                    selectedIndex={session.spellOptionIndex}
                    selectedSlotIndex={session.spellSlotIndex}
                    targets={session.spellTargets}
                    areaOrigin={session.spellAreaOrigin}
                    axisDeg={session.spellAreaAxisDeg}
                    units={snapshot.units}
                    busy={session.busy}
                    onSelectSlot={sessionActions.selectSpellSlotOption}
                    onAxisChange={sessionActions.setSpellAreaAxisDeg}
                    onToggleTarget={sessionActions.toggleSpellTarget}
                    onConfirm={sessionActions.confirmSpell}
                    onCancel={sessionActions.cancelMode}
                  />
                </PixelPanel>
                {session.notice ? <p className="pixel-error">{session.notice}</p> : null}
              </div>
            ) : null}
          </div>
        </aside>
      </div>

      <LogDrawer open={logOpen} entries={session.log} />

      {helpOpen ? (
        <PixelModal
          title="操作帮助"
          testId="help-modal"
          onBackdropClick={() => setHelpOpen(false)}
          footer={
            <div className="pixel-button-row">
              <PixelButton variant="primary" onClick={() => setHelpOpen(false)}>
                关闭
              </PixelButton>
            </div>
          }
        >
          <OperationHelpContent />
        </PixelModal>
      ) : null}

      {session.prompt && snapshot ? (
        <PromptModal
          prompt={session.prompt}
          units={snapshot.units}
          busy={session.busy}
          onRespond={sessionActions.respond}
        />
      ) : null}
    </main>
  );
}
