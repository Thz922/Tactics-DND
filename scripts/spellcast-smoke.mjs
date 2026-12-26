// 主战斗施法端到端冒烟（无测试框架）：
//   npm run smoke:spellcast
// 验证 CastSpell、环位、VSM、目标/区域、攻击/豁免、升环、确定性、负例与武器 Effect。
import { createSpellRegistry } from '../engine/core/spells/contract.ts';
import { resolveScalingSteps } from '../engine/core/dice/index.ts';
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
      items: content.items,
      characters: content.characters,
    }),
    { effects: content.effects },
  );
}

function fresh(seed = 20261212) {
  return createEncounterFromCampaign(seed, '2024', content, CAMPAIGN_ID);
}

function posOf(state, unitId) {
  const unit = state.units.find((entry) => entry.id === unitId);
  if (!unit) throw new Error(`missing unit ${unitId}`);
  return unit.position;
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

function slotFor(option, slotLevel, poolId = undefined) {
  return option?.slotOptions.find(
    (slot) =>
      slot.slotLevel === slotLevel && (poolId === undefined || slot.poolId === poolId),
  );
}

function customSpell(raw) {
  return SpellDefinitionSchema.parse({
    kind: 'spell',
    schemaVersion: 9,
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
      'dnd_5e.spell.acid_splash,dnd_5e.spell.blight,dnd_5e.spell.chromatic_orb,dnd_5e.spell.cure_wounds,dnd_5e.spell.darkness,dnd_5e.spell.fire_bolt,dnd_5e.spell.fireball,dnd_5e.spell.gust_of_wind,dnd_5e.spell.healing_word,dnd_5e.spell.ignite_floor,dnd_5e.spell.inflict_wounds,dnd_5e.spell.magic_missile,dnd_5e.spell.mass_healing_word,dnd_5e.spell.poison_spray,dnd_5e.spell.radiant_dart,dnd_5e.spell.sacred_flame,dnd_5e.spell.scorching_cone,dnd_5e.spell.shatter,dnd_5e.spell.sorcerous_bolt',
    'nineteen sample spells loaded',
  );
  const state = fresh();
  const mage = state.units.find((unit) => unit.id === MAGE_ID);
  const hero = state.units.find((unit) => unit.id === HERO_ID);
  assert(mage && hero, 'mage and fighter spawned');
  assert(mage.spellcasting && mage.spellcasting.slots.length === 1, 'mage spell slots initialized');
  const pool = mage.spellcasting.slots[0];
  assert(pool.classId === 'wizard' && pool.levels.every((level) => level.used === 0), 'slots start unused');
  assert(mage.spellcasting.sources[0].prepared.length === 7, 'mage prepared spells');
  assert(
    hero.effects.some((effect) => effect.effectId === 'dnd_5e.effect.flaming_on_hit'),
    'flaming longsword effect attached at encounter start',
  );
  assert(state.units.filter((unit) => unit.contentId === 'dnd_5e.unit.goblin').length === 3, 'three enemies');

  const engine = makeEngine();
  const mageState = advanceTo(state, engine, MAGE_ID);
  const options = engine.legal(mageState).spellOptions;
  assert(options.some((option) => option.spellId === 'dnd_5e.spell.fire_bolt' && option.available), 'fire bolt legal');
  const fireballOptions = options.filter((option) => option.spellId === 'dnd_5e.spell.fireball');
  assert(fireballOptions.length === 1, 'one grouped option per spell/source (no duplicate upcast cards)');
  const fireball = fireballOptions[0];
  assert(fireball && fireball.areaOrigins.length > 0, 'fireball legal area origins computed');
  assert(
    fireball.slotOptions.length === 1 &&
      fireball.slotOptions[0].slotLevel === 3 &&
      fireball.slotOptions[0].upcast === 0 &&
      fireball.slotOptions[0].available,
    'fireball slotOptions only contains legal level 3 slot',
  );
  assert(
    fireball.description && fireball.baseLevel === 3 && fireball.school === 'evocation',
    'spell option projects description/baseLevel/school',
  );
  assert(
    fireball.components.verbal &&
      fireball.components.somatic &&
      fireball.components.materialText &&
      fireball.duration.kind === 'instant' &&
      fireball.concentration === false,
    'spell option projects components/duration',
  );
  assert(
    fireball.area &&
      fireball.area.shape === 'sphere' &&
      fireball.area.radiusFt === 20 &&
      fireball.area.affects === 'all' &&
      fireball.area.originKind === 'selected' &&
      fireball.area.axisMode === null &&
      fireball.area.metric === 'euclidean' &&
      fireball.targeting.rangeFt === 150,
    'spell option projects area constraints',
  );
  assert(
    fireball.effectKind === 'harm' &&
      fireball.rangeCells.length === 0 &&
      fireball.areaCandidates.includes('npc.goblin') &&
      fireball.targets.length === 0,
    'area spell projects harm kind/candidates and no unit range cells',
  );
  assert(
    fireball.resolution?.kind === 'save' &&
      fireball.resolution.ability === 'dex' &&
      fireball.resolution.onSuccess === 'half',
    'spell option projects save resolution',
  );
  const fireBolt = options.find(
    (option) => option.spellId === 'dnd_5e.spell.fire_bolt' && option.available,
  );
  assert(fireBolt?.resolution?.kind === 'attack', 'spell option projects attack resolution');
  assert(
    fireBolt.slotOptions.length === 1 &&
      fireBolt.slotOptions[0].slotLevel === 0 &&
      fireBolt.slotOptions[0].upcast === 0,
    'cantrip slotOptions uses level 0 upcast 0',
  );
  const magePosition = mageState.units.find((unit) => unit.id === MAGE_ID).position;
  assert(
    fireBolt.effectKind === 'harm' &&
      fireBolt.rangeCells.some(
        (cell) => cell.x === magePosition.x && cell.y === magePosition.y,
      ) &&
      fireBolt.areaCandidates.length === 0,
    'unit spell projects range footprint (including self cell) and empty area candidates',
  );
  const cureOption = options.find((option) => option.spellId === 'dnd_5e.spell.cure_wounds');
  assert(
    cureOption &&
      cureOption.effectKind === 'heal' &&
      cureOption.rangeCells.length > 0,
    'heal spell projects effectKind=heal and range cells',
  );
  const orb = options.find((option) => option.spellId === 'dnd_5e.spell.chromatic_orb');
  assert(
    orb && orb.slotOptions.some((slot) => slot.slotLevel === 2 && slot.upcast === 1),
    'upcast count projected in slotOptions',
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
    aims: [posOf(state, targetId)],
  });
  assert(result.accepted, `fire bolt accepted: ${result.reason}`);
  assert(result.events.some((event) => event.kind === 'SpellCast'), 'SpellCast emitted');
  const spellAttack = result.events.find((event) => event.kind === 'SpellAttackRolled');
  assert(spellAttack, 'SpellAttackRolled emitted');
  assert(
    Array.isArray(spellAttack.bonusBreakdown) &&
      spellAttack.bonusBreakdown.length > 0 &&
      spellAttack.bonusBreakdown.every(
        (entry) => typeof entry.label === 'string' && entry.label.length > 0,
      ),
    'SpellAttackRolled carries labeled bonusBreakdown',
  );
  assert(
    spellAttack.bonusBreakdown.reduce((sum, entry) => sum + entry.value, 0) ===
      spellAttack.total - spellAttack.d20,
    'SpellAttackRolled bonusBreakdown sums to total - d20',
  );
  assert(
    spellAttack.bonusBreakdown.some((entry) => entry.label.includes('调整值')),
    'spell attack bonus breakdown includes ability modifier',
  );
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
    const option = optionFor(engine, state, 'dnd_5e.spell.chromatic_orb');
    const slot = slotFor(option, 2, 'class.wizard');
    assert(option && slot && slot.available, 'chromatic orb level 2 slot option');
    assert(slot.upcast === 1, 'level 2 chromatic orb reports upcast 1');
    const targetId = option.targets.find((id) => id.includes('goblin'));
    const result = engine.applyCommand(state, {
      kind: 'CastSpell',
      unitId: MAGE_ID,
      spellId: 'dnd_5e.spell.chromatic_orb',
      sourceId: option.sourceId ?? undefined,
      slotPoolId: slot.poolId ?? undefined,
      slotLevel: slot.slotLevel,
      aims: [posOf(state, targetId)],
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
  const option = optionFor(engine, state, 'dnd_5e.spell.cure_wounds');
  const slot = slotFor(option, 1);
  assert(option && option.targets.includes(MAGE_ID), 'self is a legal cure wounds target');
  assert(slot && slot.available, 'cure wounds level 1 slot available');
  const result = engine.applyCommand(state, {
    kind: 'CastSpell',
    unitId: MAGE_ID,
    spellId: 'dnd_5e.spell.cure_wounds',
    sourceId: option.sourceId ?? undefined,
    slotPoolId: slot.poolId ?? undefined,
    slotLevel: slot.slotLevel,
    aims: [posOf(state, MAGE_ID)],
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
  const option = optionFor(engine, state, 'dnd_5e.spell.fireball');
  const slot = slotFor(option, 3, 'class.wizard');
  assert(option && slot && slot.available, 'fireball level 3 slot option');
  const result = engine.applyCommand(state, {
    kind: 'CastSpell',
    unitId: MAGE_ID,
    spellId: 'dnd_5e.spell.fireball',
    sourceId: option.sourceId ?? undefined,
    slotPoolId: slot.poolId ?? undefined,
    slotLevel: slot.slotLevel,
    areaAim: { origin: { x: 9, y: 2, z: 1 } },
  });
  assert(result.accepted, `fireball accepted: ${result.reason}`);
  const cast = result.events.find((event) => event.kind === 'SpellCast');
  assert(cast && cast.area && cast.area.radiusFt === 20, 'SpellCast carries area snapshot');
  assert(
    cast &&
      cast.spellName === 'Fireball' &&
      cast.areaOrigin?.x === 9 &&
      cast.areaOrigin?.y === 2 &&
      cast.areaCells.length > 0,
    'SpellCast carries spellName, areaOrigin and areaCells for animation',
  );
  const saves = result.events.filter((event) => event.kind === 'SavingThrowRolled');
  assert(saves.length >= 2, `expected at least two saves, got ${saves.length}`);
  for (const save of saves) {
    assert(
      Array.isArray(save.bonusBreakdown) &&
        save.bonusBreakdown.every(
          (entry) => typeof entry.label === 'string' && entry.label.length > 0,
        ),
      'SavingThrowRolled carries labeled bonusBreakdown',
    );
    assert(
      save.bonusBreakdown.reduce((sum, entry) => sum + entry.value, 0) ===
        save.total - save.d20,
      'SavingThrowRolled bonusBreakdown sums to total - d20',
    );
  }
  assert(
    saves.some((save) => save.bonusBreakdown.length > 0),
    'saving throw bonus breakdown populated',
  );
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

// 5.1) 自然 1 必定大失败：无论加值使总值达到 AC/DC，攻击不命中、豁免失败
{
  const engine = makeEngine();
  const seed = 9; // fresh() 后首次 d20 掷出 1（RNG counter 5）

  let attackState = advanceTo(fresh(seed), engine, MAGE_ID);
  attackState = patchUnit(attackState, MAGE_ID, (unit) => ({
    ...unit,
    abilities: { ...unit.abilities, int: 100 },
  }));
  const bolt = optionFor(engine, attackState, 'dnd_5e.spell.fire_bolt');
  assert(bolt, 'fire bolt option for natural 1 test');
  const boltTarget = bolt.targets.find((id) => id.includes('goblin'));
  assert(boltTarget, 'fire bolt target for natural 1 test');
  const boltResult = engine.applyCommand(attackState, {
    kind: 'CastSpell',
    unitId: MAGE_ID,
    spellId: 'dnd_5e.spell.fire_bolt',
    sourceId: bolt.sourceId ?? undefined,
    aims: [posOf(attackState, boltTarget)],
  });
  assert(boltResult.accepted, `natural 1 fire bolt accepted: ${boltResult.reason}`);
  const spellRoll = boltResult.events.find((event) => event.kind === 'SpellAttackRolled');
  assert(spellRoll && spellRoll.d20 === 1, 'seed 9 yields natural 1 on spell attack');
  assert(spellRoll.total >= spellRoll.ac, 'spell attack modifier pushes natural 1 total to AC or higher');
  assert(
    spellRoll.hit === false && spellRoll.critical === false,
    'spell attack natural 1 always misses regardless of modifiers',
  );

  let saveState = advanceTo(fresh(seed), engine, MAGE_ID);
  saveState = {
    ...saveState,
    units: saveState.units.map((unit) =>
      unit.id !== MAGE_ID && 'abilities' in unit
        ? { ...unit, abilities: { ...unit.abilities, dex: 100 } }
        : unit,
    ),
  };
  const fireballOption = optionFor(engine, saveState, 'dnd_5e.spell.fireball');
  const fireballSlot = slotFor(fireballOption, 3, 'class.wizard');
  assert(fireballOption && fireballSlot, 'fireball option for natural 1 save test');
  const saveResult = engine.applyCommand(saveState, {
    kind: 'CastSpell',
    unitId: MAGE_ID,
    spellId: 'dnd_5e.spell.fireball',
    sourceId: fireballOption.sourceId ?? undefined,
    slotPoolId: fireballSlot.poolId ?? undefined,
    slotLevel: fireballSlot.slotLevel,
    areaAim: { origin: { x: 9, y: 2, z: 1 } },
  });
  assert(saveResult.accepted, `natural 1 fireball accepted: ${saveResult.reason}`);
  const fumbleSave = saveResult.events.find(
    (event) => event.kind === 'SavingThrowRolled' && event.d20 === 1,
  );
  assert(fumbleSave, 'seed 9 fireball includes a natural 1 saving throw');
  assert(
    fumbleSave.total >= fumbleSave.dc,
    'saving throw modifier pushes natural 1 total to DC or higher',
  );
  assert(
    fumbleSave.success === false,
    'natural 1 saving throw fails regardless of modifiers',
  );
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
  const noSlotsOrb = engine
    .legal(noSlots)
    .spellOptions.find((option) => option.spellId === 'dnd_5e.spell.chromatic_orb');
  assert(
    noSlotsOrb &&
      !noSlotsOrb.available &&
      noSlotsOrb.slotOptions.every((slot) => !slot.available && slot.disabledReason === 'NO_SLOT'),
    'spell with exhausted slots remains listed with disabled slotOptions',
  );
  const target = engine.legal(baseState).spellOptions.find((option) => option.targeting.kind === 'unit' && option.targets.some((id) => id.includes('goblin'))).targets.find((id) => id.includes('goblin'));
  const targetAim = posOf(baseState, target);
  rejectUnchanged('no slot', noSlots, {
    kind: 'CastSpell',
    unitId: MAGE_ID,
    spellId: 'dnd_5e.spell.chromatic_orb',
    slotLevel: 1,
    aims: [targetAim],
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
    aims: [targetAim],
  }, 'SPELL_NOT_PREPARED');

  rejectUnchanged('out of range', baseState, {
    kind: 'CastSpell',
    unitId: MAGE_ID,
    spellId: 'dnd_5e.spell.cure_wounds',
    slotLevel: 1,
    slotPoolId: 'class.wizard',
    aims: [posOf(baseState, 'npc.goblin')],
  }, 'OUT_OF_RANGE');

  rejectUnchanged('invalid area origin', baseState, {
    kind: 'CastSpell',
    unitId: MAGE_ID,
    spellId: 'dnd_5e.spell.fireball',
    slotLevel: 3,
    slotPoolId: 'class.wizard',
    areaAim: {},
  }, 'AREA_AIM_REQUIRED');

  const noFreeHands = patchUnit(baseState, MAGE_ID, (unit) => ({
    ...unit,
    equipment: unit.equipment.map((item) => ({ ...item, hands: 2 })),
  }));
  rejectUnchanged('no free hand', noFreeHands, {
    kind: 'CastSpell',
    unitId: MAGE_ID,
    spellId: 'dnd_5e.spell.fire_bolt',
    aims: [targetAim],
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
    aims: [targetAim],
  }, 'SLOT_POOL_REQUIRED');
  const poolOption = engine
    .legal(twoPools)
    .spellOptions.find((option) => option.spellId === 'dnd_5e.spell.chromatic_orb');
  const levelOnePools = poolOption?.slotOptions.filter((slot) => slot.slotLevel === 1) ?? [];
  assert(
    poolOption &&
      levelOnePools.length === 2 &&
      levelOnePools.every((slot) => slot.available && slot.poolId !== null),
    'both pools exposed as slotOptions of one spell option',
  );

  const heroState = advanceTo(fresh(), engine, HERO_ID);
  const heroLegal = engine.legal(heroState);
  assert(heroLegal.spellOptions.length === 0, 'non-caster has no spell options');
  rejectUnchanged('no spellcasting', heroState, {
    kind: 'CastSpell',
    unitId: HERO_ID,
    spellId: 'dnd_5e.spell.fire_bolt',
    aims: [posOf(heroState, 'npc.goblin')],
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
  const timedCast = engine.applyCommand(state, {
    kind: 'CastSpell',
    unitId: MAGE_ID,
    spellId: timedSpell.id,
  });
  assert(timedCast.accepted, `non-instant spell accepted: ${timedCast.reason}`);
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
    aims: [posOf(bonusResult.state, 'npc.goblin')],
  });
  assert(!blocked.accepted && blocked.reason === 'SPELL_SLOT_USED_THIS_TURN', 'second slot spell blocked this turn');
  const cantrip = engine.applyCommand(bonusResult.state, {
    kind: 'CastSpell',
    unitId: MAGE_ID,
    spellId: 'dnd_5e.spell.fire_bolt',
    aims: [posOf(bonusResult.state, 'npc.goblin')],
  });
  assert(cantrip.accepted, `cantrip still allowed after slot use: ${cantrip.reason}`);
}

// 7.5) 升环数目作为伤害/治疗计算参数（ScalingContext.upcast 与 $spell.upcast）
{
  const scaled = resolveScalingSteps(
    { metric: 'slotLevel', perStep: '1d6' },
    { spellLevel: 1, slotLevel: 3, casterLevel: 5, upcast: 2 },
  );
  assert(scaled.ok && scaled.steps === 2, 'resolveScalingSteps accepts explicit upcast parameter');

  const upcastBonusSpell = customSpell({
    id: 'test.spell.upcast_bonus',
    name: 'Upcast Bonus',
    level: 1,
    school: 'evocation',
    castingTime: { kind: 'action', count: 1 },
    components: { verbal: false, somatic: false, material: null },
    targeting: { kind: 'self' },
    duration: { kind: 'instant' },
    effects: [
      {
        id: 'heal',
        actions: [
          {
            op: 'heal',
            target: { ref: '$self' },
            amount: { base: '1', bonus: { ref: '$spell.upcast' } },
          },
        ],
      },
    ],
  });
  const engine = makeEngine(registryWith([upcastBonusSpell]));
  const withSpell = (state) =>
    patchUnit(state, MAGE_ID, (unit) => ({
      ...unit,
      hp: 1,
      spellcasting: {
        ...unit.spellcasting,
        sources: unit.spellcasting.sources.map((source) => ({
          ...source,
          known: [...source.known, upcastBonusSpell.id],
          prepared: [...source.prepared, upcastBonusSpell.id],
        })),
      },
    }));
  const base = advanceTo(withSpell(fresh()), engine, MAGE_ID);
  const option = optionFor(engine, base, upcastBonusSpell.id);
  assert(option && slotFor(option, 2, 'class.wizard')?.upcast === 1, 'custom spell level 2 upcast ready');
  const cast2 = engine.applyCommand(base, {
    kind: 'CastSpell',
    unitId: MAGE_ID,
    spellId: upcastBonusSpell.id,
    slotLevel: 2,
    slotPoolId: 'class.wizard',
  });
  assert(cast2.accepted, `upcast bonus spell accepted: ${cast2.reason}`);
  const healed2 = cast2.events.find((event) => event.kind === 'HealingDone');
  assert(healed2 && healed2.amount === 2, `$spell.upcast adds 1 on level 2 cast, got ${healed2?.amount}`);

  const cast1 = engine.applyCommand(base, {
    kind: 'CastSpell',
    unitId: MAGE_ID,
    spellId: upcastBonusSpell.id,
    slotLevel: 1,
    slotPoolId: 'class.wizard',
  });
  assert(cast1.accepted, `base level bonus spell accepted: ${cast1.reason}`);
  const healed1 = cast1.events.find((event) => event.kind === 'HealingDone');
  assert(healed1 && healed1.amount === 1, `$spell.upcast is 0 at base level, got ${healed1?.amount}`);
}

// 7.6) aimed 锥形：区域几何投影与候选 POI（角度由客户端发送）
{
  const coneSpell = customSpell({
    id: 'test.spell.aimed_cone',
    name: 'Aimed Cone',
    level: 1,
    school: 'evocation',
    castingTime: { kind: 'action', count: 1 },
    components: { verbal: true, somatic: true, material: null },
    targeting: {
      kind: 'area',
      area: {
        shape: 'cone',
        origin: { kind: 'selected', selected: { ref: '$args.point' } },
        affects: 'all',
        rangeFt: 30,
        lengthFt: 15,
        axisDeg: 'aimed',
        spreadDeg: 53,
      },
    },
    duration: { kind: 'instant' },
    effects: [
      {
        id: 'damage',
        actions: [
          {
            op: 'damage',
            target: { ref: '$self' },
            parts: [{ damageType: 'fire', amount: { base: '1d6' } }],
          },
        ],
      },
    ],
  });
  const coneEngine = makeEngine(registryWith([coneSpell]));
  const withCone = patchUnit(fresh(), MAGE_ID, (unit) => ({
    ...unit,
    spellcasting: {
      ...unit.spellcasting,
      sources: unit.spellcasting.sources.map((source) => ({
        ...source,
        known: [...source.known, coneSpell.id],
        prepared: [...source.prepared, coneSpell.id],
      })),
    },
  }));
  const coneState = advanceTo(withCone, coneEngine, MAGE_ID);
  const coneOption = optionFor(coneEngine, coneState, coneSpell.id);
  assert(coneOption, 'aimed cone option available');
  assert(
    coneOption.area?.shape === 'cone' &&
      coneOption.area.axisMode === 'aimed' &&
      coneOption.area.axisDeg === null &&
      coneOption.area.lengthFt === 15 &&
      coneOption.area.spreadDeg === 53,
    'cone area geometry projects aimed axis/spread/length',
  );
  const mage = coneState.units.find((unit) => unit.id === MAGE_ID);
  assert(
    coneOption.areaOrigins.length > 0 &&
      coneOption.areaOrigins.every(
        (cell) =>
          Math.max(Math.abs(cell.x - mage.position.x), Math.abs(cell.y - mage.position.y)) * 5 <= 30,
      ),
    'aimed cone legal origins are range cells independent of client angle',
  );
}

// 8) 武器 Effect：seed 1 火焰长剑命中后附加火焰伤害
{
  const engine = makeEngine();
  let state = advanceTo(fresh(1), engine, HERO_ID);
  const move = engine.applyCommand(state, { kind: 'Move', unitId: HERO_ID, to: { x: 4, y: 5 } });
  assert(move.accepted, `fighter move accepted: ${move.reason}`);
  state = move.state;

  const legal = engine.legal(state);
  const sword = legal.attackOptions.find(
    (option) => option.actionId === 'action.dnd_5e.item.flaming_longsword',
  );
  assert(sword, 'flaming longsword appears in attackOptions');
  assert(
    sword.rangeCells.length === 8 &&
      !sword.rangeCells.some((cell) => cell.x === 4 && cell.y === 5),
    'attack option rangeCells covers melee neighbors and excludes actor cell',
  );
  assert(
    sword.damage.dice.count === 1 &&
      sword.damage.dice.faces === 8 &&
      sword.damage.bonus === 3 &&
      sword.damage.type === 'slashing',
    'attack option projects damage dice/bonus/type',
  );
  assert(sword.rangeFt === 5 && sword.kind === 'melee', 'attack option projects range/kind');
  assert(
    sword.attackBonus.final === 6 && Number.isInteger(sword.attackBonus.final),
    'attack option projects attack bonus',
  );
  assert(sword.properties.includes('versatile'), 'attack option projects weapon properties');
  assert(
    sword.effects.some((effect) => effect.name === 'Flaming'),
    'attack option projects attached effect',
  );
  assert(sword.targets.includes('npc.goblin'), 'attack option projects legal targets');
  assert(
    sword.available && legal.attackTargets.includes('npc.goblin'),
    'legacy attackTargets stays compatible with default weapon',
  );

  const goblinPosition = posOf(state, 'npc.goblin');
  const wrongAction = engine.applyCommand(state, {
    kind: 'Attack',
    unitId: HERO_ID,
    target: goblinPosition,
    actionId: 'action.missing',
  });
  assert(
    !wrongAction.accepted && wrongAction.reason === 'UNKNOWN_ACTION',
    'unknown actionId rejected',
  );

  const attack = engine.applyCommand(state, {
    kind: 'Attack',
    unitId: HERO_ID,
    target: goblinPosition,
    actionId: sword.actionId,
  });
  assert(attack.accepted, `fighter attack accepted: ${attack.reason}`);
  const fire = attack.events.find((event) => event.kind === 'DamageDealt' && event.damageType === 'fire');
  assert(fire && fire.amount >= 1, 'flaming_on_hit fire damage emitted');
  console.log('flaming weapon extra damage:', fire.amount);

  // 额外构造一把长射程动作，验证不同武器选项有各自合法目标且按 actionId 结算。
  const actor = state.units.find((unit) => unit.id === HERO_ID);
  const baseAction = actor.actions.find((action) => action.attack !== null);
  assert(baseAction, 'fighter has base weapon action');
  const extraState = patchUnit(state, HERO_ID, (unit) => ({
    ...unit,
    actions: [
      ...unit.actions,
      {
        ...baseAction,
        id: 'action.test.longbow',
        name: 'Test Longbow',
        attack: { ...baseAction.attack, kind: 'ranged', method: 'ranged', rangeFt: 120, damageDice: { count: 1, faces: 6 } },
      },
    ],
  }));
  const extraLegal = engine.legal(extraState);
  const longbow = extraLegal.attackOptions.find((option) => option.actionId === 'action.test.longbow');
  assert(longbow && longbow.rangeFt === 120, 'second weapon option projected');
  assert(
    longbow.targets.length >= sword.targets.length && longbow.targets.includes('npc.goblin'),
    'per-action legal targets computed from its own range',
  );
  const longbowAttack = engine.applyCommand(extraState, {
    kind: 'Attack',
    unitId: HERO_ID,
    target: posOf(extraState, 'npc.goblin'),
    actionId: longbow.actionId,
  });
  assert(longbowAttack.accepted, `selected weapon attack accepted: ${longbowAttack.reason}`);
  const rolled = longbowAttack.events.find((event) => event.kind === 'AttackRolled');
  assert(rolled, 'selected weapon emits AttackRolled');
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
