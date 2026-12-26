// 通用可选中格视觉投影冒烟（无测试框架）：
//   npm run smoke:selection
// 验证武器/法术范围、治疗、POI 灰格与悬浮/锁定预览、锥形边框与受影响单位。
import { resolveAreaCells } from '../engine/core/area/index.ts';
import { buildSelectionVisuals } from '../src/selection/selectionVisuals.ts';
import {
  DAMAGE_TYPE_COLORS,
  FEEDBACK_COLORS,
  POPUP_MOTION,
  damagePopup,
  damageTypeColor,
  effectPopup,
  healPopup,
  horizontalBounceDirection,
  missPopup,
  samplePopupMotion,
  savingThrowPopup,
  sourceNamePopup,
} from '../src/render/combatFeedback.ts';
import { formatEvent } from '../src/sequencer/eventText.ts';

function assert(condition, message) {
  if (!condition) {
    throw new Error(`SELECTION SMOKE FAILED: ${message}`);
  }
}

const map = {
  id: 'test.map',
  version: 1,
  width: 8,
  height: 8,
  tileFt: 5,
  diagonal: 'flat',
  diagonalCorners: 'blocked',
  groundTiles: [],
  wallTiles: [],
  layers: [
    {
      z: 1,
      name: null,
      heightFt: 10,
      elevationFt: 0,
      ground: [],
      horizontalWalls: [],
      verticalWalls: [],
    },
  ],
};
const units = [
  { id: 'hero', position: { x: 7, y: 7 }, faction: 'party' },
  { id: 'goblin', position: { x: 3, y: 2 }, faction: 'enemy' },
  { id: 'goblin2', position: { x: 7, y: 6 }, faction: 'enemy' },
];
const baseContext = {
  map,
  actorId: 'hero',
  units,
  hoveredCell: null,
  selectedOrigin: null,
  axisDeg: null,
};

const directAim = (x, y) => ({
  method: 'ranged',
  requested: { x, y, z: 1 },
  impact: { x, y, z: 1 },
  impactEdge: null,
  blockedBy: null,
  trajectory: [{ x, y, z: 1 }],
  targetIds: [],
});
const attack = {
  rangeCells: [
    { x: 1, y: 0 },
    { x: 1, y: 1 },
  ],
  targets: ['goblin'],
  aims: [directAim(1, 0), directAim(1, 1)],
};
const attackVisuals = buildSelectionVisuals({ kind: 'attack', option: attack }, baseContext);
assert(
  attackVisuals.cells.some(
    (group) =>
      group.tone === 'selectable' &&
      group.cells.length === 2 &&
      group.cells.some((cell) => cell.x === 1 && cell.y === 1),
  ),
  'attack rangeCells should be yellow selectable cells',
);
assert(
  attackVisuals.units.some(
    (group) => group.tone === 'hostile' && group.unitIds.includes('goblin'),
  ),
  'attack targets should be red hostile units',
);

const aimedAttack = {
  ...attack,
  aims: [
    {
      method: 'ranged',
      requested: { x: 3, y: 2, z: 1 },
      impact: { x: 3, y: 1, z: 1 },
      impactEdge: { axis: 'horizontal', x: 3, y: 2 },
      blockedBy: { kind: 'wall', cell: null, edge: { axis: 'horizontal', x: 3, y: 2 } },
      trajectory: [{ x: 3, y: 1, z: 1 }],
      targetIds: [],
    },
  ],
};
const aimedVisuals = buildSelectionVisuals(
  { kind: 'attack', option: aimedAttack },
  { ...baseContext, selectedAim: { x: 3, y: 2, z: 1 } },
);
assert(
  aimedVisuals.aims?.length === 1 &&
    aimedVisuals.aims[0].selected &&
    aimedVisuals.aims[0].requested.x === 3 &&
    aimedVisuals.aims[0].requested.y === 2 &&
    aimedVisuals.aims[0].impact.y === 1 &&
    aimedVisuals.aims[0].blockedBy.kind === 'wall' &&
    aimedVisuals.aims[0].impactEdge.axis === 'horizontal',
  'selected attack aim projection carries requested/impact/blockedBy/impactEdge',
);


// 战争迷雾：完全实时可见且直达的格保持实线；部分可见/记忆/未探索格与落点修正格为虚线黄框。
const fogView = {
  cells: [
    { x: 1, y: 0, z: 1, state: 'visible', coverage: 1 },
    { x: 1, y: 1, z: 1, state: 'visible', coverage: 0.5 },
    { x: 3, y: 2, z: 1, state: 'remembered', coverage: 0 },
  ],
  units: [
    { unitId: 'hero', knowledge: 'visible', profile: { position: { x: 7, y: 7, z: 1 } } },
    { unitId: 'goblin', knowledge: 'remembered', profile: { position: { x: 3, y: 2, z: 1 } } },
  ],
  objects: [],
  knownInitiative: ['hero', 'goblin'],
  revealedInitiative: ['goblin'],
};
const foggedAttackVisuals = buildSelectionVisuals(
  { kind: 'attack', option: attack },
  { ...baseContext, fog: fogView, fullVision: false },
);
const certainCells = foggedAttackVisuals.cells.find((group) => group.tone === 'selectable')?.cells ?? [];
const uncertainCells = foggedAttackVisuals.cells.find((group) => group.tone === 'uncertain')?.cells ?? [];
assert(
  certainCells.length === 1 && certainCells[0].x === 1 && certainCells[0].y === 0,
  'fully visible direct cell stays solid yellow',
);
assert(
  uncertainCells.length === 1 && uncertainCells[0].x === 1 && uncertainCells[0].y === 1,
  'partially visible cell is marked uncertain (dashed yellow)',
);
assert(
  !foggedAttackVisuals.units.some((group) => group.unitIds.includes('goblin')),
  'remembered/hidden enemy target is not marked as live hostile under fog',
);
const concealedVisuals = buildSelectionVisuals(
  { kind: 'attack', option: aimedAttack },
  {
    ...baseContext,
    fog: fogView,
    fullVision: false,
    selectedAim: { x: 3, y: 2, z: 1 },
  },
);
assert(
  concealedVisuals.aims?.[0].impact.x === 3 &&
    concealedVisuals.aims[0].impact.y === 2 &&
    concealedVisuals.aims[0].blockedBy === null &&
    concealedVisuals.aims[0].trajectory.length === 0,
  'hidden aim preview is redacted to requested cell under fog',
);
const revealedAimVisuals = buildSelectionVisuals(
  { kind: 'attack', option: aimedAttack },
  {
    ...baseContext,
    fog: fogView,
    fullVision: true,
    selectedAim: { x: 3, y: 2, z: 1 },
  },
);
assert(
  revealedAimVisuals.aims?.[0].impact.y === 1 &&
    revealedAimVisuals.aims[0].blockedBy.kind === 'wall',
  'full vision keeps corrected aim preview',
);

const singleHarm = {
  targeting: { kind: 'unit' },
  effectKind: 'harm',
  rangeCells: [{ x: 0, y: 0 }, { x: 3, y: 2 }],
  targets: ['goblin'],
  areaOrigins: [],
  areaCandidates: [],
  area: null,
};
const harmVisuals = buildSelectionVisuals(
  { kind: 'spell', option: singleHarm },
  baseContext,
);
assert(
  harmVisuals.cells.some((group) => group.tone === 'selectable' && group.cells.length === 2),
  'single-target spell should show range cells',
);
assert(
  harmVisuals.units.some(
    (group) => group.tone === 'hostile' && group.unitIds.includes('goblin'),
  ),
  'harm spell target should be red',
);

const singleHeal = {
  ...singleHarm,
  effectKind: 'heal',
  targets: ['hero', 'goblin'],
};
const healVisuals = buildSelectionVisuals(
  { kind: 'spell', option: singleHeal },
  baseContext,
);
assert(
  healVisuals.units.some(
    (group) =>
      group.tone === 'heal' &&
      group.unitIds.includes('hero') &&
      group.unitIds.includes('goblin'),
  ),
  'heal spell targets should be green',
);

const fireball = {
  targeting: { kind: 'area' },
  effectKind: 'harm',
  rangeCells: [],
  targets: [],
  areaOrigins: [{ x: 2, y: 2 }],
  areaCandidates: ['hero', 'goblin', 'goblin2'],
  area: {
    shape: 'sphere',
    radiusFt: 20,
    sizeFt: null,
    lengthFt: null,
    affects: 'all',
    originKind: 'selected',
    direction: null,
    directionMode: null,
    axisDeg: null,
    axisMode: null,
    spreadDeg: null,
    includeOrigin: false,
    metric: 'euclidean',
  },
};
const poiOnly = buildSelectionVisuals({ kind: 'spell', option: fireball }, baseContext);
assert(
  poiOnly.cells.some(
    (group) =>
      group.tone === 'poi' &&
      group.cells.length === 1 &&
      group.cells[0].x === 2 &&
      group.cells[0].y === 2,
  ),
  'unselected POI should show gray legal origins',
);
assert(
  !poiOnly.cells.some((group) => group.tone === 'affected'),
  'no affected cells before a POI is selected or hovered',
);
assert(
  !poiOnly.units.some((group) => group.unitIds.length > 0),
  'no affected units before a POI is selected or hovered',
);

const hoverIllegal = buildSelectionVisuals(
  { kind: 'spell', option: fireball },
  { ...baseContext, hoveredCell: { x: 3, y: 2 } },
);
assert(
  !hoverIllegal.cells.some((group) => group.tone === 'affected'),
  'hovering an illegal origin should not preview an area',
);

const hoverLegal = buildSelectionVisuals(
  { kind: 'spell', option: fireball },
  { ...baseContext, hoveredCell: { x: 2, y: 2 } },
);
assert(
  hoverLegal.cells.some(
    (group) =>
      group.tone === 'affected' &&
      group.cells.some((cell) => cell.x === 3 && cell.y === 2),
  ),
  'hovering a legal POI should show yellow affected cells',
);
assert(
  hoverLegal.units.some(
    (group) =>
      group.tone === 'hostile' &&
      group.unitIds.includes('goblin') &&
      !group.unitIds.includes('goblin2'),
  ),
  'hovering a legal POI should mark only affected hostile units red',
);
assert(
  !hoverLegal.units.some((group) => group.unitIds.includes('hero')),
  'hero outside the sphere should not be marked',
);

const selectedArea = buildSelectionVisuals(
  { kind: 'spell', option: fireball },
  { ...baseContext, selectedOrigin: { x: 2, y: 2 } },
);
assert(
  selectedArea.cells.some((group) => group.tone === 'affected'),
  'selected POI should keep affected cells',
);
assert(
  selectedArea.units.some((group) => group.tone === 'hostile'),
  'selected POI should keep affected units',
);

const cone = {
  targeting: { kind: 'area' },
  effectKind: 'harm',
  rangeCells: [],
  targets: [],
  areaOrigins: [{ x: 0, y: 0 }],
  areaCandidates: ['goblin'],
  area: {
    shape: 'cone',
    radiusFt: null,
    sizeFt: null,
    lengthFt: 15,
    affects: 'all',
    originKind: 'selected',
    direction: null,
    directionMode: null,
    axisDeg: null,
    axisMode: 'aimed',
    spreadDeg: 53,
    includeOrigin: false,
    metric: null,
  },
};
const coneVisuals = buildSelectionVisuals(
  { kind: 'spell', option: cone },
  { ...baseContext, hoveredCell: { x: 0, y: 0 }, axisDeg: 90 },
);
assert(coneVisuals.coneOutline, 'cone should expose an outline');
assert(
  coneVisuals.coneOutline.axisDeg === 90 &&
    coneVisuals.coneOutline.spreadDeg === 53 &&
    coneVisuals.coneOutline.lengthCells === 3 &&
    coneVisuals.coneOutline.origin.x === 0 &&
    coneVisuals.coneOutline.origin.y === 0,
  'cone outline params should match option and current axis',
);
const expectedCone = resolveAreaCells(
  {
    shape: 'cone',
    lengthFt: 15,
    axisDeg: 90,
    spreadDeg: 53,
    includeOrigin: false,
  },
  { width: map.width, height: map.height, tileFt: map.tileFt, layers: map.layers.map((l) => ({ z: l.z, elevationFt: l.elevationFt, heightFt: l.heightFt })) },
  { x: 0, y: 0, z: 1 },
);
assert(expectedCone.ok, 'reference cone geometry resolves');
const coneCells =
  coneVisuals.cells.find((group) => group.tone === 'affected')?.cells ?? [];
assert(
  coneCells.length === expectedCone.geometry.cells.length &&
    expectedCone.geometry.cells.every((cell) =>
      coneCells.some((entry) => entry.x === cell.x && entry.y === cell.y),
    ),
  'cone affected cells should come from shared resolveAreaCells',
);

const empty = buildSelectionVisuals(null, baseContext);
assert(
  empty.cells.length === 0 && empty.units.length === 0 && !empty.coneOutline,
  'null source should produce empty visuals',
);

const logUnits = [
  { id: 'hero', name: 'Hero' },
  { id: 'goblin', name: 'Goblin' },
];
const piercingLog = formatEvent(
  {
    kind: 'DamageDealt',
    sourceId: 'hero',
    targetId: 'goblin',
    amount: 6,
    hpAfter: 4,
    critical: false,
    damageType: 'piercing',
  },
  logUnits,
);
assert(
  piercingLog.includes('受到 6 点穿刺伤害') && piercingLog.includes('剩余 4'),
  `damage log should include localized damage type: ${piercingLog}`,
);
const fireLog = formatEvent(
  {
    kind: 'DamageDealt',
    sourceId: 'hero',
    targetId: 'goblin',
    amount: 3,
    hpAfter: 1,
    critical: true,
    damageType: 'fire',
  },
  logUnits,
);
assert(fireLog.includes('火焰伤害'), `fire damage log should include 火焰: ${fireLog}`);

// 战斗反馈文本规则（像素弹窗的纯表现逻辑）。
const damageTypes = [
  'slashing',
  'piercing',
  'bludgeoning',
  'fire',
  'cold',
  'lightning',
  'acid',
  'poison',
  'necrotic',
  'radiant',
  'force',
  'psychic',
  'thunder',
];
assert(
  damageTypes.every((type) => typeof DAMAGE_TYPE_COLORS[type] === 'string') &&
    new Set(damageTypes.map(damageTypeColor)).size === damageTypes.length,
  'every damage type should have a distinct color',
);
assert(
  damageTypeColor('unknown-type') === FEEDBACK_COLORS.fallbackDamage,
  'unknown damage type should fall back to neutral damage color',
);

const normalDamage = damagePopup({ amount: 12, damageType: 'piercing', critical: false });
assert(
  normalDamage.length === 1 &&
    normalDamage[0].text === '12' &&
    normalDamage[0].color === DAMAGE_TYPE_COLORS.piercing,
  'normal damage popup should be a plain colored number',
);
const critDamage = damagePopup({ amount: 12, damageType: 'fire', critical: true });
assert(
  critDamage.map((run) => run.text).join('') === 'CRIT 12' &&
    critDamage[0].color === FEEDBACK_COLORS.crit &&
    critDamage[1].color === damageTypeColor('fire'),
  'critical damage popup should prepend gold CRIT and color the number by damage type',
);

const miss = missPopup();
assert(
  miss.length === 1 && miss[0].text === 'MISS' && miss[0].color === FEEDBACK_COLORS.miss,
  'miss popup should be gray MISS',
);
const saveOk = savingThrowPopup(true);
const saveFail = savingThrowPopup(false);
assert(
  saveOk[0].text === 'SV success' &&
    saveOk[0].color === FEEDBACK_COLORS.saveSuccess &&
    saveFail[0].text === 'SV failed' &&
    saveFail[0].color === FEEDBACK_COLORS.saveFailed &&
    saveOk[0].color !== saveFail[0].color,
  'saving throw popups should be color-coded SV success / SV failed',
);
const heal = healPopup(7);
assert(
  heal[0].text === '+7' && heal[0].color === FEEDBACK_COLORS.heal,
  'healing popup should show green +N',
);
const status = effectPopup('paralyzed');
const statusOverride = effectPopup('paralyzed', '#ffffff');
assert(
  status[0].text === 'paralyzed' &&
    status[0].color === FEEDBACK_COLORS.effect &&
    statusOverride[0].color === '#ffffff',
  'effect popup should preserve label and allow color override',
);
const sourceName = sourceNamePopup('Magic Missile');
assert(
  sourceName.length === 1 &&
    sourceName[0].text === 'Magic Missile' &&
    sourceName[0].color === FEEDBACK_COLORS.cast,
  'source name popup should show English source name in pixel label',
);

assert(
  horizontalBounceDirection({ x: 1 }, { x: 5 }) === -1 &&
    horizontalBounceDirection({ x: 5 }, { x: 1 }) === 1 &&
    horizontalBounceDirection({ x: 2 }, { x: 2 }) === -1,
  'popup bounce direction should be horizontally opposite the attack with fixed same-column fallback',
);

// 弹窗运动：弹跳与滑行必须同向、水平速度更缓和，滑动速度可在 UI 代码内覆盖。
const sampleTimes = [0.14, 0.41, 0.65, POPUP_MOTION.slideEnd, 1];
assert(
  sampleTimes.every((t) => samplePopupMotion(t, 1).offsetX >= 0) &&
    sampleTimes.every((t) => samplePopupMotion(t, -1).offsetX <= 0) &&
    samplePopupMotion(0.65, 1).offsetX > 0 &&
    samplePopupMotion(1, 1).offsetX > 0,
  'bounce and slide should always move in the same configured direction',
);
const bounce1Mid = samplePopupMotion(POPUP_MOTION.bounce1End, 1);
const bounce2End = samplePopupMotion(POPUP_MOTION.bounce2End, 1);
const slideEnd = samplePopupMotion(POPUP_MOTION.slideEnd, 1);
const finalSample = samplePopupMotion(1, 1);
assert(
  bounce1Mid.offsetX === POPUP_MOTION.bounce1Px &&
    bounce2End.offsetX - bounce1Mid.offsetX === POPUP_MOTION.bounce2Px &&
    POPUP_MOTION.bounce2Px < POPUP_MOTION.bounce1Px &&
    POPUP_MOTION.slideSpeedPxPerSec < 48,
  'decaying bounce and slower default horizontal motion should be parameterized',
);
const slideTravel = slideEnd.offsetX - bounce2End.offsetX;
assert(
  slideTravel > 0 &&
    slideTravel < 8 &&
    Math.abs(finalSample.offsetX - slideEnd.offsetX) < 1e-9,
  'slide should move a small distance in the bounce direction and then hold while fading',
);
const customSlow = samplePopupMotion(1, 1, {
  ...POPUP_MOTION,
  slideSpeedPxPerSec: POPUP_MOTION.slideSpeedPxPerSec / 2,
});
const customStop = samplePopupMotion(1, 1, {
  ...POPUP_MOTION,
  slideSpeedPxPerSec: 0,
});
assert(
  customSlow.offsetX > bounce2End.offsetX &&
    customSlow.offsetX < finalSample.offsetX &&
    Math.abs(customStop.offsetX - bounce2End.offsetX) < 1e-9,
  'slide speed parameter should override default slide distance',
);

console.log('SELECTION SMOKE OK');
