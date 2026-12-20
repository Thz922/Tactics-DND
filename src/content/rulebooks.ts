import type { RuleOptionValue } from '../../shared/player-state.ts';

export interface RuleAdjustmentOption {
  value: string;
  label: string;
}

export interface RuleAdjustmentDescriptor {
  id: string;
  label: string;
  description: string;
  kind: 'toggle' | 'number' | 'select';
  defaultValue: RuleOptionValue;
  min?: number;
  max?: number;
  step?: number;
  options?: RuleAdjustmentOption[];
}

export interface RulebookDefinition {
  id: '2024' | '2014';
  label: string;
  title: string;
  subtitle: string;
  status: 'active' | 'reserved';
  statusNote: string;
  overview: string;
  adjustments: RuleAdjustmentDescriptor[];
}

/**
 * 规则页的预留调整卡片：前端只保存选择状态（后端持久化），
 * 不参与引擎结算，直到对应规则真正实现。
 */
export const RULEBOOKS: RulebookDefinition[] = [
  {
    id: '2024',
    label: '5E-2024',
    title: 'D&D 5E 2024',
    subtitle: '当前默认规则集 · SRD 5.2.1 子集',
    status: 'active',
    statusNote: '当前战斗结算使用 2024 规则；下列调整项为预留接口，仅保存选择，暂不影响结算。',
    overview:
      '以 2024 规则子集进行结算：对角移动 5 尺、自然 1 必失、自然 20 暴击，每回合至多消耗一个法术位。',
    adjustments: [
      {
        id: 'initiative_tie',
        label: '先攻平局处理（预留）',
        description: '预留给平局时的排序偏好；目前不会改变引擎先攻顺序。',
        kind: 'select',
        defaultValue: 'dex',
        options: [
          { value: 'dex', label: '敏捷调整值高者优先' },
          { value: 'seat', label: '按玩家编号顺序' },
          { value: 'roll', label: '额外掷骰' },
        ],
      },
      {
        id: 'flanking',
        label: '夹击优势（预留）',
        description: '预留给可选夹击规则开关；当前不提供夹击加值。',
        kind: 'toggle',
        defaultValue: false,
      },
      {
        id: 'crit_threshold',
        label: '暴击阈值（预留）',
        description: '预留给暴击所需自然骰下限；当前固定为 20。',
        kind: 'number',
        defaultValue: 20,
        min: 15,
        max: 20,
        step: 1,
      },
    ],
  },
  {
    id: '2014',
    label: '5E-2014',
    title: 'D&D 5E 2014',
    subtitle: '预留规则集 · 尚未实现',
    status: 'reserved',
    statusNote: '2014 规则集尚未实现；本页仅展示预留卡片与本地选择状态，不会进入战斗结算。',
    overview: '预留的 2014 规则集入口：尚未接入内容数据与战斗结算，当前仅展示预留卡片。',
    adjustments: [
      {
        id: 'bonus_action_spell',
        label: '附赠动作施法限制（预留）',
        description: '预留给 2014 施法规则差异；当前不会影响施法判定。',
        kind: 'toggle',
        defaultValue: true,
      },
      {
        id: 'surprise_round',
        label: '突袭轮（预留）',
        description: '预留给突袭轮规则开关；当前没有突袭遭遇流程。',
        kind: 'toggle',
        defaultValue: false,
      },
      {
        id: 'grid_diagonal',
        label: '对角移动成本（预留）',
        description: '预留给 2014 常见对角移动计算方式；当前不生效。',
        kind: 'select',
        defaultValue: 'standard',
        options: [
          { value: 'standard', label: '5 尺/格' },
          { value: 'alternating', label: '5-10 尺交替' },
          { value: 'one_and_half', label: '1.5 格' },
        ],
      },
    ],
  },
];

export function findRulebook(id: string): RulebookDefinition {
  const found = RULEBOOKS.find((entry) => entry.id === id);
  return found ?? RULEBOOKS[0]!;
}
