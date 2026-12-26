import { useCallback, useEffect, useState } from 'react';

export type AnimationSpeed = 'slow' | 'normal' | 'fast' | 'instant';

export interface UiSettings {
  animationSpeed: AnimationSpeed;
  reducedMotion: boolean;
  showCoordinates: boolean;
  showGridBoundary: boolean;
  showHints: boolean;
  /** 光标停留/选中目标点时显示攻击路径（白线）、实际落点（红点+坐标）及影响范围。 */
  showAttackPath: boolean;
  /** 战斗动画前播放攻击检定/法术攻击/豁免的骰点展示动画；建议仅在多人模式开启。 */
  diceRollInteraction: boolean;
  playerName: string;
}

export const DEFAULT_SETTINGS: UiSettings = {
  animationSpeed: 'normal',
  reducedMotion: false,
  showCoordinates: true,
  showGridBoundary: true,
  showHints: true,
  showAttackPath: false,
  diceRollInteraction: false,
  playerName: 'Adventurer',
};

const STORAGE_KEY = 'tactical5e.settings.v1';

export interface SettingDescriptor {
  key: keyof UiSettings;
  label: string;
  hint: string;
  kind: 'select' | 'boolean' | 'text';
  options?: Array<{ value: string; label: string }>;
  maxLength?: number;
}

/** 设置项由 descriptor 描述，新增设置只需扩展 UiSettings 与此表。 */
export const SETTING_DESCRIPTORS: SettingDescriptor[] = [
  {
    key: 'animationSpeed',
    label: '动画速度',
    hint: '控制战斗事件动画的播放快慢。',
    kind: 'select',
    options: [
      { value: 'slow', label: '缓慢' },
      { value: 'normal', label: '标准' },
      { value: 'fast', label: '快速' },
      { value: 'instant', label: '即时' },
    ],
  },
  {
    key: 'reducedMotion',
    label: '减少动态效果',
    hint: '缩短或跳过位移动画与弹跳飘字。',
    kind: 'boolean',
  },
  {
    key: 'showCoordinates',
    label: '显示坐标',
    hint: '在地图边缘显示列/行坐标。',
    kind: 'boolean',
  },
  {
    key: 'showGridBoundary',
    label: '显示网格边界',
    hint: '使用与地块贴图融合的亮/暗遮罩描绘格子边界。',
    kind: 'boolean',
  },
  {
    key: 'showHints',
    label: '显示按键提示',
    hint: '显示 M/A/C/E/Esc 快捷键提示。',
    kind: 'boolean',
  },
  {
    key: 'showAttackPath',
    label: '攻击路径、落点、影响范围显示',
    hint: '光标停留或选中目标点时，以红点标记实际落点及坐标，以白线显示攻击路径。',
    kind: 'boolean',
  },
  {
    key: 'diceRollInteraction',
    label: '战斗骰点交互',
    hint: '攻击/法术战斗动画前播放攻击检定与豁免骰点动画；建议仅在多人模式开启。',
    kind: 'boolean',
  },
  {
    key: 'playerName',
    label: '玩家名',
    hint: '加入联机房间时显示的名称。',
    kind: 'text',
    maxLength: 32,
  },
];

export function loadSettings(): UiSettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return { ...DEFAULT_SETTINGS };
    }
    const parsed = JSON.parse(raw) as Partial<UiSettings>;
    const speed = parsed.animationSpeed;
    return {
      animationSpeed:
        speed === 'slow' || speed === 'normal' || speed === 'fast' || speed === 'instant'
          ? speed
          : DEFAULT_SETTINGS.animationSpeed,
      reducedMotion:
        typeof parsed.reducedMotion === 'boolean'
          ? parsed.reducedMotion
          : DEFAULT_SETTINGS.reducedMotion,
      showCoordinates:
        typeof parsed.showCoordinates === 'boolean'
          ? parsed.showCoordinates
          : DEFAULT_SETTINGS.showCoordinates,
      showGridBoundary:
        typeof parsed.showGridBoundary === 'boolean'
          ? parsed.showGridBoundary
          : DEFAULT_SETTINGS.showGridBoundary,
      showHints:
        typeof parsed.showHints === 'boolean' ? parsed.showHints : DEFAULT_SETTINGS.showHints,
      showAttackPath:
        typeof parsed.showAttackPath === 'boolean'
          ? parsed.showAttackPath
          : DEFAULT_SETTINGS.showAttackPath,
      diceRollInteraction:
        typeof parsed.diceRollInteraction === 'boolean'
          ? parsed.diceRollInteraction
          : DEFAULT_SETTINGS.diceRollInteraction,
      playerName:
        typeof parsed.playerName === 'string' && parsed.playerName.trim().length > 0
          ? parsed.playerName.slice(0, 32)
          : DEFAULT_SETTINGS.playerName,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: UiSettings): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // localStorage may be unavailable; settings remain in memory.
  }
}

export function animationScale(settings: UiSettings): number {
  if (settings.reducedMotion) {
    return 0.15;
  }
  switch (settings.animationSpeed) {
    case 'slow':
      return 1.35;
    case 'fast':
      return 0.55;
    case 'instant':
      return 0;
    default:
      return 1;
  }
}

export function useSettings(): {
  settings: UiSettings;
  updateSetting: <K extends keyof UiSettings>(key: K, value: UiSettings[K]) => void;
} {
  const [settings, setSettings] = useState<UiSettings>(() => loadSettings());

  useEffect(() => {
    saveSettings(settings);
  }, [settings]);

  const updateSetting = useCallback(
    <K extends keyof UiSettings>(key: K, value: UiSettings[K]) => {
      setSettings((previous) => ({ ...previous, [key]: value }));
    },
    [],
  );

  return { settings, updateSetting };
}
