// 战斗动画加载、事件元数据与纯几何/注册表冒烟（无测试框架）：
//   npm run smoke:animation
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { loadAnimationDefinitionsFromDirectory, AnimationLoadError } from '../engine/content/animation-loader.ts';
import { loadBuiltinContent } from '../engine/content/pack-content.ts';
import { createBattleEngine } from '../engine/core/loop/engine.ts';
import { createDnd2024Ruleset } from '../engine/rulesets/dnd2024/index.ts';
import { dnd2024Probes } from '../engine/rulesets/dnd2024/probes/index.ts';
import { createEncounter, GOBLIN_ID, HERO_ID } from '../engine/scenarios/demo-duel.ts';
import { createEncounterFromCampaign } from '../engine/scenarios/campaign-encounter.ts';
import { AnimationDefinitionSchema } from '../shared/animation.ts';
import {
  animationForSource,
  createAnimationRegistry,
} from '../src/animations/registry.ts';
import {
  DEFAULT_ATTACK_DURATION_MS,
  DEFAULT_ATTACK_PHASE_MS,
  DEFAULT_ATTACK_RAY_WIDTH_PX,
  DEFAULT_ATTACK_RESULT_AT,
  defaultAttackColor,
  defaultAttackRayProgress,
  defaultAttackRaySegment,
  resolveDefaultAttackTarget,
} from '../src/animations/defaultAttack.ts';
import {
  resolveAnchorPoints,
  sampleProjectilePoint,
} from '../src/animations/geometry.ts';

function assert(condition, message) {
  if (!condition) {
    throw new Error(`ANIMATION SMOKE FAILED: ${message}`);
  }
}

const content = loadBuiltinContent({ probes: dnd2024Probes });

// 1) 示例动画加载/绑定/触发引用
{
  const ids = content.animations.map((definition) => definition.id);
  assert(
    ids.join(',') ===
      'dnd_5e:animation.generic_impact,dnd_5e:animation.magic_missile,dnd_5e:animation.magic_missile_impact',
    `expected three built-in animations, got ${ids.join(',')}`,
  );
  const registry = createAnimationRegistry(content.animations);
  const missile = animationForSource(registry, 'spell', 'dnd_5e.spell.magic_missile');
  assert(missile?.id === 'dnd_5e:animation.magic_missile', 'magic missile animation binding resolves');
  assert(missile.resultAt === 0.64 && missile.durationMs === 760, 'magic missile timing metadata');
  const projectile = missile.layers.find((layer) => layer.type === 'projectile');
  assert(
    projectile &&
      projectile.easing === 'easeIn' &&
      projectile.trail?.lengthPx === 76 &&
      projectile.shards?.count === 16,
    'magic missile uses accelerated curved projectile with trail and triangle shards',
  );
  assert(
    missile.triggers?.some(
      (trigger) =>
        trigger.animation === 'dnd_5e:animation.magic_missile_impact' && trigger.at === 0.64,
    ),
    'magic missile triggers impact child animation at result progress',
  );
  const unbound = animationForSource(registry, 'spell', 'dnd_5e.spell.fire_bolt');
  assert(
    unbound === undefined,
    'unbound spell has no bound animation and is routed to the default ray',
  );
  const effectFallback = animationForSource(registry, 'effect', 'dnd_5e.effect.flaming_on_hit');
  assert(
    effectFallback === undefined,
    'unbound effect has no bound animation and is routed to the default ray',
  );
  assert(
    registry.get('dnd_5e:animation.generic_impact')?.id === 'dnd_5e:animation.generic_impact',
    'generic impact asset remains available for explicit reference',
  );
}

// 2) 坏定义被 loader 拒绝（trigger 指向未知动画 / schema 错误）
{
  const temp = mkdtempSync(join(tmpdir(), 'tactical5e-animation-'));
  try {
    writeFileSync(
      join(temp, 'broken.json'),
      JSON.stringify({
        formatVersion: 1,
        id: 'demo:animation.broken',
        durationMs: 300,
        resultAt: 0.5,
        layers: [
          {
            type: 'ring',
            start: 0,
            end: 0.5,
            at: { at: 'caster' },
            radiusFromPx: 4,
            radiusToPx: 16,
            color: '#ffffff',
            widthPx: 2,
          },
        ],
        triggers: [{ at: 0.5, animation: 'demo:animation.missing' }],
      }),
    );
    let threw = false;
    try {
      loadAnimationDefinitionsFromDirectory(temp);
    } catch (error) {
      threw = error instanceof AnimationLoadError;
    }
    assert(threw, 'loader rejects animation with unknown trigger target');
    assert(
      !AnimationDefinitionSchema.safeParse({
        formatVersion: 1,
        id: 'demo:animation.bad_layer',
        durationMs: 300,
        layers: [
          {
            type: 'ring',
            start: 0.8,
            end: 0.2,
            at: { at: 'caster' },
            radiusFromPx: 4,
            radiusToPx: 16,
            color: '#ffffff',
            widthPx: 2,
          },
        ],
      }).success,
      'schema rejects layer end <= start',
    );
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

// 3) 事件元数据：SpellCast 名称/区域格点、EffectTriggered 名称与顺序
{
  const engine = createBattleEngine(
    createDnd2024Ruleset({
      maps: content.maps,
      spells: content.spells,
      effects: content.effects,
      items: content.items,
      characters: content.characters,
    }),
    { effects: content.effects },
  );
  const activate = (state, unitId) => ({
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
  });
  const missileState = activate(
    createEncounterFromCampaign(5, '2024', content, 'dnd_5e.campaign.muster_field_betrayal'),
    'pc.milk_d',
  );
  const missile = engine.applyCommand(missileState, {
    kind: 'CastSpell',
    unitId: 'pc.milk_d',
    spellId: 'dnd_5e.spell.magic_missile',
    slotLevel: 1,
    slotPoolId: 'class.sorcerer',
    sourceId: 'sorcerer',
    targets: ['npc.infantry_1', 'npc.infantry_2', 'npc.infantry_3'],
  });
  assert(missile.accepted, `magic missile accepted: ${missile.reason}`);
  const cast = missile.events.find((event) => event.kind === 'SpellCast');
  assert(
    cast &&
      cast.spellName === 'Magic Missile' &&
      cast.areaOrigin === null &&
      cast.areaCells.length === 0,
    'magic missile SpellCast carries English name and empty area geometry',
  );
  assert(
    missile.events.filter((event) => event.kind === 'DamageDealt').length === 3,
    'magic missile emits three damage events grouped after SpellCast',
  );

  // Fireball area cells / origin
  {
    const goblinEngine = engine;
    let state = createEncounterFromCampaign(
      20261212,
      '2024',
      content,
      'dnd_5e.campaign.goblin_warren',
    );
    let guard = 0;
    while (
      state.phase === 'turn' &&
      state.order[state.activeIndex] !== 'pc.mage' &&
      guard < 40
    ) {
      const actorId = state.order[state.activeIndex];
      const turn = goblinEngine.applyCommand(state, { kind: 'EndTurn', unitId: actorId });
      assert(turn.accepted, 'advance to mage');
      state = turn.state;
      guard += 1;
    }
    const fireball = goblinEngine.applyCommand(state, {
      kind: 'CastSpell',
      unitId: 'pc.mage',
      spellId: 'dnd_5e.spell.fireball',
      slotLevel: 3,
      slotPoolId: 'class.wizard',
      sourceId: 'wizard',
      areaAim: { origin: { x: 9, y: 2, z: 1 } },
    });
    assert(fireball.accepted, `fireball accepted: ${fireball.reason}`);
    const areaCast = fireball.events.find((event) => event.kind === 'SpellCast');
    assert(
      areaCast &&
        areaCast.spellName === 'Fireball' &&
        areaCast.areaOrigin?.x === 9 &&
        areaCast.areaOrigin?.y === 2 &&
        areaCast.areaCells.length > 0 &&
        areaCast.areaCells.some((cell) => cell.x === 9 && cell.y === 2),
      'area SpellCast carries areaOrigin and covered areaCells',
    );
  }

  // Flaming on-hit: EffectTriggered with effectName before fire damage
  {
    let duel = createEncounter(20261212, '2024', content);
    duel = {
      ...duel,
      units: duel.units.map((unit) =>
        unit.id === GOBLIN_ID ? { ...unit, hp: 30, baseMaxHp: 30 } : unit,
      ),
    };
    const move = engine.applyCommand(duel, {
      kind: 'Move',
      unitId: HERO_ID,
      to: { x: 5, y: 4 },
    });
    assert(move.accepted, `move accepted: ${move.reason}`);
    const attack = engine.applyCommand(move.state, {
      kind: 'Attack',
      unitId: HERO_ID,
      targetId: GOBLIN_ID,
    });
    assert(attack.accepted, `attack accepted: ${attack.reason}`);
    const triggered = attack.events.find((event) => event.kind === 'EffectTriggered');
    assert(
      triggered &&
        triggered.effectName === 'Flaming' &&
        triggered.ownerId === HERO_ID &&
        triggered.sourceId === HERO_ID &&
        triggered.targetId === GOBLIN_ID,
      `EffectTriggered carries effect name and owners: ${JSON.stringify(triggered)}`,
    );
    const fireIndex = attack.events.findIndex(
      (event) => event.kind === 'DamageDealt' && event.damageType === 'fire',
    );
    assert(
      fireIndex > attack.events.indexOf(triggered),
      'EffectTriggered is emitted before the effect damage event',
    );
  }
}

// 4) 纯几何：锚点、上下文、加速曲线、多目标扇出
{
  const context = {
    source: { unitId: 'u1', x: 10, y: 20 },
    targets: [
      { unitId: 'u2', x: 110, y: 20 },
      { unitId: 'u3', x: 110, y: 80 },
    ],
    poi: { x: 60, y: 60 },
    cells: [
      { x: 50, y: 50 },
      { x: 70, y: 50 },
      { x: 50, y: 70 },
    ],
    objects: [{ id: 'o1', objectId: 'dnd_5e.object.chest', x: 40, y: 40 }],
    orientationDeg: 0,
    grid: { width: 12, height: 12, tileFt: 5, cellPx: 48 },
  };
  assert(resolveAnchorPoints({ at: 'caster' }, context)[0]?.x === 10, 'caster anchor');
  assert(
    resolveAnchorPoints({ at: 'target', index: 1 }, context)[0]?.x === 110 &&
      resolveAnchorPoints({ at: 'target', index: 1 }, context)[0]?.y === 80,
    'indexed target anchor',
  );
  assert(resolveAnchorPoints({ at: 'targets' }, context).length === 2, 'multi-target anchor');
  assert(
    resolveAnchorPoints({ at: 'poi', offsetX: 5, offsetY: -3 }, context)[0]?.x === 65,
    'poi anchor with offset',
  );
  assert(
    resolveAnchorPoints({ at: 'cells' }, context).length === 3 &&
      Math.abs((resolveAnchorPoints({ at: 'cellCenter' }, context)[0]?.x ?? 0) - 170 / 3) < 1e-9,
    'cells and cellCenter anchors',
  );
  const objectPoint = resolveAnchorPoints({ at: 'objects' }, context)[0];
  const objectCenter = resolveAnchorPoints({ at: 'objectsCenter' }, context)[0];
  assert(
    objectPoint?.x === 40 &&
      objectPoint?.y === 40 &&
      objectCenter?.x === 40 &&
      objectCenter?.y === 40,
    'objects anchors',
  );
  assert(
    resolveAnchorPoints({ at: 'target' }, { ...context, targets: [] })[0]?.x === 60,
    'empty targets fall back to poi',
  );
  const straightMid = sampleProjectilePoint(
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    0,
    'easeIn',
    0.5,
  );
  const early = sampleProjectilePoint(
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    0,
    'easeIn',
    0.25,
  );
  const late = sampleProjectilePoint(
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    0,
    'easeIn',
    0.75,
  );
  assert(straightMid.x === 25, 'easeIn is accelerated (t=0.5 -> 25%)');
  assert(late.x - straightMid.x > straightMid.x - early.x, 'easeIn speeds up over time');
  const curved = sampleProjectilePoint(
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    24,
    'linear',
    0.5,
  );
  assert(Math.abs(curved.y - 24) < 1e-6, 'curvePx is peak perpendicular offset');
  assert(
    resolveAnchorPoints({ at: 'targets' }, context).length === 2,
    'projectile target anchor fans out to multiple points',
  );

  // 5) 默认攻击射线：0.5s 匀加速伸展 → 命中 → 同一 v1 收缩入受击目标 0.5s
  assert(
    DEFAULT_ATTACK_PHASE_MS === 500 &&
      DEFAULT_ATTACK_DURATION_MS === 1000 &&
      DEFAULT_ATTACK_RESULT_AT === 0.5 &&
      Math.abs(DEFAULT_ATTACK_RAY_WIDTH_PX - 16 / 3) < 1e-9,
    'default attack timing constants and one-third ray width',
  );
  const samples = [
    [0, 0],
    [0.25, 0.25],
    [0.5, 1],
    [0.75, 0.25],
    [1, 0],
  ];
  for (const [t, expected] of samples) {
    assert(
      Math.abs(defaultAttackRayProgress(t) - expected) < 1e-9,
      `default ray progress at t=${t} is ${expected}`,
    );
  }
  const eps = 1e-4;
  const forwardSpeed =
    (defaultAttackRayProgress(0.5) - defaultAttackRayProgress(0.5 - eps)) / eps;
  const retractSpeed =
    (defaultAttackRayProgress(0.5 + eps) - defaultAttackRayProgress(0.5)) / eps;
  assert(
    Math.abs(forwardSpeed - 4) < 0.01 &&
      Math.abs(forwardSpeed + retractSpeed) < 0.01,
    'default ray hits with symmetric terminal speed v1 in both directions',
  );
  const extending = defaultAttackRaySegment(
    { x: 10, y: 10 },
    { x: 110, y: 10 },
    0.25,
  );
  assert(
    Math.abs(extending.tail.x - 10) < 1e-9 &&
      Math.abs(extending.head.x - 35) < 1e-9 &&
      Math.abs(extending.head.y - 10) < 1e-9,
    'default ray extends from attacker toward target along the straight line',
  );
  const retracting = defaultAttackRaySegment(
    { x: 10, y: 10 },
    { x: 110, y: 10 },
    0.75,
  );
  assert(
    Math.abs(retracting.head.x - 110) < 1e-9 &&
      Math.abs(retracting.tail.x - 85) < 1e-9 &&
      Math.abs(retracting.tail.y - 10) < 1e-9,
    'default ray retracts its tail into the attacked target (target-side segment remains)',
  );
  const hit = defaultAttackRaySegment(
    { x: 10, y: 10 },
    { x: 110, y: 10 },
    0.5,
  );
  assert(
    Math.abs(hit.tail.x - 10) < 1e-9 && Math.abs(hit.head.x - 110) < 1e-9,
    'default ray spans the full attacker-target line at impact',
  );
  assert(
    defaultAttackColor([
      {
        kind: 'DamageDealt',
        sourceId: 'a',
        targetId: 'b',
        amount: 5,
        hpAfter: 5,
        critical: false,
        damageType: 'fire',
      },
    ]) === '#ff8a3d',
    'default ray takes damage type color',
  );
  assert(
    defaultAttackColor([
      { kind: 'HealingDone', sourceId: 'a', targetId: 'b', amount: 5, hpAfter: 10 },
    ]) === '#8fd08a',
    'default ray uses green for healing',
  );
  assert(defaultAttackColor([]) === '#9c9890', 'default ray uses neutral gray without results');
  assert(
    defaultAttackColor([
      { kind: 'HealingDone', sourceId: 'a', targetId: 'b', amount: 5, hpAfter: 10 },
      {
        kind: 'DamageDealt',
        sourceId: 'a',
        targetId: 'b',
        amount: 5,
        hpAfter: 5,
        critical: false,
        damageType: 'cold',
      },
    ]) === '#7fd6ff',
    'default ray prefers damage type color over healing color',
  );
  assert(
    resolveDefaultAttackTarget(context)?.x === 110 &&
      resolveDefaultAttackTarget({ ...context, targets: [] })?.x === 60 &&
      Math.abs(
        (resolveDefaultAttackTarget({ ...context, targets: [], poi: null })?.x ?? 0) -
          170 / 3,
      ) < 1e-9 &&
      resolveDefaultAttackTarget({
        ...context,
        targets: [],
        poi: null,
        cells: [],
      })?.x === 10 &&
      resolveDefaultAttackTarget({
        ...context,
        source: null,
        targets: [],
        poi: null,
        cells: [],
      }) === null,
    'default ray target fallback priority target → poi → cell center → source → null',
  );
}

console.log('ANIMATION SMOKE OK');
