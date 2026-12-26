import type {
  DerivedWeapon,
  SpellOption,
} from '../../shared/state.ts';

const DAMAGE_TYPE_LABELS: Record<string, string> = {
  slashing: '挥砍',
  piercing: '穿刺',
  bludgeoning: '钝击',
  fire: '火焰',
  cold: '寒冷',
  lightning: '闪电',
  acid: '强酸',
  poison: '毒素',
  necrotic: '黯蚀',
  radiant: '光耀',
  force: '力场',
  psychic: '心灵',
  thunder: '雷鸣',
};

const WEAPON_PROPERTY_LABELS: Record<string, string> = {
  finesse: '灵巧',
  light: '轻型',
  heavy: '重型',
  'two-handed': '双手',
  reach: '触及',
  thrown: '投掷',
  ammunition: '弹药',
  loading: '装填',
  versatile: '多用',
  special: '特殊',
};

const SCHOOL_LABELS: Record<string, string> = {
  abjuration: '防护',
  conjuration: '咒法',
  divination: '预言',
  enchantment: '惑控',
  evocation: '塑能',
  illusion: '幻术',
  necromancy: '死灵',
  transmutation: '变化',
};

const CASTING_TIME_LABELS: Record<string, string> = {
  action: '动作',
  bonusAction: '附赠动作',
  reaction: '反应',
};

const ABILITY_LABELS: Record<string, string> = {
  str: '力量',
  dex: '敏捷',
  con: '体质',
  int: '智力',
  wis: '感知',
  cha: '魅力',
};

const DURATION_KIND_LABELS: Record<string, string> = {
  instant: '立即',
  timed: '持续时间',
  untilDispelled: '直至被解除',
  untilRest: '直至休息',
  permanent: '永久',
};

const DURATION_UNIT_LABELS: Record<string, string> = {
  round: '轮',
  turn: '回合',
  minute: '分钟',
  hour: '小时',
  day: '天',
};

const AREA_SHAPE_LABELS: Record<string, string> = {
  point: '点',
  sphere: '球体',
  cube: '立方体',
  cone: '锥形',
  line: '直线',
  cylinder: '圆柱',
  emanation: '发散',
};

const DISABLED_REASON_LABELS: Record<string, string> = {
  NO_ACTION: '本回合已使用动作',
  NO_BONUS_ACTION: '本回合已使用附赠动作',
  NO_VALID_TARGET: '范围内没有合法目标',
  NO_VALID_AIM: '范围内没有可选落点',
  LINE_OF_EFFECT_BLOCKED: '被墙壁阻挡',
  NO_SLOT: '没有可用环位',
  SPELL_SLOT_USED_THIS_TURN: '本回合已使用过法术位',
  SPELL_DURATION_UNSUPPORTED: '暂不支持非瞬发法术',
  SPELL_CASTING_TIME_UNSUPPORTED: '暂不支持该施法时间',
  VSM_FAILED: '施法成分不满足',
};

export function damageTypeLabel(type: string | null): string {
  if (!type) {
    return '未标注类型';
  }
  return DAMAGE_TYPE_LABELS[type] ?? type;
}

export function weaponPropertyLabel(property: string): string {
  return WEAPON_PROPERTY_LABELS[property] ?? property;
}

export function formatSigned(value: number): string {
  return value >= 0 ? `+${value}` : String(value);
}

export function formatDamage(weapon: DerivedWeapon): string {
  const { dice, bonus, type } = weapon.damage;
  return `${dice.count}d${dice.faces}${formatSigned(bonus)} ${damageTypeLabel(type)}`;
}

export function formatRange(weapon: DerivedWeapon): string {
  const base = `${weapon.rangeFt} 尺`;
  if (weapon.longRangeFt !== null && weapon.longRangeFt !== weapon.rangeFt) {
    return `${base}/${weapon.longRangeFt} 尺`;
  }
  return base;
}

export function weaponKindLabel(
  kind: DerivedWeapon['kind'],
  method?: DerivedWeapon['method'],
): string {
  const resolved = method ?? kind;
  if (resolved === 'thrown') {
    return '投掷';
  }
  return resolved === 'ranged' ? '远程' : '近战';
}

export function aimBlockerLabel(blocker: { kind: string } | null): string {
  if (!blocker) {
    return '';
  }
  switch (blocker.kind) {
    case 'wall':
      return '墙体阻挡';
    case 'terrain':
      return '地形阻挡';
    case 'object':
      return '物件阻挡';
    case 'boundary':
      return '边界阻挡';
    case 'path':
      return '路径受阻';
    default:
      return blocker.kind;
  }
}

export function spellSchoolLabel(school: string): string {
  return SCHOOL_LABELS[school] ?? school;
}

export function castingTimeLabel(option: SpellOption): string {
  return CASTING_TIME_LABELS[option.castingTime] ?? option.castingTime;
}

export function componentsLabel(option: SpellOption): string {
  const parts: string[] = [];
  if (option.components.verbal) {
    parts.push('V');
  }
  if (option.components.somatic) {
    parts.push('S');
  }
  if (option.components.materialText) {
    const cost =
      option.components.materialCostGp && option.components.materialCostGp > 0
        ? `（${option.components.materialCostGp} gp）`
        : '';
    parts.push(`M：${option.components.materialText}${cost}`);
  }
  return parts.length > 0 ? parts.join(' / ') : '无';
}

export function durationLabel(option: SpellOption): string {
  const { duration } = option;
  if (duration.kind === 'timed' && duration.amount !== null && duration.unit !== null) {
    return `${duration.amount} ${DURATION_UNIT_LABELS[duration.unit] ?? duration.unit}`;
  }
  return DURATION_KIND_LABELS[duration.kind] ?? duration.kind;
}

function areaShapeDescription(area: NonNullable<SpellOption['area']>): string {
  const shape = AREA_SHAPE_LABELS[area.shape] ?? area.shape;
  const parameters: string[] = [];
  if (area.radiusFt !== null) {
    parameters.push(`半径 ${area.radiusFt} 尺`);
  }
  if (area.sizeFt !== null) {
    parameters.push(`边长 ${area.sizeFt} 尺`);
  }
  if (area.lengthFt !== null) {
    parameters.push(`长度 ${area.lengthFt} 尺`);
  }
  if (area.widthFt !== null && area.widthFt !== undefined) {
    parameters.push(`宽度 ${area.widthFt} 尺`);
  }
  if (area.heightFt !== null && area.heightFt !== undefined) {
    parameters.push(`高度 ${area.heightFt} 尺`);
  }
  if (area.spreadDeg !== null) {
    parameters.push(`张角 ${area.spreadDeg}°`);
  }
  return parameters.length > 0 ? `${shape}（${parameters.join('，')}）` : shape;
}

export function spellTargetLabel(option: SpellOption): string {
  const range =
    option.targeting.rangeFt !== null ? ` · 射程 ${option.targeting.rangeFt} 尺` : '';
  if (option.targeting.kind === 'self') {
    return '自身';
  }
  if (option.targeting.kind === 'unit') {
    return `1个目标${range}`;
  }
  if (option.targeting.kind === 'units') {
    return `≤${option.targeting.maxTargets ?? 1}个目标${range}`;
  }
  if (!option.area) {
    return `区域${range}`;
  }
  return `${areaShapeDescription(option.area)}${range}`;
}

/** 法术卡片“约束”行：当前仅展示结算约束（VSM 施法条件约束暂不展示）。 */
export function spellConstraintLabel(option: SpellOption): string {
  return option.resolution ? spellResolutionLabel(option) : '无';
}

export function spellDurationLabel(option: SpellOption): string {
  const parts = [durationLabel(option)];
  if (option.concentration) {
    parts.push('专注');
  }
  if (option.ritual) {
    parts.push('仪式');
  }
  return parts.join(' · ');
}

export function spellResolutionLabel(option: SpellOption): string {
  const resolution = option.resolution;
  if (!resolution) {
    return '无需攻击检定或豁免';
  }
  if (resolution.kind === 'attack') {
    return '法术攻击检定';
  }
  const ability = resolution.ability ? (ABILITY_LABELS[resolution.ability] ?? resolution.ability) : '';
  const onSuccess = resolution.onSuccess === 'half' ? '（成功减半）' : '（成功无效）';
  return `${ability}豁免${onSuccess}`;
}

export function disabledReasonLabel(reason: string | null): string {
  if (!reason) {
    return '不可用';
  }
  return DISABLED_REASON_LABELS[reason] ?? reason;
}

/** 连续坐标显示：保留最多两位小数并去掉多余尾零（7.500001 → 7.5）。 */
export function formatAimNumber(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return String(Object.is(rounded, -0) ? 0 : rounded);
}

export function formatAimPoint(point: { x: number; y: number; z?: number }): string {
  return `(${formatAimNumber(point.x)}, ${formatAimNumber(point.y)}, ${formatAimNumber(point.z ?? 1)})`;
}
