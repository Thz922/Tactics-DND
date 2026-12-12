import { useRef } from 'react';

import { ActionBar } from './panels/ActionBar.tsx';
import { InitiativePanel } from './panels/InitiativePanel.tsx';
import { LogPanel } from './panels/LogPanel.tsx';
import { PromptModal } from './panels/PromptModal.tsx';
import { UnitPanel } from './panels/UnitPanel.tsx';
import { useSession } from './state/useSession.ts';

const STATUS_TEXT: Record<string, string> = {
  connecting: '连接中',
  ready: '已就绪',
  rejected: '被拒绝',
  closed: '已断开',
};

export default function App() {
  const boardRef = useRef<HTMLDivElement>(null);
  const session = useSession(boardRef);

  const snapshot = session.snapshot;
  const activeId = snapshot ? (snapshot.order[snapshot.activeIndex] ?? null) : null;
  const activeUnit = snapshot?.units.find((unit) => unit.id === activeId) ?? null;
  const inspected =
    snapshot?.units.find((unit) => unit.id === session.selectedUnitId) ?? activeUnit;
  const inspectedSheet =
    inspected === null || inspected === undefined
      ? null
      : (session.sheets.find((sheet) => sheet.unitId === inspected.id) ?? null);

  return (
    <main className="app">
      <section className="board-wrap">
        <div ref={boardRef} className="board" />
        <p className="board-hint">
          点击蓝色格移动；点击红圈敌人攻击。动画期间输入锁定。
        </p>
      </section>

      <aside className="sidebar">
        <header className="brand">
          <div>
            <h1>Tactical 5e</h1>
            <p className="muted small">2024 规则 · 热座演示</p>
          </div>
          <span className={`status status-${session.status}`} data-testid="app-status">
            {STATUS_TEXT[session.status] ?? session.status}
          </span>
        </header>

        {session.status !== 'ready' && session.detail ? (
          <p className="error small">{session.detail}</p>
        ) : null}

        {session.roomCode ? (
          <p className="muted small">
            房间 {session.roomCode} · 座位 {session.seatId}
          </p>
        ) : null}

        {snapshot ? (
          <>
            <InitiativePanel
              snapshot={snapshot}
              sheets={session.sheets}
              activeId={activeId}
              selectedId={session.selectedUnitId}
              onSelect={session.actions.selectUnit}
            />
            <UnitPanel unit={inspected} sheet={inspectedSheet} />
            <ActionBar
              canEndTurn={Boolean(session.legal?.canEndTurn)}
              busy={session.busy}
              onEndTurn={session.actions.endTurn}
              onResync={session.actions.resync}
            />
            <LogPanel entries={session.log} />
          </>
        ) : (
          <section className="block">
            <h2>等待引擎</h2>
            <p className="muted small">
              {session.status === 'connecting'
                ? '正在启动本地引擎并建立连接…'
                : '引擎未连接。检查 Tauri 日志，或在浏览器模式下先启动 npm run dev:engine。'}
            </p>
            <button type="button" className="ghost" onClick={session.actions.reload}>
              重新加载
            </button>
          </section>
        )}

        {session.busy ? <p className="muted small">结算中…</p> : null}
        {session.notice ? (
          <p className="notice" data-testid="notice">
            {session.notice}
          </p>
        ) : null}
      </aside>

      {session.prompt && snapshot ? (
        <PromptModal
          prompt={session.prompt}
          units={snapshot.units}
          busy={session.busy}
          onRespond={session.actions.respond}
        />
      ) : null}
    </main>
  );
}
