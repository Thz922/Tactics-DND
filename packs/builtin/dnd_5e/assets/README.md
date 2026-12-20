# Sample assets

These SVGs are simple CC0 placeholders generated for the sample pack. They are
not final artwork and they do not participate in `contentHash`.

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

The placeholder SVGs in this directory are released as CC0.

The declarative animation JSON files in `animations/` are original content
licensed under CC BY-NC-SA 4.0 (see
[CONTENT-LICENSE.md](../../../../CONTENT-LICENSE.md)).

SRD 5.2.1-derived material elsewhere in this pack remains CC-BY-4.0 with
attribution to Wizards of the Coast LLC; see
[THIRD_PARTY_NOTICES.md](../../../../THIRD_PARTY_NOTICES.md) and
[../README.md](../README.md) for the entry list.
