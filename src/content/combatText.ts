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
};

const AFFECTS_LABELS: Record<string, string> = {
  all: '所有单位',
  allies: '盟友',
  enemies: '敌人',
};

const DISABLED_REASON_LABELS: Record<string, string> = {
  NO_ACTION: '本回合已使用动作',
  NO_BONUS_ACTION: '本回合已使用附赠动作',
  NO_VALID_TARGET: '范围内没有合法目标',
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

export function weaponKindLabel(kind: DerivedWeapon['kind']): string {
  return kind === 'ranged' ? '远程' : '近战';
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

export function spellTargetLabel(option: SpellOption): string {
  const range =
    option.targeting.rangeFt !== null ? ` · 射程 ${option.targeting.rangeFt} 尺` : '';
  if (option.targeting.kind === 'self') {
    return '自身';
  }
  if (option.targeting.kind === 'unit') {
    return `单体目标${range}`;
  }
  if (option.targeting.kind === 'units') {
    return `至多 ${option.targeting.maxTargets ?? 1} 个目标${range}`;
  }
  if (!option.area) {
    return `区域${range}`;
  }
  const shape = AREA_SHAPE_LABELS[option.area.shape] ?? option.area.shape;
  const size =
    option.area.radiusFt !== null
      ? ` 半径 ${option.area.radiusFt} 尺`
      : option.area.sizeFt !== null
        ? ` 边长 ${option.area.sizeFt} 尺`
        : option.area.lengthFt !== null
          ? ` 长度 ${option.area.lengthFt} 尺`
          : '';
  const affects = AFFECTS_LABELS[option.area.affects] ?? option.area.affects;
  return `区域（${shape}${size}，影响${affects}）${range}`;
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
