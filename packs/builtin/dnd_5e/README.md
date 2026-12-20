# D&D 5E 2024 Sample Pack

This is an **illustrative subset** of the 2024 SRD used to demonstrate the
resource-pack layout. It is not a complete SRD pack. `engine/content/pack-content.ts`
currently loads `effects/`, `items/`, `spells/`, `units/`, `characters/`,
`objects/`, `maps/` (including optional `.tiles`), and `campaigns/`.
Pack version: `0.4.0` (schemaVersion 8 / astVersion 4).

## Contents

| Path | Contents |
|---|---|
| `units/` | `human` base body, `goblin` monster template, `regular_cavalry` and `regular_infantry` |
| `characters/` | `fighter`/`rogue` level 1, `mage` level 5; `tairitsu`/`kokoro`/`james_n`/`milk_d` level 2 |
| `spells/` | 9 spells: `fire_bolt`, `chromatic_orb`, `cure_wounds`, `fireball`, `radiant_dart`, `healing_word`, `sorcerous_bolt`, `magic_missile`, `scorching_cone` |
| `items/` | 18 item templates (weapons, armor, shield, potion, magic items, container, gem, training gear, cavalry lance, cloth armor) |
| `effects/` | reusable on-hit, on-use, area, and `cavalry_charge` effects |
| `objects/` | wooden door and locked chest |
| `maps/` | `goblin_warren` (12×12, 5ft) and `muster_field` (24×24, 10ft, meadow/path/tall grass/5ft low stone walls) |
| `campaigns/` | `goblin_warren` (fighter + mage vs 3 goblins) and `muster_field_betrayal` (4 level-2 adventurers vs 6 Regular Calvary + 4 Regular Infantry) |
| `assets/` | 27 CC0 SVG placeholders + `animations/` 3 个声明式动画 JSON（`magic_missile`、`magic_missile_impact`、`generic_impact`）；not part of `contentHash` |

The pack deliberately does not contain `conditions/` or `triggers/` yet.

**Content schema (schemaVersion 8, astVersion 4)**: `trigger` is a single
`all/any/not` tree over trigger-probe leaves (`{ event, probe }` or
`{ event, left, cmp, right }`); `damage` uses `parts: [{ damageType, amount }]`
where `amount` may be a controlled dice expression such as `"1d6 + 2"`. See
`docs/backend_logic/EFFECT_FORMAT.md`. The map uses `schemaVersion 8` with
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

| Directory | Files |
|---|---|
| `spells/` | `chromatic_orb.json`, `cure_wounds.json`, `fire_bolt.json`, `fireball.json`, `healing_word.json`, `magic_missile.json` |
| `items/` | `bag_of_holding.json`, `chain_mail.json`, `longsword.json`, `necklace_of_fireballs.json`, `potion_of_healing.json`, `ring_of_protection.json`, `scimitar.json`, `shield.json`, `shortsword.json`, `studded_leather.json` |
| `units/` | `goblin.json` |
| `effects/` | `fireball_bead.json`, `potion_of_healing.json` |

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
