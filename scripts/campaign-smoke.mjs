// 角色内容 + Campaign 读取/开局冒烟（无测试框架）：
//   npm run smoke:campaign
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ActorLoadError,
  loadCharacterRegistryFromDirectory,
} from '../engine/content/actor-loader.ts';
import {
  CampaignLoadError,
  loadCampaignRegistryFromDirectory,
} from '../engine/content/campaign-loader.ts';
import { loadBuiltinContent } from '../engine/content/pack-content.ts';
import { buildEngineCatalog } from '../engine/content/catalog.ts';
import { downloadRequirements } from '../engine/core/campaigns/contract.ts';
import { armorClass, attackBonus, weaponAction } from '../engine/rulesets/dnd2024/derive/index.ts';
import { instantiateUnit } from '../engine/rulesets/dnd2024/actors.ts';
import { dnd2024Probes } from '../engine/rulesets/dnd2024/probes/index.ts';
import { createEncounterFromCampaign } from '../engine/scenarios/campaign-encounter.ts';
import {
  createEncounter,
  GOBLIN_ID,
  HERO_ID,
  SCENARIO,
} from '../engine/scenarios/demo-duel.ts';
import { hashState } from '../shared/hash.ts';

function assert(condition, message) {
  if (!condition) {
    throw new Error(`CAMPAIGN SMOKE FAILED: ${message}`);
  }
}

function readPackJson(relative) {
  const base = fileURLToPath(new URL('../packs/builtin/dnd_5e/', import.meta.url));
  return JSON.parse(readFileSync(join(base, relative), 'utf8'));
}

const tempRoot = mkdtempSync(join(tmpdir(), 'tactical5e-campaign-'));

try {
  const content = loadBuiltinContent({ probes: dnd2024Probes });

  // 1) 角色/物品内容读取
  assert(content.items.ids().length === 63, '63 items loaded');
  assert(
    content.units.ids().length === 44 &&
      [
        'dnd_5e.unit.goblin',
        'dnd_5e.unit.human',
        'dnd_5e.unit.regular_cavalry',
        'dnd_5e.unit.regular_infantry',
        'dnd_5e.unit.bandit',
        'dnd_5e.unit.guard',
        'dnd_5e.unit.wolf',
        'dnd_5e.unit.ogre',
        'dnd_5e.unit.hill_giant',
      ].every((id) => content.units.ids().includes(id)),
    'units loaded',
  );
  assert(content.spells.ids().length === 19, '19 spells loaded');
  assert(content.conditions.ids().length === 6, '6 conditions loaded');
  assert(content.areaEffects.ids().length === 3, '3 area effects loaded');
  assert(
    content.characters.ids().length === 7 &&
      content.characters.ids().includes('dnd_5e.character.tairitsu') &&
      content.characters.ids().includes('dnd_5e.character.kokoro') &&
      content.characters.ids().includes('dnd_5e.character.james_n') &&
      content.characters.ids().includes('dnd_5e.character.milk_d'),
    'characters loaded',
  );
  assert(
    content.campaigns.ids().includes(SCENARIO.campaignId) &&
      content.campaigns.ids().includes('dnd_5e.campaign.muster_field_betrayal'),
    'campaigns loaded',
  );
  const campaign = content.campaigns.get(SCENARIO.campaignId);
  assert(campaign && campaign.players.length === 2 && campaign.enemies.length === 3, 'campaign actors');
  assert(campaign.author === 'Tactics DND', 'campaign author parsed from campaign field');
  const catalog = buildEngineCatalog(content);
  assert(
    catalog.campaigns.length === 3 &&
      catalog.campaigns.every((entry) => entry.author === 'Tactics DND'),
    'campaign catalog uses campaign-level author (Tactics DND)',
  );

  // 2) Campaign 驱动开局：实例化/装备/动作/阵营/控制者/地图物件
  {
    const state = createEncounterFromCampaign(
      20261212,
      '2024',
      content,
      SCENARIO.campaignId,
    );
    const hero = state.units.find((unit) => unit.id === HERO_ID);
    const goblin = state.units.find((unit) => unit.id === GOBLIN_ID);
    assert(hero && goblin, 'campaign units created');
    assert(hero.tier === 'character' && hero.contentId === 'dnd_5e.character.fighter', 'player uses character');
    assert(hero.position.x === 2 && hero.position.y === 2, 'player on map spawn');
    assert(hero.faction === 'party' && hero.control.seatId === 'seat-1' && hero.control.controller === 'player', 'player faction/control');
    assert(hero.hp === 12 && hero.baseMaxHp === 12, 'player hp initialized');
    assert(armorClass(hero).final === 18, 'player AC from chain mail + shield');
    assert(
      hero.equipmentSlots?.armor === 'dnd_5e.item.chain_mail' &&
        hero.equipmentSlots?.mainHand === 'dnd_5e.item.flaming_longsword' &&
        hero.equipmentSlots?.offHand === 'dnd_5e.item.shield',
      'player equipment slots',
    );
    const heroAction = weaponAction(hero);
    assert(heroAction && heroAction.attack?.kind === 'melee', 'player weapon action generated');
    assert(heroAction.attack.damageDice.count === 1 && heroAction.attack.damageDice.faces === 8, 'longsword damage dice');
    assert(heroAction.attack.damageType === 'slashing', 'longsword damage type');
    assert(heroAction.attack.ability === 'str' && heroAction.attack.proficient, 'longsword profile');
    assert(heroAction.attack.magicBonus === 1, 'flaming longsword +1');
    assert(attackBonus(hero, heroAction).final === 6, 'fighter attack bonus +6');
    assert(
      hero.effects.some((effect) => effect.effectId === 'dnd_5e.effect.flaming_on_hit'),
      'equipped weapon effect attached',
    );

    assert(goblin.tier === 'entity' && goblin.contentId === 'dnd_5e.unit.goblin', 'enemy uses unit');
    assert(goblin.position.x === 5 && goblin.position.y === 5, 'enemy on map spawn');
    assert(goblin.faction === 'enemy' && goblin.control.controller === 'ai' && goblin.control.seatId === null, 'enemy faction/control');
    assert(goblin.hp === 7 && armorClass(goblin).final === 15, 'goblin hp/ac');
    const goblinAction = weaponAction(goblin);
    assert(goblinAction && goblinAction.attack?.ability === 'dex', 'finesse scimitar chooses dex');
    assert(attackBonus(goblin, goblinAction).final === 4, 'goblin attack bonus +4');

    const instanceOf = (unitId, name) => {
      const definition = content.units.get(unitId);
      assert(definition, `${unitId} definition exists`);
      return instantiateUnit(
        definition,
        {
          id: `test.${name}`,
          faction: 'enemy',
          control: { seatId: null, controller: 'ai' },
          position: { x: 0, y: 0 },
        },
        content,
      );
    };
    const bandit = instanceOf('dnd_5e.unit.bandit', 'bandit');
    const banditAction = weaponAction(bandit);
    assert(bandit.baseMaxHp === 11 && armorClass(bandit).final === 12, 'bandit hp/ac');
    assert(banditAction && attackBonus(bandit, banditAction).final === 3, 'bandit attack bonus +3');
    const guard = instanceOf('dnd_5e.unit.guard', 'guard');
    assert(armorClass(guard).final === 16, 'guard AC 16');
    const wolf = instanceOf('dnd_5e.unit.wolf', 'wolf');
    const wolfAction = weaponAction(wolf);
    assert(wolfAction && attackBonus(wolf, wolfAction).final === 4, 'wolf attack bonus +4');
    const ogre = instanceOf('dnd_5e.unit.ogre', 'ogre');
    const ogreAction = weaponAction(ogre);
    assert(
      ogre.baseMaxHp === 68 &&
        armorClass(ogre).final === 11 &&
        ogreAction &&
        attackBonus(ogre, ogreAction).final === 6,
      'ogre hp/ac/attack',
    );

    assert(state.map.id === 'dnd_5e.map.goblin_warren' && state.map.objects.length === 2, 'map objects instantiated');
    assert(state.phase === 'turn' && state.order.length === 5, 'encounter started with initiative');
    const goblins = state.units.filter((unit) => unit.contentId === 'dnd_5e.unit.goblin');
    assert(goblins.length === 3, 'three goblin enemies spawned');

    const again = createEncounter(20261212, '2024', content);
    assert(hashState(again) === hashState(state), 'same seed/content -> same state hash');
    const legacy = createEncounter(20261212);
    assert(hashState(legacy) === hashState(state), 'legacy createEncounter delegates to campaign');
  }

  // 3) Campaign 正例：requirements packs + downloads 读取（不联网）
  {
    const dir = join(tempRoot, 'campaign-ok');
    mkdirSync(dir);
    const withReqs = {
      ...campaign,
      id: 'test.campaign.req',
      requirements: {
        packs: [{ id: 'dnd_5e', version: '0.5.0' }],
        downloads: [
          {
            id: 'hd-assets',
            kind: 'asset-pack',
            version: '1.0.0',
            url: 'https://example.com/hd-assets.zip',
            sha256: 'a'.repeat(64),
            sizeBytes: 1234,
            required: true,
            description: 'Optional high-resolution art',
          },
        ],
      },
    };
    writeFileSync(join(dir, 'req.json'), JSON.stringify(withReqs));
    const registry = loadCampaignRegistryFromDirectory(dir, {
      maps: content.maps,
      units: content.units,
      characters: content.characters,
      installedPacks: new Map([['dnd_5e', '0.5.0']]),
    });
    const loaded = registry.get('test.campaign.req');
    assert(loaded, 'campaign with requirements loaded');
    const downloads = downloadRequirements(loaded);
    assert(
      downloads.length === 1 &&
        downloads[0].id === 'hd-assets' &&
        downloads[0].required === true,
      'download requirements readable',
    );
  }

  // 4) Campaign 负例
  const deps = {
    maps: content.maps,
    units: content.units,
    characters: content.characters,
    installedPacks: new Map([['dnd_5e', '0.5.0']]),
  };
  const badCampaign = (name, mutate, expected) => {
    const dir = join(tempRoot, `bad-campaign-${name}`);
    mkdirSync(dir);
    const value = JSON.parse(JSON.stringify(campaign));
    value.id = `test.campaign.${name}`;
    mutate(value);
    writeFileSync(join(dir, `${name}.json`), JSON.stringify(value));
    let rejected = false;
    let message = '';
    try {
      loadCampaignRegistryFromDirectory(dir, deps);
    } catch (error) {
      rejected = error instanceof CampaignLoadError;
      message = error instanceof Error ? error.message : String(error);
    }
    assert(rejected && message.includes(expected), `campaign ${name} rejected: ${message}`);
  };

  badCampaign('map', (c) => { c.map.mapId = 'missing.map'; }, 'unknown map');
  badCampaign('character', (c) => { c.players[0].characterId = 'missing.character'; }, 'unknown character');
  badCampaign('unit', (c) => { c.enemies[0].unitId = 'missing.unit'; }, 'unknown unit');
  badCampaign('duplicate-actor', (c) => { c.enemies[0].id = c.players[0].id; }, 'duplicate actor id');
  badCampaign('spawnref', (c) => { c.players[0].spawn = { spawnRef: 'missing.spawn' }; }, 'SPAWN_REF_NOT_FOUND');
  badCampaign('out-of-bounds', (c) => { c.players[0].spawn = { x: 99, y: 2 }; }, 'SPAWN_OUT_OF_BOUNDS');
  badCampaign('wall', (c) => { c.players[0].spawn = { x: 0, y: 0 }; }, 'SPAWN_NOT_WALKABLE');
  badCampaign('occupied', (c) => { c.players[0].spawn = { x: 4, y: 4 }; }, 'SPAWN_OCCUPIED');
  badCampaign('duplicate-pos', (c) => { c.enemies[0].spawn = { x: 2, y: 2 }; }, 'duplicate actor position');
  badCampaign(
    'pack-missing',
    (c) => { c.requirements.packs = [{ id: 'other_pack', version: '1.0.0' }]; },
    'missing pack other_pack',
  );
  badCampaign(
    'pack-version',
    (c) => { c.requirements.packs = [{ id: 'dnd_5e', version: '9.9.9' }]; },
    'version mismatch',
  );
  badCampaign(
    'bad-url',
    (c) => {
      c.requirements.downloads = [
        { id: 'x', kind: 'file', version: '1', url: 'ftp://example.com/x', sha256: 'a'.repeat(64) },
      ];
    },
    'url',
  );
  badCampaign(
    'bad-hash',
    (c) => {
      c.requirements.downloads = [
        { id: 'x', kind: 'file', version: '1', url: 'https://example.com/x', sha256: 'not-a-hash' },
      ];
    },
    'sha256',
  );
  badCampaign(
    'duplicate-download',
    (c) => {
      const entry = {
        id: 'same',
        kind: 'file',
        version: '1',
        url: 'https://example.com/x',
        sha256: 'a'.repeat(64),
      };
      c.requirements.downloads = [entry, { ...entry }];
    },
    'duplicate download id',
  );

  // 5) Actor loader 负例：错误引用/装备槽/背包物品
  {
    const baseDir = join(tempRoot, 'bad-actors');
    const unitsDir = join(baseDir, 'units');
    const charsDir = join(baseDir, 'characters');
    mkdirSync(unitsDir, { recursive: true });
    mkdirSync(charsDir, { recursive: true });
    const fighter = readPackJson('characters/fighter.json');
    const testCases = [
      ['unknown-unit', { ...fighter, id: 'test.character.a', unitId: 'missing.unit' }, 'unknown unit'],
      ['unknown-item', { ...fighter, id: 'test.character.b', equipment: [{ slot: 'mainHand', itemId: 'missing.item' }] }, 'unknown item'],
      ['bad-slot', { ...fighter, id: 'test.character.c', equipment: [{ slot: 'armor', itemId: 'dnd_5e.item.longsword' }] }, 'cannot be equipped'],
      [
        'bad-backpack',
        { ...fighter, id: 'test.character.d', backpack: { capacity: { slots: 1, maxWeightLb: null }, entries: [{ itemId: 'missing.item', quantity: 1 }] } },
        'unknown item',
      ],
    ];
    for (const [name, definition, expected] of testCases) {
      const dir = join(charsDir, name);
      mkdirSync(dir);
      writeFileSync(join(dir, `${name}.json`), JSON.stringify(definition));
      let rejected = false;
      let message = '';
      try {
        loadCharacterRegistryFromDirectory(dir, { items: content.items, spells: content.spells }, content.units);
      } catch (error) {
        rejected = error instanceof ActorLoadError;
        message = error instanceof Error ? error.message : String(error);
      }
      assert(rejected && message.includes(expected), `actor ${name} rejected: ${message}`);
    }
  }

  console.log('CAMPAIGN SMOKE OK');
} finally {
  rmSync(tempRoot, { recursive: true, force: true });
}
