import type { AreaEffectView } from '../../shared/area-effect.ts';
import type { FogView } from '../../shared/fog.ts';
import type { MapView } from '../../shared/map.ts';
import type { DerivedSheet, GameState, Position } from '../../shared/state.ts';
import type { Selection } from '../state/useBattleSession.ts';
import { unitKnowledge } from '../fog/view.ts';
import { TilePanel } from './TilePanel.tsx';
import { UnitPanel } from './UnitPanel.tsx';

interface Props {
  snapshot: GameState;
  map: MapView | null;
  sheets: DerivedSheet[];
  selection: Selection;
  onSelectUnit: (unitId: string) => void;
  fog?: FogView | null;
  fullVision?: boolean;
  areaEffectViews?: AreaEffectView[];
}

/** 右侧“选中对象”槽位：unit / tile 检查器；按迷雾知识遮蔽隐藏信息。 */
export function SelectedPanel({
  snapshot,
  map,
  sheets,
  selection,
  onSelectUnit,
  fog = null,
  fullVision = true,
  areaEffectViews = [],
}: Props) {
  if (selection?.kind === 'tile') {
    const position: Position = { x: selection.x, y: selection.y, z: selection.z };
    return (
      <TilePanel
        position={position}
        snapshot={snapshot}
        map={map}
        onSelectUnit={onSelectUnit}
        fog={fog}
        fullVision={fullVision}
        areaEffectViews={areaEffectViews}
      />
    );
  }
  if (selection?.kind === 'unit') {
    const unit = snapshot.units.find((entry) => entry.id === selection.unitId);
    if (!unit) {
      return null;
    }
    const knowledge = unitKnowledge(unit, fog, fullVision);
    if (knowledge === 'enemy-hidden') {
      return (
        <div className="inspector-empty">
          <p className="pixel-muted">该单位当前不在视野内。</p>
        </div>
      );
    }
    const fogEntry = fog?.units.find((entry) => entry.unitId === unit.id) ?? null;
    const sheet = sheets.find((entry) => entry.unitId === unit.id) ?? null;
    return (
      <UnitPanel
        unit={unit}
        sheet={sheet}
        knowledge={knowledge}
        fogProfile={fogEntry?.profile ?? null}
      />
    );
  }
  return (
    <div className="inspector-empty">
      <p className="pixel-muted">点击地图上的单位或地块查看属性。</p>
      <p className="pixel-hint">M 移动 · A 攻击 · C 施法 · E 结束回合 · Esc 取消</p>
    </div>
  );
}
