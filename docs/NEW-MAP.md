# Adding a map

A new map is a clone of an original one: same ground, same looks, its own id,
name, people, monsters and gate. The first is **60001 League Of Legends**, made
from 40009 (Elf Passage, a cave that nothing led to).

What is in git and what is not:

- `apps/server/src/game/world/data/custom-maps.json` defines the maps. The seed
  adds them to those of `gamedata/data/world/core.json`; the client gets them
  from `/api/custom-maps`. No original file in `gamedata/` is changed.
- `tools/clone-map.mjs` makes the files of the maps in `gamedata/`, which is not
  in git. Everybody who runs a server or the dev client runs it once.

## Checklist

1. **Donor.** Pick a map from `maps` in `gamedata/assets/maps2/manifest.merged.json`.
   Its `rect` and `size` are in `gamedata/data/world/core.json`.
2. **Definition.** Add an entry to `custom-maps.json`. The key is the id: 60002 and
   up, so that it never meets an original one.
   - `name`: the only place it is written; the gate and the client take it from here.
   - `donor`, `rect`, `size`: `rect` and `size` as the donor has them.
   - `npcs`: `[npcId, x, y]`, in cells. An NPC with quests makes the quest guide
     lead here too, so take one without, or mean it.
   - `gates`: walked into without a door, `{ rect, to, at }` in cells; may stay `[]`.
   - `spawns`: by monster template, `[x, y, radius]`. One monster per 4 cells of
     radius, at least 1 and at most 16. The template decides level and strength.
3. **Gate.** Add an entry without a name to
   `apps/server/src/game/world/data/space-gates.json`: `at`, `radius` (how large it
   looks), `turn`, `arrive`, `face`, `price` (of a trip *to* this map), `minLevel`.
   `turn` is about `face` + 90. Every gate leads to every other; trips away cost
   what the destination costs, unless the pair is in `free`.
4. **Client, two lines.** The spot on the region picture in `REGION_SPOTS`
   (`apps/client/src/hud/world/gates-region.ts`, as shares of its width and
   height), and the id in `far` in `apps/client/src/hud/world/map-window.ts`,
   which lists it in the map window's Region tab.
5. **Check the places.**
   `pnpm --filter @laxelore/server exec tsx --test test/world/custom-maps.test.ts`
   The server does not know walls. This test does: it names every gate, NPC and
   spawn circle that is not wholly on ground one can walk to from the gate. Caves
   are narrow, so use several small circles.
6. **Files, seed, build, restart.** Stop the server first: PGlite allows one
   process at a time.

   ```sh
   node tools/clone-map.mjs
   pnpm --filter @laxelore/server seed
   pnpm build
   pnpm --filter @laxelore/server start
   ```

   The seed rewrites the game data only; accounts and characters stay.

`node tools/clone-map.mjs [gamedata folder]` makes every map in the file again, and
refuses an id that an original map has. For each it writes `map.json` (the layout
with the new id), `terrain.bin` and `solid.bin` in `gamedata/assets/maps2/<id>/`,
and the picture `gamedata/data/world/maps/<id>.webp`. The 3D models stay the donor's.

To give a map a look of its own, change those copies: fog and light in `map.json`,
the picture as any webp. Running the script again overwrites them.

## Gates and monsters for an original map

`apps/server/src/game/world/data/map-additions.json` adds to maps of `core.json`:
`gates` (as above; `at` must lie outside every gate of the other map, or one is sent
straight back), `spawns` (only for maps without monsters) and `respawnMs`. The seed
and the client (`/api/map-additions`) take it from there: seed again after a change.
`test/world/map-additions.test.ts` checks that all of it stands on walkable ground.

## When something is missing

- `[gates] ... is left out: its map does not exist`: the seed was not run.
- `[gates] ... the files of its map are missing`: the script was not run. The gate
  stays shut on purpose: a character on a map without files cannot enter the game.
- Before removing a map, move the characters on it (`map_id`, `x`, `y` in
  `characters`), for the same reason.
- No music plays: the client picks it by map id and has none for new ids.

## What a map from scratch would need

None of this exists yet. In order of effort:

| Part | Format | What it takes |
| --- | --- | --- |
| Ground grid | `terrain.bin`, gzip, version 2: heights, where one can walk, fine 9x9 patches on uneven cells | A writer, the reverse of `parseTerrain` (`apps/client/src/data/terrain.ts`), and a source of heights |
| Ground models | one GLB per 32x32 cells, node `t_<x>_<y>`, listed with its bounds in `map.json` | Meshes that match the grid's heights, with textures |
| Objects | GLBs with node `o<id>`, plus `instances.bin` with where each stands | Placing them, and marking their cells as not walkable in the grid |
| Solids | `solid.bin`, read by `apps/client/src/assets/solids.ts` | Optional: without it the client only warns |
| Picture | `<id>.webp`, covering `rect` | A top view drawn from the grid |
| Limits of `rect`, water, sky, fog | fields of `map.json` | Values by hand |

A flat arena or an island made by a script needs the first two and the picture. Maps
made in Blender need an exporter for all of them, and are the most work.
