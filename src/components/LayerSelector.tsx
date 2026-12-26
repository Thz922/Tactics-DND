import { useRef, type PointerEvent as ReactPointerEvent } from 'react';

export interface LayerSelectorLayer {
  z: number;
  name: string | null;
  heightFt: number;
  elevationFt: number;
}

interface Props {
  layers: LayerSelectorLayer[];
  selectedUnitZ: number | null;
  focusLayerZ: number | null;
  onSetFocus: (z: number | null) => void;
}

/**
 * 战斗左栏悬浮楼层选择条：
 * - 常态叠层时，选中单位所在层显示边框高亮；
 * - 点击/拖动楼层节点聚焦该层（实心填充）；再次点击当前聚焦层取消。
 */
export function LayerSelector({ layers, selectedUnitZ, focusLayerZ, onSetFocus }: Props) {
  const railRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const sorted = [...layers].sort((a, b) => b.z - a.z);
  if (sorted.length <= 1) {
    return null;
  }

  const zAtClientY = (clientY: number): number | null => {
    const rail = railRef.current;
    if (!rail) {
      return null;
    }
    const rect = rail.getBoundingClientRect();
    if (rect.height <= 0 || sorted.length === 0) {
      return null;
    }
    const ratio = Math.min(1, Math.max(0, (clientY - rect.top) / rect.height));
    const index = Math.min(sorted.length - 1, Math.floor(ratio * sorted.length));
    return sorted[index]?.z ?? null;
  };

  const handleRailPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if ((event.target as HTMLElement).closest('.layer-stop')) {
      return;
    }
    draggingRef.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    const z = zAtClientY(event.clientY);
    if (z !== null) {
      onSetFocus(z);
    }
  };

  const handleRailPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!draggingRef.current) {
      return;
    }
    const z = zAtClientY(event.clientY);
    if (z !== null && z !== focusLayerZ) {
      onSetFocus(z);
    }
  };

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (draggingRef.current) {
      draggingRef.current = false;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    }
  };

  return (
    <div className="layer-selector" data-testid="layer-selector" aria-label="地图楼层">
      <span className="layer-selector-title">层</span>
      <div
        ref={railRef}
        className="layer-rail"
        role="slider"
        aria-orientation="vertical"
        aria-label="选择地图楼层"
        aria-valuemin={Math.min(...sorted.map((layer) => layer.z))}
        aria-valuemax={Math.max(...sorted.map((layer) => layer.z))}
        aria-valuenow={focusLayerZ ?? selectedUnitZ ?? sorted[0]?.z ?? 1}
        onPointerDown={handleRailPointerDown}
        onPointerMove={handleRailPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        {sorted.map((layer) => {
          const focused = focusLayerZ === layer.z;
          const unitLayer = selectedUnitZ === layer.z;
          const title = `z=${layer.z}${layer.name ? ` · ${layer.name}` : ''} · 地面高程 ${layer.elevationFt} 尺 · 层高 ${layer.heightFt} 尺`;
          return (
            <button
              key={layer.z}
              type="button"
              className={[
                'layer-stop',
                focused ? 'is-focused' : '',
                unitLayer ? 'is-unit-layer' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              title={title}
              aria-pressed={focused}
              data-testid={`layer-stop-${layer.z}`}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={() => onSetFocus(focused ? null : layer.z)}
            >
              <span className="layer-stop-z">z{layer.z}</span>
              {layer.name ? <span className="layer-stop-name">{layer.name}</span> : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
