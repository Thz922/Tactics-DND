# Sample assets

Most SVGs in this directory are simple CC0 placeholders generated for the sample
pack. The four unit tokens `tokens/tairitsu.svg`, `tokens/kokoro.svg`,
`tokens/james_n.svg`, and `tokens/milk_d.svg` are original pixel-art character
tokens drawn for the Muster Field Betrayal party. The two-story tower set
(`tiles/tower_floor.svg`, `tiles/tower_upper.svg`, `tiles/tower_stairs.svg`,
`tiles/tower_wall.svg`, `tiles/tower_pillar.svg`, `backgrounds/tower_interior.svg`,
and `maps/two_story_tower.svg`) is original artwork drawn for the Two-Story
Tower test map. All of these SVGs are released as CC0. Assets do not
participate in `contentHash`.

## Key mapping

Content refers to assets with keys of the form `<packId>:<prefix>.<name>`.
For this pack, `dnd_5e:` maps to the `assets/` subdirectories:

| Key prefix | Directory |
|---|---|
| `token.` | `assets/tokens/` |
| `tile.` | `assets/tiles/` |
| `wall.` | `assets/walls/` |
| `bg.` | `assets/backgrounds/` |
| `item.` | `assets/items/` |
| `object.` | `assets/objects/` |
| `map.` | `assets/maps/` |
| `ui.` | `assets/ui/` |
| `animation.` | `assets/animations/`（声明式 JSON 动画；格式见 `docs/frontend/ANIMATION_FORMAT.md`） |

A theme may override any key without changing content or `contentHash`.

## License

All SVGs in this directory, including the four custom Betrayal unit tokens and
the two-story tower tiles, background, and thumbnail, are released as CC0.

The declarative animation JSON files in `animations/` are original content
licensed under CC BY-NC-SA 4.0 (see
[CONTENT-LICENSE.md](../../../../CONTENT-LICENSE.md)).

SRD 5.2.1-derived material elsewhere in this pack remains CC-BY-4.0 with
attribution to Wizards of the Coast LLC; see
[THIRD_PARTY_NOTICES.md](../../../../THIRD_PARTY_NOTICES.md) and
[../README.md](../README.md) for the entry list.
