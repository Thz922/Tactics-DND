// Effect 端到端观测冒烟（无测试框架）：
//   npm run smoke:effect
// 真实读取 packs/builtin/dnd_5e/effects，挂载到单位，验证 trigger 组合、伤害分段、heal 与确定性。
import { createEffectRegistry } from '../engine/core/effects/contract.ts';
import { createBattleEngine } from '../engine/core/loop/engine.ts';
import { registerProbe } from '../engine/core/probes/bus.ts';
import { loadBuiltinContent } from '../engine/content/pack-content.ts';
import { createDnd2024Ruleset } from '../engine/rulesets/dnd2024/index.ts';
import { attachEffect } from '../engine/rulesets/dnd2024/effects/attach.ts';
import { dnd2024Probes } from '../engine/rulesets/dnd2024/probes/index.ts';
import { createEncounter, GOBLIN_ID, HERO_ID } from '../engine/scenarios/demo-duel.ts';
import { EffectDefinitionSchema } from '../shared/effect.ts';
import { hashState } from '../shared/hash.ts';

function assert(condition, message) {
  if (!condition) {
    throw new Error(`EFFECT SMOKE FAILED: ${message}`);
  }
}

function parseEffect(raw) {
  return EffectDefinitionSchema.parse(raw);
}

function combineRegistry(base, definitions) {
  const extra = createEffectRegistry(definitions);
  return {
    get(id) {
      return extra.get(id) ?? base.get(id);
    },
    ids() {
      return [...new Set([...base.ids(), ...extra.ids()])].sort();
    },
  };
}

function attached(state, registry, effectId, ownerId, sourceId = null) {
  const result = attachEffect(state, registry, effectId, ownerId, sourceId);
  assert(result.ok, `attach ${effectId}: ${result.reason}`);
  return result.state;
}

function attackOnce(engine, state) {
  let next = state;
  const move = engine.applyCommand(next, { kind: 'Move', unitId: HERO_ID, to: { x: 5, y: 4 } });
  assert(move.accepted, `move rejected: ${move.reason ?? ''}`);
  next = move.state;
  const goblinPos = next.units.find((unit) => unit.id === GOBLIN_ID).position;
  const attack = engine.applyCommand(next, { kind: 'Attack', unitId: HERO_ID, target: goblinPos });
  assert(attack.accepted, `attack rejected: ${attack.reason ?? ''}`);
  return attack;
}

const content = loadBuiltinContent({ probes: dnd2024Probes });
const effects = content.effects;
const maps = content.maps;
const encounter = () => createEncounter(20261212, '2024', content);
const engineWith = (registry) =>
  createBattleEngine(createDnd2024Ruleset({ maps }), registry ? { effects: registry } : undefined);
assert(effects.ids().includes('dnd_5e.effect.flaming_on_hit'), 'builtin flaming_on_hit loaded');
assert(effects.ids().includes('dnd_5e.effect.fireball_bead'), 'builtin fireball_bead loaded');
assert(effects.ids().includes('dnd_5e.effect.cavalry_charge'), 'builtin cavalry_charge loaded');

// 1) 真实 pack Effect + Probe accumulator + 分段伤害
{
  const engine = engineWith(effects);
  let state = encounter();
  state = {
    ...state,
    units: state.units.map((unit) =>
      unit.id === GOBLIN_ID ? { ...unit, hp: 30, baseMaxHp: 30 } : unit,
    ),
  };
  const damageProbe = registerProbe(
    state,
    dnd2024Probes,
    'engine.probe.damageTakenSince',
    GOBLIN_ID,
    { unit: GOBLIN_ID, since: 'encounter', damageType: 'fire' },
  );
  assert(damageProbe.ok, `register damageTakenSince: ${damageProbe.reason}`);
  state = damageProbe.state;

  const attack = attackOnce(engine, state);
  const damageEvents = attack.events.filter((event) => event.kind === 'DamageDealt');
  assert(
    damageEvents.length === 2 &&
      damageEvents.every((event) => typeof event.damageType === 'string' && event.damageType.length > 0),
    `expected typed base + flaming damage, got ${JSON.stringify(damageEvents)}`,
  );
  const baseEvents = damageEvents.filter((event) => event.damageType === 'slashing');
  const fireEvents = damageEvents.filter((event) => event.damageType === 'fire');
  assert(baseEvents.length === 1, `expected one slashing base damage event, got ${baseEvents.length}`);
  assert(fireEvents.length === 1, `expected one fire damage event, got ${fireEvents.length}`);
  const triggered = attack.events.find((event) => event.kind === 'EffectTriggered');
  assert(
    triggered &&
      triggered.effectId === 'dnd_5e.effect.flaming_on_hit' &&
      triggered.effectName === 'Flaming' &&
      triggered.ownerId === HERO_ID &&
      triggered.sourceId === HERO_ID &&
      triggered.targetId === GOBLIN_ID,
    `EffectTriggered carries effect metadata: ${JSON.stringify(triggered)}`,
  );
  assert(
    attack.events.indexOf(triggered) < attack.events.indexOf(fireEvents[0]),
    'EffectTriggered is emitted before effect damage',
  );
  const goblin = attack.state.units.find((unit) => unit.id === GOBLIN_ID);
  assert(goblin, 'goblin exists');
  assert(goblin.hp === 30 - baseEvents[0].amount - fireEvents[0].amount, 'goblin hp matches damage events');
  const fireProbe = attack.state.probes.find(
    (probe) => probe.definitionId === 'engine.probe.damageTakenSince',
  );
  assert(fireProbe, 'damageTakenSince runtime exists');
  assert(JSON.stringify(fireProbe.state) !== '{"total":0}', 'probe observed fire damage');
  console.log('flaming_on_hit fire damage:', fireEvents[0]?.amount, 'goblin hp:', goblin.hp);
}

// 2) trigger all/any/not + probe comparison + 多段伤害 "1d6 + 2"
{
  const extra = parseEffect({
    kind: 'effect',
    schemaVersion: 9,
    id: 'demo.effect.multi_trigger_damage',
    version: 1,
    ruleset: '2024',
    name: 'Multi Trigger Damage',
    trigger: {
      op: 'all',
      args: [
        {
          op: 'any',
          args: [
            { event: 'AttackRolled', probe: 'engine.probe.isHit' },
            { event: 'AttackRolled', probe: 'engine.probe.isCritical' },
          ],
        },
        {
          event: 'AttackRolled',
          left: {
            probe: {
              id: 'engine.probe.hpPercent',
              args: { unit: { ref: '$target' } },
            },
          },
          cmp: 'lte',
          right: 100,
        },
        {
          op: 'not',
          arg: {
            event: 'AttackRolled',
            probe: {
              id: 'engine.probe.hasCondition',
              args: { unit: { ref: '$target' }, conditionId: 'demo.condition.prone' },
            },
          },
        },
      ],
    },
    actions: [
      {
        op: 'damage',
        target: { ref: '$target' },
        parts: [
          { damageType: 'slashing', amount: '1d6 + 2' },
          { damageType: 'fire', amount: '1d4' },
        ],
      },
    ],
  });
  const registry = combineRegistry(effects, [extra]);
  const engine = engineWith(registry);
  let state = encounter();
  state = {
    ...state,
    units: state.units.map((unit) =>
      unit.id === GOBLIN_ID
        ? { ...unit, hp: 50, baseMaxHp: 50 }
        : unit.id === HERO_ID
          ? { ...unit, effects: [] }
          : unit,
    ),
  };
  state = attached(state, registry, extra.id, HERO_ID, HERO_ID);
  const attack = attackOnce(engine, state);
  const damageEvents = attack.events.filter((event) => event.kind === 'DamageDealt');
  assert(
    damageEvents.length === 3 &&
      damageEvents.every((event) => typeof event.damageType === 'string' && event.damageType.length > 0),
    `expected base damage + two typed effect parts, got ${JSON.stringify(damageEvents)}`,
  );
  const baseEvent = damageEvents[0];
  const extraDamage = damageEvents.slice(1);
  const types = extraDamage.map((event) => event.damageType);
  assert(baseEvent.damageType === 'slashing', 'base weapon damage is typed slashing');
  assert(types.includes('slashing'), 'slashing part applied');
  assert(types.includes('fire'), 'fire part applied');
  const slashing = extraDamage.find((event) => event.damageType === 'slashing');
  assert(slashing && slashing.amount >= 3, '1d6+2 minimum damage is 3');
  console.log('multi-trigger parts:', extraDamage.map((e) => `${e.damageType}:${e.amount}`).join(', '));
}

// 3) heal + HealingDone
{
  const heal = parseEffect({
    kind: 'effect',
    schemaVersion: 9,
    id: 'demo.effect.hit_heal',
    version: 1,
    ruleset: '2024',
    name: 'Hit Heal',
    trigger: { event: 'AttackRolled', probe: 'engine.probe.isHit' },
    actions: [{ op: 'heal', target: { ref: '$self' }, amount: '2d4 + 2' }],
  });
  const registry = combineRegistry(effects, [heal]);
  const engine = engineWith(registry);
  let state = encounter();
  state = {
    ...state,
    units: state.units.map((unit) =>
      unit.id === GOBLIN_ID ? { ...unit, hp: 30, baseMaxHp: 30 } : unit,
    ),
  };
  state = attached(state, registry, heal.id, GOBLIN_ID, GOBLIN_ID);
  const attack = attackOnce(engine, state);
  const healed = attack.events.find((event) => event.kind === 'HealingDone');
  assert(healed, 'HealingDone emitted for goblin');
  assert(healed.amount > 0, 'goblin healed');
  console.log('healing event:', JSON.stringify(healed));
}

// 3.5) 零值伤害/治疗仍产生事件（0 点伤害与满血治疗）
{
  const zero = parseEffect({
    kind: 'effect',
    schemaVersion: 9,
    id: 'demo.effect.zero_result',
    version: 1,
    ruleset: '2024',
    name: 'Zero Result',
    trigger: { event: 'AttackRolled', probe: 'engine.probe.isHit' },
    actions: [
      {
        op: 'damage',
        target: { ref: '$target' },
        parts: [{ damageType: 'fire', amount: 0 }],
      },
      { op: 'heal', target: { ref: '$self' }, amount: 20 },
    ],
  });
  const registry = combineRegistry(effects, [zero]);
  const engine = engineWith(registry);
  let state = encounter();
  state = {
    ...state,
    units: state.units.map((unit) =>
      unit.id === GOBLIN_ID ? { ...unit, hp: 50, baseMaxHp: 50 } : unit,
    ),
  };
  state = attached(state, registry, zero.id, HERO_ID, HERO_ID);
  const attack = attackOnce(engine, state);
  const zeroDamage = attack.events.find(
    (event) => event.kind === 'DamageDealt' && event.damageType === 'fire',
  );
  assert(zeroDamage && zeroDamage.amount === 0, 'zero-value damage still emits DamageDealt');
  const zeroHeal = attack.events.find(
    (event) => event.kind === 'HealingDone' && event.targetId === HERO_ID,
  );
  assert(
    zeroHeal && zeroHeal.amount === 0,
    'healing at full HP still emits HealingDone with amount 0',
  );
  const goblin = attack.state.units.find((unit) => unit.id === GOBLIN_ID);
  const priorDamage = attack.events
    .slice(0, attack.events.indexOf(zeroDamage))
    .reverse()
    .find((event) => event.kind === 'DamageDealt');
  assert(
    !priorDamage || priorDamage.hpAfter === zeroDamage.hpAfter,
    'zero-value damage leaves target HP unchanged',
  );
  assert(goblin, 'goblin exists after zero-result attack');
  console.log('zero events:', JSON.stringify({ zeroDamage, zeroHeal }));
}

// 4) 引用/目标失败 -> EffectSkipped，不抛异常
{
  const broken = parseEffect({
    kind: 'effect',
    schemaVersion: 9,
    id: 'demo.effect.broken_target',
    version: 1,
    ruleset: '2024',
    name: 'Broken Target',
    trigger: { event: 'AttackRolled', probe: 'engine.probe.isHit' },
    actions: [
      {
        op: 'damage',
        target: { ref: '$args.missing' },
        parts: [{ damageType: 'force', amount: '1' }],
      },
    ],
  });
  const registry = combineRegistry(effects, [broken]);
  const engine = engineWith(registry);
  let state = encounter();
  state = attached(state, registry, broken.id, HERO_ID, HERO_ID);
  const attack = attackOnce(engine, state);
  const skipped = attack.events.find((event) => event.kind === 'EffectSkipped');
  assert(skipped, 'EffectSkipped emitted for broken target');
  assert(
    !attack.events.some((event) => event.kind === 'EffectTriggered'),
    'failing effect does not emit EffectTriggered',
  );
  console.log('expected skip:', skipped.reason);
}

// 5) 确定性：相同 seed / 挂载 / 命令 -> 相同 hash 与事件序列
function deterministicRun() {
  const engine = engineWith(effects);
  let state = encounter();
  const attack = attackOnce(engine, state);
  return { hash: hashState(attack.state), events: JSON.stringify(attack.events) };
}
const first = deterministicRun();
const second = deterministicRun();
assert(first.hash === second.hash, 'same hash across runs');
assert(first.events === second.events, 'same event sequence across runs');
console.log('EFFECT SMOKE OK', first.hash);
