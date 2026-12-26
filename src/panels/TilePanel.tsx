import type { AreaEffectView } from '../../shared/area-effect.ts';
import { formatRuntimeDuration } from '../../shared/duration.ts';
import type { FogView } from '../../shared/fog.ts';
import type { MapView } from '../../shared/map.ts';
import type { GameState, Position } from '../../shared/state.ts';
import { fogCellAt } from '../fog/view.ts';

interface Props {
  position: Position;
  snapshot: GameState;
  map: MapView | null;
  onSelectUnit: (unitId: string) => void;
  fog?: FogView | null;
  fullVision?: boolean;
  areaEffectViews?: AreaEffectView[];
}

export function TilePanel({
  position,
  snapshot,
  map,
  onSelectUnit,
  fog = null,
  fullVision = true,
  areaEffectViews = [],
}: Props) {
  const { x, y, z } = position;
  const fogActive = !fullVision && fog !== null;
  const cell = fogCellAt(fog, position);
  const cellState = fogActive ? (cell?.state ?? 'unseen') : 'visible';

  if (fogActive && cellState === 'unseen') {
    return (
      <div className="tile-inspector" data-testid="tile-panel" data-fog-state="unseen">
        <div className="inspector-heading">
          <div>
            <h3>未探索区域</h3>
            <p className="pixel-muted small">地块</p>
          </div>
          <span className="pixel-chip chip-muted">未知</span>
        </div>
        <p className="pixel-muted small">坐标 ({x}, {y}, {z})。进入视野前无法查看地形、物件或单位。</p>
      </div>
    );
  }

  const layer = map?.layers.find((entry) => entry.z === z);
  const tileIndex =
    map && layer && x >= 0 && y >= 0 && x < map.width && y < map.height
      ? layer.ground[y * map.width + x]
      : undefined;
  const tile = map && tileIndex !== undefined ? map.groundTiles[tileIndex] : undefined;
  const remembered = fogActive && cellState === 'remembered';
  const objectSource = fogActive && fog ? fog.objects : snapshot.map.objects;
  const object = objectSource.find(
    (entry) =>
      entry.x === x &&
      entry.y === y &&
      entry.z === z &&
      (entry.edge === null || entry.edge === undefined),
  );
  const unit = fogActive && fog
    ? fog.units.find(
        (entry) =>
          entry.profile.position.x === x &&
          entry.profile.position.y === y &&
          (entry.profile.position.z ?? 1) === z,
      ) ?? null
    : snapshot.units.find(
        (entry) =>
          entry.position.x === x &&
          entry.position.y === y &&
          (entry.position.z ?? 1) === z,
      ) ?? null;
  const unitId = unit ? ('profile' in unit ? unit.unitId : unit.id) : null;
  const unitName = unit ? ('profile' in unit ? unit.profile.name : unit.name) : null;
  const fogAreas = fog?.areas ?? [];
  const clouds = fogActive
    ? cellState === 'visible'
      ? fogAreas
          .map((entry) => {
            const area = (snapshot.map.areas ?? []).find(
              (candidate) => candidate.id === entry.areaInstanceId,
            );
            return area
              ? {
                  id: area.id,
                  areaId: area.areaId,
                  tags: area.tags,
                  duration: area.duration,
                  covers: entry.cells.some(
                    (cell) => cell.x === x && cell.y === y && (cell.z ?? 1) === z,
                  ),
                }
              : null;
          })
          .filter((entry): entry is NonNullable<typeof entry> => entry !== null && entry.covers)
      : []
    : (snapshot.map.areas ?? [])
        .filter((area) =>
          area.cells.some(
            (cell) => cell.x === x && cell.y === y && (cell.z ?? 1) === z,
          ),
        )
        .map((area) => ({
          id: area.id,
          areaId: area.areaId,
          tags: area.tags,
          duration: area.duration,
          covers: true,
        }));
  const areaView = new Map(areaEffectViews.map((view) => [view.id, view] as const));

  return (
    <div
      className="tile-inspector"
      data-testid="tile-panel"
      data-fog-state={fogActive ? cellState : 'visible'}
    >
      <div className="inspector-heading">
        <div>
          <h3>{tile?.id ?? '未知地形'}</h3>
          <p className="pixel-muted small">地块{remembered ? ' · 最后目击' : ''}</p>
        </div>
        <span className={`pixel-chip${remembered ? ' chip-muted' : ''}`}>
          {remembered ? '记忆' : tile ? (tile.walkable ? '可通行' : '阻挡') : '未知'}
        </span>
      </div>

      <dl className="pixel-stats">
        <div>
          <dt>地块坐标</dt>
          <dd>
            ({x}, {y}, {z})
          </dd>
        </div>
        <div>
          <dt>移动消耗</dt>
          <dd>{tile?.costFt !== undefined ? `${tile.costFt} 尺` : '—'}</dd>
        </div>
        <div>
          <dt>高度</dt>
          <dd>{tile?.heightFt === null || tile?.heightFt === undefined ? '—' : `${tile.heightFt} 尺`}</dd>
        </div>
        <div>
          <dt>视野</dt>
          <dd>{tile ? (tile.blocksSight ? '阻挡视线' : '通透') : '—'}</dd>
        </div>
      </dl>

      {tile?.tags && tile.tags.length > 0 ? (
        <div className="pixel-tags">
          {tile.tags.map((tag) => (
            <span key={tag} className="pixel-tag">
              {tag}
            </span>
          ))}
        </div>
      ) : null}

      <div className="inspector-block">
        <h4>物件</h4>
        {object ? (
          <ul className="pixel-list">
            <li>
              <span>{object.objectId.split('.').at(-1)}</span>
              <small>
                {object.status}
                {object.edge ? ` · 边 ${object.edge}` : ''}
                {object.locked ? ' · 上锁' : ''}
                {object.open ? ' · 已打开' : ''}
              </small>
            </li>
          </ul>
        ) : (
          <p className="pixel-muted small">
            {fogActive ? '没有已知物件。' : '此格没有放置物件。'}
          </p>
        )}
      </div>

      <div className="inspector-block" data-testid="tile-areas">
        <h4>区域效果</h4>
        {clouds.length > 0 ? (
          <ul className="pixel-list">
            {clouds.map((cloud) => {
              const view = areaView.get(cloud.areaId);
              const tags = view?.tags?.length ? view.tags : cloud.tags;
              return (
                <li key={cloud.id}>
                  <span>{view?.name ?? cloud.areaId.split('.').at(-1) ?? cloud.areaId}</span>
                  <small>
                    {tags.length > 0 ? `${tags.join(' / ')} · ` : ''}
                    {formatRuntimeDuration(cloud.duration)}
                  </small>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="pixel-muted small">此格没有区域效果云。</p>
        )}
      </div>

      <div className="inspector-block">
        <h4>占位单位</h4>
        {unitId && unitName ? (
          <button type="button" className="pixel-link-btn" onClick={() => onSelectUnit(unitId)}>
            {unitName}（{unitId}）
          </button>
        ) : (
          <p className="pixel-muted small">
            {fogActive ? '没有已知单位。' : '此格没有单位。'}
          </p>
        )}
      </div>

      <div className="inspector-block inspector-reserved">
        <h4>层 / 高程</h4>
        <p className="pixel-muted small">
          {layer
            ? `层 z=${layer.z}${layer.name ? ` · ${layer.name}` : ''} · 层高 ${layer.heightFt} 尺 · 地面高程 ${layer.elevationFt} 尺`
            : '该层不存在。'}
        </p>
      </div>
    </div>
  );
}
