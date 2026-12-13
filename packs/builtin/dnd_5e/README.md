# D&D 5E 2024 Sample Pack

This is an **illustrative subset** of the 2024 SRD used to demonstrate the
resource-pack layout. It is not a complete SRD pack, and the runtime content
loader is not implemented yet.

## Contents

| Path | Contents |
|---|---|
| `units/` | `human` base body, `goblin` monster template |
| `characters/` | `fighter` and `rogue` level 1 character templates |
| `items/` | 12 item templates (weapons, armor, shield, potion, magic items, container, gem) |
| `effects/` | reusable on-hit, on-use, and area effects |
| `objects/` | wooden door and locked chest |
| `maps/` | one 12×12 single-layer sample map |
| `assets/` | CC0 SVG placeholders; not part of `contentHash` |

The pack deliberately does not contain `spells/`, `conditions/`, or `triggers/`
yet; those schemas are still being designed.

## Validate

From the repository root:

```bash
npm run validate:pack
```

The validator checks the manifest, envelopes, IDs, references, map RLE lengths,
and asset keys. It is a sample-pack sanity check, not the real loader.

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
