// 统一瞄准流程冒烟：近战/远程/投掷、阻挡落点修正、任意生物命中、法术 aim 修正。
//   npm run smoke:attack
import { createBattleEngine } from '../engine/core/loop/engine.ts';
import { loadBuiltinContent } from '../engine/content/pack-content.ts';
import { createDnd2024Ruleset } from '../engine/rulesets/dnd2024/index.ts';
import { dnd2024Probes } from '../engine/rulesets/dnd2024/probes/index.ts';
import { createEncounterFromCampaign } from '../engine/scenarios/campaign-encounter.ts';
import {
  AttackCommandSchema,
  CastSpellCommandSchema,
  GameEventSchema,
} from '../shared/state.ts';

function assert(condition, message) {
  if (!condition) {
    throw new Error(`ATTACK AIM SMOKE FAILED: ${message}`);
  }
}

const content = loadBuiltinContent({ probes: dnd2024Probes });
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

function fresh(campaignId, seed = 20261212) {
  return createEncounterFromCampaign(seed, '2024', content, campaignId);
}

function patchUnits(state, patches) {
  return {
    ...state,
    units: state.units.map((unit) =>
      patches[unit.id] ? patches[unit.id](unit) : unit,
    ),
  };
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

function locate(state, unitId) {
  const unit = state.units.find((entry) => entry.id === unitId);
  if (!unit) {
    throw new Error(`missing unit ${unitId}`);
  }
  return unit;
}

function withExtraWeapon(state, unitId, spec) {
  return patchUnits(state, {
    [unitId]: (unit) => {
      const base = unit.actions.find((action) => action.attack !== null);
      if (!base) {
        throw new Error(`unit ${unitId} has no weapon action`);
      }
      return {
        ...unit,
        actions: [
          ...unit.actions,
          {
            ...base,
            id: spec.id,
            name: spec.name,
            attack: {
              ...base.attack,
              kind: spec.method === 'thrown' ? base.attack.kind : 'ranged',
              method: spec.method,
              rangeFt: spec.rangeFt,
            },
          },
        ],
      };
    },
  });
}

function optionFor(legal, actionId) {
  const option = legal.attackOptions.find((entry) => entry.actionId === actionId);
  if (!option) {
    throw new Error(`missing attack option ${actionId}`);
  }
  return option;
}

function aimFor(option, position) {
  return option.aims.find(
    (aim) =>
      aim.requested.x === position.x &&
      aim.requested.y === position.y &&
      (aim.requested.z ?? 1) === (position.z ?? 1),
  );
}

function assertNoRngConsumed(before, after, label) {
  assert(JSON.stringify(before.rng) === JSON.stringify(after.rng), `${label}: RNG unchanged`);
}

// 1) 协议 schema 与投掷动作派生
{
  assert(AttackCommandSchema.safeParse({ kind: 'Attack', unitId: 'a', target: { x: 1, y: 2, z: 1 } }).success, 'Attack target point schema');
  assert(!AttackCommandSchema.safeParse({ kind: 'Attack', unitId: 'a', targetId: 'b' }).success, 'Attack targetId removed');
  assert(
    CastSpellCommandSchema.safeParse({
      kind: 'CastSpell',
      unitId: 'a',
      spellId: 's',
      aims: [{ x: 1, y: 2, z: 1 }],
    }).success,
    'CastSpell aims schema',
  );

  const tower = fresh('dnd_5e.campaign.tower_ambush');
  const minion = locate(tower, 'npc.goblin_minion_1');
  const melee = minion.actions.find((action) => action.id === 'action.dnd_5e.item.dagger');
  const thrown = minion.actions.find((action) => action.id === 'action.dnd_5e.item.dagger.thrown');
  assert(melee?.attack?.method === 'melee', 'dagger keeps melee action');
  assert(
    thrown && thrown.attack?.method === 'thrown' && thrown.attack.rangeFt === 20,
    'thrown action derived from weapon.thrown normalFt',
  );
  const towerState = activate(tower, 'npc.goblin_minion_1');
  const towerLegal = engine.legal(towerState);
  const meleeOption = optionFor(towerLegal, melee.id);
  const thrownOption = optionFor(towerLegal, thrown.id);
  assert(meleeOption.method === 'melee' && meleeOption.rangeFt === 5, 'melee option projects method/range');
  assert(
    thrownOption.method === 'thrown' &&
      thrownOption.rangeFt === 20 &&
      thrownOption.longRangeFt === 60,
    'thrown option projects method, normal and long range',
  );
  assert(
    thrownOption.available &&
      thrownOption.rangeCells.length > 0 &&
      thrownOption.aims.length === thrownOption.rangeCells.length,
    'thrown option available with full ideal aim projection',
  );
}

// 2) 远程直线：墙边/关闭门/地形格修正；任意生物命中；空点仅播放
{
  const base = activate(fresh('dnd_5e.campaign.muster_field_betrayal'), 'pc.tairitsu');
  let state = patchUnits(base, {
    'pc.tairitsu': (unit) => ({ ...unit, position: { x: 12, y: 9 } }),
    'pc.kokoro': (unit) => ({ ...unit, position: { x: 12, y: 8 } }),
    'npc.infantry_1': (unit) => ({ ...unit, position: { x: 12, y: 7 } }),
  });
  state = withExtraWeapon(state, 'pc.tairitsu', {
    id: 'action.test.longbow',
    name: 'Test Longbow',
    method: 'ranged',
    rangeFt: 90,
  });
  const legal = engine.legal(state);
  const bow = optionFor(legal, 'action.test.longbow');
  const blockedAim = aimFor(bow, { x: 12, y: 7, z: 1 });
  assert(
    blockedAim &&
      blockedAim.impact.x === 12 &&
      Math.abs(blockedAim.impact.y - 8.5) < 1e-4 &&
      blockedAim.impactEdge === null &&
      blockedAim.blockedBy?.kind === 'unit' &&
      blockedAim.blockedBy.unitId === 'pc.kokoro',
    'ranged aim stops at the first blocking creature in front of the wall',
  );
  assert(
    blockedAim.trajectory.length >= 2 &&
      blockedAim.trajectory.at(0).x === 12 &&
      blockedAim.trajectory.at(0).y === 9 &&
      blockedAim.trajectory.at(-1).x === 12 &&
      Math.abs(blockedAim.trajectory.at(-1).y - 8.5) < 1e-4,
    'continuous trajectory starts at source and ends at contact impact',
  );
  assert(
    blockedAim.targetIds.includes('pc.kokoro') && !bow.targets.includes('npc.infantry_1'),
    'final impact cell creature is hittable; blocked target behind wall is not listed',
  );
  const friendlyFire = engine.applyCommand(state, {
    kind: 'Attack',
    unitId: 'pc.tairitsu',
    actionId: bow.actionId,
    target: { x: 12, y: 7, z: 1 },
  });
  assert(friendlyFire.accepted, `friendly-fire aim accepted: ${friendlyFire.reason}`);
  assert(friendlyFire.events[0]?.kind === 'AttackAimed', 'AttackAimed emitted first');
  assert(GameEventSchema.safeParse(friendlyFire.events[0]).success, 'AttackAimed event schema');
  const aimed = friendlyFire.events[0];
  assert(
    aimed.targetId === 'pc.kokoro' &&
      aimed.aim.blockedBy?.kind === 'unit' &&
      friendlyFire.events.some(
        (event) => event.kind === 'AttackRolled' && event.targetId === 'pc.kokoro',
      ),
    'blocked shot hits any living creature on final impact cell (friendly fire)',
  );
  const friendlyRoll = friendlyFire.events.find(
    (event) => event.kind === 'AttackRolled' && event.targetId === 'pc.kokoro',
  );
  assert(GameEventSchema.safeParse(friendlyRoll).success, 'AttackRolled with bonusBreakdown event schema');
  assert(
    Array.isArray(friendlyRoll.bonusBreakdown) &&
      friendlyRoll.bonusBreakdown.length > 0 &&
      friendlyRoll.bonusBreakdown.every(
        (entry) => typeof entry.label === 'string' && entry.label.length > 0,
      ),
    'AttackRolled carries labeled bonusBreakdown',
  );
  assert(
    friendlyRoll.bonusBreakdown.reduce((sum, entry) => sum + entry.value, 0) ===
      friendlyRoll.total - friendlyRoll.d20,
    'AttackRolled bonusBreakdown sums to total - d20',
  );
  assert(
    friendlyRoll.bonusBreakdown.some((entry) => entry.label.includes('调整值')),
    'attack bonus breakdown includes ability modifier',
  );
  assert(locate(friendlyFire.state, 'pc.tairitsu').economy.action === false, 'action consumed');

  // 落点格没有生物：接受、只发 AttackAimed、不消耗 RNG
  let emptyCellState = patchUnits(activate(fresh('dnd_5e.campaign.muster_field_betrayal'), 'pc.tairitsu'), {
    'pc.tairitsu': (unit) => ({ ...unit, position: { x: 12, y: 9 } }),
    'pc.kokoro': (unit) => ({ ...unit, position: { x: 1, y: 1 } }),
    'npc.infantry_1': (unit) => ({ ...unit, position: { x: 12, y: 7 } }),
  });
  emptyCellState = withExtraWeapon(emptyCellState, 'pc.tairitsu', {
    id: 'action.test.longbow',
    name: 'Test Longbow',
    method: 'ranged',
    rangeFt: 90,
  });
  const noTarget = engine.applyCommand(emptyCellState, {
    kind: 'Attack',
    unitId: 'pc.tairitsu',
    actionId: 'action.test.longbow',
    target: { x: 12, y: 7, z: 1 },
  });
  assert(noTarget.accepted, `blocked empty impact accepted: ${noTarget.reason}`);
  assert(
    noTarget.events.length === 1 &&
      noTarget.events[0].kind === 'AttackAimed' &&
      noTarget.events[0].targetId === null &&
      Math.abs(noTarget.events[0].aim.impact.y - 7.5) < 1e-4 &&
      noTarget.events[0].aim.blockedBy?.kind === 'wall',
    'blocked shot with empty impact emits only AttackAimed at wall intersection',
  );
  assertNoRngConsumed(emptyCellState, noTarget.state, 'blocked empty shot');
  assert(locate(noTarget.state, 'pc.tairitsu').economy.action === false, 'empty aim still consumes action');

  // 空格攻击可达、无目标
  let floorState = activate(fresh('dnd_5e.campaign.tower_ambush'), 'pc.tairitsu');
  floorState = patchUnits(floorState, {
    'pc.tairitsu': (unit) => ({
      ...unit,
      position: { x: 8, y: 7, z: 1 },
      actions: unit.actions.map((action) =>
        action.id === 'action.dnd_5e.item.training_greatsword'
          ? { ...action, attack: { ...action.attack, method: 'thrown', rangeFt: 20 } }
          : action,
      ),
    }),
    'pc.milk_d': (unit) => ({ ...unit, position: { x: 2, y: 8, z: 1 } }),
  });
  const floorShot = engine.applyCommand(floorState, {
    kind: 'Attack',
    unitId: 'pc.tairitsu',
    actionId: 'action.dnd_5e.item.training_greatsword',
    target: { x: 8, y: 6, z: 1 },
  });
  assert(floorShot.accepted, `empty floor aim accepted: ${floorShot.reason}`);
  assert(
    floorShot.events.length === 1 &&
      floorShot.events[0].kind === 'AttackAimed' &&
      floorShot.events[0].targetId === null &&
      floorShot.events[0].aim.impact.x === 8 &&
      floorShot.events[0].aim.impact.y === 6 &&
      floorShot.events[0].aim.blockedBy === null,
    'empty floor aim lands at requested point without AttackRolled',
  );
  assertNoRngConsumed(floorState, floorShot.state, 'empty floor shot');
}

// 3) 关闭边门、阻挡地形格与跨层瞄准
{
  // 关闭的木门（goblin_warren: (6,5) edge N）阻挡直线；打开后命中
  let doorState = patchUnits(activate(fresh('dnd_5e.campaign.goblin_warren'), 'pc.hero'), {
    'pc.hero': (unit) => ({ ...unit, position: { x: 6, y: 6, z: 1 } }),
    'npc.goblin': (unit) => ({ ...unit, position: { x: 6, y: 4, z: 1 } }),
  });
  doorState = withExtraWeapon(doorState, 'pc.hero', {
    id: 'action.test.bow',
    name: 'Test Bow',
    method: 'ranged',
    rangeFt: 30,
  });
  const closedAim = aimFor(optionFor(engine.legal(doorState), 'action.test.bow'), { x: 6, y: 4, z: 1 });
  assert(
    closedAim &&
      closedAim.blockedBy?.kind === 'object' &&
      closedAim.impact.x === 6 &&
      Math.abs(closedAim.impact.y - 4.5) < 1e-4 &&
      closedAim.impactEdge?.axis === 'horizontal' &&
      closedAim.impactEdge.x === 6 &&
      closedAim.impactEdge.y === 5,
    'closed door edge stops shot at exact edge intersection',
  );
  const closedShot = engine.applyCommand(doorState, {
    kind: 'Attack',
    unitId: 'pc.hero',
    actionId: 'action.test.bow',
    target: { x: 6, y: 4, z: 1 },
  });
  assert(closedShot.accepted && closedShot.events.length === 1 && closedShot.events[0].targetId === null, 'closed door blocks target hit');
  assertNoRngConsumed(doorState, closedShot.state, 'closed door shot');

  const openedState = {
    ...doorState,
    map: {
      ...doorState.map,
      objects: doorState.map.objects.map((object) => ({ ...object, open: true })),
    },
  };
  const openShot = engine.applyCommand(openedState, {
    kind: 'Attack',
    unitId: 'pc.hero',
    actionId: 'action.test.bow',
    target: { x: 6, y: 4, z: 1 },
  });
  assert(
    openShot.accepted &&
      openShot.events[0].aim.blockedBy?.kind === 'unit' &&
      openShot.events[0].aim.blockedBy.unitId === 'npc.goblin' &&
      openShot.events[0].targetId === 'npc.goblin' &&
      openShot.events.some((event) => event.kind === 'AttackRolled' && event.targetId === 'npc.goblin'),
    'open door lets shot reach target',
  );

  // 高塔石墙格：(14,7) tower_wall 阻挡射向 (15,7) 的远程攻击，落点为阻挡格
  let towerBlock = activate(fresh('dnd_5e.campaign.tower_ambush'), 'pc.tairitsu');
  towerBlock = patchUnits(towerBlock, {
    'pc.tairitsu': (unit) => ({ ...unit, position: { x: 12, y: 7, z: 1 } }),
    'pc.milk_d': (unit) => ({ ...unit, position: { x: 2, y: 8, z: 1 } }),
    'npc.goblin_warrior_1': (unit) => ({ ...unit, position: { x: 15, y: 7, z: 1 } }),
  });
  towerBlock = withExtraWeapon(towerBlock, 'pc.tairitsu', {
    id: 'action.test.bow',
    name: 'Test Bow',
    method: 'ranged',
    rangeFt: 60,
  });
  const terrainAim = aimFor(optionFor(engine.legal(towerBlock), 'action.test.bow'), { x: 15, y: 7, z: 1 });
  assert(
    terrainAim &&
      terrainAim.blockedBy?.kind === 'terrain' &&
      terrainAim.blockedBy.cell?.x === 14 &&
      terrainAim.blockedBy.cell?.y === 7 &&
      Math.abs(terrainAim.impact.x - 13.5) < 1e-4 &&
      terrainAim.impact.y === 7 &&
      terrainAim.impactEdge === null,
    'ray stops at the entry face of blocking terrain cell',
  );
  const terrainShot = engine.applyCommand(towerBlock, {
    kind: 'Attack',
    unitId: 'pc.tairitsu',
    actionId: 'action.test.bow',
    target: { x: 15, y: 7, z: 1 },
  });
  assert(
    terrainShot.accepted &&
      terrainShot.events.length === 1 &&
      terrainShot.events[0].targetId === null,
    'terrain-blocked shot hits no creature behind wall',
  );

  // 跨层：1 楼射向 2 楼回廊弓手
  let cross = activate(fresh('dnd_5e.campaign.tower_ambush'), 'pc.tairitsu');
  cross = patchUnits(cross, {
    'pc.tairitsu': (unit) => ({ ...unit, position: { x: 8, y: 7, z: 1 } }),
    'pc.milk_d': (unit) => ({ ...unit, position: { x: 2, y: 8, z: 1 } }),
  });
  cross = withExtraWeapon(cross, 'pc.tairitsu', {
    id: 'action.test.bow',
    name: 'Test Bow',
    method: 'ranged',
    rangeFt: 60,
  });
  const crossAim = aimFor(optionFor(engine.legal(cross), 'action.test.bow'), { x: 8, y: 2, z: 2 });
  assert(
    crossAim &&
      crossAim.blockedBy?.kind === 'unit' &&
      crossAim.blockedBy.unitId === 'npc.goblin_archer_1' &&
      crossAim.impact.x === 8 &&
      Math.abs(crossAim.impact.y - 2) < 1e-4 &&
      Math.abs(crossAim.impact.z - 2) < 1e-4 &&
      crossAim.targetIds.includes('npc.goblin_archer_1') &&
      Math.abs(crossAim.trajectory[0].z - 1) < 1e-9 &&
      Math.abs(crossAim.trajectory.at(-1).z - 2) < 1e-4,
    'cross-layer ranged aim resolves to upper gallery target with continuous 3D contact',
  );
  const crossShot = engine.applyCommand(cross, {
    kind: 'Attack',
    unitId: 'pc.tairitsu',
    actionId: 'action.test.bow',
    target: { x: 8, y: 2, z: 2 },
  });
  assert(
    crossShot.accepted &&
      crossShot.events.some(
        (event) => event.kind === 'AttackRolled' && event.targetId === 'npc.goblin_archer_1',
      ),
    'cross-layer attack resolves against upper archer',
  );
}

// 4) 投掷抛物线：20ft 越过 5ft 低墙，10ft 被低墙阻挡
{
  let longState = activate(fresh('dnd_5e.campaign.muster_field_betrayal'), 'pc.tairitsu');
  longState = patchUnits(longState, {
    'pc.tairitsu': (unit) => ({ ...unit, position: { x: 12, y: 9 } }),
    'pc.kokoro': (unit) => ({ ...unit, position: { x: 1, y: 1 } }),
    'npc.infantry_1': (unit) => ({ ...unit, position: { x: 12, y: 7 } }),
  });
  longState = withExtraWeapon(longState, 'pc.tairitsu', {
    id: 'action.test.throw',
    name: 'Test Throw',
    method: 'thrown',
    rangeFt: 20,
  });
  const longOption = optionFor(engine.legal(longState), 'action.test.throw');
  const clearAim = aimFor(longOption, { x: 12, y: 7, z: 1 });
  assert(
    clearAim &&
      clearAim.blockedBy?.kind === 'unit' &&
      clearAim.blockedBy.unitId === 'npc.infantry_1' &&
      clearAim.impact.x === 12 &&
      clearAim.impact.y >= 7 &&
      clearAim.impact.y < 7.5 &&
      clearAim.targetIds.includes('npc.infantry_1') &&
      clearAim.trajectory.length >= 2,
    '20ft thrown arc clears 5ft wall and contacts target unit',
  );
  const longShot = engine.applyCommand(longState, {
    kind: 'Attack',
    unitId: 'pc.tairitsu',
    actionId: 'action.test.throw',
    target: { x: 12, y: 7, z: 1 },
  });
  assert(
    longShot.accepted &&
      longShot.events[0].aim.method === 'thrown' &&
      longShot.events.some((event) => event.kind === 'AttackRolled' && event.targetId === 'npc.infantry_1'),
    'thrown attack over wall resolves as attack against target',
  );

  let shortState = activate(fresh('dnd_5e.campaign.muster_field_betrayal', 20261213), 'pc.tairitsu');
  shortState = patchUnits(shortState, {
    'pc.tairitsu': (unit) => ({ ...unit, position: { x: 12, y: 8 } }),
    'pc.kokoro': (unit) => ({ ...unit, position: { x: 1, y: 1 } }),
    'npc.infantry_1': (unit) => ({ ...unit, position: { x: 12, y: 7 } }),
  });
  shortState = withExtraWeapon(shortState, 'pc.tairitsu', {
    id: 'action.test.throw',
    name: 'Test Throw',
    method: 'thrown',
    rangeFt: 20,
  });
  const shortAim = aimFor(optionFor(engine.legal(shortState), 'action.test.throw'), { x: 12, y: 7, z: 1 });
  assert(
    shortAim &&
      shortAim.blockedBy?.kind === 'wall' &&
      shortAim.impactEdge?.axis === 'horizontal' &&
      shortAim.impactEdge.x === 12 &&
      shortAim.impactEdge.y === 8 &&
      shortAim.targetIds.length === 0,
    '10ft thrown arc is blocked by adjacent 5ft wall and corrects impact',
  );
  const shortShot = engine.applyCommand(shortState, {
    kind: 'Attack',
    unitId: 'pc.tairitsu',
    actionId: 'action.test.throw',
    target: { x: 12, y: 7, z: 1 },
  });
  assert(
    shortShot.accepted &&
      shortShot.events.length === 1 &&
      shortShot.events[0].kind === 'AttackAimed' &&
      shortShot.events[0].targetId === null,
    'blocked short throw consumes action and hits no target',
  );
  assertNoRngConsumed(shortState, shortShot.state, 'blocked thrown attack');
}

// 5) 法术统一瞄准：同时/射线/寻路、多目标与空落点
{
  // 同时生效（Magic Missile）：多目标点 + 空点，去重；墙不阻挡
  let missileState = activate(fresh('dnd_5e.campaign.muster_field_betrayal'), 'pc.milk_d');
  missileState = patchUnits(missileState, {
    'pc.tairitsu': (unit) => ({ ...unit, position: { x: 1, y: 10 } }),
    'pc.kokoro': (unit) => ({ ...unit, position: { x: 1, y: 11 } }),
    'pc.james_n': (unit) => ({ ...unit, position: { x: 1, y: 12 } }),
    'npc.infantry_1': (unit) => ({ ...unit, position: { x: 10, y: 12 } }),
    'npc.infantry_2': (unit) => ({ ...unit, position: { x: 11, y: 12 } }),
    'npc.infantry_3': (unit) => ({ ...unit, position: { x: 1, y: 1 } }),
    'npc.infantry_4': (unit) => ({ ...unit, position: { x: 1, y: 2 } }),
    'npc.cavalry_1': (unit) => ({ ...unit, position: { x: 2, y: 3 } }),
    'npc.cavalry_2': (unit) => ({ ...unit, position: { x: 2, y: 4 } }),
    'npc.cavalry_3': (unit) => ({ ...unit, position: { x: 2, y: 5 } }),
    'npc.cavalry_4': (unit) => ({ ...unit, position: { x: 2, y: 6 } }),
    'npc.cavalry_5': (unit) => ({ ...unit, position: { x: 2, y: 7 } }),
    'npc.cavalry_6': (unit) => ({ ...unit, position: { x: 2, y: 8 } }),
  });
  const missileOption = engine.legal(missileState).spellOptions.find(
    (option) => option.spellId === 'dnd_5e.spell.magic_missile',
  );
  assert(missileOption && missileOption.aims.length > 0, 'magic missile legal aims built');
  const multi = engine.applyCommand(missileState, {
    kind: 'CastSpell',
    unitId: 'pc.milk_d',
    spellId: 'dnd_5e.spell.magic_missile',
    slotLevel: 1,
    slotPoolId: 'class.sorcerer',
    sourceId: 'sorcerer',
    aims: [
      locate(missileState, 'npc.infantry_1').position,
      locate(missileState, 'npc.infantry_1').position,
      locate(missileState, 'npc.infantry_2').position,
    ],
  });
  assert(multi.accepted, `magic missile multi-aim accepted: ${multi.reason}`);
  const multiCast = multi.events.find((event) => event.kind === 'SpellCast');
  assert(
    multiCast &&
      multiCast.aims.length === 3 &&
      multiCast.targets.join(',') === 'npc.infantry_1,npc.infantry_2' &&
      multi.events.filter((event) => event.kind === 'DamageDealt').length === 2,
    'multi-target spell dedupes duplicate aim points into unique targets',
  );

  const emptyState = activate(fresh('dnd_5e.campaign.muster_field_betrayal'), 'pc.milk_d');
  const emptyMissile = engine.applyCommand(emptyState, {
    kind: 'CastSpell',
    unitId: 'pc.milk_d',
    spellId: 'dnd_5e.spell.magic_missile',
    slotLevel: 1,
    slotPoolId: 'class.sorcerer',
    sourceId: 'sorcerer',
    aims: [
      { x: 14, y: 12, z: 1 },
      { x: 14, y: 13, z: 1 },
    ],
  });
  assert(emptyMissile.accepted, `magic missile empty aim accepted: ${emptyMissile.reason}`);
  const emptyCast = emptyMissile.events.find((event) => event.kind === 'SpellCast');
  const emptyMage = locate(emptyMissile.state, 'pc.milk_d');
  assert(
    emptyCast &&
      emptyCast.targets.length === 0 &&
      emptyCast.aims.length === 2 &&
      emptyMissile.events.length === 1 &&
      emptyMage.economy.action === false &&
      emptyMage.economy.spellSlotUsed === true,
    'empty simultaneous spell consumes action/slot, emits SpellCast only',
  );

  // 射线法术被墙阻挡且落点无生物：接受、修正 impact、无目标不结算
  let rayState = activate(fresh('dnd_5e.campaign.muster_field_betrayal'), 'pc.kokoro');
  rayState = patchUnits(rayState, {
    'pc.kokoro': (unit) => ({ ...unit, position: { x: 12, y: 9 } }),
    'npc.cavalry_2': (unit) => ({ ...unit, position: { x: 12, y: 7 } }),
    'npc.infantry_1': (unit) => ({ ...unit, position: { x: 2, y: 2 } }),
  });
  const rayShot = engine.applyCommand(rayState, {
    kind: 'CastSpell',
    unitId: 'pc.kokoro',
    spellId: 'dnd_5e.spell.radiant_dart',
    sourceId: 'cleric',
    aims: [locate(rayState, 'npc.cavalry_2').position],
  });
  assert(rayShot.accepted, `ray spell behind wall accepted: ${rayShot.reason}`);
  const rayCast = rayShot.events.find((event) => event.kind === 'SpellCast');
  assert(
    rayCast &&
      rayCast.aims[0]?.blockedBy?.kind === 'wall' &&
      rayCast.aims[0]?.impact.x === 12 &&
      Math.abs((rayCast.aims[0]?.impact.y ?? 0) - 7.5) < 1e-4 &&
      rayCast.targets.length === 0 &&
      rayShot.events.length === 1 &&
      locate(rayShot.state, 'pc.kokoro').economy.action === false,
    'blocked ray spell resolves at wall edge with no target and no attack roll',
  );

  // 射线区域法术（锥形）：请求落点被修正后按修正原点生成区域
  let coneState = activate(fresh('dnd_5e.campaign.muster_field_betrayal'), 'pc.milk_d');
  coneState = patchUnits(coneState, {
    'pc.milk_d': (unit) => ({ ...unit, position: { x: 12, y: 9 } }),
    'npc.infantry_1': (unit) => ({ ...unit, position: { x: 12, y: 7 } }),
  });
  const coneOption = engine.legal(coneState).spellOptions.find(
    (option) => option.spellId === 'dnd_5e.spell.scorching_cone',
  );
  const coneAim = coneOption?.aims.find(
    (aim) => aim.requested.x === 12 && aim.requested.y === 7,
  );
  assert(
    coneAim &&
      coneAim.blockedBy?.kind === 'wall' &&
      coneAim.impact.x === 12 &&
      Math.abs(coneAim.impact.y - 7.5) < 1e-4,
    'ray area aim behind wall corrects requested origin',
  );
  const coneShot = engine.applyCommand(coneState, {
    kind: 'CastSpell',
    unitId: 'pc.milk_d',
    spellId: 'dnd_5e.spell.scorching_cone',
    slotLevel: 2,
    slotPoolId: 'class.sorcerer',
    sourceId: 'sorcerer',
    areaAim: { origin: { x: 12, y: 7, z: 1 }, axisDeg: 0 },
  });
  assert(coneShot.accepted, `blocked cone accepted with corrected origin: ${coneShot.reason}`);
  const coneCast = coneShot.events.find((event) => event.kind === 'SpellCast');
  assert(
    coneCast &&
      coneCast.areaOrigin?.x === 12 &&
      Math.abs((coneCast.areaOrigin?.y ?? 0) - 7.5) < 1e-4 &&
      coneCast.aims[0]?.blockedBy?.kind === 'wall' &&
      coneCast.areaCells.length > 0 &&
      coneCast.areaCells.some((cell) => cell.x === 12 && cell.y === 7) &&
      !coneCast.areaCells.some((cell) => cell.x === 12 && cell.y === 8),
    'area geometry is resolved at corrected origin',
  );
}

// 6) 某层无 tile 且无单位的空洞位置不可选为落点（有 tile 或有单位则允许）
{
  const hasCell = (cells, x, y, z) =>
    cells.some(
      (cell) =>
        cell.x === x && cell.y === y && (cell.z ?? 1) === z,
    );
  const hasAim = (aims, x, y, z) =>
    aims.some(
      (aim) =>
        aim.requested.x === x &&
        aim.requested.y === y &&
        (aim.requested.z ?? 1) === z,
    );

  let tower = activate(fresh('dnd_5e.campaign.tower_ambush'), 'pc.tairitsu');
  tower = patchUnits(tower, {
    'pc.tairitsu': (unit) => ({ ...unit, position: { x: 4, y: 2, z: 2 } }),
    'pc.milk_d': (unit) => ({ ...unit, position: { x: 1, y: 8, z: 1 } }),
    'npc.goblin_archer_1': (unit) => ({ ...unit, position: { x: 8, y: 2, z: 2 } }),
    'npc.goblin_archer_2': (unit) => ({ ...unit, position: { x: 8, y: 13, z: 2 } }),
  });
  tower = withExtraWeapon(tower, 'pc.tairitsu', {
    id: 'action.test.bow',
    name: 'Test Bow',
    method: 'ranged',
    rangeFt: 60,
  });
  const bow = optionFor(engine.legal(tower), 'action.test.bow');
  assert(
    !hasCell(bow.rangeCells, 2, 2, 2) && !hasAim(bow.aims, 2, 2, 2),
    'empty upper-layer void cell without tile or unit excluded from attack aims',
  );
  assert(
    !hasCell(bow.rangeCells, 3, 2, 2),
    'adjacent empty void cell without tile or unit excluded from attack aims',
  );
  assert(
    hasCell(bow.rangeCells, 8, 2, 2) && hasAim(bow.aims, 8, 2, 2),
    'upper-layer tiled cell remains selectable',
  );
  assert(
    hasCell(bow.rangeCells, 2, 2, 1) && hasAim(bow.aims, 2, 2, 1),
    'ground-floor tiled cell below the hole remains selectable on its own layer',
  );

  const emptyVoidShot = engine.applyCommand(tower, {
    kind: 'Attack',
    unitId: 'pc.tairitsu',
    actionId: 'action.test.bow',
    target: { x: 2, y: 2, z: 2 },
  });
  assert(
    !emptyVoidShot.accepted && emptyVoidShot.reason === 'OUT_OF_RANGE',
    'attack command targeting empty void cell is rejected',
  );
  const fractionalVoidShot = engine.applyCommand(tower, {
    kind: 'Attack',
    unitId: 'pc.tairitsu',
    actionId: 'action.test.bow',
    target: { x: 2.25, y: 2.25, z: 2 },
  });
  assert(
    !fractionalVoidShot.accepted && fractionalVoidShot.reason === 'OUT_OF_RANGE',
    'fractional request inside empty void cell is rejected',
  );
  const groundShot = engine.applyCommand(tower, {
    kind: 'Attack',
    unitId: 'pc.tairitsu',
    actionId: 'action.test.bow',
    target: { x: 2, y: 2, z: 1 },
  });
  assert(groundShot.accepted, `attack command to tiled ground below hole accepted: ${groundShot.reason}`);

  const occupiedTower = patchUnits(tower, {
    'npc.goblin_archer_1': (unit) => ({ ...unit, position: { x: 2, y: 2, z: 2 } }),
  });
  const occupiedBow = optionFor(engine.legal(occupiedTower), 'action.test.bow');
  assert(
    hasCell(occupiedBow.rangeCells, 2, 2, 2) && hasAim(occupiedBow.aims, 2, 2, 2),
    'void cell occupied by a unit remains selectable',
  );
  assert(
    !hasCell(occupiedBow.rangeCells, 3, 2, 2),
    'other empty void cells remain unselectable when a unit stands on a void cell',
  );
  const occupiedShot = engine.applyCommand(occupiedTower, {
    kind: 'Attack',
    unitId: 'pc.tairitsu',
    actionId: 'action.test.bow',
    target: { x: 2, y: 2, z: 2 },
  });
  assert(
    occupiedShot.accepted &&
      occupiedShot.events[0]?.kind === 'AttackAimed' &&
      occupiedShot.events[0].targetId === 'npc.goblin_archer_1',
    'attack command can target a unit standing on a void cell',
  );

  // 法术目标格与区域原点同样遵循 tile 或单位规则。
  let caster = activate(fresh('dnd_5e.campaign.tower_ambush'), 'pc.milk_d');
  caster = patchUnits(caster, {
    'pc.milk_d': (unit) => ({ ...unit, position: { x: 4, y: 2, z: 2 } }),
    'pc.tairitsu': (unit) => ({ ...unit, position: { x: 1, y: 8, z: 1 } }),
    'npc.goblin_archer_1': (unit) => ({ ...unit, position: { x: 8, y: 2, z: 2 } }),
    'npc.goblin_archer_2': (unit) => ({ ...unit, position: { x: 8, y: 13, z: 2 } }),
  });
  const casterLegal = engine.legal(caster).spellOptions;
  const missile = casterLegal.find((option) => option.spellId === 'dnd_5e.spell.magic_missile');
  assert(missile, 'magic missile option available on tower');
  assert(
    !hasCell(missile.rangeCells, 2, 2, 2) && !hasAim(missile.aims, 2, 2, 2),
    'empty void cell excluded from unit spell rangeCells/aims',
  );
  assert(
    hasCell(missile.rangeCells, 2, 2, 1) && hasAim(missile.aims, 2, 2, 1),
    'tiled cell below hole remains selectable for unit spells',
  );
  const cone = casterLegal.find((option) => option.spellId === 'dnd_5e.spell.scorching_cone');
  assert(cone, 'scorching cone option available on tower');
  assert(
    !hasCell(cone.areaOrigins, 2, 2, 2) && !hasAim(cone.aims, 2, 2, 2),
    'empty void cell excluded from area spell origins/aims',
  );
  assert(
    hasCell(cone.areaOrigins, 2, 2, 1),
    'tiled cell below hole remains selectable as area origin',
  );
  const voidSpell = engine.applyCommand(caster, {
    kind: 'CastSpell',
    unitId: 'pc.milk_d',
    spellId: 'dnd_5e.spell.magic_missile',
    slotLevel: 1,
    slotPoolId: 'class.sorcerer',
    sourceId: 'sorcerer',
    aims: [{ x: 2, y: 2, z: 2 }],
  });
  assert(
    !voidSpell.accepted && voidSpell.reason === 'OUT_OF_RANGE',
    'unit spell cast targeting empty void cell is rejected',
  );
  const voidAreaSpell = engine.applyCommand(caster, {
    kind: 'CastSpell',
    unitId: 'pc.milk_d',
    spellId: 'dnd_5e.spell.scorching_cone',
    slotLevel: 2,
    slotPoolId: 'class.sorcerer',
    sourceId: 'sorcerer',
    areaAim: { origin: { x: 2, y: 2, z: 2 }, axisDeg: 0 },
  });
  assert(
    !voidAreaSpell.accepted && voidAreaSpell.reason === 'OUT_OF_RANGE',
    'area spell cast with empty void origin is rejected',
  );

  const occupiedCaster = patchUnits(caster, {
    'npc.goblin_archer_1': (unit) => ({ ...unit, position: { x: 2, y: 2, z: 2 } }),
  });
  const occupiedMissile = engine.legal(occupiedCaster).spellOptions.find(
    (option) => option.spellId === 'dnd_5e.spell.magic_missile',
  );
  const occupiedCone = engine.legal(occupiedCaster).spellOptions.find(
    (option) => option.spellId === 'dnd_5e.spell.scorching_cone',
  );
  assert(
    occupiedMissile && hasCell(occupiedMissile.rangeCells, 2, 2, 2),
    'unit-occupied void cell selectable for unit spells',
  );
  assert(
    occupiedCone && hasCell(occupiedCone.areaOrigins, 2, 2, 2),
    'unit-occupied void cell selectable as area spell origin',
  );
  const occupiedSpell = engine.applyCommand(occupiedCaster, {
    kind: 'CastSpell',
    unitId: 'pc.milk_d',
    spellId: 'dnd_5e.spell.magic_missile',
    slotLevel: 1,
    slotPoolId: 'class.sorcerer',
    sourceId: 'sorcerer',
    aims: [{ x: 2, y: 2, z: 2 }],
  });
  assert(
    occupiedSpell.accepted &&
      occupiedSpell.events.some(
        (event) => event.kind === 'SpellCast' && event.targets.includes('npc.goblin_archer_1'),
      ),
    'unit spell can target a unit standing on a void cell',
  );
}

console.log('ATTACK AIM SMOKE OK');
