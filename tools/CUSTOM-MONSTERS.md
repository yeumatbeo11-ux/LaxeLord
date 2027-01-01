# Adding custom monsters

How to turn a source GLB into a monster in the game, from start to finish.
Checked against the code on 2026-12-30.

The 173 champions of levels 1 to 150 are not made by hand but from
`tools/champions.json`: [docs/MAPS-MONSTERS-ITEMS.md](../docs/MAPS-MONSTERS-ITEMS.md).
This page is for any other monster, and for finding the right clips.

**Rights:** the models in `relaxData/` are League of Legends champions and
belong to Riot Games. Use them for local prototypes only. Do not put them in a
release zip, on a public server or in git. `gamedata/` ships in the release zip,
so take the converted files (`mon_519*`) out before making one.

A monster has two halves:

| Half | Where | In git | Made by |
|---|---|---|---|
| Look (model, texture, clips) | `gamedata/assets/maps2/` | no | `tools/convert-monster.mjs` |
| Game data (name, level, HP, drops, spawns) | `apps/server/src/game/monsters/custom-monsters.json` | yes | you, by hand |

`modelId` in the JSON connects them. No protocol, database, seed or client
build step is needed.

Run every command from the repo root, in PowerShell or Git Bash. If PowerShell
says that `pnpm.ps1` cannot be loaded, type `pnpm.cmd` instead of `pnpm`.

## 1. Checklist for one monster

1. `pnpm install` (once per machine; the converter needs its packages).
2. Pick a source folder in `relaxData/` and list the clips of its GLB (section 3).
3. Pick a free template id and model id (section 7).
4. Convert the model (section 4).
5. Add the entry to `custom-monsters.json` (section 5).
6. Check the fields. No output means they are fine:

   ```sh
   pnpm --filter @laxelore/server exec tsx src/game/monsters/index.ts
   ```

7. Restart the server by hand. `pnpm --filter @laxelore/server dev` does not
   notice a change in the JSON. Reload the browser page.
8. Test in game (section 10). Tune height, clip lengths and numbers, then
   convert or restart again.
9. Add the monster to the registry and its command to the list in section 7.

## 2. Many monsters

For champions there is `tools/convert-champions.mjs` with `tools/champions.json`.
For others every step above is manual:

- Work in groups of 5 to 10, one map at a time. One bad JSON entry stops the
  whole server, so small groups make mistakes easy to find.
- List the clips of the whole group first. Clip names differ per champion, so
  almost every monster needs its own `--clips`.
- Keep every final command in section 7. `gamedata/` is not in git: a new
  machine or a fresh `gamedata/` has none of the models, and that list is the
  only way to get them back. Running a command again gives the same files.
- Run conversions one after another, never at the same time. Each one rewrites
  the shared manifest, and the last to finish would drop the others' entries.

A new map must exist before monsters can spawn on it: its id has to be in
`gamedata/data/world/core.json`, and the database seeded again
(`pnpm --filter @laxelore/server seed`).

## 3. Source models

`relaxData/` is not in git. It has one folder per champion, with a GLB of the
same name: `relaxData/Annie/Annie.glb`, `relaxData/Cho'Gath/Cho'Gath.glb`. Put
the path in double quotes, because of names like `Cho'Gath` and `Lee Sin`. The
folder holds a very large number of files, so never search it recursively.

List the clips of a GLB with their length:

```sh
node -e "const b=require('fs').readFileSync(process.argv[1]);const g=JSON.parse(b.subarray(20,20+b.readUInt32LE(12)));for(const a of g.animations)console.log(a.name,Math.max(...a.samplers.map(s=>g.accessors[s.input].max[0])).toFixed(3)+' s')" "relaxData/Cho'Gath/Cho'Gath.glb"
```

## 4. Convert the model

```sh
node tools/convert-monster.mjs "relaxData/Cho'Gath/Cho'Gath.glb" --model 51900100 --height 3.2 --clips "8=Run@1.02" --hit 391
```

All options are in the [README](README.md#convert-monstermjs). The two you
always need are `--model` and `--height`.

### Clips

`--clips "<sequence>=<clip>@<seconds>,..."`. `@seconds` is optional and makes the
clip that long. An empty name (`2=`) leaves the clip out. Names are case-sensitive.

| Sequence | Played when | Default clip | Needed |
|---|---|---|---|
| 1 idle | standing | `Idle1` | yes |
| 2 idle2 | sometimes while standing | `Idle2` | no |
| 6 walk | moving slower than 2.1 cells a second, which no monster does today: leave it out | none | no |
| 8 run | moving | `Run` | yes |
| 10 hit | taking a hit (0.7 s are shown) | none | no |
| 11 hit_critical | taking a critical hit | none | no |
| 13 attack | attacking (at most 1.15 s are shown) | `Attack1` | yes |
| 16 death | dying | `Death` | yes |

If a needed clip is missing, the tool writes nothing and lists the names in the
file. Many champions have other names. Garen, for example:

```sh
node tools/convert-monster.mjs relaxData/Garen/Garen.glb --model 51900273 --height 2 --clips "1=Idle1_Base,2=Idle2_Base,8=Run_Base,13=Attack1@1"
```

(An example only: Garen is already in the game with another id. 51900273 is the first
model id that is free.)

### Height, speed, timing, facing, size

| What | How to choose |
|---|---|
| Height | In cells. A player is 1.85. The original monsters go from 0.9 to 3.8, half of them are under 1.9. Cho'Gath is 3.2; 4.7 was too big. Suggested: small 1 to 1.5, normal 1.8 to 2.2, large 2.5 to 3.2. |
| Run | Monsters move 4 cells a second. Start with the length in the file and watch the feet: if they slide forward, the clip is too slow, so give fewer seconds; if they run on the spot, give more. If you change the height, change the seconds by the same factor. |
| Attack | The client shows the damage 400 ms after the attack starts. Find the moment of the blow in the clip (any GLB viewer or Blender). New length = clip length x 400 / that moment in ms. Keep it under 1.15 s, the rest is cut off. |
| `--hit` | The moment of the blow in ms after stretching. It is only written down in the manifest and changes nothing in the game. |
| Death | Shorter than 5 s, because the body is then removed. |
| Facing | A monster must look at its target. If it does not, add `--turn 90`, `180` or `270`. |
| Size | The last line of the output shows it. Cho'Gath is 125 KB model + 32 KB texture. Aim for under 200 KB for the model; the largest original is 349 KB. If it is more, leave out optional clips such as `2=`. Textures are cut to 512 px. |

## 5. custom-monsters.json

A list with one object per monster:

```json
{
  "templateId": 10900,
  "name": "Cho'Gath",
  "level": 5,
  "modelId": 51900100,
  "hp": 180,
  "atk": 10,
  "def": 2,
  "exp": 40,
  "gold": [25, 50],
  "drops": [
    { "itemId": 5111001, "rate": 0.5 },
    { "itemId": 5112001, "rate": 0.3 },
    { "itemId": 1112000, "rate": 0.05 }
  ],
  "spawns": [{ "mapId": 40006, "x": 352, "y": 430, "radius": 4 }]
}
```

Every field is required, also when empty (`"drops": []`). "Whole" means a whole
number; without a maximum in the table it is 2147483647.

| Field | Allowed | Meaning |
|---|---|---|
| `templateId` | whole, from 1, once per file | Id of this kind of monster |
| `name` | text, not empty | Name shown in game |
| `level` | whole, 1 to 32767 | Shown level. A player more than 5 levels above gets less exp |
| `modelId` | whole, from 1 | The `--model` number. The id of an original model works too, without converting |
| `hp` | whole, 1 to 65535 | Health |
| `atk` | whole, from 0 | One hit does `atk` x 0.85 to 1.05, minus half the player's defense, at least 1. 5% are critical (x 1.45) |
| `def` | whole, from 0 | Taken off every player hit, which still does at least 1 |
| `exp` | whole, from 1 | Per kill |
| `gold` | `[least, most]`, whole, from 0 | Dropped per kill. `[0, 0]` for none |
| `drops[].itemId` | whole, must exist (section 8) | Dropped item, one piece |
| `drops[].rate` | 0 to 1 | Chance per kill, each item on its own. 0.05 is 5%, times `DROP_RATE` of the server (10 when unset), so 50% in game |
| `spawns[].mapId` | whole, must exist (section 8) | Map |
| `spawns[].x`, `y` | 0 to 65535 | Center, in cells |
| `spawns[].radius` | 0 to 1000 | Monsters appear anywhere in this circle, in cells |

The radius also decides how many there are: radius / 4, rounded, at least 1 and
at most 16. So 4 gives 1, 8 gives 2, 20 gives 5, 64 or more gives 16. For a crowd in a
small place, list several spawns. A killed monster comes back after 10 s.

Not in the JSON, the same for all new monsters: speed (4 cells a second), time
between attacks (1.2 s) and reach (1.5 cells). They attack only after being hit.

### When an entry is wrong

The server does not start and names the place:

```text
custom-monsters.json[0].hp must be a number from 1 to 65535, not 70000
custom-monsters.json[0]: unknown field "hpp"
custom-monsters.json[0].level must be a whole number, not undefined
custom-monsters.json: Cho'Gath (10900) drops item 10100, which does not exist
custom-monsters.json: Cho'Gath (10900) spawns on map 99999, which does not exist
```

`[0]` is the first entry. The command in section 1 finds the first three kinds.
Items and maps are compared with the database, so only a server start finds
those, and only when the database is seeded. A missing model is just a warning
(`no model ... in gamedata, players see a grey capsule`).

### Changing an original monster

Use its `templateId`. The entry must still be complete.

- Replaced: name, level, model, HP, attack, defense, exp, gold and all drops.
- Added: the spawns. The original places stay, so `"spawns": []` is normal here.
- Kept: speed, its damage moment, its sounds, and that 10001 and 10002 never
  fight back.
- In languages other than English the old name stays, from
  `apps/client/src/lang/*/names.json`.

List the original monsters of one level (here 5):

```sh
node -e "const r=p=>JSON.parse(require('fs').readFileSync(p));const g=r('gamedata/data/gamedata.json').monsters;const a=r('gamedata/assets/maps2/manifest.merged.json').actor.monster;for(const m of g)if(m.level===Number(process.argv[1]))console.log(m.templateId,m.name,'model',m.modelId,'height',(a[m.modelId]||{}).height)" 5
```

## 6. What is in gamedata

### Written by the converter

| File in `gamedata/assets/maps2/` | What |
|---|---|
| `actors/mon_<model>.glb` | Model and the chosen clips, named by sequence number |
| `tex/sd/mon_<model>.webp`, `tex/hd/mon_<model>.webp` | Texture, the same file twice. More textures get `_1`, `_2` |
| `manifest.merged.json` | One entry at `actor.monster.<model>`; the rest stays as it was |

The entry (one of five clips shown):

```json
"51900100": {
  "file": "maps2/actors/mon_51900100.glb",
  "name": "Cho'Gath",
  "height": 3.2,
  "clips": [
    { "name": "attack", "src": "Attack1", "duration": 0.625, "loop": false, "sequence": 13, "attackTimesMs": [391] }
  ],
  "convertedFrom": "Cho'Gath.glb"
}
```

| Field | Meaning |
|---|---|
| `file` | Model file, from `gamedata/assets/` |
| `name` | Source file name. Players see the name from the JSON instead |
| `height` | Cells |
| `clips[].name`, `sequence` | What the clip is for (table in section 4) |
| `clips[].src` | Clip name in the source file |
| `clips[].duration` | Seconds, after stretching |
| `clips[].loop` | Whether it repeats |
| `clips[].attackTimesMs` | The `--hit` value; empty for other clips |
| `convertedFrom` | Marks our own models. The converter refuses to overwrite an entry without it |

Entries of original monsters have more fields. Ours do not need them.

### Original monster data

| Where | What it holds |
|---|---|
| `gamedata/data/gamedata.json`, `monsters` | 180 templates: `templateId`, `name`, `level`, `modelId`, `scale`, `height` |
| same file, `hits` | Template id -> sequence -> ms until the blow lands, for example `{"13": 467, "14": 467}`. Without an entry it is 400 ms |
| `gamedata/data/world/core.json`, `monsters` | Template id -> name |
| same file, `maps.<id>.spawns` | Template id -> list of `[x, y, radius]` |
| same file, `drops` | Item id -> list of template ids that drop it, each at 10% |
| `gamedata/data/items/items.json` | Item names, levels and rules |

HP, attack, defense, exp and gold are not in these files. The server works them
out from the level (section 9), with some HP values in
`apps/server/src/game/world/data/observed.json`.

Do not add custom monsters to these files. They are not in git, a fresh
`gamedata/` would lose the change, and they have no place for HP, attack or drop
rates. The server lays `custom-monsters.json` over the seeded data when it
reads it, so seeding again loses nothing either. The client gets name, level
and model from the server at `/api/custom-monsters`.

## 7. Ids and registry

| Id | Ours | Original game |
|---|---|---|
| Template | 10900 to 19999 | 10001 to 20310, none of them in our range |
| Model | 51900100 to 51999999 | up to 51203100 |

Take the next free number. This prints the ones in use in our ranges:

```sh
node -e "const r=p=>JSON.parse(require('fs').readFileSync(p));const t=[...r('gamedata/data/gamedata.json').monsters,...r('apps/server/src/game/monsters/custom-monsters.json')].map(m=>m.templateId);const m=Object.keys(r('gamedata/assets/maps2/manifest.merged.json').actor.monster).map(Number);console.log('templates',t.filter(i=>i>=10900&&i<20000).join());console.log('models',m.filter(i=>i>=51900100&&i<52000000).join())"
```

It sees only the models converted on this machine, so check the table too. The
converter protects original models, but **not ours**: a used custom model id is
overwritten without a question. Never give an old id to another monster.

| Template | Model | Name | Source | Level | Map |
|---|---|---|---|---|---|
| 10900 to 11072 | 51900100 to 51900272 | the champions | `relaxData/<name>/<name>.glb` | 1 to 150 | 60003 to 60027 |

### All conversion commands

Run all of them after getting a fresh `gamedata/`. Add one line per monster that is
not in `tools/champions.json`.

```sh
node tools/convert-champions.mjs
```

List what is converted on this machine:

```sh
node -e "const a=JSON.parse(require('fs').readFileSync('gamedata/assets/maps2/manifest.merged.json')).actor.monster;for(const [id,m] of Object.entries(a))if(m.convertedFrom)console.log(id,m.convertedFrom,m.height,m.clips.map(c=>c.sequence+'='+c.src+'@'+c.duration).join())"
```

## 8. Finding items, maps and places

**Items.** Every item of `items.json` can be dropped. This prints those of the original
shops and quests with their level:

```sh
node -e "const r=p=>JSON.parse(require('fs').readFileSync('gamedata/data/'+p));const ids=new Set([5111001,5112001,...Object.keys(r('world/core.json').items).map(Number),...Object.values(r('gamedata.json').classes).flatMap(c=>c.startEquip)]);for(const i of r('items/items.json').items)if(i[0]>0&&ids.has(i[0]))console.log(i[0],i[1],'level',i[14][1])"
```

The 59 ids that start with 6100 are quest items; better not to drop those.

**Maps**, with their edges in cells:

```sh
node -e "const r=p=>JSON.parse(require('fs').readFileSync(p));const m=r('gamedata/assets/maps2/manifest.merged.json').maps;for(const [id,x] of Object.entries(r('gamedata/data/world/core.json').maps))console.log(id,x.name,'x',x.rect[0],'to',x.rect[2],'y',x.rect[1],'to',x.rect[3],m[id]?'':'(no map files)')"
```

Do not use a map marked `(no map files)`. New characters start on 40006.

**Coordinates.** In game, press M for the map window and point at a place on
the map you are on. It shows `X: ..., Y: ...` in cells, the numbers for the
JSON. They turn red where nobody can walk. The server does not check this, so
look at the center and at the edge of the circle.

## 9. Numbers by level

What the original monsters have. Use it as a start; balance is the owner's decision.

| Level | HP | atk | def | exp | gold |
|---|---|---|---|---|---|
| 1 | 103 | 7 | 0 | 16 | 5-10 |
| 3 | 183 | 13 | 4 | 28 | 15-30 |
| 5 | 275 | 19 | 8 | 40 | 25-50 |
| 10 | 559 | 34 | 18 | 70 | 50-100 |
| 15 | 919 | 49 | 28 | 100 | 75-150 |
| 20 | 1354 | 64 | 38 | 130 | 100-200 |
| 25 | 1864 | 79 | 48 | 160 | 125-250 |
| 30 | 2449 | 94 | 58 | 190 | 150-300 |
| 40 | 3844 | 124 | 78 | 250 | 200-400 |

In between: atk = 4 + 3 x level, def = 2 x level - 2, exp = 10 + 6 x level,
gold = 5 to 10 x level, HP about 1.5 x level² + 34.5 x level + 64. Original
quest drops have a rate of 0.4, which `DROP_RATE` does not change.

For a boss, raise HP first: the level 14 monster 20180 has 6728 HP instead of
841. Raise `def` with care, because weak players then do 1 damage per hit.
The numbers of the champions are in `tools/make-world.mjs`.

## 10. Test in game

Start the server and open the game as usual (`pnpm --filter @laxelore/server dev`
and `pnpm dev`). For the GM commands, create a character, put its exact name in
`STAFF=` in `apps/server/.env` (copy `.env.example` if there is none) and restart
the server. Then type in the chat:

| Command | Use |
|---|---|
| `/spawn 10900` | One monster next to you, which does not come back |
| `/tp <mapId> <x> <y>` | Go to its spawn place |
| `/level 10`, `/heal`, `/give <itemId>` | Help while testing. The level only goes up |

- [ ] The server starts without a `[monsters]` warning.
- [ ] It has its model and texture, not a grey capsule, and the right name and level.
- [ ] Size is right next to the player; the feet are on the ground.
- [ ] Standing, running, attacking and dying all look right; the feet do not slide.
- [ ] It looks at the player when it attacks.
- [ ] The damage number appears when the blow lands.
- [ ] The fight takes about as long as you want, at the level it is meant for.
- [ ] Exp, gold and drops arrive, and the items can be picked up. Set `rate` to 1 for this test.
- [ ] At its spawn place all monsters stand on ground you can reach.
- [ ] It comes back 10 s after a kill.

## 11. Common problems

| Problem | Cause and fix |
|---|---|
| Grey capsule | Model not converted on this machine, wrong `modelId`, or an old manifest in the browser (next line) |
| Old model or size after converting again | A built client may use cached files for up to an hour. Open the browser's developer tools, tick "Disable cache" on the Network tab and reload |
| JSON change does nothing | Restart the server, then reload the page |
| Server does not start | Read the `custom-monsters.json` line in the error (section 5) |
| `no clip "Idle1" for 1` | Take a name from the list it prints and pass it with `--clips` |
| `model ... belongs to the original game data` | Use an id from our range |
| `no ...manifest.merged.json` | `gamedata/` is missing, or give its place with `--gamedata` |
| Item "does not exist" | Not in `items.json`, or not seeded since. Gear above level 50 comes from `tools/extend-gamedata.mjs` |
| Monster cannot be reached | It stands on closed ground: move the center or use a smaller radius |
| Fewer monsters than expected | One per 4 cells of radius; add more spawns |

## 12. Limits

- HP cannot be above 65535, because the protocol has 16 bits for it.
- Every monster attacks from 1.5 cells, whatever its size. A player therefore
  stands partly inside a big model. That is another reason to stay at about 3.2 cells.
- Without clips for 10 and 11 a monster does not flinch. The source models we
  looked at have no such clip.
- New template ids have no sounds or hit effects of their own.
- Walkable ground is not checked by the server.
- Speed, attack time and reach cannot be set per monster.
- A quest that names a new monster shows a general word instead of its name.
