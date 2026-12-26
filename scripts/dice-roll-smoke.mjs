// 战斗骰点交互动画纯逻辑冒烟：
//   npm run smoke:dice
// 覆盖展示投影（d20/加值构成/最终值/结果/颜色/信息遮蔽）、
// 可变时间轴（0.5s 加值开始、逐个融入、0.8s 后结果）与悬浮区/面板避让。
import {
  DICE_FLOAT_BASE,
  DICE_ROLL_COLORS,
  DICE_ROLL_TIMING,
  chooseDiceFloatPlacement,
  chooseDicePanelPlacement,
  diceRollPresentation,
  diceRollSchedule,
  isDiceRollEvent,
  rollEventsOf,
} from '../src/render/diceRoll.ts';
import { getDicePanelSize } from '../src/render/DiceRollOverlay.ts';

function assert(condition, message) {
  if (!condition) {
    throw new Error(`DICE ROLL SMOKE FAILED: ${message}`);
  }
}

const units = {
  hero: { faction: 'party' },
  mage: { faction: 'party' },
  goblin: { faction: 'enemy' },
  caster: { faction: 'enemy' },
};
const lookup = (id) => units[id] ?? null;

const attackBonuses = [
  { sourceId: 'ability.dex', label: 'DEX 调整值', value: 3 },
  { sourceId: 'proficiency.weapon', label: '武器熟练', value: 2 },
];
const sumBonuses = (bonuses) =>
  bonuses.reduce((sum, entry) => sum + entry.value, 0);

// 1) 攻击检定：d20 补零、最终值、加值构成、敌方 AC 遮蔽、结果与颜色
{
  const miss = diceRollPresentation(
    {
      kind: 'AttackRolled',
      attackerId: 'hero',
      targetId: 'goblin',
      d20: 5,
      total: 10,
      ac: 15,
      hit: false,
      critical: false,
      bonusBreakdown: attackBonuses,
    },
    lookup,
  );
  assert(miss.title === 'ATTACK ROLL', 'attack title');
  assert(miss.rollerId === 'hero' && miss.otherId === 'goblin', 'attack roller/other');
  assert(miss.requiredLabel === 'AC' && miss.requiredValue === null && miss.requiredText === '?', 'enemy AC hidden as ?');
  assert(miss.d20Text === '05' && miss.d20 === 5, 'd20 zero padded two digits');
  assert(miss.total === 10 && miss.totalText === '10' && miss.modifier === 5, 'total and modifier');
  assert(miss.bonuses.length === 2, 'two bonus entries');
  assert(
    miss.bonuses[0].label === 'DEX 调整值' &&
      miss.bonuses[0].signedText === '+3' &&
      miss.bonuses[1].label === '武器熟练' &&
      miss.bonuses[1].signedText === '+2',
    'bonus labels and signed texts',
  );
  assert(sumBonuses(miss.bonuses) === miss.total - miss.d20, 'bonus sum equals total - d20');
  assert(miss.result === 'failure' && miss.resultText === 'FAILURE', 'attack miss failure');
  assert(miss.resultColor === DICE_ROLL_COLORS.failure, 'failure color');
  assert(miss.rollColor === DICE_ROLL_COLORS.neutral, 'normal roll stays white');

  const friendly = diceRollPresentation(
    {
      kind: 'AttackRolled',
      attackerId: 'hero',
      targetId: 'mage',
      d20: 12,
      total: 17,
      ac: 16,
      hit: true,
      critical: false,
      bonusBreakdown: attackBonuses,
    },
    lookup,
  );
  assert(friendly.requiredValue === 16 && friendly.requiredText === '16', 'party AC shown');
  assert(friendly.result === 'success' && friendly.resultText === 'SUCCESS', 'attack hit success');
  assert(friendly.resultColor === DICE_ROLL_COLORS.success, 'success color');

  const crit = diceRollPresentation(
    {
      kind: 'AttackRolled',
      attackerId: 'hero',
      targetId: 'goblin',
      d20: 20,
      total: 25,
      ac: 15,
      hit: true,
      critical: true,
      bonusBreakdown: attackBonuses,
    },
    lookup,
  );
  assert(crit.result === 'criticalSuccess' && crit.resultText === 'CRITICAL SUCCESS', 'natural 20 critical success');
  assert(crit.resultColor === DICE_ROLL_COLORS.criticalSuccess && crit.rollColor === DICE_ROLL_COLORS.criticalSuccess, 'crit success colors');
  assert(crit.d20Text === '20' && crit.totalText === '25', 'crit texts');

  const fumble = diceRollPresentation(
    {
      kind: 'AttackRolled',
      attackerId: 'hero',
      targetId: 'goblin',
      d20: 1,
      total: 6,
      ac: 15,
      hit: false,
      critical: false,
      bonusBreakdown: attackBonuses,
    },
    lookup,
  );
  assert(fumble.d20Text === '01', 'natural 1 zero padded');
  assert(fumble.result === 'criticalFailure' && fumble.resultText === 'CRITICAL FAILURE', 'natural 1 critical failure');
  assert(fumble.resultColor === DICE_ROLL_COLORS.criticalFailure && fumble.rollColor === DICE_ROLL_COLORS.criticalFailure, 'crit fail colors');

  const missing = diceRollPresentation(
    {
      kind: 'AttackRolled',
      attackerId: 'ghost',
      targetId: 'unknown',
      d20: 10,
      total: 10,
      ac: 10,
      hit: true,
      critical: false,
    },
    lookup,
  );
  assert(missing.requiredText === '?', 'missing target hides AC');
}

// 2) 加值构成回退/归一：旧事件单条回退、0 值过滤、负值、和始终等于 total - d20
{
  const legacy = diceRollPresentation(
    {
      kind: 'AttackRolled',
      attackerId: 'hero',
      targetId: 'goblin',
      d20: 8,
      total: 11,
      ac: 12,
      hit: false,
      critical: false,
    },
    lookup,
  );
  assert(legacy.bonuses.length === 1, 'legacy event falls back to one aggregate bonus');
  assert(
    legacy.bonuses[0].label === '调整值' &&
      legacy.bonuses[0].value === 3 &&
      legacy.bonuses[0].signedText === '+3',
    'legacy aggregate bonus projection',
  );
  assert(sumBonuses(legacy.bonuses) === legacy.total - legacy.d20, 'legacy bonus sum');

  const noBonus = diceRollPresentation(
    {
      kind: 'AttackRolled',
      attackerId: 'hero',
      targetId: 'goblin',
      d20: 9,
      total: 9,
      ac: 12,
      hit: false,
      critical: false,
    },
    lookup,
  );
  assert(noBonus.bonuses.length === 0, 'zero modifier yields no bonus entries');

  const normalized = diceRollPresentation(
    {
      kind: 'AttackRolled',
      attackerId: 'hero',
      targetId: 'goblin',
      d20: 10,
      total: 8,
      ac: 12,
      hit: false,
      critical: false,
      bonusBreakdown: [
        { sourceId: 'ability.dex', label: 'DEX 调整值', value: 1 },
        { sourceId: 'condition.zero', label: '零值', value: 0 },
        { sourceId: 'condition.exhaustion.attack', label: '力竭 -3', value: -3 },
      ],
    },
    lookup,
  );
  assert(normalized.bonuses.length === 2, 'zero-value bonus filtered');
  assert(
    normalized.bonuses[1].signedText === '-3' && normalized.bonuses[1].value === -3,
    'negative bonus signed text',
  );
  assert(sumBonuses(normalized.bonuses) === -2, 'normalized negative sum');
  assert(sumBonuses(normalized.bonuses) === normalized.total - normalized.d20, 'negative total consistent');

  const mismatched = diceRollPresentation(
    {
      kind: 'AttackRolled',
      attackerId: 'hero',
      targetId: 'goblin',
      d20: 10,
      total: 15,
      ac: 12,
      hit: true,
      critical: false,
      bonusBreakdown: [{ sourceId: 'ability.str', label: 'STR 调整值', value: 2 }],
    },
    lookup,
  );
  assert(mismatched.bonuses.length === 2, 'mismatched breakdown adds remainder entry');
  assert(
    mismatched.bonuses[1].label === '其他修正' &&
      mismatched.bonuses[1].signedText === '+3',
    'remainder entry projection',
  );
  assert(sumBonuses(mismatched.bonuses) === mismatched.total - mismatched.d20, 'remainder fixes sum');
}

// 3) 法术攻击检定
{
  const spell = diceRollPresentation(
    {
      kind: 'SpellAttackRolled',
      casterId: 'mage',
      spellId: 'demo.spell.bolt',
      targetId: 'goblin',
      d20: 20,
      total: 27,
      ac: 13,
      hit: true,
      critical: true,
      bonusBreakdown: [
        { sourceId: 'ability.int', label: 'INT 调整值', value: 4 },
        { sourceId: 'proficiency.spell', label: '施法熟练', value: 3 },
      ],
    },
    lookup,
  );
  assert(spell.title === 'SPELL ATTACK' && spell.rollerId === 'mage' && spell.otherId === 'goblin', 'spell attack identity');
  assert(spell.requiredLabel === 'AC' && spell.requiredText === '?', 'spell attack enemy AC hidden');
  assert(spell.result === 'criticalSuccess' && spell.resultText === 'CRITICAL SUCCESS', 'spell crit success');
  assert(sumBonuses(spell.bonuses) === 7, 'spell attack bonus sum');
  const partyTarget = diceRollPresentation(
    {
      kind: 'SpellAttackRolled',
      casterId: 'mage',
      spellId: 'demo.spell.bolt',
      targetId: 'hero',
      d20: 8,
      total: 15,
      ac: 16,
      hit: false,
      critical: false,
    },
    lookup,
  );
  assert(partyTarget.requiredText === '16' && partyTarget.result === 'failure', 'spell attack party target AC shown');
}

// 4) 豁免检定：进行者为目标，DC 按施法者阵营遮蔽；自然 1 必定大失败（无论加值），自然 20 无特殊大成功
{
  const save = diceRollPresentation(
    {
      kind: 'SavingThrowRolled',
      casterId: 'mage',
      spellId: 'demo.spell.fireball',
      targetId: 'goblin',
      ability: 'dex',
      d20: 14,
      total: 16,
      dc: 14,
      success: true,
      bonusBreakdown: [
        { sourceId: 'ability.dex', label: 'DEX 调整值', value: 2 },
        { sourceId: 'proficiency.save', label: '豁免熟练', value: 0 },
      ],
    },
    lookup,
  );
  assert(save.title === 'DEX SAVE', 'ability save title');
  assert(save.rollerId === 'goblin' && save.otherId === 'mage', 'save roller is target');
  assert(save.requiredLabel === 'DC' && save.requiredValue === 14 && save.requiredText === '14', 'party caster DC shown');
  assert(save.result === 'success' && save.resultText === 'SUCCESS', 'save success');
  assert(save.resultColor === DICE_ROLL_COLORS.success && save.rollColor === DICE_ROLL_COLORS.neutral, 'save success colors');
  assert(save.bonuses.length === 1 && save.bonuses[0].label === 'DEX 调整值', 'save bonus source shown');

  const critSave = diceRollPresentation(
    {
      kind: 'SavingThrowRolled',
      casterId: 'mage',
      spellId: 'demo.spell.fireball',
      targetId: 'goblin',
      ability: 'con',
      d20: 20,
      total: 23,
      dc: 14,
      success: true,
    },
    lookup,
  );
  assert(critSave.title === 'CON SAVE' && critSave.result === 'success' && critSave.resultText === 'SUCCESS', 'natural 20 save has no crit text');
  assert(critSave.rollColor === DICE_ROLL_COLORS.neutral, 'save number not tinted');

  const fumbleSave = diceRollPresentation(
    {
      kind: 'SavingThrowRolled',
      casterId: 'mage',
      spellId: 'demo.spell.fireball',
      targetId: 'goblin',
      ability: 'dex',
      d20: 1,
      total: 23,
      dc: 14,
      // 即使旧/异常事件把 success 标成 true，自然 1 仍按大失败展示。
      success: true,
    },
    lookup,
  );
  assert(
    fumbleSave.result === 'criticalFailure' &&
      fumbleSave.resultText === 'CRITICAL FAILURE' &&
      fumbleSave.resultColor === DICE_ROLL_COLORS.criticalFailure &&
      fumbleSave.rollColor === DICE_ROLL_COLORS.criticalFailure,
    'natural 1 save is always critical failure regardless of total',
  );
  assert(fumbleSave.total === 23 && fumbleSave.totalText === '23', 'natural 1 keeps final total display');

  const hiddenDc = diceRollPresentation(
    {
      kind: 'SavingThrowRolled',
      casterId: 'caster',
      spellId: 'demo.spell.fireball',
      targetId: 'hero',
      ability: 'wis',
      d20: 3,
      total: 5,
      dc: 15,
      success: false,
    },
    lookup,
  );
  assert(hiddenDc.title === 'WIS SAVE', 'wis save title');
  assert(hiddenDc.requiredLabel === 'DC' && hiddenDc.requiredValue === null && hiddenDc.requiredText === '?', 'enemy caster DC hidden');
  assert(hiddenDc.result === 'failure' && hiddenDc.resultColor === DICE_ROLL_COLORS.failure, 'save failure');

  const missingCaster = diceRollPresentation(
    {
      kind: 'SavingThrowRolled',
      casterId: 'unknown',
      spellId: 'demo.spell.fireball',
      targetId: 'hero',
      ability: 'str',
      d20: 12,
      total: 15,
      dc: 15,
      success: true,
    },
    lookup,
  );
  assert(missingCaster.requiredText === '?', 'missing caster hides DC');
}

// 5) 事件收集与可变时间轴
{
  const attack = { kind: 'AttackRolled', attackerId: 'a', targetId: 'b', d20: 2, total: 3, ac: 9, hit: false, critical: false };
  const save = { kind: 'SavingThrowRolled', casterId: 'a', spellId: 's', targetId: 'b', ability: 'dex', d20: 9, total: 11, dc: 10, success: true };
  const spell = { kind: 'SpellAttackRolled', casterId: 'a', spellId: 's', targetId: 'b', d20: 11, total: 14, ac: 12, hit: true, critical: false };
  const damage = { kind: 'DamageDealt', sourceId: 'a', targetId: 'b', amount: 1, hpAfter: 1, critical: false, damageType: 'fire' };
  assert(isDiceRollEvent(attack) && isDiceRollEvent(save) && isDiceRollEvent(spell), 'roll event detection');
  assert(!isDiceRollEvent(damage), 'damage is not a dice roll event');
  const collected = rollEventsOf([damage, save, attack, spell]);
  assert(collected.map((event) => event.kind).join(',') === 'SavingThrowRolled,AttackRolled,SpellAttackRolled', 'collect roll events in order');

  assert(
    DICE_ROLL_TIMING.boxDelayMs === 600 &&
      DICE_ROLL_TIMING.scrambleDelayMs === 800 &&
      DICE_ROLL_TIMING.settleDelayMs === 2500 &&
      DICE_ROLL_TIMING.bonusStartDelayMs === 500 &&
      DICE_ROLL_TIMING.bonusFadeMs === 160 &&
      DICE_ROLL_TIMING.bonusMergeMs === 360 &&
      DICE_ROLL_TIMING.resultDelayMs === 800 &&
      DICE_ROLL_TIMING.holdDelayMs === 2000,
    'timing constants',
  );

  const none = diceRollSchedule(0);
  assert(none.boxMs === 600 && none.scrambleStartMs === 1400 && none.settleMs === 3900, 'base timeline offsets');
  assert(none.bonusStartMs === 4400 && none.bonuses.length === 0, 'bonus start is 0.5s after settle');
  assert(none.bonusesDoneMs === 4400 && none.resultMs === 5200, 'no-bonus result is 0.8s after 0.5s wait');
  assert(none.holdEndMs === 5200 + 200 + 2000, 'hold ends 2s after result settle');

  const two = diceRollSchedule(2);
  assert(two.bonuses.length === 2, 'two bonus windows');
  assert(
    two.bonuses[0].startMs === 4400 &&
      two.bonuses[0].fadeEndMs === 4560 &&
      two.bonuses[0].endMs === 4920,
    'first bonus window (0.16s fade + 0.36s merge)',
  );
  assert(
    two.bonuses[1].startMs === 4920 &&
      two.bonuses[1].fadeEndMs === 5080 &&
      two.bonuses[1].endMs === 5440,
    'second bonus starts after first fully merged',
  );
  assert(two.bonusesDoneMs === 5440, 'all bonuses merged time');
  assert(two.resultMs === 5440 + 800, 'result is 0.8s after all bonuses merged');
  assert(two.holdEndMs === two.resultMs + 200 + 2000, 'hold after result');
  assert(two.boxMs === none.boxMs && two.settleMs === none.settleMs, 'base phases unchanged by bonus count');
}

// 6) 面板（紧凑）避让
{
  const overlap = (a, b) => {
    const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
    const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
    return w > 0 && h > 0 ? w * h : 0;
  };
  const viewport = { width: 700, height: 779 };
  const panelSize = getDicePanelSize(viewport);
  assert(panelSize.height === 104 && panelSize.width <= 344, 'compact panel size');

  const centered = chooseDicePanelPlacement(viewport, panelSize, [
    { x: 326, y: 20, width: 48, height: 48 },
  ]);
  const centeredRect = { ...centered, ...panelSize };
  assert(
    centeredRect.x >= 12 &&
      centeredRect.y >= 56 &&
      centeredRect.x + centeredRect.width <= viewport.width - 12 &&
      centeredRect.y + centeredRect.height <= viewport.height - 12,
    'panel placement stays inside viewport margins',
  );
  assert(
    overlap(centeredRect, { x: 326, y: 20, width: 48, height: 48 }) === 0,
    'panel avoids target near top-center',
  );

  const free = chooseDicePanelPlacement(viewport, panelSize, [
    { x: 20, y: 20, width: 48, height: 48 },
  ]);
  assert(
    Math.abs(free.x - (viewport.width - panelSize.width) / 2) < 1e-6 && free.y === 56,
    'top-center preferred below mode hint when no overlap',
  );

  const narrowPanel = getDicePanelSize({ width: 300, height: 500 });
  assert(narrowPanel.width === 276, 'narrow viewport shrinks panel width');
  const narrow = chooseDicePanelPlacement({ width: 300, height: 500 }, narrowPanel, [
    { x: 100, y: 30, width: 48, height: 48 },
  ]);
  assert(
    narrow.x >= 12 && narrow.y >= 56 && narrow.x + narrowPanel.width <= 300 - 12,
    'narrow viewport clamps panel width/position',
  );
}

// 7) 悬浮区定位：投掷者上方、不遮挡单位、视口内、空间不足等比缩小
{
  const viewport = { width: 700, height: 779 };
  const roller = { x: 326, y: 520, width: 48, height: 48 };
  const placed = chooseDiceFloatPlacement(roller, viewport);
  assert(placed.scale === 1, 'normal viewport keeps base scale');
  assert(
    Math.abs(placed.x + placed.width / 2 - (roller.x + roller.width / 2)) < 1e-6,
    'float cluster centered on roller',
  );
  assert(
    placed.y + placed.height <= roller.y - 14 + 1e-6,
    'float cluster sits above roller without covering it',
  );
  assert(
    placed.y >= 56 &&
      placed.x >= 12 &&
      placed.x + placed.width <= viewport.width - 12 &&
      placed.y + placed.height <= viewport.height - 12,
    'float cluster inside viewport safe margins',
  );
  assert(DICE_FLOAT_BASE.height === 184, 'float base height stable');

  const edgeRoller = { x: 0, y: 520, width: 48, height: 48 };
  const edge = chooseDiceFloatPlacement(edgeRoller, viewport);
  assert(edge.x >= 12 && edge.x + edge.width <= viewport.width - 12, 'float cluster clamped horizontally');

  const narrowViewport = { width: 300, height: 400 };
  const narrowRoller = { x: 126, y: 280, width: 48, height: 48 };
  const narrow = chooseDiceFloatPlacement(narrowRoller, narrowViewport);
  assert(narrow.scale < 1, 'narrow/short viewport scales float cluster down');
  assert(
    narrow.width <= narrowViewport.width - 24 && narrow.height <= 184,
    'scaled float cluster fits width',
  );
  assert(
    narrow.x >= 12 - 1e-6 &&
      narrow.x + narrow.width <= narrowViewport.width - 12 + 1e-6 &&
      narrow.y >= 56 - 1e-6,
    'narrow float cluster inside safe margins',
  );
  assert(
    narrow.y + narrow.height <= narrowRoller.y - 14 + 1e-6,
    'narrow float cluster still above roller',
  );

  const fallback = chooseDiceFloatPlacement(null, viewport);
  assert(
    fallback.x >= 12 && fallback.y >= 56 && fallback.scale === 1,
    'missing roller rect falls back safely',
  );
}

console.log('DICE ROLL SMOKE OK');
