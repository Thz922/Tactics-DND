import { useEffect, useRef, useState } from 'react';

import { playerTag } from '../app/players.ts';
import { OperationHelpContent } from '../components/OperationHelpContent.tsx';
import { PixelButton, PixelModal, PixelPanel } from '../components/Pixel.tsx';
import { PixelScrollArea } from '../components/PixelScrollArea.tsx';
import { TopbarActions, type TopbarAction } from '../components/TopbarActions.tsx';
import { LayerSelector } from '../components/LayerSelector.tsx';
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
import { actorVisibleUnderFog } from '../fog/view.ts';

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
  const { session, sessionActions, connection, settings, fogRules } = flow;
  const [logOpen, setLogOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [focusLayerZ, setFocusLayerZ] = useState<number | null>(null);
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
  const selectedAttackAim =
    selectedAttackOption && session.attackTarget
      ? (selectedAttackOption.aims.find(
          (aim) =>
            aim.requested.x === session.attackTarget!.x &&
            aim.requested.y === session.attackTarget!.y &&
            (aim.requested.z ?? 1) === (session.attackTarget!.z ?? 1),
        ) ?? null)
      : null;
  const locked = Boolean(session.prompt);
  const fullVision = fogRules.fullVision;
  const showAllInitiative = fogRules.showAllInitiative;
  const actorAvailable = actorVisibleUnderFog(legal?.actorId ?? null, session.fog, fullVision);
  const battleCampaign =
    session.campaign ??
    flow.catalog?.campaigns.find((entry) => entry.id === connection?.campaignId) ??
    null;
  const multiplayer = connection?.mode === 'host' || connection?.mode === 'join';
  const roomCode = session.roomCode || connection?.roomCode || '—';

  const boardControllerRef = useBattleBoard(boardRef, {
    snapshot,
    map,
    legal,
    sheets: session.sheets,
    animations: session.animations,
    conditionViews: session.conditionViews,
    areaEffectViews: session.areaEffectViews,
    prompt: session.prompt,
    selected: session.selected,
    interactionMode: session.interactionMode,
    movePreview: session.movePreview,
    attackOptionId: session.attackOptionId,
    attackTarget: session.attackTarget,
    spellOptionIndex: session.spellOptionIndex,
    spellAims: session.spellAims,
    spellAreaOrigin: session.spellAreaOrigin,
    spellAreaAxisDeg: session.spellAreaAxisDeg,
    preview: hoverPreview,
    layerFocusZ: focusLayerZ,
    enabled:
      session.status === 'ready' &&
      !session.busy &&
      !session.prompt &&
      !helpOpen &&
      !awaitingChoice,
    actions: sessionActions,
    settings,
    fog: session.fog,
    fullVision,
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

  // 选中其它内容/切换交互时取消楼层聚焦（楼层条自身操作不改变这些状态）。
  useEffect(() => {
    setFocusLayerZ(null);
  }, [
    session.selected,
    session.interactionMode,
    session.attackOptionId,
    session.attackTarget,
    session.spellOptionIndex,
    session.spellAims,
    session.spellAreaOrigin,
  ]);

  useEffect(() => {
    if (
      focusLayerZ !== null &&
      map &&
      !map.layers.some((layer) => layer.z === focusLayerZ)
    ) {
      setFocusLayerZ(null);
    }
  }, [focusLayerZ, map]);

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
      if (!actorAvailable) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === 'm') {
        sessionActions.confirmMove();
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
    actorAvailable,
  ]);

  const spellOptions = legal?.spellOptions ?? [];
  const selectedUnitId =
    session.selected?.kind === 'unit' ? session.selected.unitId : null;
  const selectedUnitZ =
    snapshot && selectedUnitId
      ? (snapshot.units.find((unit) => unit.id === selectedUnitId)?.position.z ?? 1)
      : null;
  const mapLayers = map?.layers ?? [];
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
    (selectedSpellOption?.area?.shape === 'cone' || selectedSpellOption?.area?.shape === 'line') &&
    selectedSpellOption.area.axisMode === 'aimed' &&
    session.status === 'ready' &&
    !session.busy &&
    !locked &&
    !helpOpen;
  const canMove = Boolean(actorAvailable && legal?.actorId && legal.moveCells.length > 0);
  const movePending = Boolean(
    session.interactionMode === 'inspect' && session.movePreview !== null,
  );
  const canAttack = Boolean(
    actorAvailable &&
      legal?.actorId &&
      legal.attackOptions.some((option) => option.available && option.aims.length > 0),
  );
  const canCast = actorAvailable && spellOptions.some((option) => option.available);
  const canEndTurn = Boolean(actorAvailable && legal?.canEndTurn);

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
    if (!actorAvailable) {
      return '当前行动者不在视野内：请在主菜单“规则”开启“显示全图视野”后操作';
    }
    if (session.interactionMode === 'inspect' && session.movePreview) {
      const target = session.movePreview;
      const point = `(${target.x}, ${target.y}, ${target.z ?? 1})`;
      return `移动预览：目标 ${point} · 点击其他蓝色格更换，按“移动”或 M 确认（Esc 取消）`;
    }
    if (session.interactionMode === 'attack') {
      if (weaponChoosing) {
        return '攻击模式：在右侧“选择武器”中选择武器（Esc 取消）';
      }
      const name = selectedAttackOption?.name ?? '武器';
      return `攻击模式：${name} · 点击淡黄范围内任意格点作为请求落点（被阻挡会自动修正；Esc 取消）`;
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
      return `施法模式：${name} · 点击范围内请求目标点/落点并在右侧确认${
        aimedConeActive ? ` · 滚轮以 ${SPELL_AXIS_STEP_DEG}° 调整锥形/直线朝向` : ''
      }（Esc 取消）`;
    }
    return '点击蓝色格预览移动，再按“移动”或 M 确认；点击单位或地块查看属性。';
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
        <div className="battle-left-shell">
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
                fog={session.fog}
                showAllInitiative={showAllInitiative}
              />
            ) : (
              <PixelPanel title="先攻进度">
                <p className="pixel-muted">等待先攻快照…</p>
              </PixelPanel>
            )}
          </PixelScrollArea>
        </div>

        <section className="battle-center">
          <div
            className="board-shell"
            onWheel={(event) => {
              if (event.deltaY === 0) {
                return;
              }
              // 锥形法术瞄准时滚轮优先调整朝向，不缩放地图。
              if (aimedConeActive) {
                const delta =
                  event.deltaY > 0 ? SPELL_AXIS_STEP_DEG : -SPELL_AXIS_STEP_DEG;
                sessionActions.setSpellAreaAxisDeg((session.spellAreaAxisDeg ?? 0) + delta);
                return;
              }
              if (session.status !== 'ready' || !map) {
                return;
              }
              const rect = boardRef.current?.getBoundingClientRect();
              if (!rect) {
                return;
              }
              const x = event.clientX - rect.left;
              const y = event.clientY - rect.top;
              if (x < 0 || y < 0 || x > rect.width || y > rect.height) {
                return;
              }
              boardControllerRef.current?.zoomAt(x, y, event.deltaY);
            }}
          >
            <div ref={boardRef} className="pixel-board" />
            <LayerSelector
              layers={mapLayers}
              selectedUnitZ={selectedUnitZ}
              focusLayerZ={focusLayerZ}
              onSetFocus={setFocusLayerZ}
            />
            <p className="board-hint" data-testid="mode-hint">
              {modeHint}
              {settings.showHints
                ? ' · 快捷键 M 移动 / A 攻击 / C 施法 / E 结束回合 · 长按拖动地图 / 滚轮缩放'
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
                fog={session.fog}
                fullVision={fullVision}
                areaEffectViews={session.areaEffectViews}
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
                  movePending={movePending}
                  canAttack={canAttack}
                  canCast={canCast}
                  canEndTurn={canEndTurn}
                  busy={session.busy}
                  locked={locked}
                  showHints={settings.showHints}
                  onMove={sessionActions.confirmMove}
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
                    aim={selectedAttackAim}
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
                    aims={session.spellAims}
                    areaOrigin={session.spellAreaOrigin}
                    axisDeg={session.spellAreaAxisDeg}
                    units={snapshot.units}
                    busy={session.busy}
                    onSelectSlot={sessionActions.selectSpellSlotOption}
                    onAxisChange={sessionActions.setSpellAreaAxisDeg}
                    onToggleAim={sessionActions.toggleSpellAim}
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
