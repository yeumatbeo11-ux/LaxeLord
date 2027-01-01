# tools

Adding a custom monster from start to finish: [CUSTOM-MONSTERS.md](CUSTOM-MONSTERS.md).

Adding a map (`clone-map.mjs`, `make-map.mjs`): [docs/NEW-MAP.md](../docs/NEW-MAP.md).

The maps, monsters and gear of levels 1 to 150 (`extend-gamedata.mjs`,
`convert-champions.mjs`, `make-world.mjs`), and all commands for a fresh `gamedata/`:
[docs/MAPS-MONSTERS-ITEMS.md](../docs/MAPS-MONSTERS-ITEMS.md).

Where players' shops can stand in Mioden (`market-ground.ts`): only to run again when
that map's terrain changes; the command is at the top of the file.

## convert-monster.mjs

Turns one source GLB into a monster the client can load. Run it from the repo
root after `pnpm install`; `gamedata/` is not in git, so run it again on every
machine that has a fresh one. The same command twice gives the same files.

```sh
node tools/convert-monster.mjs "relaxData/Cho'Gath/Cho'Gath.glb" --model 51900100 --height 3.2 --clips "8=Run@1.02" --hit 391
```

It writes `gamedata/assets/maps2/actors/mon_<model>.glb`, the texture next to
the others (`tex/sd` and `tex/hd`, WebP, at most 512 px) and the
`actor.monster.<model>` entry of `maps2/manifest.merged.json`. An id that
belongs to the original game is refused.

The file holds only the clips above. Bones that hold still during a clip get no
key frames, and the rest is quantized and meshopt compressed.

| Option | Meaning |
|---|---|
| `--model` | Model id. Ours start at 51900100. |
| `--height` | How far the top of the standing pose is above the ground, in cells. A player is 1.85, so 3.2 is about 1.7 times that. |
| `--lower` | Cells to move the model down, if it floats too high in every clip. |
| `--clips` | `<sequence>=<clip>[@seconds]`, separated by commas. `@seconds` stretches the clip, an empty name (`2=`) leaves it out. |
| `--hide` | Materials, separated by commas, whose parts are left out: blurs of a blow, parts only shown at times. |
| `--hit` | When the blow lands in the attack clip, in ms (default 400). Only noted in the manifest: the client shows the damage at 400 ms. |
| `--turn` | Degrees around the vertical axis, if the monster does not face its target. |
| `--gamedata` | Another gamedata folder. |

Sequences and what they use when `--clips` says nothing:

| 1 idle | 2 idle2 | 6 walk | 8 run | 10 hit | 11 hit_critical | 13 attack | 16 death |
|---|---|---|---|---|---|---|---|
| Idle1 | Idle2 | none, plays 8 | Run | none | none | Attack1 | Death |

1, 8, 13 and 16 are required; if one is missing the tool lists the clips the
file has. Then look at it in game:

- Feet slide: give run other seconds. Monsters move 4 cells a second. A new
  height needs new seconds in the same proportion (Cho'Gath: 3.2 cells, 1.02 s).
- The blow lands before or after the damage number: stretch attack until it
  lands at 400 ms.
- The body is removed 5 s after death, so keep death shorter than that.

## Putting it in the game

Add an entry to `apps/server/src/game/monsters/custom-monsters.json` and restart
the server (no seed, no client build). Every field is required, and the server
does not start with a wrong one:

- `hp` up to 65535 (the protocol has 16 bits), `atk` before the player's
  defense, `def` taken off every hit, `exp` per kill, `gold` `[least, most]`.
- `drops`: `rate` is the chance per kill, 0 to 1. `[]` for none.
- `spawns`: cells on that map. `radius` also decides how many: one per 4 cells,
  at least 1, at most 16. Whether the ground is walkable is not checked.

An entry with the `templateId` of an original monster replaces its numbers and
drops, and adds its spawns to the original ones.

Every other monster drops its quest items and, by its level, what
`level-drops.json` in the same folder lists: gear and potions with the same
`rate`. `"announce": true` tells the owner's party and guild.
