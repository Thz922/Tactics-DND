import type { MapView } from '../../shared/map.ts';
import type { GameState, Position } from '../../shared/state.ts';

interface Props {
  position: Position;
  snapshot: GameState;
  map: MapView | null;
  onSelectUnit: (unitId: string) => void;
}

export function TilePanel({ position, snapshot, map, onSelectUnit }: Props) {
  const { x, y } = position;
  const tileIndex =
    map && x >= 0 && y >= 0 && x < map.width && y < map.height
      ? map.layer.ground[y * map.width + x]
      : undefined;
  const tile = map && tileIndex !== undefined ? map.groundTiles[tileIndex] : undefined;
  const object = snapshot.map.objects.find(
    (entry) => entry.x === x && entry.y === y && (entry.edge === null || entry.edge === undefined),
  );
  const unit = snapshot.units.find((entry) => entry.position.x === x && entry.position.y === y);

  return (
    <div className="tile-inspector" data-testid="tile-panel">
      <div className="inspector-heading">
        <div>
          <h3>{tile?.id ?? '未知地形'}</h3>
          <p className="pixel-muted small">地块</p>
        </div>
        <span className="pixel-chip">{tile ? (tile.walkable ? '可通行' : '阻挡') : '未知'}</span>
      </div>

      <dl className="pixel-stats">
        <div>
          <dt>地块坐标</dt>
          <dd>
            ({x}, {y})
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
          <p className="pixel-muted small">此格没有放置物件。</p>
        )}
      </div>

      <div className="inspector-block">
        <h4>占位单位</h4>
        {unit ? (
          <button type="button" className="pixel-link-btn" onClick={() => onSelectUnit(unit.id)}>
            {unit.name}（{unit.id}）
          </button>
        ) : (
          <p className="pixel-muted small">此格没有单位。</p>
        )}
      </div>

      <div className="inspector-block inspector-reserved">
        <h4>层 / 高程（预留）</h4>
        <p className="pixel-muted small">
          当前层 z={snapshot.map.layerZ}；多层切换与高程字段已为后续地图格式预留。
        </p>
      </div>
    </div>
  );
}
