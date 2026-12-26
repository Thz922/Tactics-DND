// Probe 端到端观测冒烟（无测试框架）：
//   npm run smoke:probe
// 验证注册/派发/求值/重置/失败不抛出/确定性。
import { createDnd2024Engine } from '../engine/rulesets/dnd2024/api.ts';
import { dnd2024Probes } from '../engine/rulesets/dnd2024/probes/index.ts';
import { loadBuiltinContent } from '../engine/content/pack-content.ts';
import { createEncounter, GOBLIN_ID, HERO_ID } from '../engine/scenarios/demo-duel.ts';
import { registerProbe, resolveProbe } from '../engine/core/probes/bus.ts';
import { hashState } from '../shared/hash.ts';

const content = loadBuiltinContent({ probes: dnd2024Probes });
const engine = createDnd2024Engine(content.maps);

function applyCommand(state, command) {
  return engine.applyCommand(state, command);
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(`PROBE SMOKE FAILED: ${message}`);
  }
}

function must(result, label) {
  assert(result.ok, `${label}: ${result.reason}`);
  return result;
}

function resolveNumber(state, definitionId, args, ownerId) {
  const result = must(
    resolveProbe(dnd2024Probes, state, definitionId, args, ownerId ? { ownerId } : {}),
    `${definitionId} resolve`,
  );
  assert(typeof result.value === 'number', `${definitionId} should return number`);
  return result.value;
}

function runScenario() {
  let state = createEncounter(20261212, '2024', content);

  // 只读 query / computed
  assert(
    must(
      resolveProbe(dnd2024Probes, state, 'engine.probe.abilityMod', {
        unit: HERO_ID,
        ability: 'str',
      }),
      'abilityMod',
    ).value === 3,
    'hero STR modifier should be +3',
  );
  assert(
    must(resolveProbe(dnd2024Probes, state, 'engine.probe.attackBonus', { unit: HERO_ID }), 'attackBonus')
      .value === 6,
    'hero attack bonus should be +6 (flaming longsword)',
  );
  assert(
    must(resolveProbe(dnd2024Probes, state, 'engine.probe.distance', { a: HERO_ID, b: GOBLIN_ID }), 'distance')
      .value === 15,
    'initial distance should be 15ft',
  );
  assert(
    must(resolveProbe(dnd2024Probes, state, 'engine.probe.isActiveTurn', { unit: HERO_ID }), 'isActiveTurn')
      .value === true,
    'hero should be active initially',
  );
  assert(
    must(resolveProbe(dnd2024Probes, state, 'engine.probe.hpPercent', { unit: GOBLIN_ID }), 'hpPercent')
      .value === 100,
    'goblin starts at 100%',
  );

  // 注册事件监听 accumulator（每次注册都基于上一步状态）
  const attach = (definitionId, ownerId, args) => {
    const entry = must(registerProbe(state, dnd2024Probes, definitionId, ownerId, args), `register ${definitionId}`);
    state = entry.state;
  };
  attach('engine.probe.movedSince', HERO_ID, { unit: HERO_ID, since: 'turnStart' });
  attach('engine.probe.damageTakenSince', GOBLIN_ID, { unit: GOBLIN_ID, since: 'roundStart' });
  attach('engine.probe.timesAttackedThisRound', GOBLIN_ID, { unit: GOBLIN_ID });
  assert(state.probes.length === 3, 'three runtime probes attached');

  // 移动：movedSince 累积
  let result = applyCommand(state, { kind: 'Move', unitId: HERO_ID, to: { x: 5, y: 4 } });
  assert(result.accepted, `move rejected: ${result.reason ?? ''}`);
  state = result.state;
  const moved = resolveNumber(state, 'engine.probe.movedSince', { unit: HERO_ID, since: 'turnStart' }, HERO_ID);
  assert(moved > 0, 'movedSince should increase after move');
  console.log('movedSince after move:', moved);

  // 攻击：damageTakenSince / timesAttackedThisRound 累积
  const goblinPos = state.units.find((unit) => unit.id === GOBLIN_ID).position;
  result = applyCommand(state, { kind: 'Attack', unitId: HERO_ID, target: goblinPos });
  assert(result.accepted, `attack rejected: ${result.reason ?? ''}`);
  state = result.state;
  const damage = resolveNumber(
    state,
    'engine.probe.damageTakenSince',
    { unit: GOBLIN_ID, since: 'roundStart' },
    GOBLIN_ID,
  );
  const attacked = resolveNumber(
    state,
    'engine.probe.timesAttackedThisRound',
    { unit: GOBLIN_ID },
    GOBLIN_ID,
  );
  assert(damage > 0, 'damageTakenSince should increase after hit');
  assert(attacked === 1, 'timesAttackedThisRound should be 1');
  console.log('damageTakenSince / timesAttackedThisRound:', damage, attacked);

  // 结束当前回合（不重置 roundStart 探针）
  result = applyCommand(state, { kind: 'EndTurn', unitId: HERO_ID });
  assert(result.accepted, `end hero rejected: ${result.reason ?? ''}`);
  state = result.state;
  assert(
    resolveNumber(state, 'engine.probe.damageTakenSince', { unit: GOBLIN_ID, since: 'roundStart' }, GOBLIN_ID) === damage,
    'damageTakenSince persists within the round',
  );

  // 其余单位结束回合并轮回：RoundStarted 重置 round 探针；Hero 的 TurnStarted 重置 turn 探针
  let guard = 0;
  while (state.phase === 'turn' && (state.round === 1 || state.order[state.activeIndex] !== HERO_ID)) {
    const actorId = state.order[state.activeIndex];
    assert(actorId, 'active actor exists');
    result = applyCommand(state, { kind: 'EndTurn', unitId: actorId });
    assert(result.accepted, `end turn rejected for ${actorId}: ${result.reason ?? ''}`);
    state = result.state;
    guard += 1;
    assert(guard < 20, 'round should wrap back to hero');
  }
  assert(state.round > 1, 'round advanced');
  assert(
    resolveNumber(state, 'engine.probe.damageTakenSince', { unit: GOBLIN_ID, since: 'roundStart' }, GOBLIN_ID) === 0,
    'damageTakenSince should reset on RoundStarted',
  );
  assert(
    resolveNumber(state, 'engine.probe.timesAttackedThisRound', { unit: GOBLIN_ID }, GOBLIN_ID) === 0,
    'timesAttackedThisRound should reset on RoundStarted',
  );
  assert(
    resolveNumber(state, 'engine.probe.movedSince', { unit: HERO_ID, since: 'turnStart' }, HERO_ID) === 0,
    'movedSince should reset on hero TurnStarted',
  );
  console.log('probes after round wrap:', JSON.stringify(state.probes));

  // 注册失败不抛异常
  const badDef = registerProbe(state, dnd2024Probes, 'engine.probe.unknown', HERO_ID, {});
  assert(!badDef.ok, 'unknown definition should fail registration');
  const badArgs = registerProbe(state, dnd2024Probes, 'engine.probe.damageTakenSince', HERO_ID, {});
  assert(!badArgs.ok, 'invalid args should fail registration');
  const wrongKind = registerProbe(state, dnd2024Probes, 'engine.probe.hp', HERO_ID, { unit: HERO_ID });
  assert(!wrongKind.ok, 'query probe cannot be registered as runtime');

  return { state, hash: hashState(state) };
}

const first = runScenario();
const second = runScenario();
assert(first.hash === second.hash, 'same seed/commands must produce same hash');
assert(JSON.stringify(first.state.probes) === JSON.stringify(second.state.probes), 'same probes state');

// 未知定义在事件派发中被跳过并产出 ProbeSkipped，不抛异常
{
  let state = createEncounter(20261212, '2024', content);
  const forged = {
    ...state,
    probes: [
      {
        id: 'probe:99',
        definitionId: 'engine.probe.unknown',
        ownerId: HERO_ID,
        args: {},
        state: { total: 0 },
        expiresAt: null,
      },
    ],
    probeSeq: 99,
  };
  const result = applyCommand(forged, { kind: 'Move', unitId: HERO_ID, to: { x: 5, y: 4 } });
  assert(result.accepted, 'forged probe command should still be accepted');
  assert(
    result.events.some((event) => event.kind === 'ProbeSkipped'),
    'unknown probe should emit ProbeSkipped',
  );
}

console.log('PROBE SMOKE OK', first.hash);
