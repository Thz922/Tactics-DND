// 法术读取 + 通用骰子/区域模块冒烟（无测试框架）：
//   npm run smoke:spell
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  evaluateDiceExpression,
  evaluateDicePool,
  evaluateScaledAmount,
  resolveScalingSteps,
} from '../engine/core/dice/index.ts';
import {
  resolveAreaCells,
  selectAreaTargets,
} from '../engine/core/area/index.ts';
import { loadBuiltinContent } from '../engine/content/pack-content.ts';
import {
  loadSpellRegistryFromDirectory,
  SpellLoadError,
} from '../engine/content/spell-loader.ts';
import { dnd2024Probes } from '../engine/rulesets/dnd2024/probes/index.ts';
import { resolveDnd2024Area } from '../engine/rulesets/dnd2024/area.ts';
import { resolveSpellTargeting } from '../engine/rulesets/dnd2024/spells/targeting.ts';
import { createEncounter, GOBLIN_ID, HERO_ID } from '../engine/scenarios/demo-duel.ts';
import { hashState } from '../shared/hash.ts';

function assert(condition, message) {
  if (!condition) {
    throw new Error(`SPELL SMOKE FAILED: ${message}`);
  }
}

const tempRoot = mkdtempSync(join(tmpdir(), 'tactical5e-spell-'));

try {
  const content = loadBuiltinContent({ probes: dnd2024Probes });
  const state = createEncounter(20261212, '2024', content);
  const effects = content.effects;

  // -------------------------------------------------------------------------
  // 1) 通用骰子：表达式 / 骰池暴击 / ScaledAmount
  // -------------------------------------------------------------------------
  {
    const seed = 20261212;
    const first = evaluateDiceExpression('1d6 + 2', { seed, counter: 0 });
    assert(first.ok, 'dice expression evaluates');
    assert(first.total >= 3 && first.total <= 8, '1d6 + 2 range');
    assert(first.rng.counter === 1, '1d6 consumes one RNG step');
    const again = evaluateDiceExpression('1d6 + 2', { seed, counter: 0 });
    assert(again.total === first.total && again.rng.counter === first.rng.counter, 'dice deterministic');

    const normal = evaluateDicePool({ count: 1, faces: 6, bonus: 3 }, { seed, counter: 0 });
    const critical = evaluateDicePool(
      { count: 1, faces: 6, bonus: 3 },
      { seed, counter: 0 },
      { critical: true },
    );
    assert(normal.ok && critical.ok, 'dice pool rolls');
    assert(normal.rng.counter === 1 && critical.rng.counter === 2, 'critical doubles dice count');
    assert(critical.total >= 5 && critical.total <= 15, 'critical pool range 2d6 + 3');

    const stepsBase = resolveScalingSteps(
      { metric: 'slotLevel', perStep: '1d6' },
      { spellLevel: 3, slotLevel: 3, casterLevel: 5 },
    );
    const stepsUp = resolveScalingSteps(
      { metric: 'slotLevel', perStep: '1d6' },
      { spellLevel: 3, slotLevel: 5, casterLevel: 5 },
    );
    assert(stepsBase.ok && stepsBase.steps === 0, 'slotLevel 3 = 0 steps');
    assert(stepsUp.ok && stepsUp.steps === 2, 'slotLevel 5 = 2 steps');
    const cantrip = resolveScalingSteps(
      { metric: 'characterLevel', thresholds: [5, 11, 17], perStep: '1d10' },
      { spellLevel: 0, slotLevel: 0, casterLevel: 17 },
    );
    assert(cantrip.ok && cantrip.steps === 3, 'cantrip thresholds steps');
    const invalidScaling = resolveScalingSteps(
      { metric: 'slotLevel', perStep: '1d6' },
      { spellLevel: 0, slotLevel: 1, casterLevel: 1 },
    );
    assert(!invalidScaling.ok, 'slot scaling rejected for cantrip');

    const scaledBase = evaluateScaledAmount(
      { base: '8d6', perStep: '1d6', steps: 0, bonus: 0 },
      { seed, counter: 0 },
    );
    const scaledUp = evaluateScaledAmount(
      { base: '8d6', perStep: '1d6', steps: 2, bonus: 0 },
      { seed, counter: 0 },
    );
    assert(scaledBase.ok && scaledUp.ok, 'scaled amount rolls');
    assert(scaledBase.rng.counter === 8, '8d6 consumes 8 RNG steps');
    assert(scaledUp.rng.counter === 10, '8d6 + 2*(1d6) consumes 10 RNG steps');
    assert(scaledBase.total >= 8 && scaledBase.total <= 48, '8d6 range');
    assert(scaledUp.total >= 10 && scaledUp.total <= 60, '10d6 range');
    const scaledBonus = evaluateScaledAmount(
      { base: '2d8', perStep: null, steps: 0, bonus: -1 },
      { seed, counter: 0 },
    );
    assert(scaledBonus.ok && scaledBonus.total >= 1, 'scaled bonus applied after rolls');
  }

  // -------------------------------------------------------------------------
  // 2) 通用区域几何与目标映射
  // -------------------------------------------------------------------------
  {
    const grid = { width: 13, height: 13, tileFt: 5, layers: [{ z: 1, elevationFt: 0, heightFt: 10 }] };
    const center = { x: 6, y: 6, z: 1 };
    const point = resolveAreaCells({ shape: 'point' }, grid, center);
    assert(point.ok && point.geometry.cells.length === 1, 'point = 1 cell');

    const euclid = resolveAreaCells(
      { shape: 'sphere', radiusFt: 20, metric: 'euclidean' },
      grid,
      center,
    );
    assert(euclid.ok && euclid.geometry.cells.length === 49, '20ft euclidean sphere = 49 cells');
    const cheb = resolveAreaCells(
      { shape: 'sphere', radiusFt: 20, metric: 'chebyshev' },
      grid,
      center,
    );
    assert(cheb.ok && cheb.geometry.cells.length === 81, '20ft chebyshev sphere = 81 cells');

    const cube = resolveAreaCells(
      { shape: 'cube', sizeFt: 15, direction: 'E' },
      grid,
      center,
    );
    assert(cube.ok && cube.geometry.cells.length === 9, '15ft cube = 9 cells');
    assert(
      cube.geometry.cells.some((cell) => cell.x === 7 && cell.y === 6) &&
        !cube.geometry.cells.some((cell) => cell.x === 6 && cell.y === 6),
      'cube starts in front of origin and excludes origin',
    );
    const evenCube = resolveAreaCells(
      { shape: 'cube', sizeFt: 10, direction: 'E' },
      grid,
      center,
    );
    assert(
      evenCube.ok &&
        evenCube.geometry.cells.length === 4 &&
        evenCube.geometry.cells.some((cell) => cell.x === 7 && cell.y === 7),
      'even cube shifts +r',
    );

    const cone = resolveAreaCells(
      {
        shape: 'cone',
        lengthFt: 15,
        axisDeg: 90,
        spreadDeg: 53,
        includeOrigin: false,
      },
      grid,
      center,
    );
    assert(cone.ok, 'cone resolves');
    assert(
      cone.geometry.cells.some((cell) => cell.x === 7 && cell.y === 6) &&
        cone.geometry.cells.some((cell) => cell.x === 9 && cell.y === 6) &&
        !cone.geometry.cells.some((cell) => cell.x === 6 && cell.y === 6),
      'east cone includes forward cells and excludes origin',
    );
    const coneOrigin = resolveAreaCells(
      {
        shape: 'cone',
        lengthFt: 15,
        axisDeg: 0,
        spreadDeg: 53,
        includeOrigin: true,
      },
      grid,
      center,
    );
    assert(
      coneOrigin.ok &&
        coneOrigin.geometry.cells.some((cell) => cell.x === 6 && cell.y === 6) &&
        coneOrigin.geometry.cells.some((cell) => cell.x === 6 && cell.y === 3),
      'north cone includes origin when requested',
    );

    const rect = resolveAreaCells(
      { shape: 'rect', x: 1, y: 1, width: 2, height: 2 },
      grid,
      null,
    );
    assert(
      rect.ok &&
        rect.geometry.cells.length === 4 &&
        rect.geometry.cells[0].x === 1 &&
        rect.geometry.cells[0].y === 1 &&
        rect.geometry.cells[3].x === 2 &&
        rect.geometry.cells[3].y === 2,
      'rect cells sorted y then x',
    );
    const circle = resolveAreaCells(
      { shape: 'circle', x: 6, y: 6, radiusFt: 10, metric: 'euclidean' },
      grid,
      null,
    );
    assert(circle.ok && circle.geometry.cells.length === 13, '10ft circle = 13 cells');
    const clipped = resolveAreaCells(
      { shape: 'sphere', radiusFt: 5, metric: 'euclidean' },
      grid,
      { x: 0, y: 0, z: 1 },
    );
    assert(clipped.ok && clipped.geometry.cells.length === 3, 'sphere clipped to grid bounds');
    const out = resolveAreaCells({ shape: 'point' }, grid, { x: 99, y: 0, z: 1 });
    assert(!out.ok && out.reason === 'AREA_OUT_OF_BOUNDS', 'out of bounds POI rejected');

    const cells = [
      { x: 1, y: 1, z: 1 },
      { x: 2, y: 1, z: 1 },
    ];
    const units = [
      { id: 'z', cells: [{ x: 1, y: 1, z: 1 }] },
      { id: 'ally', cells: [{ x: 2, y: 1, z: 1 }] },
      { id: 'outside', cells: [{ x: 8, y: 8, z: 1 }] },
    ];
    const all = selectAreaTargets(cells, units, {
      affects: 'all',
      sourceId: 'hero',
      isAlly: (_source, target) => target === 'ally',
    });
    assert(all.ok && all.units.join(',') === 'ally,z', 'all targets sorted by id');
    const allies = selectAreaTargets(cells, units, {
      affects: 'allies',
      sourceId: 'hero',
      isAlly: (_source, target) => target === 'ally',
    });
    assert(allies.ok && allies.units.join(',') === 'ally', 'affects=allies filters via isAlly');
    const enemies = selectAreaTargets(cells, units, {
      affects: 'enemies',
      sourceId: 'hero',
      isAlly: (_source, target) => target === 'ally',
    });
    assert(enemies.ok && enemies.units.join(',') === 'z', 'affects=enemies filters via isAlly');
    const noSource = selectAreaTargets(cells, units, {
      affects: 'allies',
      sourceId: null,
      isAlly: () => true,
    });
    assert(!noSource.ok && noSource.reason === 'AREA_SOURCE_REQUIRED', 'allies requires source');
  }

  // -------------------------------------------------------------------------
  // 3) 法术 JSON 读取（临时目录 fixture，不写入 pack）
  // -------------------------------------------------------------------------
  const fireball = {
    kind: 'spell',
    schemaVersion: 9,
    id: 'test.spell.fireball',
    version: 1,
    ruleset: '2024',
    name: 'Fireball',
    level: 3,
    school: 'evocation',
    castingTime: { kind: 'action', count: 1 },
    components: {
      verbal: true,
      somatic: true,
      material: { text: 'a ball of bat guano and sulfur', costGp: 0, consumed: false },
    },
    targeting: {
      kind: 'area',
      area: {
        shape: 'sphere',
        origin: { kind: 'selected', selected: { ref: '$args.point' } },
        affects: 'all',
        rangeFt: 150,
        radiusFt: 20,
        metric: 'euclidean',
      },
    },
    duration: { kind: 'instant' },
    concentration: false,
    ritual: false,
    effects: [
      {
        id: 'damage',
        actions: [
          {
            op: 'forEach',
            over: { ref: '$area.units' },
            as: 'unit',
            max: 64,
            actions: [
              {
                op: 'damage',
                target: { ref: '$unit' },
                parts: [
                  {
                    damageType: 'fire',
                    amount: {
                      base: '8d6',
                      scaling: { metric: 'slotLevel', perStep: '1d6' },
                    },
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
  const cureWounds = {
    kind: 'spell',
    schemaVersion: 9,
    id: 'test.spell.cure_wounds',
    version: 1,
    ruleset: '2024',
    name: 'Cure Wounds',
    level: 1,
    school: 'abjuration',
    castingTime: { kind: 'action', count: 1 },
    components: { verbal: true, somatic: true, material: null },
    targeting: { kind: 'unit', rangeFt: 5 },
    duration: { kind: 'instant' },
    effects: [
      {
        id: 'heal',
        actions: [
          {
            op: 'heal',
            target: { ref: '$target' },
            amount: {
              base: '2d8',
              bonus: { ref: '$spell.abilityMod' },
              scaling: { metric: 'slotLevel', perStep: '2d8' },
            },
          },
        ],
      },
    ],
  };
  const fireBolt = {
    kind: 'spell',
    schemaVersion: 9,
    id: 'test.spell.fire_bolt',
    version: 1,
    ruleset: '2024',
    name: 'Fire Bolt',
    level: 0,
    school: 'evocation',
    castingTime: { kind: 'action', count: 1 },
    components: { verbal: true, somatic: true, material: null },
    targeting: { kind: 'unit', rangeFt: 120 },
    duration: { kind: 'instant' },
    effects: [
      {
        id: 'damage',
        actions: [
          {
            op: 'damage',
            target: { ref: '$target' },
            parts: [
              {
                damageType: 'fire',
                amount: {
                  base: '1d10',
                  scaling: {
                    metric: 'characterLevel',
                    thresholds: [5, 11, 17],
                    perStep: '1d10',
                  },
                },
              },
            ],
          },
        ],
      },
    ],
  };
  const effectRefSpell = {
    kind: 'spell',
    schemaVersion: 9,
    id: 'test.spell.effect_ref',
    version: 1,
    ruleset: '2024',
    name: 'Effect Ref',
    level: 1,
    school: 'evocation',
    castingTime: { kind: 'bonusAction', count: 1 },
    components: { verbal: true, somatic: false, material: null },
    targeting: { kind: 'unit', rangeFt: 30 },
    duration: { kind: 'instant' },
    effects: [{ id: 'payload', effectId: 'dnd_5e.effect.flaming_on_hit' }],
  };
  const gemSpell = {
    kind: 'spell',
    schemaVersion: 9,
    id: 'test.spell.gem_focus',
    version: 1,
    ruleset: '2024',
    name: 'Gem Focus',
    level: 1,
    school: 'divination',
    castingTime: { kind: 'action', count: 1 },
    components: {
      verbal: false,
      somatic: true,
      material: {
        text: 'a blue quartz',
        costGp: 100,
        consumed: true,
        itemId: 'dnd_5e.item.blue_quartz',
        tags: ['gem'],
      },
    },
    targeting: { kind: 'self' },
    duration: { kind: 'instant' },
    effects: [{ id: 'noop', actions: [{ op: 'heal', target: { ref: '$self' }, amount: '1' }] }],
  };

  const spellsDir = join(tempRoot, 'spells');
  const { mkdirSync } = await import('node:fs');
  mkdirSync(spellsDir);
  for (const [file, value] of [
    ['fireball.json', fireball],
    ['cure_wounds.json', cureWounds],
    ['fire_bolt.json', fireBolt],
    ['effect_ref.json', effectRefSpell],
    ['gem_focus.json', gemSpell],
  ]) {
    writeFileSync(join(spellsDir, file), JSON.stringify(value));
  }
  const registry = loadSpellRegistryFromDirectory(spellsDir, {
    effects,
    itemIds: new Set(['dnd_5e.item.blue_quartz', 'dnd_5e.item.potion_of_healing']),
    itemTags: new Map([['dnd_5e.item.blue_quartz', new Set(['gem'])]]),
  });
  assert(registry.ids().length === 5, 'five valid spells loaded');
  assert(registry.get('test.spell.fireball')?.level === 3, 'fireball readable');
  assert(registry.get('test.spell.fire_bolt')?.level === 0, 'cantrip readable');
  assert(registry.get('test.spell.missing') === undefined, 'missing id returns undefined');

  const badCases = [
    [
      'bad_scaling.json',
      {
        ...fireBolt,
        id: 'test.spell.bad_scaling',
        effects: [
          {
            id: 'damage',
            actions: [
              {
                op: 'damage',
                target: { ref: '$target' },
                parts: [
                  {
                    damageType: 'fire',
                    amount: {
                      base: '1d10',
                      scaling: { metric: 'slotLevel', perStep: 'oops' },
                    },
                  },
                ],
              },
            ],
          },
        ],
      },
      'invalid dice expression',
    ],
    [
      'bad_scope.json',
      {
        ...cureWounds,
        id: 'test.spell.bad_scope',
        effects: [
          {
            id: 'heal',
            condition: { ref: '$event.hit' },
            actions: [{ op: 'heal', target: { ref: '$target' }, amount: '1d8' }],
          },
        ],
      },
      '$event is not available',
    ],
    [
      'bad_area.json',
      {
        ...fireball,
        id: 'test.spell.bad_area',
        targeting: { kind: 'area' },
      },
      'area',
    ],
    [
      'bad_effect.json',
      {
        ...effectRefSpell,
        id: 'test.spell.bad_effect',
        effects: [{ id: 'payload', effectId: 'dnd_5e.effect.missing' }],
      },
      'unknown effect',
    ],
    [
      'bad_item.json',
      {
        ...gemSpell,
        id: 'test.spell.bad_item',
        components: {
          ...gemSpell.components,
          material: {
            text: 'missing',
            costGp: 10,
            consumed: false,
            itemId: 'dnd_5e.item.missing',
          },
        },
      },
      'unknown item',
    ],
    [
      'bad_over.json',
      {
        ...fireball,
        id: 'test.spell.bad_over',
        effects: [
          {
            id: 'damage',
            actions: [
              {
                op: 'forEach',
                over: { ref: '$target' },
                as: 'unit',
                max: 4,
                actions: [{ op: 'damage', target: { ref: '$unit' }, parts: [{ damageType: 'fire', amount: '1d6' }] }],
              },
            ],
          },
        ],
      },
      'spell forEach requires',
    ],
  ];
  for (const [file, value, expected] of badCases) {
    const dir = join(tempRoot, `bad-${file}`);
    mkdirSync(dir);
    writeFileSync(join(dir, file), JSON.stringify(value));
    let rejected = false;
    let message = '';
    try {
      loadSpellRegistryFromDirectory(dir, {
        effects,
        itemIds: new Set(['dnd_5e.item.blue_quartz']),
        itemTags: new Map([['dnd_5e.item.blue_quartz', new Set(['gem'])]]),
      });
    } catch (error) {
      rejected = error instanceof SpellLoadError;
      message = error instanceof Error ? error.message : String(error);
    }
    assert(rejected && message.includes(expected), `bad spell rejected (${file}): ${message}`);
  }

  // -------------------------------------------------------------------------
  // 4) 2024 地图适配器与只读目标解析
  // -------------------------------------------------------------------------
  {
    const hero = state.units.find((unit) => unit.id === HERO_ID);
    const goblin = state.units.find((unit) => unit.id === GOBLIN_ID);
    assert(hero && goblin, 'demo units exist');

    const enemySphere = resolveDnd2024Area(
      state,
      {
        shape: 'sphere',
        origin: { kind: 'selected', selected: { ref: '$args.point' } },
        affects: 'enemies',
        rangeFt: 60,
        radiusFt: 20,
        metric: 'euclidean',
      },
      {
        maps: content.maps,
        selfId: HERO_ID,
        resolveRef: (ref) =>
          ref === '$args.point' ? { cell: { x: 5, y: 5, z: 1 } } : null,
      },
    );
    assert(enemySphere.ok, `area adapter failed: ${enemySphere.reason ?? ''}`);
    assert(enemySphere.context.units.join(',') === GOBLIN_ID, 'area adapter selects enemy goblin');
    assert(enemySphere.context.cells.some((cell) => cell.x === 5 && cell.y === 5), 'sphere includes origin cell');
    assert(
      enemySphere.context.cells.every((cell) => cell.x >= 0 && cell.x < 12 && cell.y >= 0 && cell.y < 12),
      'area cells clipped to compiled map dimensions',
    );

    const selfCone = resolveDnd2024Area(
      state,
      {
        shape: 'cone',
        origin: { kind: 'unit', unit: { ref: '$self' } },
        affects: 'all',
        lengthFt: 15,
        axisDeg: 'aimed',
        spreadDeg: 53,
      },
      {
        maps: content.maps,
        selfId: HERO_ID,
        resolveRef: (ref) => (ref === '$self' ? { unitId: HERO_ID } : null),
        aimedAxisDeg: 90,
      },
    );
    assert(selfCone.ok && selfCone.context.cells.length > 0, 'unit-origin aimed cone resolves');

    const fireballSpell = registry.get('test.spell.fireball');
    assert(fireballSpell, 'fireball registry entry');
    const before = { hash: hashState(state), rng: JSON.stringify(state.rng) };
    const targeted = resolveSpellTargeting(
      state,
      fireballSpell,
      {
        casterId: HERO_ID,
        areaAim: { origin: { x: 5, y: 5, z: 1 } },
      },
      { maps: content.maps },
    );
    assert(targeted.ok, `spell targeting failed: ${targeted.reason ?? ''}`);
    assert(targeted.targeting.area, 'fireball area context present');
    assert(targeted.targeting.area.units.includes(GOBLIN_ID), 'fireball area includes goblin');
    assert(targeted.targeting.tokens.spell.slotLevel === 3, 'default slotLevel = spell level');
    assert(targeted.targeting.tokens.spell.upcast === 0, 'upcast 0');
    assert(targeted.targeting.tokens.args.point?.x === 5, 'args.point injected');
    assert(hashState(state) === before.hash && JSON.stringify(state.rng) === before.rng, 'targeting is read-only');

    const refSpell = registry.get('test.spell.effect_ref');
    assert(refSpell, 'effect ref spell');
    const refTarget = resolveSpellTargeting(
      state,
      refSpell,
      { casterId: HERO_ID, aims: [goblin.position] },
      { maps: content.maps },
    );
    assert(refTarget.ok && refTarget.targeting.targets[0] === GOBLIN_ID, 'unit target resolved');
    const tooFar = resolveSpellTargeting(
      state,
      registry.get('test.spell.cure_wounds'),
      { casterId: HERO_ID, aims: [goblin.position] },
      { maps: content.maps },
    );
    assert(!tooFar.ok && tooFar.reason === 'OUT_OF_RANGE', 'range enforced');
    const badTarget = resolveSpellTargeting(
      state,
      refSpell,
      { casterId: HERO_ID, aims: [{ x: 99, y: 99, z: 1 }] },
      { maps: content.maps },
    );
    assert(!badTarget.ok && badTarget.reason === 'OUT_OF_RANGE', 'out-of-bounds aim point rejected');
  }

  console.log('SPELL SMOKE OK');
} finally {
  rmSync(tempRoot, { recursive: true, force: true });
}
