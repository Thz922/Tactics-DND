# D&D 5E 2024 Sample Pack

## Built-in Purpose

This is a **built-in sample resource pack** distributed with the application (`packs/builtin/dnd_5e/`, read-only). It is used to:

- demonstrate the resource-pack directory layout, entity JSON format, and asset conventions;
- provide playable sample content and 3 sample campaigns;
- serve as a starting point to copy when creating your own pack.

---

## Quick Copy: Create a New Pack

1. Copy this directory to `packs/local/<new_pack_id>/` (or `<data-dir>/packs/<new_pack_id>/`).
2. Change `id`, `name`, and `version` in `pack.json`, and change every entity ID prefix to `<new_pack_id>`.
3. Add or remove entities as needed; bump an entity's `version` after editing it; always use full IDs for cross-entity references.
4. When overriding entities from other packs, list their full IDs in `pack.json.overrides`.
5. Run validation:

```bash
npm run validate:pack -- packs/local/<new_pack_id>
```

For fields and authoring conventions, see [RESOURCE_PACK_GUIDE.md](../../../docs/resource_pack/RESOURCE_PACK_GUIDE.md), [RESOURCE_PACK.md](../../../docs/resource_pack/RESOURCE_PACK.md), and [DATA_FORMAT.md](../../../docs/data_format/DATA_FORMAT.md).

---

## License

This pack contains content under multiple licenses. **SRD-derived material must not be restricted to non-commercial use**:

| Scope | License |
|---|---|
| SRD 5.2.1-derived material (spells, monsters, items, and their Chinese translations and JSON adaptations) | [CC-BY-4.0](../../../THIRD_PARTY_NOTICES.md) |
| Original content (original campaigns, maps, characters, scenarios, custom spells/items/effects, and original text) | [CC BY-NC-SA 4.0](../../../CONTENT-LICENSE.md) |
| Placeholder and original SVG assets in `assets/` | [CC0](assets/README.md) |
| Declarative animation JSON in `assets/animations/` | [CC BY-NC-SA 4.0](../../../CONTENT-LICENSE.md) |

- **SRD attribution**: This pack includes material from the System Reference Document 5.2.1 ("SRD 5.2.1"), © Wizards of the Coast LLC, licensed under [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/legalcode). SRD material has been translated into Chinese and adapted into structured JSON. See [THIRD_PARTY_NOTICES.md](../../../THIRD_PARTY_NOTICES.md) for the full attribution, modification statement, and trademark disclaimer.
- **Unofficial notice**: This project is an independent fan work, not affiliated with or endorsed by Wizards of the Coast.

### SRD-Derived Entries (CC-BY-4.0)

- `spells/`: every spell except `radiant_dart.json`, `scorching_cone.json`, and `sorcerous_bolt.json` (13 SRD spells).
- `items/`: every item except `blue_quartz.json`, `cavalry_lance.json`, `cloth_armor.json`, `flaming_longsword.json`, `infantry_sword.json`, `model_staff.json`, `training_greatsword.json`, and `training_maul.json` (55 SRD items, including 45 weapon/attack profiles).
- `units/`: every unit except `human.json`, `regular_cavalry.json`, and `regular_infantry.json` (41 SRD units).
- `effects/`: `fireball_bead.json` and `potion_of_healing.json`.

All other files in `spells/`, `items/`, `units/`, `effects/`, `objects/`, `characters/`, `maps/`, and `campaigns/` are original content under CC BY-NC-SA 4.0. Where an entry combines SRD rules data with original expression, the SRD-derived portion remains available under CC-BY-4.0 and the original expression under CC BY-NC-SA 4.0.
