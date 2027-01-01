# Adding a map

A new map is either a clone of an original one (same ground, same looks, its own id,
name, people, monsters and gate), or has ground of its own, made by a script from a
height function: see "A map with its own ground". The first clone is **60001 League Of
Legends**, made from 40009 (Elf Passage, a cave that nothing led to); the first with
its own ground is **60002 Sunmere Valley**. 60003 to 60027, for levels 1 to 150, come from
a table: [MAPS-MONSTERS-ITEMS.md](MAPS-MONSTERS-ITEMS.md).

What is in git and what is not:

- `apps/server/src/game/world/data/custom-maps.json` defines the maps. The seed
  adds them to those of `gamedata/data/world/core.json`; the client gets them
  from `/api/custom-maps`. No original file in `gamedata/` is changed.
- `tools/clone-map.mjs` (clones) and `tools/make-map.mjs` (own ground) make the files
  of the maps in `gamedata/`, which is not in git. Everybody who runs a server or the
  dev client runs both once.

## Checklist

1. **Donor.** Pick a map from `maps` in `gamedata/assets/maps2/manifest.merged.json`.
   Its `rect` and `size` are in `gamedata/data/world/core.json`.
2. **Definition.** Add an entry to `custom-maps.json`. The key is the id: 60003 and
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
4. **Client, one line if wanted.** The spot on the region picture in `REGION_SPOTS`
   (`apps/client/src/hud/world/gates-region.ts`, as shares of its width and
   height). Without it the map is only in the lists beside that picture, where every
   map with an id above 60000 is.
5. **Check the places.**
   `pnpm --filter @laxelore/server exec tsx --test test/world/custom-maps.test.ts`
   The server does not know walls. This test does: it names every gate, NPC and
   spawn circle that is not wholly on ground one can walk to from the gate. Caves
   are narrow, so use several small circles.
6. **Files, seed, build, restart.** Stop the server first: PGlite allows one
   process at a time.

   ```sh
   node tools/clone-map.mjs
   node tools/make-map.mjs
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

## A map with its own ground

As in the checklist, but:

1. Leave `donor` out of the entry in `custom-maps.json`. `size` is `[x, y]` in cells,
   multiples of 32, and `rect` is `[0, 0, x, y]`.
2. Add the id to `LANDS` in `tools/map-land.mjs`: `height(x, y)` (in cells), the water
   level, the slope from which one cannot walk, the trail, the colours, the fog, and
   the original map whose sky it borrows: 40002, 40003 or 40006, because the night of
   the others, for the simple graphics, is not in gamedata. 60002 is the example.
3. `node tools/make-map.mjs [gamedata folder]` makes all files of every map without a
   donor again, or with `--only 60003,60004` of those: ground grid, ground models, pictures, water, map picture, `map.json`.
   One can walk where it is dry, not steep, and reachable from the gate's `arrive`, so
   hills all around close a map. The test of step 5 makes the map in a folder of its
   own, and checks the places on it.

It has no objects (trees, houses) and no `solid.bin`, so the camera does not stop at
hills. See the table at the end.

## Gates and monsters for an original map

`apps/server/src/game/world/data/map-additions.json` adds to maps of `core.json`:
`gates` (as above; `at` must lie outside every gate of the other map, or one is sent
straight back), `spawns` (only for maps without monsters) and `respawnMs`. The seed
and the client (`/api/map-additions`) take it from there: seed again after a change.
`test/world/map-additions.test.ts` checks that all of it stands on walkable ground.

## Moving monsters: the spawn editor

A page for development that moves, adds and removes the monsters of any map. It is
not in the build, and the server answers it only on its own machine.

1. Put `SPAWN_EDITOR_TOKEN=<16 or more characters of your own>` in `apps/server/.env`
   and restart the server.
2. `pnpm dev`, open http://localhost:5173/editor.html, type the token.
3. Drag flags, double-click to add the monster chosen in the list, Delete to remove,
   Ctrl+Z and Ctrl+Y, Ctrl+S to save. The radius decides how many (as above); 0 is
   one that stands still. A red flag is on ground nobody can walk on; only its middle
   is checked.
4. Restart the server. A save changes the file, never the running world, and the page
   says so until the two are the same. No seed is needed.

It writes `apps/server/src/game/world/data/custom-spawns.json`, which is in git:
`{ "<map>": { "<monster>": [[x, y, radius], ...] } }`. An entry is ALL places of that
monster on that map, `[]` is none; monsters without an entry stay as they are. The
file before the last save is `custom-spawns.json.bak`.

Where a monster stands is decided in this order, the later one wins:

1. `core.json`; a map of `custom-maps.json` replaces the whole map (by the seed)
2. `map-additions.json`, by monster (by the seed)
3. `custom-monsters.json` adds its `spawns` to those (when the server starts)
4. `observed.json`: exact places instead of the seeded circles, not of those of 3
5. `custom-spawns.json`, by monster, instead of all of the above

World bosses (`world-bosses.json`) and monsters of `/spawn` are apart from this.

## When something is missing

- `[gates] ... is left out: its map does not exist`: the seed was not run.
- `[gates] ... the files of its map are missing`: the script it names was not run. The gate
  stays shut on purpose: a character on a map without files cannot enter the game.
- Before removing a map, move the characters on it (`map_id`, `x`, `y` in
  `characters`), for the same reason.
- No music plays: the client picks it by map id and has none for new ids.

## What `make-map.mjs` does not do

| Part | Format | What it takes |
| --- | --- | --- |
| Fine ground | 9x9 patches on uneven cells in `terrain.bin` | Stairs, kerbs and bridges need them; hills do not |
| Objects | GLBs with node `o<id>`, plus `instances.bin` with where each stands | Placing them, and marking their cells as not walkable in the grid |
| Solids | `solid.bin`, read by `apps/client/src/assets/solids.ts` | Optional: what the camera stops at |

Maps made in Blender need an exporter for the ground too, and are the most work.
