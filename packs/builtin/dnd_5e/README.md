# D&D 5E 2024 Sample Pack

This is an **illustrative subset** of the 2024 SRD used to demonstrate the
resource-pack layout. It is not a complete SRD pack. `engine/content/pack-content.ts`
currently loads `effects/`, `items/`, `spells/`, `units/`, `characters/`,
`objects/`, `maps/` (including optional `.tiles`), and `campaigns/`.

## Contents

| Path | Contents |
|---|---|
| `units/` | `human` base body, `goblin` monster template |
| `characters/` | `fighter`/`rogue` level 1 and `mage` level 5 character templates |
| `spells/` | `fire_bolt`, `chromatic_orb`, `cure_wounds`, `fireball` sample spells |
| `items/` | 12 item templates (weapons, armor, shield, potion, magic items, container, gem) |
| `effects/` | reusable on-hit, on-use, and area effects |
| `objects/` | wooden door and locked chest |
| `maps/` | one 12×12 single-layer sample map |
| `campaigns/` | one sample campaign: fighter + mage vs 3 goblins on the sample map |
| `assets/` | CC0 SVG placeholders; not part of `contentHash` |

The pack deliberately does not contain `conditions/` or `triggers/` yet.

**Content schema (schemaVersion 7, astVersion 4)**: `trigger` is a single
`all/any/not` tree over trigger-probe leaves (`{ event, probe }` or
`{ event, left, cmp, right }`); `damage` uses `parts: [{ damageType, amount }]`
where `amount` may be a controlled dice expression such as `"1d6 + 2"`. See
`docs/EFFECT_FORMAT.md`. The map uses `schemaVersion 7` with
`base + ordered overlays` (`from`/`to` closed rects or `at` points), boundary
wall planes, and optional RLE `.tiles` payloads; see `docs/MAP_FORMAT.md`.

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

See [docs/RESOURCE_PACK.md](../../../docs/RESOURCE_PACK.md) for the full layout
and authoring guide.

## License

Sample content derived from System Reference Document 5.2.1 by Wizards of the
Coast LLC is CC-BY-4.0. Placeholder SVGs in `assets/` are CC0. This project is
not affiliated with or endorsed by Wizards of the Coast.
