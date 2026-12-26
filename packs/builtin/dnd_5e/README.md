# D&D 5E 2024 Sample Pack

This is an **illustrative subset** of the 2024 SRD used to demonstrate the
resource-pack layout. It is not a complete SRD pack. `engine/content/pack-content.ts`
currently loads `effects/`, `conditions/`, `area_effects/`, `items/`, `spells/`, `units/`, `characters/`,
`objects/`, `maps/` (including optional `.tiles`), and `campaigns/`.
Pack version: `0.7.0` (schemaVersion 9 / astVersion 5).

## Contents

| Path | Contents |
|---|---|
| `units/` | 44 units: `human` base body, `goblin`, `regular_cavalry`, `regular_infantry`, plus 40 SRD common monsters (humans/humanoids, goblinoids, undead, beasts, giants, elementals) |
| `characters/` | `fighter`/`rogue` level 1, `mage` level 5; `tairitsu`/`kokoro`/`james_n`/`milk_d` level 2 |
| `spells/` | 19 spells: the 16 prior spells plus sample/adapted `darkness`, `gust_of_wind`, and `ignite_floor` |
| `items/` | 63 item templates: 18 sample items plus 45 SRD weapon/attack profiles used by the new monsters |
| `effects/` | reusable on-hit, on-use, area, and `cavalry_charge` effects |
| `conditions/` | 6 status definitions: `blinded`, `poisoned`, `restrained`, `paralyzed`, `burning` (levels 1–2), `exhaustion` (levels 1–6) |
| `area_effects/` | 3 dynamic clouds: `darkness`, `gust_of_wind`, `burning_ground` |
| `objects/` | wooden door and locked chest |
| `maps/` | `goblin_warren` (12×12, 5ft), `muster_field` (24×24, 10ft, meadow/path/tall grass/5ft low stone walls), and `two_story_tower` (16×16, 5ft, two-layer tower with north/south/east 4-block upper galleries, two stair portal pairs, transparent upper void, and east-west symmetric pillars/walls) |
| `campaigns/` | `goblin_warren` (fighter + mage vs 3 goblins), `muster_field_betrayal` (4 level-2 adventurers vs 6 Regular Calvary + 4 Regular Infantry), and `tower_ambush` (level-2 Tairitsu + Milk.D vs 2 goblin minions, 2 goblin warriors, and 2 goblin archers on the upper galleries) |
| `assets/` | 43 CC0 SVGs (34 prior + 3 area textures + 6 condition icons) + `animations/` 3 个声明式动画 JSON；not part of `contentHash` |

The 0.7.0 addition adds sample `conditions/` (level-based status effects), `area_effects/` (dynamic clouds), the Darkness / Gust of Wind / Ignite Floor spells, and area/condition SVG assets loaded via `src/render/areaArt.ts` and `src/render/conditionArt.ts`. Concentration and generic save actions remain deferred; sample spells are simplified for the current engine.

The 0.5.0 expansion stores only fields the current engine can represent:
monster stats, defenses, senses, skills, equipment-derived base weapon attacks,
and damage/healing spell mechanics. Unsupported traits, special actions, and
complex spell mechanics are tracked in [RESERVED.md](../../../RESERVED.md).

The pack contains sample `conditions/` and `area_effects/` but still deliberately no `triggers/` entity files.

**Content schema (schemaVersion 9, astVersion 5)**: `trigger` is a single
`all/any/not` tree over trigger-probe leaves (`{ event, probe }` or
`{ event, left, cmp, right }`); `damage` uses `parts: [{ damageType, amount }]`
where `amount` may be a controlled dice expression such as `"1d6 + 2"`. See
`docs/backend_logic/EFFECT_FORMAT.md`. The map uses `schemaVersion 9` with
`base + ordered overlays` (`from`/`to` closed rects or `at` points), boundary
wall planes, and optional RLE `.tiles` payloads; see `docs/data_format/MAP_FORMAT.md`.
Combat animations live in `assets/animations/*.json` (`formatVersion: 1`) and are
referenced by `bindings`; see `docs/frontend/ANIMATION_FORMAT.md`.

## Validate

From the repository root:

```bash
npm run validate:pack
```

The validator checks the manifest, envelopes, IDs, references, overlay
coordinates/tile ids, optional `.tiles` headers/RLE/hash, and asset keys. It is
a sample-pack sanity check; the runtime loaders live under `engine/content/`.

## Extending

1. Copy this directory to `packs/local/<new_pack_id>/`.
2. Change `pack.id` and all entity IDs to the new pack id.
3. Bump `pack.version` and each changed entity's `version`.
4. Add or override entities; declared overrides must be listed in `pack.json`.
5. Run `npm run validate:pack -- packs/local/<new_pack_id>`.

See [docs/resource_pack/RESOURCE_PACK_GUIDE.md](../../../docs/resource_pack/RESOURCE_PACK_GUIDE.md) for a
quick authoring guide, [docs/resource_pack/RESOURCE_PACK.md](../../../docs/resource_pack/RESOURCE_PACK.md)
for the detailed layout/assets reference, and
[docs/data_format/ITEM_OBJECT_FORMAT.md](../../../docs/data_format/ITEM_OBJECT_FORMAT.md) for the
item/object format.

## License

This pack contains content under different licenses:

- **SRD 5.2.1-derived material (CC-BY-4.0):** the SRD spells, monsters, items,
  and related effect data listed below, including their Chinese translations
  and structured JSON adaptations. See
  [THIRD_PARTY_NOTICES.md](../../../THIRD_PARTY_NOTICES.md) for the required
  SRD 5.2.1 attribution, modification statement, and trademark disclaimer.
  CC-BY-4.0 permits commercial use; these entries cannot be restricted to
  non-commercial use.
- **Original content (CC BY-NC-SA 4.0):** all other entries, including original
  campaigns, maps, characters, scenarios, custom spells/items/effects, and
  original text. See [CONTENT-LICENSE.md](../../../CONTENT-LICENSE.md).
- **Placeholder SVGs in `assets/` (CC0):** public domain dedication.
- **Declarative animation JSON in `assets/animations/`:** original content
  under CC BY-NC-SA 4.0.

### SRD-derived entries (CC-BY-4.0)

- `spells/`: every spell except `radiant_dart.json`, `scorching_cone.json`,
  and `sorcerous_bolt.json` (13 SRD spells).
- `items/`: every item except `blue_quartz.json`, `cavalry_lance.json`,
  `cloth_armor.json`, `flaming_longsword.json`, `infantry_sword.json`,
  `model_staff.json`, `training_greatsword.json`, and `training_maul.json`
  (55 SRD items, including all 45 weapon/attack profiles added in 0.5.0).
- `units/`: every unit except `human.json`, `regular_cavalry.json`, and
  `regular_infantry.json` (41 SRD units, including the 40 monsters added in
  0.5.0).
- `effects/`: `fireball_bead.json` and `potion_of_healing.json`.

All other files in `spells/`, `items/`, `units/`, `effects/`, `objects/`,
`characters/`, `maps/`, and `campaigns/` are original content under
CC BY-NC-SA 4.0 (for example `radiant_dart.json`, `scorching_cone.json`,
`sorcerous_bolt.json`, `blue_quartz.json`, `cavalry_lance.json`,
`cloth_armor.json`, `flaming_longsword.json`, `infantry_sword.json`,
`model_staff.json`, `training_greatsword.json`, `training_maul.json`,
`human.json`, `regular_cavalry.json`, `regular_infantry.json`,
`cavalry_charge.json`, and `flaming_on_hit.json`). Where an entry combines
SRD rules data with original expression, the SRD-derived portion remains
available under CC-BY-4.0 and the original expression under CC BY-NC-SA 4.0.

This project is unofficial and is not affiliated with or endorsed by Wizards
of the Coast.
