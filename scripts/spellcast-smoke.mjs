// 主战斗施法端到端冒烟（无测试框架）：
//   npm run smoke:spellcast
// 验证 CastSpell、环位、VSM、目标/区域、攻击/豁免、升环、确定性、负例与武器 Effect。
import { createSpellRegistry } from '../engine/core/spells/contract.ts';
import { createBattleEngine } from '../engine/core/loop/engine.ts';
import { loadBuiltinContent } from '../engine/content/pack-content.ts';
import { createDnd2024Ruleset } from '../engine/rulesets/dnd2024/index.ts';
import { dnd2024Probes } from '../engine/rulesets/dnd2024/probes/index.ts';
import { createEncounterFromCampaign } from '../engine/scenarios/campaign-encounter.ts';
import { hashState } from '../shared/hash.ts';
import { SpellDefinitionSchema } from '../shared/spell.ts';

function assert(condition, message) {
  if (!condition) {
    throw new Error(`SPELLCAST SMOKE FAILED: ${message}`);
  }
}

const content = loadBuiltinContent({ probes: dnd2024Probes });
const CAMPAIGN_ID = 'dnd_5e.campaign.goblin_warren';
const MAGE_ID = 'pc.mage';
const HERO_ID = 'pc.hero';

function makeEngine(spells = content.spells) {
  return createBattleEngine(
    createDnd2024Ruleset({
      maps: content.maps,
      spells,
      effects: content.effects,
    }),
    { effects: content.effects },
  );
}

function fresh(seed = 20261212) {
  return createEncounterFromCampaign(seed, '2024', content, CAMPAIGN_ID);
}

function patchUnit(state, unitId, patch) {
  return {
    ...state,
    units: state.units.map((unit) => (unit.id === unitId ? patch(unit) : unit)),
  };
}

function advanceTo(state, engine, unitId) {
  let current = state;
  let guard = 0;
  while (
    current.phase === 'turn' &&
    current.order[current.activeIndex] !== unitId &&
    guard < 40
  ) {
    const actorId = current.order[current.activeIndex];
    const result = engine.applyCommand(current, { kind: 'EndTurn', unitId: actorId });
    assert(result.accepted, `advance EndTurn rejected: ${result.reason}`);
    current = result.state;
    guard += 1;
  }
  assert(current.phase === 'turn' && current.order[current.activeIndex] === unitId, `did not reach ${unitId}`);
  return current;
}

function optionFor(engine, state, spellId, predicate = () => true) {
  const legal = engine.legal(state);
  return legal.spellOptions.find(
    (option) => option.spellId === spellId && option.available && predicate(option),
  );
}

function customSpell(raw) {
  return SpellDefinitionSchema.parse({
    kind: 'spell',
    schemaVersion: 7,
    version: 1,
    ruleset: '2024',
    ...raw,
  });
}

function registryWith(extra) {
  const extraRegistry = createSpellRegistry(extra);
  return {
    get(id) {
      return extraRegistry.get(id) ?? content.spells.get(id);
    },
    ids() {
      return [...new Set([...content.spells.ids(), ...extraRegistry.ids()])].sort();
    },
  };
}

// 1) 示例内容与开局
{
  assert(
    content.spells.ids().join(',') ===
      'dnd_5e.spell.chromatic_orb,dnd_5e.spell.cure_wounds,dnd_5e.spell.fire_bolt,dnd_5e.spell.fireball',
    'four sample spells loaded',
  );
  const state = fresh();
  const mage = state.units.find((unit) => unit.id === MAGE_ID);
  const hero = state.units.find((unit) => unit.id === HERO_ID);
  assert(mage && hero, 'mage and fighter spawned');
  assert(mage.spellcasting && mage.spellcasting.slots.length === 1, 'mage spell slots initialized');
  const pool = mage.spellcasting.slots[0];
  assert(pool.classId === 'wizard' && pool.levels.every((level) => level.used === 0), 'slots start unused');
  assert(mage.spellcasting.sources[0].prepared.length === 4, 'mage prepared spells');
  assert(
    hero.effects.some((effect) => effect.effectId === 'dnd_5e.effect.flaming_on_hit'),
    'flaming longsword effect attached at encounter start',
  );
  assert(state.units.filter((unit) => unit.contentId === 'dnd_5e.unit.goblin').length === 3, 'three enemies');

  const engine = makeEngine();
  const mageState = advanceTo(state, engine, MAGE_ID);
  const options = engine.legal(mageState).spellOptions;
  assert(options.some((option) => option.spellId === 'dnd_5e.spell.fire_bolt' && option.available), 'fire bolt legal');
  const fireball = options.find(
    (option) => option.spellId === 'dnd_5e.spell.fireball' && option.slotLevel === 3,
  );
  assert(fireball && fireball.areaOrigins.length > 0, 'fireball legal area origins computed');
  assert(
    !options.some((option) => option.spellId === 'dnd_5e.spell.fireball' && option.slotLevel < 3),
    'no fireball slot below base level',
  );
}

// 2) 戏法：攻击检定、无环位、动作消耗
{
  const engine = makeEngine();
  let state = advanceTo(fresh(), engine, MAGE_ID);
  const option = optionFor(engine, state, 'dnd_5e.spell.fire_bolt');
  assert(option, 'fire bolt option available');
  const targetId = option.targets.find((id) => id.includes('goblin'));
  assert(targetId, 'goblin target in range');
  const before = state.units.find((unit) => unit.id === targetId);
  const result = engine.applyCommand(state, {
    kind: 'CastSpell',
    unitId: MAGE_ID,
    spellId: 'dnd_5e.spell.fire_bolt',
    sourceId: option.sourceId ?? undefined,
    targets: [targetId],
  });
  assert(result.accepted, `fire bolt accepted: ${result.reason}`);
  assert(result.events.some((event) => event.kind === 'SpellCast'), 'SpellCast emitted');
  assert(result.events.some((event) => event.kind === 'SpellAttackRolled'), 'SpellAttackRolled emitted');
  const damage = result.events.find(
    (event) => event.kind === 'DamageDealt' && event.damageType === 'fire',
  );
  assert(damage && damage.amount >= 2, 'level 5 fire bolt rolls at least 2d10');
  const after = result.state.units.find((unit) => unit.id === targetId);
  assert(after.hp < before.hp || after.status === 'dead', 'fire bolt damaged target');
  const mage = result.state.units.find((unit) => unit.id === MAGE_ID);
  assert(mage.economy.action === false, 'action spent');
  assert(mage.economy.spellSlotUsed === false, 'cantrip does not spend a spell slot');
  assert(mage.spellcasting.slots[0].levels.every((level) => level.used === 0), 'cantrip slots untouched');
}

// 3) 升环法术攻击：chromatic orb 2 环至少 4d8
{
  let found = null;
  for (let seed = 1; seed <= 80 && !found; seed += 1) {
    const engine = makeEngine();
    let state = advanceTo(fresh(seed), engine, MAGE_ID);
    const option = optionFor(
      engine,
      state,
      'dnd_5e.spell.chromatic_orb',
      (candidate) => candidate.slotLevel === 2 && candidate.slotPoolId === 'class.wizard',
    );
    assert(option, 'chromatic orb level 2 option');
    const targetId = option.targets.find((id) => id.includes('goblin'));
    const result = engine.applyCommand(state, {
      kind: 'CastSpell',
      unitId: MAGE_ID,
      spellId: 'dnd_5e.spell.chromatic_orb',
      sourceId: option.sourceId ?? undefined,
      slotPoolId: option.slotPoolId ?? undefined,
      slotLevel: option.slotLevel,
      targets: [targetId],
    });
    assert(result.accepted, `chromatic orb accepted: ${result.reason}`);
    const mage = result.state.units.find((unit) => unit.id === MAGE_ID);
    const level2 = mage.spellcasting.slots[0].levels.find((level) => level.level === 2);
    assert(level2.used === 1, 'level 2 slot spent');
    assert(mage.economy.spellSlotUsed === true, 'spellSlotUsed marked');
    const damage = result.events.find(
      (event) => event.kind === 'DamageDealt' && event.damageType === 'acid',
    );
    if (damage) {
      assert(damage.amount >= 4 && damage.amount <= 32, `upcast 4d8 damage range, got ${damage.amount}`);
      found = { seed, amount: damage.amount };
    }
  }
  assert(found, 'found deterministic seed where chromatic orb hits');
  console.log('chromatic orb upcast hit:', JSON.stringify(found));
}

// 4) 治疗：cure wounds 使用施法属性并消耗 1 环
{
  const engine = makeEngine();
  let state = advanceTo(fresh(), engine, MAGE_ID);
  state = patchUnit(state, MAGE_ID, (unit) => ({ ...unit, hp: 1 }));
  const option = optionFor(
    engine,
    state,
    'dnd_5e.spell.cure_wounds',
    (candidate) => candidate.slotLevel === 1,
  );
  assert(option && option.targets.includes(MAGE_ID), 'self is a legal cure wounds target');
  const result = engine.applyCommand(state, {
    kind: 'CastSpell',
    unitId: MAGE_ID,
    spellId: 'dnd_5e.spell.cure_wounds',
    sourceId: option.sourceId ?? undefined,
    slotPoolId: option.slotPoolId ?? undefined,
    slotLevel: 1,
    targets: [MAGE_ID],
  });
  assert(result.accepted, `cure wounds accepted: ${result.reason}`);
  const healed = result.events.find((event) => event.kind === 'HealingDone');
  assert(healed && healed.amount >= 5, 'cure wounds heals 2d8 + INT mod');
  const mage = result.state.units.find((unit) => unit.id === MAGE_ID);
  assert(mage.hp > 1 && mage.spellcasting.slots[0].levels[0].used === 1, 'heal applied and level 1 slot spent');
}

// 5) 区域豁免半伤：fireball
{
  const engine = makeEngine();
  const state = advanceTo(fresh(), engine, MAGE_ID);
  const option = optionFor(
    engine,
    state,
    'dnd_5e.spell.fireball',
    (candidate) => candidate.slotLevel === 3 && candidate.slotPoolId === 'class.wizard',
  );
  assert(option, 'fireball level 3 option');
  const result = engine.applyCommand(state, {
    kind: 'CastSpell',
    unitId: MAGE_ID,
    spellId: 'dnd_5e.spell.fireball',
    sourceId: option.sourceId ?? undefined,
    slotPoolId: option.slotPoolId ?? undefined,
    slotLevel: 3,
    areaAim: { origin: { x: 9, y: 2, z: 1 } },
  });
  assert(result.accepted, `fireball accepted: ${result.reason}`);
  const cast = result.events.find((event) => event.kind === 'SpellCast');
  assert(cast && cast.area && cast.area.radiusFt === 20, 'SpellCast carries area snapshot');
  const saves = result.events.filter((event) => event.kind === 'SavingThrowRolled');
  assert(saves.length >= 2, `expected at least two saves, got ${saves.length}`);
  const damages = result.events.filter(
    (event) => event.kind === 'DamageDealt' && event.damageType === 'fire',
  );
  assert(damages.length >= 2, 'fireball damages affected units');
  const saved = saves.find((event) => event.success);
  const failed = saves.find((event) => !event.success);
  assert(saved && failed, 'seed produces both save outcomes');
  const savedDamage = damages.find((event) => event.targetId === saved.targetId);
  const failedDamage = damages.find((event) => event.targetId === failed.targetId);
  const damageRoll = failedDamage.amount;
  assert(damageRoll >= 8, 'fireball rolls 8d6');
  assert(
    savedDamage.amount === Math.floor(damageRoll / 2),
    `half on save: ${savedDamage.amount} vs floor(${damageRoll}/2)`,
  );
  const mage = result.state.units.find((unit) => unit.id === MAGE_ID);
  const level3 = mage.spellcasting.slots[0].levels.find((level) => level.level === 3);
  assert(level3.used === 1, 'level 3 slot spent');
}

// 6) 负例：拒绝不改状态/不消耗 RNG
{
  const engine = makeEngine();
  const baseState = advanceTo(fresh(), engine, MAGE_ID);
  const rejectUnchanged = (label, state, command, expected) => {
    const rngBefore = JSON.stringify(state.rng);
    const hashBefore = hashState(state);
    const result = engine.applyCommand(state, command);
    assert(!result.accepted, `${label} should reject`);
    assert(result.reason === expected, `${label}: expected ${expected}, got ${result.reason}`);
    assert(JSON.stringify(result.state.rng) === rngBefore, `${label} must not consume RNG`);
    assert(hashState(result.state) === hashBefore, `${label} must not mutate state`);
  };

  rejectUnchanged('level below base', baseState, {
    kind: 'CastSpell',
    unitId: MAGE_ID,
    spellId: 'dnd_5e.spell.fireball',
    slotLevel: 2,
  }, 'SLOT_LEVEL_INVALID');

  const noSlots = patchUnit(baseState, MAGE_ID, (unit) => ({
    ...unit,
    spellcasting: {
      ...unit.spellcasting,
      slots: unit.spellcasting.slots.map((pool) => ({
        ...pool,
        levels: pool.levels.map((level) => ({ ...level, used: level.max })),
      })),
    },
  }));
  const target = engine.legal(baseState).spellOptions.find((option) => option.targeting.kind === 'unit' && option.targets.some((id) => id.includes('goblin'))).targets.find((id) => id.includes('goblin'));
  rejectUnchanged('no slot', noSlots, {
    kind: 'CastSpell',
    unitId: MAGE_ID,
    spellId: 'dnd_5e.spell.chromatic_orb',
    slotLevel: 1,
    targets: [target],
  }, 'NO_SLOT');

  const unprepared = patchUnit(baseState, MAGE_ID, (unit) => ({
    ...unit,
    spellcasting: {
      ...unit.spellcasting,
      sources: unit.spellcasting.sources.map((source) => ({
        ...source,
        prepared: source.prepared.filter((id) => id !== 'dnd_5e.spell.fire_bolt'),
      })),
    },
  }));
  const unpreparedLegal = engine.legal(unprepared).spellOptions;
  assert(!unpreparedLegal.some((option) => option.spellId === 'dnd_5e.spell.fire_bolt'), 'unprepared spell hidden from legal');
  rejectUnchanged('not prepared', unprepared, {
    kind: 'CastSpell',
    unitId: MAGE_ID,
    spellId: 'dnd_5e.spell.fire_bolt',
    targets: [target],
  }, 'SPELL_NOT_PREPARED');

  rejectUnchanged('out of range', baseState, {
    kind: 'CastSpell',
    unitId: MAGE_ID,
    spellId: 'dnd_5e.spell.cure_wounds',
    slotLevel: 1,
    slotPoolId: 'class.wizard',
    targets: ['npc.goblin'],
  }, 'OUT_OF_RANGE');

  rejectUnchanged('invalid area origin', baseState, {
    kind: 'CastSpell',
    unitId: MAGE_ID,
    spellId: 'dnd_5e.spell.fireball',
    slotLevel: 3,
    slotPoolId: 'class.wizard',
    areaAim: {},
  }, 'AREA_ORIGIN_INVALID');

  const noFreeHands = patchUnit(baseState, MAGE_ID, (unit) => ({
    ...unit,
    equipment: unit.equipment.map((item) => ({ ...item, hands: 2 })),
  }));
  rejectUnchanged('no free hand', noFreeHands, {
    kind: 'CastSpell',
    unitId: MAGE_ID,
    spellId: 'dnd_5e.spell.fire_bolt',
    targets: [target],
  }, 'VSM_SOMATIC_NO_FREE_HAND');

  const twoPools = patchUnit(baseState, MAGE_ID, (unit) => ({
    ...unit,
    spellcasting: {
      ...unit.spellcasting,
      slots: [
        ...unit.spellcasting.slots,
        {
          id: 'pact_magic',
          classId: 'wizard',
          recharge: 'shortRest',
          levels: [{ level: 1, max: 1, used: 0 }],
        },
      ].sort((a, b) => (a.id < b.id ? -1 : 1)),
    },
  }));
  rejectUnchanged('slot pool required', twoPools, {
    kind: 'CastSpell',
    unitId: MAGE_ID,
    spellId: 'dnd_5e.spell.chromatic_orb',
    slotLevel: 1,
    targets: [target],
  }, 'SLOT_POOL_REQUIRED');
  const poolOptions = engine.legal(twoPools).spellOptions.filter(
    (option) => option.spellId === 'dnd_5e.spell.chromatic_orb' && option.slotLevel === 1,
  );
  assert(poolOptions.length === 2 && poolOptions.every((option) => option.available), 'both pools exposed as legal options');

  const heroState = advanceTo(fresh(), engine, HERO_ID);
  const heroLegal = engine.legal(heroState);
  assert(heroLegal.spellOptions.length === 0, 'non-caster has no spell options');
  rejectUnchanged('no spellcasting', heroState, {
    kind: 'CastSpell',
    unitId: HERO_ID,
    spellId: 'dnd_5e.spell.fire_bolt',
    targets: ['npc.goblin'],
  }, 'NO_SPELLCASTING');
}

// 7) 反应/持续/每回合法术位限制（自定义测试法术）
{
  const reactionSpell = customSpell({
    id: 'test.spell.reaction_heal',
    name: 'Reaction Heal',
    level: 1,
    school: 'abjuration',
    castingTime: { kind: 'reaction', count: 1 },
    components: { verbal: false, somatic: false, material: null },
    targeting: { kind: 'self' },
    duration: { kind: 'instant' },
    effects: [{ id: 'heal', actions: [{ op: 'heal', target: { ref: '$self' }, amount: '1' }] }],
  });
  const timedSpell = customSpell({
    id: 'test.spell.timed_guard',
    name: 'Timed Guard',
    level: 1,
    school: 'abjuration',
    castingTime: { kind: 'action', count: 1 },
    components: { verbal: false, somatic: false, material: null },
    targeting: { kind: 'self' },
    duration: { kind: 'timed', amount: 1, unit: 'round' },
    effects: [{ id: 'heal', actions: [{ op: 'heal', target: { ref: '$self' }, amount: '1' }] }],
  });
  const bonusHeal = customSpell({
    id: 'test.spell.bonus_heal',
    name: 'Bonus Heal',
    level: 1,
    school: 'abjuration',
    castingTime: { kind: 'bonusAction', count: 1 },
    components: { verbal: false, somatic: false, material: null },
    targeting: { kind: 'self' },
    duration: { kind: 'instant' },
    effects: [{ id: 'heal', actions: [{ op: 'heal', target: { ref: '$self' }, amount: '1' }] }],
  });
  const spells = registryWith([reactionSpell, timedSpell, bonusHeal]);
  const engine = makeEngine(spells);
  let state = advanceTo(fresh(), engine, MAGE_ID);
  state = patchUnit(state, MAGE_ID, (unit) => ({
    ...unit,
    spellcasting: {
      ...unit.spellcasting,
      sources: unit.spellcasting.sources.map((source) => ({
        ...source,
        known: [...source.known, reactionSpell.id, timedSpell.id, bonusHeal.id],
        prepared: [...source.prepared, reactionSpell.id, timedSpell.id, bonusHeal.id],
      })),
    },
  }));
  assert(
    engine.applyCommand(state, {
      kind: 'CastSpell',
      unitId: MAGE_ID,
      spellId: reactionSpell.id,
    }).reason === 'SPELL_CASTING_TIME_UNSUPPORTED',
    'reaction spell rejected',
  );
  assert(
    engine.applyCommand(state, {
      kind: 'CastSpell',
      unitId: MAGE_ID,
      spellId: timedSpell.id,
    }).reason === 'SPELL_DURATION_UNSUPPORTED',
    'non-instant spell rejected',
  );
  const bonusOption = optionFor(engine, state, bonusHeal.id);
  assert(bonusOption, 'bonus action spell legal');
  const bonusResult = engine.applyCommand(state, {
    kind: 'CastSpell',
    unitId: MAGE_ID,
    spellId: bonusHeal.id,
    slotLevel: 1,
    slotPoolId: 'class.wizard',
  });
  assert(bonusResult.accepted, `bonus spell accepted: ${bonusResult.reason}`);
  const mage = bonusResult.state.units.find((unit) => unit.id === MAGE_ID);
  assert(mage.economy.bonusAction === false && mage.economy.action === true, 'bonus action spent, action remains');
  assert(mage.economy.spellSlotUsed === true, 'slot use marked on turn');
  const blocked = engine.applyCommand(bonusResult.state, {
    kind: 'CastSpell',
    unitId: MAGE_ID,
    spellId: 'dnd_5e.spell.chromatic_orb',
    slotLevel: 1,
    slotPoolId: 'class.wizard',
    targets: ['npc.goblin'],
  });
  assert(!blocked.accepted && blocked.reason === 'SPELL_SLOT_USED_THIS_TURN', 'second slot spell blocked this turn');
  const cantrip = engine.applyCommand(bonusResult.state, {
    kind: 'CastSpell',
    unitId: MAGE_ID,
    spellId: 'dnd_5e.spell.fire_bolt',
    targets: ['npc.goblin'],
  });
  assert(cantrip.accepted, `cantrip still allowed after slot use: ${cantrip.reason}`);
}

// 8) 武器 Effect：seed 1 火焰长剑命中后附加火焰伤害
{
  const engine = makeEngine();
  let state = advanceTo(fresh(1), engine, HERO_ID);
  const move = engine.applyCommand(state, { kind: 'Move', unitId: HERO_ID, to: { x: 4, y: 5 } });
  assert(move.accepted, `fighter move accepted: ${move.reason}`);
  state = move.state;
  const attack = engine.applyCommand(state, { kind: 'Attack', unitId: HERO_ID, targetId: 'npc.goblin' });
  assert(attack.accepted, `fighter attack accepted: ${attack.reason}`);
  const fire = attack.events.find((event) => event.kind === 'DamageDealt' && event.damageType === 'fire');
  assert(fire && fire.amount >= 1, 'flaming_on_hit fire damage emitted');
  console.log('flaming weapon extra damage:', fire.amount);
}

// 9) 确定性：相同 seed/命令 => 相同 hash 与事件
{
  function run() {
    const engine = makeEngine();
    const state = advanceTo(fresh(), engine, MAGE_ID);
    const result = engine.applyCommand(state, {
      kind: 'CastSpell',
      unitId: MAGE_ID,
      spellId: 'dnd_5e.spell.fireball',
      sourceId: 'wizard',
      slotPoolId: 'class.wizard',
      slotLevel: 3,
      areaAim: { origin: { x: 9, y: 2, z: 1 } },
    });
    assert(result.accepted, `deterministic fireball accepted: ${result.reason}`);
    return { hash: hashState(result.state), events: JSON.stringify(result.events) };
  }
  const first = run();
  const second = run();
  assert(first.hash === second.hash, 'same hash across runs');
  assert(first.events === second.events, 'same event sequence across runs');
  console.log('SPELLCAST SMOKE OK', first.hash);
}
