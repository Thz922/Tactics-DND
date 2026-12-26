// 状态效果（condition）冒烟：
//   npm run smoke:conditions
// 覆盖内容加载/校验、级别切换、stacking、修正投影、条件规则、时限、Probe、VSM、致盲视野与确定性。
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createBattleEngine } from '../engine/core/loop/engine.ts';
import { resolveProbe } from '../engine/core/probes/bus.ts';
import { createConditionRegistry } from '../engine/core/conditions/contract.ts';
import { loadBuiltinContent } from '../engine/content/pack-content.ts';
import {
  ConditionLoadError,
  loadConditionDefinitionsFromDirectory,
} from '../engine/content/condition-loader.ts';
import { createDnd2024Ruleset } from '../engine/rulesets/dnd2024/index.ts';
import {
  applyCondition,
  changeConditionLevel,
  removeCondition,
  tickConditionDurations,
} from '../engine/rulesets/dnd2024/conditions/mutations.ts';
import { derivedSheetFor } from '../engine/rulesets/dnd2024/derive/index.ts';
import { dnd2024Probes } from '../engine/rulesets/dnd2024/probes/index.ts';
import { checkSpellComponents } from '../engine/rulesets/dnd2024/spells/vsm.ts';
import { computePartyVisibility } from '../engine/rulesets/dnd2024/visibility/sight.ts';
import { projectFogEvents } from '../engine/rulesets/dnd2024/visibility/project.ts';
import { createEncounterStartFromCampaign } from '../engine/scenarios/campaign-encounter.ts';
import { ConditionDefinitionSchema, conditionViewOf } from '../shared/condition.ts';
import { hashState } from '../shared/hash.ts';
import { GameStateSchema } from '../shared/state.ts';

function assert(condition, message) {
  if (!condition) {
    throw new Error(`CONDITIONS SMOKE FAILED: ${message}`);
  }
}

const content = loadBuiltinContent({ probes: dnd2024Probes });
const engine = createBattleEngine(
  createDnd2024Ruleset({
    maps: content.maps,
    spells: content.spells,
    effects: content.effects,
    conditions: content.conditions,
    areaEffects: content.areaEffects,
    items: content.items,
    characters: content.characters,
  }),
  { effects: content.effects },
);

const PERMANENT = { kind: 'permanent', remaining: null };
const UNTIL_DISPELLED = { kind: 'untilDispelled', remaining: null };

function freshCampaign(id = 'dnd_5e.campaign.goblin_warren', seed = 20261212) {
  return createEncounterStartFromCampaign(seed, '2024', content, id).state;
}

function activate(state, unitId) {
  return {
    ...state,
    order: [unitId, ...state.order.filter((id) => id !== unitId)],
    activeIndex: 0,
    phase: 'turn',
    pending: [],
    units: state.units.map((unit) =>
      unit.id === unitId && 'economy' in unit
        ? {
            ...unit,
            economy: {
              action: true,
              bonusAction: true,
              reaction: true,
              movementFt: unit.speed.walk,
              spellSlotUsed: false,
            },
          }
        : unit,
    ),
  };
}

function unitOf(state, id) {
  const unit = state.units.find((entry) => entry.id === id);
  if (!unit) {
    throw new Error(`missing unit ${id}`);
  }
  return unit;
}

function sheetOf(state, id) {
  return derivedSheetFor(unitOf(state, id), {
    conditions: content.conditions,
    items: content.items,
    effects: content.effects,
    characters: content.characters,
  });
}

function apply(state, unitId, conditionId, extra = {}) {
  const result = applyCondition(state, content.conditions, {
    targetId: unitId,
    conditionId,
    sourceId: null,
    duration: UNTIL_DISPELLED,
    ...extra,
  });
  assert(result.ok, `apply ${conditionId}: ${result.reason}`);
  return result;
}

// 1) 内容与加载校验
{
  assert(
    content.conditions.ids().join(',') ===
      [
        'dnd_5e.condition.blinded',
        'dnd_5e.condition.burning',
        'dnd_5e.condition.exhaustion',
        'dnd_5e.condition.paralyzed',
        'dnd_5e.condition.poisoned',
        'dnd_5e.condition.restrained',
      ].join(','),
    'six sample conditions loaded',
  );
  const exhaustion = content.conditions.get('dnd_5e.condition.exhaustion');
  assert(exhaustion && exhaustion.levels.length === 6, 'exhaustion has 6 levels');
  assert(exhaustion.levels.every((level, index) => level.level === index + 1), 'exhaustion levels are consecutive');
  const view = conditionViewOf(exhaustion);
  assert(view.maxLevel === 6 && view.levelNames[0] === 'Exhaustion 1', 'condition view projects levels');

  const invalidLevels = { ...exhaustion, levels: [{ ...exhaustion.levels[0], level: 2 }] };
  assert(!ConditionDefinitionSchema.safeParse(invalidLevels).success, 'non-consecutive levels rejected');
  const instantDuration = { ...exhaustion, defaultDuration: { kind: 'instant' } };
  assert(!ConditionDefinitionSchema.safeParse(instantDuration).success, 'instant defaultDuration rejected');
  const badLevel = {
    ...exhaustion,
    defaultLevel: 7,
  };
  assert(!ConditionDefinitionSchema.safeParse(badLevel).success, 'defaultLevel above maxLevel rejected');

  assert(loadConditionDefinitionsFromDirectory(join(tmpdir(), 'tactics-dnd-missing-conditions')).length === 0, 'missing conditions directory loads empty');

  const dir = mkdtempSync(join(tmpdir(), 'tactics-dnd-conditions-'));
  try {
    writeFileSync(
      join(dir, 'bad.json'),
      JSON.stringify({
        kind: 'condition',
        schemaVersion: 9,
        id: 'test.condition.bad_probe',
        version: 1,
        ruleset: '2024',
        name: 'Bad Probe',
        levels: [
          {
            level: 1,
            modifiers: [],
            rules: [
              {
                id: 'r',
                trigger: { event: 'TurnEnded', probe: 'engine.probe.nope' },
                actions: [{ op: 'removeCondition', target: { ref: '$self' }, conditionId: 'test.condition.bad_probe' }],
              },
            ],
          },
        ],
      }),
    );
    let rejected = false;
    try {
      loadConditionDefinitionsFromDirectory(dir, { probes: dnd2024Probes });
    } catch (error) {
      rejected = error instanceof ConditionLoadError && error.errors.some((entry) => entry.includes('unknown probe'));
    }
    assert(rejected, 'condition loader rejects unknown trigger probe');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// 2) 施加/改级/移除、stacking、修正投影与 Probe
{
  let state = freshCampaign();
  const actorId = state.order[state.activeIndex];
  const baseSheet = sheetOf(state, actorId);
  const baseWalk = baseSheet.speed.walk.final;
  const baseAttack = Object.values(baseSheet.attacks)[0].final;

  let applied = apply(state, actorId, 'dnd_5e.condition.exhaustion');
  state = applied.state;
  assert(applied.events.length === 1 && applied.events[0].kind === 'ConditionApplied', 'first apply emits ConditionApplied');
  assert(applied.events[0].level === 1 && applied.events[0].maxLevel === 6, 'applied event carries level metadata');
  let instance = unitOf(state, actorId).conditions.find((entry) => entry.conditionId === 'dnd_5e.condition.exhaustion');
  assert(instance && instance.level === 1 && instance.modifiers.length === 4, 'exhaustion level 1 has four modifiers');
  let sheet = sheetOf(state, actorId);
  assert(sheet.speed.walk.final === baseWalk - 5, 'level 1 exhaustion reduces speed by 5');
  assert(Object.values(sheet.attacks)[0].final === baseAttack - 2, 'level 1 exhaustion reduces attack by 2');
  assert(sheet.conditions.length === 1 && sheet.conditions[0].level === 1 && sheet.conditions[0].levelName === 'Exhaustion 1', 'derived sheet projects condition');
  const probeLevel = resolveProbe(dnd2024Probes, state, 'engine.probe.conditionLevel', {
    unit: actorId,
    conditionId: 'dnd_5e.condition.exhaustion',
  });
  assert(probeLevel.ok && probeLevel.value === 1, 'conditionLevel probe returns current level');
  const probeHas = resolveProbe(dnd2024Probes, state, 'engine.probe.hasCondition', {
    unit: actorId,
    conditionId: 'dnd_5e.condition.exhaustion',
  });
  assert(probeHas.ok && probeHas.value === true, 'hasCondition probe sees applied condition');

  // stacking add: 1 + 1 -> 2
  applied = apply(state, actorId, 'dnd_5e.condition.exhaustion');
  state = applied.state;
  assert(applied.events[0]?.kind === 'ConditionLevelChanged' && applied.events[0].fromLevel === 1 && applied.events[0].toLevel === 2, 'add stacking emits ConditionLevelChanged');
  sheet = sheetOf(state, actorId);
  assert(sheet.speed.walk.final === baseWalk - 10, 'level 2 exhaustion swaps to level 2 modifiers');

  // change level set / add / clamp / zero removes
  let changed = changeConditionLevel(state, content.conditions, {
    targetId: actorId,
    conditionId: 'dnd_5e.condition.exhaustion',
    mode: 'set',
    value: 6,
  });
  assert(changed.ok && changed.events[0]?.kind === 'ConditionLevelChanged' && changed.events[0].toLevel === 6, 'set level 6');
  state = changed.state;
  changed = changeConditionLevel(state, content.conditions, {
    targetId: actorId,
    conditionId: 'dnd_5e.condition.exhaustion',
    mode: 'add',
    value: 5,
  });
  assert(changed.ok && changed.events.length === 0, 'add level clamps at maxLevel without event');
  changed = changeConditionLevel(state, content.conditions, {
    targetId: actorId,
    conditionId: 'dnd_5e.condition.exhaustion',
    mode: 'add',
    value: -1,
  });
  assert(changed.ok && changed.events[0]?.toLevel === 5, 'negative add lowers level');
  state = changed.state;
  changed = changeConditionLevel(state, content.conditions, {
    targetId: actorId,
    conditionId: 'dnd_5e.condition.exhaustion',
    mode: 'set',
    value: 0,
  });
  assert(changed.ok && changed.events[0]?.kind === 'ConditionRemoved' && changed.events[0].reason === 'level_zero', 'level zero removes condition');
  state = changed.state;
  assert(unitOf(state, actorId).conditions.length === 0, 'condition removed from unit');
  assert(state.conditionSeq === 1, 'conditionSeq incremented once per instance');
  const missing = changeConditionLevel(state, content.conditions, {
    targetId: actorId,
    conditionId: 'dnd_5e.condition.exhaustion',
    mode: 'set',
    value: 2,
  });
  assert(!missing.ok && missing.reason.startsWith('CONDITION_NOT_FOUND'), 'changing missing condition fails');

  const restrained = apply(state, actorId, 'dnd_5e.condition.restrained');
  assert(sheetOf(restrained.state, actorId).speed.walk.final === 0, 'restrained sets walk speed 0');
  const removed = removeCondition(restrained.state, content.conditions, {
    targetId: actorId,
    conditionId: 'dnd_5e.condition.restrained',
  });
  assert(removed.ok && removed.events[0]?.kind === 'ConditionRemoved', 'removeCondition emits ConditionRemoved');
  assert(sheetOf(removed.state, actorId).speed.walk.final === baseWalk, 'speed restores after removal');
  const removedAgain = removeCondition(removed.state, content.conditions, {
    targetId: actorId,
    conditionId: 'dnd_5e.condition.restrained',
  });
  assert(removedAgain.ok && removedAgain.events.length === 0, 'removeCondition is idempotent');

  // replace / max / ignore stacking via custom definitions
  const parseCondition = (id, mode) =>
    ConditionDefinitionSchema.parse({
      kind: 'condition',
      schemaVersion: 9,
      id,
      version: 1,
      ruleset: '2024',
      name: id,
      levels: [{ level: 1, modifiers: [], rules: [] }, { level: 2, modifiers: [], rules: [] }],
      stacking: { mode },
    });
  const customFill = [
    parseCondition('test.condition.max_stack', 'max'),
    parseCondition('test.condition.ignore_stack', 'ignore'),
  ];
  const customRegistry = createConditionRegistry([
    ...content.conditions.ids().map((id) => content.conditions.get(id)),
    ...customFill,
  ]);
  let start = removed.state;
  let maxRes = applyCondition(start, customRegistry, {
    targetId: actorId,
    conditionId: 'test.condition.max_stack',
    sourceId: null,
    level: 1,
    duration: PERMANENT,
  });
  maxRes = applyCondition(maxRes.state, customRegistry, {
    targetId: actorId,
    conditionId: 'test.condition.max_stack',
    sourceId: null,
    level: 2,
    duration: PERMANENT,
  });
  assert(maxRes.state.units.find((u) => u.id === actorId).conditions.find((c) => c.conditionId === 'test.condition.max_stack')?.level === 2, 'max stacking keeps higher level');
  maxRes = applyCondition(maxRes.state, customRegistry, {
    targetId: actorId,
    conditionId: 'test.condition.max_stack',
    sourceId: null,
    level: 1,
    duration: PERMANENT,
  });
  assert(maxRes.events.length === 1 && maxRes.state.units.find((u) => u.id === actorId).conditions.find((c) => c.conditionId === 'test.condition.max_stack')?.level === 2, 'max stacking does not lower level');
  let ignoreRes = applyCondition(start, customRegistry, {
    targetId: actorId,
    conditionId: 'test.condition.ignore_stack',
    sourceId: null,
    level: 1,
    duration: PERMANENT,
  });
  ignoreRes = applyCondition(ignoreRes.state, customRegistry, {
    targetId: actorId,
    conditionId: 'test.condition.ignore_stack',
    sourceId: null,
    level: 2,
    duration: PERMANENT,
  });
  assert(ignoreRes.events.length === 0 && ignoreRes.state.units.find((u) => u.id === actorId).conditions.find((c) => c.conditionId === 'test.condition.ignore_stack')?.level === 1, 'ignore stacking leaves existing instance unchanged');
}

// 3) 时限递减与到期
{
  let state = freshCampaign();
  const actorId = state.order[state.activeIndex];
  let result = apply(state, actorId, 'dnd_5e.condition.poisoned', {
    duration: { kind: 'turns', remaining: 2 },
  });
  state = result.state;
  const poisoned = () => unitOf(state, actorId).conditions.find((c) => c.conditionId === 'dnd_5e.condition.poisoned');
  assert(poisoned()?.duration.remaining === 2, 'turn duration starts at 2');
  const roundTick = tickConditionDurations(state, content.conditions, { kind: 'round' });
  assert(roundTick.events.length === 0 && roundTick.state.units.find((u) => u.id === actorId).conditions[0].duration.remaining === 2, 'round boundary does not tick turn duration');
  const turnTick = tickConditionDurations(state, content.conditions, { kind: 'turn' });
  assert(turnTick.events.length === 0 && turnTick.state.units.find((u) => u.id === actorId).conditions[0].duration.remaining === 1, 'turn boundary decrements remaining');
  state = turnTick.state;
  const expired = tickConditionDurations(state, content.conditions, { kind: 'turn' });
  assert(expired.events.length === 1 && expired.events[0].kind === 'ConditionRemoved' && expired.events[0].reason === 'expired', 'expiry emits ConditionRemoved expired');
  assert(expired.state.units.find((u) => u.id === actorId).conditions.length === 0, 'expired condition removed');

  // round duration via engine TurnEnded / RoundEnded is covered by direct tick semantics
  let roundState = apply(freshCampaign(), freshCampaign().order[0], 'dnd_5e.condition.poisoned', {
    duration: { kind: 'rounds', remaining: 1 },
  }).state;
  const actorRound = roundState.order[roundState.activeIndex];
  const roundExpired = tickConditionDurations(roundState, content.conditions, { kind: 'round' });
  assert(roundExpired.events.some((e) => e.kind === 'ConditionRemoved' && e.unitId === actorRound && e.reason === 'expired'), 'round duration expires on RoundEnded tick');
}

// 4) 条件规则：每级规则、概率/事件驱动改级与 Probe 移除
{
  // burning 2 -> 1 -> removed, with fire damage each owner TurnEnded
  let state = freshCampaign();
  const actorId = state.order[state.activeIndex];
  state = apply(state, actorId, 'dnd_5e.condition.burning', { level: 2 }).state;
  const hpStart = unitOf(state, actorId).hp;
  let ended = engine.applyCommand(state, { kind: 'EndTurn', unitId: actorId });
  assert(ended.accepted, `burning EndTurn accepted: ${ended.reason}`);
  const firstDamage = ended.events.find((e) => e.kind === 'DamageDealt' && e.targetId === actorId && e.damageType === 'fire');
  assert(firstDamage && firstDamage.amount >= 1 && firstDamage.amount <= 6, 'burning level 2 deals 1d6 fire at TurnEnded');
  assert(unitOf(ended.state, actorId).hp === hpStart - firstDamage.amount, 'burning damage reduces HP');
  assert(unitOf(ended.state, actorId).conditions.find((c) => c.conditionId === 'dnd_5e.condition.burning')?.level === 1, 'burning level 2 drops to level 1');
  assert(ended.events.some((e) => e.kind === 'ConditionLevelChanged' && e.toLevel === 1), 'level change event emitted');

  let beforeSecond = activate(ended.state, actorId);
  let endedAgain = engine.applyCommand(beforeSecond, { kind: 'EndTurn', unitId: actorId });
  assert(endedAgain.accepted, 'second burning EndTurn accepted');
  const secondDamage = endedAgain.events.find((e) => e.kind === 'DamageDealt' && e.targetId === actorId && e.damageType === 'fire');
  assert(secondDamage && secondDamage.amount >= 1 && secondDamage.amount <= 4, 'burning level 1 deals 1d4 fire');
  assert(!unitOf(endedAgain.state, actorId).conditions.some((c) => c.conditionId === 'dnd_5e.condition.burning'), 'burning level 1 removes itself after damage');
  assert(endedAgain.events.some((e) => e.kind === 'ConditionRemoved' && e.conditionId === 'dnd_5e.condition.burning' && e.reason === 'level_zero'), 'burning removal event');

  // Probe-driven self removal: conditionLevel >= 1 at TurnEnded
  const probeCondition = ConditionDefinitionSchema.parse({
    kind: 'condition',
    schemaVersion: 9,
    id: 'test.condition.probe_remove',
    version: 1,
    ruleset: '2024',
    name: 'Probe Remove',
    levels: [
      {
        level: 1,
        modifiers: [],
        rules: [
          {
            id: 'probe_check',
            trigger: {
              op: 'all',
              args: [
                {
                  event: 'TurnEnded',
                  left: { ref: '$event.unitId' },
                  cmp: 'eq',
                  right: { ref: '$self' },
                },
                {
                  event: 'TurnEnded',
                  left: {
                    probe: {
                      id: 'engine.probe.conditionLevel',
                      args: { unit: { ref: '$self' }, conditionId: 'test.condition.probe_remove' },
                    },
                  },
                  cmp: 'gte',
                  right: 1,
                },
              ],
            },
            actions: [
              {
                op: 'removeCondition',
                target: { ref: '$self' },
                conditionId: 'test.condition.probe_remove',
              },
            ],
          },
        ],
      },
    ],
  });
  const probeRegistry = createConditionRegistry([
    ...content.conditions.ids().map((id) => content.conditions.get(id)),
    probeCondition,
  ]);
  const probeEngine = createBattleEngine(
    createDnd2024Ruleset({
      maps: content.maps,
      spells: content.spells,
      effects: content.effects,
      conditions: probeRegistry,
      areaEffects: content.areaEffects,
      items: content.items,
      characters: content.characters,
    }),
    { effects: content.effects },
  );
  let probeState = freshCampaign();
  const probeActor = probeState.order[probeState.activeIndex];
  const probeApplied = applyCondition(probeState, probeRegistry, {
    targetId: probeActor,
    conditionId: 'test.condition.probe_remove',
    sourceId: null,
    duration: PERMANENT,
  });
  assert(probeApplied.ok, 'probe condition applied');
  const probeEnd = probeEngine.applyCommand(probeApplied.state, {
    kind: 'EndTurn',
    unitId: probeActor,
  });
  assert(probeEnd.accepted, 'probe condition EndTurn accepted');
  assert(!unitOf(probeEnd.state, probeActor).conditions.some((c) => c.conditionId === 'test.condition.probe_remove'), 'probe-driven condition removes itself');
  assert(probeEnd.events.some((e) => e.kind === 'ConditionRemoved' && e.conditionId === 'test.condition.probe_remove'), 'probe-driven removal event');
}

// 5) VSM 与失明视野
{
  const state = freshCampaign();
  const mageId = 'pc.mage';
  const mage = unitOf(state, mageId);
  const spell = content.spells.get('dnd_5e.spell.darkness');
  assert(spell, 'darkness spell loaded');
  const paralyzed = apply(state, mageId, 'dnd_5e.condition.paralyzed');
  const vsm = checkSpellComponents(unitOf(paralyzed.state, mageId), spell);
  assert(!vsm.ok && vsm.reason === 'VSM_VERBAL_BLOCKED', 'paralyzed blocks verbal spell components');
  const restored = removeCondition(paralyzed.state, content.conditions, {
    targetId: mageId,
    conditionId: 'dnd_5e.condition.paralyzed',
  });
  assert(restored.ok && checkSpellComponents(unitOf(restored.state, mageId), spell).ok, 'removing paralysis restores VSM');
  void mage;

  const map = content.maps.get(state.map.id);
  assert(map, 'campaign map available');
  const openCount = computePartyVisibility(state, map, content.conditions, content.areaEffects).cells.length;
  let blindedState = state;
  for (const unit of blindedState.units.filter((entry) => entry.faction === 'party' && entry.status === 'active')) {
    const r = apply(blindedState, unit.id, 'dnd_5e.condition.blinded');
    blindedState = r.state;
  }
  const blindVisibility = computePartyVisibility(blindedState, map, content.conditions, content.areaEffects);
  assert(blindVisibility.cells.length < openCount, 'blinding all party observers reduces visible cells');
  assert(
    blindedState.units
      .filter((entry) => entry.faction === 'party')
      .every((unit) =>
        blindVisibility.cells.some(
          (cell) =>
            cell.x === unit.position.x &&
            cell.y === unit.position.y &&
            cell.z === (unit.position.z ?? 1) &&
            cell.coverage >= 1,
        ),
      ),
    'blind party members still know their own cells',
  );

  // fogEvents projects condition events for observed units only
  const partyId = state.units.find((entry) => entry.faction === 'party').id;
  const hiddenEnemy = state.units.find(
    (entry) => entry.faction !== 'party' && !state.fog.visibleUnitIds.includes(entry.id),
  );
  if (hiddenEnemy) {
    const mk = (unitId) => ({
      kind: 'ConditionApplied',
      unitId,
      instanceId: 'condition:99',
      conditionId: 'dnd_5e.condition.blinded',
      conditionName: 'Blinded',
      level: 1,
      maxLevel: 1,
      levelName: 'Blinded',
      sourceId: null,
      duration: { kind: 'untilDispelled', remaining: null },
    });
    const projected = projectFogEvents(state, state, [mk(partyId), mk(hiddenEnemy.id)]);
    assert(projected.length === 1 && projected[0].unitId === partyId, 'hidden enemy condition events are projected out');
  }
}

// 6) schema、确定性与重复运行
{
  const run = () => {
    let state = freshCampaign();
    const actorId = state.order[state.activeIndex];
    state = apply(state, actorId, 'dnd_5e.condition.exhaustion').state;
    state = apply(state, actorId, 'dnd_5e.condition.exhaustion').state;
    state = apply(state, actorId, 'dnd_5e.condition.restrained').state;
    const ended = engine.applyCommand(state, { kind: 'EndTurn', unitId: actorId });
    assert(ended.accepted, 'determinism run EndTurn accepted');
    return { state: ended.state, events: JSON.stringify(ended.events), hash: hashState(ended.state) };
  };
  const first = run();
  const second = run();
  assert(first.hash === second.hash && first.events === second.events, 'condition run is deterministic');
  GameStateSchema.parse(first.state);
}

console.log('CONDITIONS SMOKE OK');
