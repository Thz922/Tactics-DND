import { useEffect, useRef, type RefObject } from 'react';

import type { AnimationDefinition } from '../../shared/animation.ts';
import type { AreaEffectView } from '../../shared/area-effect.ts';
import type { ConditionView } from '../../shared/condition.ts';
import type { FogView } from '../../shared/fog.ts';
import type { MapView } from '../../shared/map.ts';
import type {
  DerivedSheet,
  GameState,
  LegalActions,
  Position,
  Prompt,
} from '../../shared/state.ts';
import type { UiSettings } from '../state/settings.ts';
import type {
  BattleSessionActions,
  ChoicePreview,
  InteractionMode,
  Selection,
} from '../state/useBattleSession.ts';
import { createBoardGame, type BoardController } from './createGame.ts';

export interface BoardView {
  snapshot: GameState | null;
  map: MapView | null;
  legal: LegalActions | null;
  sheets: DerivedSheet[];
  animations: AnimationDefinition[];
  conditionViews: ConditionView[];
  areaEffectViews: AreaEffectView[];
  prompt: Prompt | null;
  selected: Selection;
  interactionMode: InteractionMode;
  movePreview: Position | null;
  attackOptionId: string | null;
  attackTarget: Position | null;
  spellOptionIndex: number | null;
  spellAims: Position[];
  spellAreaOrigin: Position | null;
  spellAreaAxisDeg: number | null;
  preview: ChoicePreview | null;
  layerFocusZ: number | null;
  enabled: boolean;
  actions: BattleSessionActions;
  settings: UiSettings;
  fog: FogView | null;
  fullVision: boolean;
}

/** 绑定 Phaser 棋盘生命周期；事件动画通过 session.setEventHandler 接入。 */
export function useBattleBoard(
  parentRef: RefObject<HTMLDivElement | null>,
  view: BoardView,
  options?: { onBoardReady?: () => void },
): RefObject<BoardController | null> {
  const controllerRef = useRef<BoardController | null>(null);
  const actionsRef = useRef(view.actions);
  const settingsRef = useRef(view.settings);
  const onBoardReadyRef = useRef(options?.onBoardReady);
  const frameRef = useRef(view);
  actionsRef.current = view.actions;
  settingsRef.current = view.settings;
  onBoardReadyRef.current = options?.onBoardReady;
  frameRef.current = view;

  const map = view.map;
  const mapId = map?.id ?? null;
  const mapVersion = map?.version ?? null;
  const mapLayersKey = map?.layers.map((layer) => layer.z).join(',') ?? null;
  const mapWidth = map?.width ?? null;
  const mapHeight = map?.height ?? null;

  useEffect(() => {
    const parent = parentRef.current;
    if (!parent || !map) {
      return;
    }
    const controller = createBoardGame(
      parent,
      map,
      {
        onCellClick: (position) => actionsRef.current.handleCellClick(position),
        onUnitClick: (unitId) => actionsRef.current.handleUnitClick(unitId),
        onBoardReady: () => onBoardReadyRef.current?.(),
      },
      settingsRef.current,
    );
    controllerRef.current = controller;
    controller.setAnimations(frameRef.current.animations);
    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) {
        return;
      }
      const box = entry.contentRect;
      controller.resize(Math.round(box.width), Math.round(box.height));
    });
    resizeObserver.observe(parent);
    actionsRef.current.setEventHandler(async (events) => {
      await controller.playEvents(events);
    });
    const current = frameRef.current;
    if (current.snapshot && current.legal) {
      controller.applyFrame({
        snapshot: current.snapshot,
        legal: current.legal,
        prompt: current.prompt,
        sheets: current.sheets,
        conditionViews: current.conditionViews,
        areaEffectViews: current.areaEffectViews,
        selected: current.selected,
        interactionMode: current.interactionMode,
        movePreview: current.movePreview,
        attackOptionId: current.attackOptionId,
        attackTarget: current.attackTarget,
        spellOptionIndex: current.spellOptionIndex,
        spellAims: current.spellAims,
        spellAreaOrigin: current.spellAreaOrigin,
        spellAreaAxisDeg: current.spellAreaAxisDeg,
        preview: current.preview,
        fog: current.fog,
        fullVision: current.fullVision,
      });
      controller.setEnabled(current.enabled);
      controller.setLayerFocus(current.layerFocusZ);
    }
    return () => {
      resizeObserver.disconnect();
      actionsRef.current.setEventHandler(null);
      controller.destroy();
      controllerRef.current = null;
    };
    // map identity stable per battle session; refs carry latest callbacks/settings.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapId, mapVersion, mapLayersKey, mapWidth, mapHeight]);

  useEffect(() => {
    controllerRef.current?.setSettings(view.settings);
  }, [view.settings]);

  useEffect(() => {
    controllerRef.current?.setAnimations(view.animations);
  }, [view.animations]);

  const snapshot = view.snapshot;
  const legal = view.legal;
  const sheets = view.sheets;
  const conditionViews = view.conditionViews;
  const areaEffectViews = view.areaEffectViews;
  const prompt = view.prompt;
  const selected = view.selected;
  const interactionMode = view.interactionMode;
  const movePreview = view.movePreview;
  const attackOptionId = view.attackOptionId;
  const attackTarget = view.attackTarget;
  const spellOptionIndex = view.spellOptionIndex;
  const spellAims = view.spellAims;
  const spellAreaOrigin = view.spellAreaOrigin;
  const spellAreaAxisDeg = view.spellAreaAxisDeg;
  const preview = view.preview;
  const layerFocusZ = view.layerFocusZ;
  const enabled = view.enabled;
  const fog = view.fog;
  const fullVision = view.fullVision;

  useEffect(() => {
    const controller = controllerRef.current;
    if (!controller || !snapshot || !legal) {
      return;
    }
    controller.applyFrame({
      snapshot,
      legal,
      prompt,
      sheets,
      conditionViews,
      areaEffectViews,
      selected,
      interactionMode,
      movePreview,
      attackOptionId,
      attackTarget,
      spellOptionIndex,
      spellAims,
      spellAreaOrigin,
      spellAreaAxisDeg,
      preview,
      fog,
      fullVision,
    });
    controller.setEnabled(enabled);
  }, [
    snapshot,
    legal,
    prompt,
    sheets,
    conditionViews,
    areaEffectViews,
    selected,
    interactionMode,
    movePreview,
    attackOptionId,
    attackTarget,
    spellOptionIndex,
    spellAims,
    spellAreaOrigin,
    spellAreaAxisDeg,
    preview,
    fog,
    fullVision,
    enabled,
  ]);

  useEffect(() => {
    controllerRef.current?.setLayerFocus(layerFocusZ);
  }, [layerFocusZ]);

  return controllerRef;
}
