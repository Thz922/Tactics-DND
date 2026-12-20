import { useEffect, useMemo, useState } from 'react';

import type { ReplayFile } from '../../shared/replay.ts';
import { saveReplayFile } from '../app/tauriBridge.ts';
import type { AppFlow } from '../app/useAppFlow.ts';
import { PixelButton, PixelCrest, PixelPanel } from '../components/Pixel.tsx';
import { PixelScrollArea } from '../components/PixelScrollArea.tsx';

function outcomeTitle(outcome: string | null | undefined): string {
  if (outcome === 'victory') {
    return '胜利';
  }
  if (outcome === 'defeat') {
    return '失败';
  }
  if (outcome === 'retreat') {
    return '撤退';
  }
  return '战斗结束';
}

function outcomeClass(outcome: string | null | undefined): string {
  return outcome === 'victory' ? 'result-victory' : 'result-defeat';
}

export function ResultScreen({ flow }: { flow: AppFlow }) {
  const { session, connection } = flow;
  const snapshot = session.snapshot;
  const [replay, setReplay] = useState<ReplayFile | null>(null);
  const [replayError, setReplayError] = useState('');
  const [exporting, setExporting] = useState(false);
  const [exportPath, setExportPath] = useState('');
  const [exportError, setExportError] = useState('');

  useEffect(() => {
    let cancelled = false;
    if (!connection) {
      return;
    }
    void flow.sessionActions
      .fetchReplay()
      .then((result) => {
        if (!cancelled) {
          setReplay(result);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setReplayError(error instanceof Error ? error.message : String(error));
        }
      });
    return () => {
      cancelled = true;
    };
    // 仅在进入结算时拉取一次回放；sessionActions 被引用以保持稳定调用。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connection]);

  const stats = useMemo(() => {
    const events = replay?.events ?? [];
    let damage = 0;
    let healing = 0;
    let spells = 0;
    let deaths = 0;
    let turns = 0;
    for (const event of events) {
      if (event.kind === 'DamageDealt') {
        damage += event.amount;
      } else if (event.kind === 'HealingDone') {
        healing += event.amount;
      } else if (event.kind === 'SpellCast') {
        spells += 1;
      } else if (event.kind === 'UnitDied') {
        deaths += 1;
      } else if (event.kind === 'TurnStarted') {
        turns += 1;
      }
    }
    return { damage, healing, spells, deaths, turns };
  }, [replay]);

  const survivors = snapshot
    ? snapshot.units.filter((unit) => unit.status === 'active')
    : [];
  const outcome = snapshot?.outcome ?? null;

  const exportReplay = async (): Promise<void> => {
    setExporting(true);
    setExportError('');
    try {
      const data = replay ?? (await flow.sessionActions.fetchReplay());
      if (!replay) {
        setReplay(data);
      }
      const room = (connection?.roomCode || data.meta.roomCode || 'room').replace(/[^A-Za-z0-9_-]/g, '');
      const seed = connection?.seed ?? data.meta.seed;
      const fileName = `tactical5e-${room}-seed${seed}.json`;
      const path = await saveReplayFile(fileName, JSON.stringify(data, null, 2));
      setExportPath(path);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : String(error));
    } finally {
      setExporting(false);
    }
  };

  return (
    <main
      className={`result-screen ${outcomeClass(outcome)}${
        flow.resultTransition ? ' is-transitioning' : ''
      }${flow.settings.reducedMotion ? ' is-reduced-motion' : ''}`}
    >
      <div className="result-backdrop" aria-hidden="true" />
      <PixelScrollArea
        className="result-scroll-area"
        contentClassName="result-scroll-content"
        axis="vertical"
      >
      <div className={`result-content${flow.resultContentVisible ? ' is-visible' : ''}`}>
        <header className="result-hero">
        <PixelCrest size={84} />
        <div>
          <p className="menu-kicker">BATTLE CHRONICLE COMPLETE</p>
          <h1 className="result-title">{outcomeTitle(outcome)}</h1>
          <p className="result-subtitle">
            {connection ? flow.campaignName(connection.campaignId) : '战役'}
          </p>
        </div>
      </header>

      {snapshot ? (
        <div className="result-layout">
          <div className="result-column">
            <PixelPanel title="战斗统计">
              <div className="result-stats">
                <div className="result-stat">
                  <span className="result-stat-label">总伤害</span>
                  <strong>{stats.damage}</strong>
                </div>
                <div className="result-stat">
                  <span className="result-stat-label">总治疗</span>
                  <strong>{stats.healing}</strong>
                </div>
                <div className="result-stat">
                  <span className="result-stat-label">施法次数</span>
                  <strong>{stats.spells}</strong>
                </div>
                <div className="result-stat">
                  <span className="result-stat-label">倒下单位</span>
                  <strong>{stats.deaths}</strong>
                </div>
                <div className="result-stat">
                  <span className="result-stat-label">回合数</span>
                  <strong>{stats.turns}</strong>
                </div>
                <div className="result-stat">
                  <span className="result-stat-label">事件总数</span>
                  <strong>{replay?.events.length ?? '…'}</strong>
                </div>
              </div>
              {replayError ? <p className="pixel-error">{replayError}</p> : null}
            </PixelPanel>

            <PixelPanel title="幸存者">
              {survivors.length > 0 ? (
                <ul className="pixel-list">
                  {survivors.map((unit) => (
                    <li key={unit.id}>
                      <span>{unit.name}</span>
                      <small>
                        {unit.faction === 'party' ? '队伍' : '敌方'} · HP {unit.hp}/{unit.baseMaxHp}
                      </small>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="pixel-muted">无单位存活。</p>
              )}
            </PixelPanel>
          </div>

          <div className="result-column">
            <PixelPanel title="导出回放">
              <p className="pixel-muted small">
                引擎记录了自遭遇开始以来的全部事件与命令步骤；导出为 JSON 文件后可留档或用于后续回放分析。
              </p>
              <div className="pixel-button-row">
                <PixelButton
                  variant="primary"
                  disabled={exporting || !connection}
                  data-testid="export-replay"
                  onClick={() => void exportReplay()}
                >
                  {exporting ? '正在导出…' : '导出回放 JSON'}
                </PixelButton>
                <PixelButton variant="ghost" onClick={() => void flow.actions.backToMenu()}>
                  返回主菜单
                </PixelButton>
                {connection && connection.mode !== 'join' ? (
                  <PixelButton
                    variant="ghost"
                    disabled={flow.menuBusy}
                    onClick={() => void flow.actions.rematch()}
                  >
                    再战一局
                  </PixelButton>
                ) : null}
              </div>
              {exportPath ? (
                <p className="pixel-notice" data-testid="export-path">
                  已保存：{exportPath}
                </p>
              ) : null}
              {exportError ? <p className="pixel-error">{exportError}</p> : null}
              {!replay && !replayError ? (
                <p className="pixel-hint">正在从引擎读取回放数据…</p>
              ) : null}
            </PixelPanel>

            <PixelPanel title="最终日志摘要">
              <ol className="pixel-log result-log">
                {session.log.slice(-12).map((entry) => (
                  <li key={entry.id} data-kind={entry.kind}>
                    <span className="log-mark">›</span>
                    {entry.text}
                  </li>
                ))}
              </ol>
            </PixelPanel>
          </div>
        </div>
      ) : (
        <PixelPanel title="缺少快照">
          <p className="pixel-muted">没有可结算的战斗快照。</p>
          <PixelButton onClick={() => void flow.actions.backToMenu()}>返回主菜单</PixelButton>
        </PixelPanel>
      )}
      </div>
      </PixelScrollArea>
    </main>
  );
}
