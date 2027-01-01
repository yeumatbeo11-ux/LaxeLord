# Levels 1 to 150: maps, monsters and gear

25 maps of our own, one per 6 levels; 173 monsters on them, made from the models in
`relaxData/`; levels up to 150; and gear every 10 levels from 50 to 150. All of it
comes from scripts in `tools/`, because `gamedata/` is not in git.

**Rights:** the models are League of Legends champions and belong to Riot Games. Local
prototypes only: take `mon_519*` out of `gamedata/` before making a release zip, and
do not put them on a public server.

## On another machine, or with a fresh gamedata

Needs `relaxData/` and `gamedata/` (neither is in git). From the repo root, with the
server stopped, because PGlite allows one process at a time:

```sh
pnpm install
node tools/clone-map.mjs            # map 60001
node tools/extend-gamedata.mjs      # levels 101-150 and the new gear
node tools/convert-champions.mjs    # 173 models, about 4 minutes
node tools/make-map.mjs             # 60002 to 60027, about 4 minutes
pnpm --filter @laxelore/server seed
pnpm build
pnpm --filter @laxelore/server start
```

The seed rewrites the game data only; accounts and characters stay. Every script can be
run again and then makes the same files. `convert-champions.mjs` goes on where it
stopped, and with `--force` makes them all again.

**Without `extend-gamedata.mjs` and a seed the server does not start:** the monsters
drop gear that the database would not know. The error names both commands. Without the
models players see grey capsules, and without a map's files its gate stays shut.

| Script | Writes | In git |
| --- | --- | --- |
| `tools/extend-gamedata.mjs [gamedata]` | `exp` in `data/gamedata.json`, rows in `data/items/items.json`, looks in `assets/pc2/index.json` | no |
| `tools/convert-champions.mjs [name ...] [--force]` | models and textures of `tools/champions.json`, entries in `manifest.merged.json`; failures also in `convert-champions.log` | no |
| `tools/make-map.mjs [gamedata] [--only 60003,60004]` | `assets/maps2/<id>/`, `data/world/maps/<id>.webp` | no |
| `tools/make-world.mjs` | maps, gates and monsters in `apps/server/src/game`: `custom-maps.json`, `space-gates.json`, `custom-monsters.json` | yes |

`make-world.mjs` is only for changing something: its results are in git. Do not edit
its maps and monsters in those three files by hand, or the next run undoes it. Maps and
monsters it did not make are left alone. To move single monsters use the spawn editor
([NEW-MAP.md](NEW-MAP.md)), whose file wins over all of this.

`gamedata/` grows by about 145 MB: 80 MB of maps (3.2 MB each) and 65 MB of monsters. A
player loads the ground and 6 or 7 models of the map he is on: 1.4 to 2.7 MB of models.

## Maps

| Id | Map | Levels | Look | Gear that drops | Monsters (level) |
|---|---|---|---|---|---|
| 60003 | Greenhollow Meadow | 1-6 | meadow | original, 1-5 | Aatrox (1), Ahri (2), Akali (3), Akshan (4), Alistar (5), Ambessa (6) |
| 60004 | Bramblewood Glade | 7-12 | forest | original, 6-10 | Amumu (7), Anivia (8), Annie (9), Aphelios (10), Ashe (10), Aurelion Sol (11), Aurora (12) |
| 60005 | Copperleaf Vale | 13-18 | autumn | original, 11-15 | Azir (13), Bard (14), Bel'Veth (15), Blitzcrank (16), Brand (16), Braum (17), Briar (18) |
| 60006 | Saltwind Shore | 19-24 | beach | original, 21-25 | Caitlyn (19), Camille (20), Cassiopeia (21), Cho'Gath (22), Corki (22), Darius (23), Diana (24) |
| 60007 | Reedmarsh Fen | 25-30 | swamp | original, 26-30 | Dr. Mundo (25), Draven (26), Ekko (27), Elise (28), Evelynn (28), Ezreal (29), Fiddlesticks (30) |
| 60008 | Stonebrook Highlands | 31-36 | highland | original, 31-35 | Fiora (31), Fizz (32), Galio (33), Gangplank (34), Garen (34), Gnar (35), Gragas (36) |
| 60009 | Ambersand Dunes | 37-42 | desert | original, 36-40 | Graves (37), Gwen (38), Hecarim (39), Heimerdinger (40), Hwei (40), Illaoi (41), Irelia (42) |
| 60010 | Mossveil Basin | 43-48 | forest | original, 36-40 | Ivern (43), Janna (44), Jarvan IV (45), Jax (46), Jayce (46), Jhin (47), Jinx (48) |
| 60011 | Redrock Canyon | 49-54 | canyon | 50 Dawnsteel | K'Sante (49), Kai'Sa (50), Kalista (51), Karma (52), Karthus (52), Kassadin (53), Katarina (54) |
| 60012 | Frostmelt Tundra | 55-60 | snow | 60 Stormforged | Kayle (55), Kayn (56), Kennen (57), Kha'Zix (58), Kindred (58), Kled (59), Kog'Maw (60) |
| 60013 | Lavender Steppe | 61-66 | lavender | 60 Stormforged | LeBlanc (61), Lee Sin (62), Leona (63), Lillia (64), Lissandra (64), Locke (65), Lucian (66) |
| 60014 | Ashen Foothills | 67-72 | ash | 70 Moonsilver | Lulu (67), Lux (68), Malphite (69), Malzahar (70), Maokai (70), Master Yi (71), Mel (72) |
| 60015 | Moonpetal Grove | 73-78 | moonlit | 70 Moonsilver | Milio (73), Miss Fortune (74), Mordekaiser (75), Morgana (76), Naafiri (77), Nami (78) |
| 60016 | Sunscorch Oasis | 79-84 | desert | 80 Emberwrought | Nasus (79), Nautilus (80), Neeko (81), Nidalee (82), Nilah (82), Nocturne (83), Nunu & Willump (84) |
| 60017 | Thornmire Bog | 85-90 | swamp | 90 Frostbound | Olaf (85), Orianna (86), Ornn (87), Pantheon (88), Poppy (88), Pyke (89), Qiyana (90) |
| 60018 | Glacierhorn Pass | 91-96 | snow | 90 Frostbound | Quinn (91), Rakan (92), Rammus (93), Rek'Sai (94), Rell (94), Renata Glasc (95), Renekton (96) |
| 60019 | Goldenfall Ridge | 97-102 | autumn | 100 Sunforged | Rengar (97), Riven (98), Rumble (99), Ryze (100), Samira (100), Sejuani (101), Senna (102) |
| 60020 | Obsidian Flats | 103-108 | obsidian | 100 Sunforged | Seraphine (103), Sett (104), Shaco (105), Shen (106), Shyvana (106), Singed (107), Sion (108) |
| 60021 | Coral Lagoon | 109-114 | beach | 110 Duskborn | Sivir (109), Skarner (110), Smolder (111), Sona (112), Soraka (112), Swain (113), Sylas (114) |
| 60022 | Whispering Barrens | 115-120 | canyon | 120 Starforged | Syndra (115), Tahm Kench (116), Taliyah (117), Talon (118), Taric (118), Teemo (119), Thresh (120) |
| 60023 | Emberflow Crater | 121-126 | lava | 120 Starforged | Tristana (121), Trundle (122), Tryndamere (123), Twisted Fate (124), Twitch (124), Udyr (125), Urgot (126) |
| 60024 | Starfall Plateau | 127-132 | crystal | 130 Wyrmforged | Varus (127), Vayne (128), Veigar (129), Vel'Koz (130), Vex (130), Vi (131), Viego (132) |
| 60025 | Rimeguard Reach | 133-138 | snow | 130 Wyrmforged | Viktor (133), Vladimir (134), Volibear (135), Warwick (136), Wukong (136), Xayah (137), Xerath (138) |
| 60026 | Voidshade Hollow | 139-144 | shade | 140 Voidtouched | Xin Zhao (139), Yasuo (140), Yone (141), Yorick (142), Yunara (142), Yuumi (143), Zaahen (144) |
| 60027 | Worldspine Summit | 145-150 | summit | 150 Worldspine | Zac (145), Zed (146), Zeri (147), Ziggs (148), Zilean (148), Zoe (149), Zyra (150) |

- All are 160 x 160 cells, closed by hills (some by sea on one side), with about 9,000
  to 10,400 cells to walk on.
- **In:** every Space-Time Gate leads to them for nothing, from the first level of the
  map on. **Back:** by the same gate, or on foot through the gap in the hills at the
  other end of the trail, to the gate of Mioden.
- Each monster has 3 places of 2, so there are 36 or 42 monsters on a map. The weakest
  are nearest to the gate. A killed one is back after 10 s. They fight only when hit.
- The gate window and the map window list them from the server's data, so a new map needs
  no change in the client. They are not on the painted region picture, which has no room
  for 25 more names.

## Monsters

L is the level:

| | |
| --- | --- |
| HP | 1.5 x L² + 34.5 x L + 64, rounded |
| Attack | 4 + 3 x L |
| Defense | L - 1 |
| Gold | 5 x L to 10 x L |
| Exp, level 1 to 40 | 10 + 6 x L |
| Exp, from 41 on | a thousandth of what the next level takes |

The champions are in the order of the alphabet. `tools/champions.json` has one line for
each: `id`, height in cells, which clip is idle (1), run (8), attack (13) and death
(16), and, where needed, parts of the model to leave out (`hide`) and cells to move it
down (`lower`, only Nocturne, who floated 3 cells up). The height is the top of the
standing pose, weapon and wings included, so that a crouching or stretched model is not
too large or small beside a player of 1.85. Template id = 10900 + `id`, model id
= 51900100 + `id`. Cho'Gath was there first and keeps 10900 and 51900100; he moved from
Mioden (level 5) to Saltwind Shore (level 22).

**Failures: none.** All 173 were converted, also the 143 some of whose clips have other names
than the tool expects. `shared_icons` is not a champion and is left out.

## Levels 101 to 150

`exp` in `gamedata.json` is the total at which a level begins. The step to level 101 is
440,000 more than that to level 100, and every step after it is 440,000 more again: the
average from level 80 to 100. Level 150 begins at 1,922,746,194. A character's exp stops
at 2,147,483,647, because the message of a revival has 32 bits for it.

| Level | Begins at | To the next | Exp per kill |
|---|---|---|---|
| 41 | 17,287,353 | 2,080,168 | 2,080 |
| 45 | 26,002,258 | 2,429,694 | 2,430 |
| 50 | 39,903,183 | 3,339,822 | 3,340 |
| 60 | 81,078,478 | 4,823,280 | 4,823 |
| 70 | 138,048,978 | 7,310,586 | 7,311 |
| 80 | 222,487,925 | 9,774,640 | 9,775 |
| 90 | 333,530,947 | 13,386,382 | 13,386 |
| 99 | 468,037,086 | 17,523,708 | 17,524 |
| 100 | 485,560,794 | 17,963,708 | 17,964 |
| 110 | 684,997,874 | 22,363,708 | 22,364 |
| 120 | 928,434,954 | 26,763,708 | 26,764 |
| 130 | 1,215,872,034 | 31,163,708 | 31,164 |
| 140 | 1,547,309,114 | 35,563,708 | 35,564 |
| 149 | 1,883,222,486 | 39,523,708 | 39,524 |

Skill points and stat points go on as before. There are no new skills.

## Gear

26 kinds x 11 tiers = 286 pieces. The id is the kind, 9, and the level divided by 10 in
two digits: **1111905** is the sword of level 50, **1111915** that of level 150. The name
is the tier and the kind, such as "Dawnsteel Sword".

50 Dawnsteel, 60 Stormforged, 70 Moonsilver, 80 Emberwrought, 90 Frostbound, 100
Sunforged, 110 Duskborn, 120 Starforged, 130 Wyrmforged, 140 Voidtouched, 150 Worldspine.

| Id | Kind | Effect | Level 50 | Level 100 | Level 150 |
|---|---|---|---|---|---|
| 11119xx | Sword | melee attack | 169-206 | 481-587 | 951-1160 |
| 11129xx | Axe | melee attack | 150-237 | 421-665 | 827-1305 |
| 11139xx | Hammer | melee attack | 157-227 | 444-642 | 874-1263 |
| 11149xx | Claw | melee attack | 154-179 | 437-507 | 860-999 |
| 11219xx | Greatsword | melee attack | 206-277 | 621-838 | 1267-1709 |
| 11229xx | Great Axe | melee attack | 201-283 | 602-846 | 1220-1714 |
| 11239xx | Great Hammer | melee attack | 200-294 | 603-884 | 1226-1799 |
| 11259xx | Scythe | melee attack | 220-270 | 656-807 | 1328-1635 |
| 11319xx | Spear | ranged attack | 51-86 | 97-162 | 142-238 |
| 11429xx | Bow | ranged attack | 160-202 | 457-576 | 905-1140 |
| 11619xx | Staff | melee attack + magic attack | 45-66 + 103-177 | 125-183 + 168-288 | 244-356 + 208-357 |
| 11919xx | Shield | damage taken off | 39 | 78 | 117 |
| 21119xx | Plate Armor | defense | 51 | 101 | 152 |
| 21129xx | Gauntlets | defense | 28 | 56 | 84 |
| 21139xx | Greaves | defense | 24 | 45 | 66 |
| 21219xx | Light Armor | defense | 47 | 94 | 140 |
| 21229xx | Light Gloves | defense | 13 | 26 | 39 |
| 21239xx | Light Boots | defense | 25 | 51 | 77 |
| 21319xx | Robe | defense | 44 | 88 | 133 |
| 21329xx | Cloth Gloves | defense | 22 | 45 | 68 |
| 21339xx | Cloth Shoes | defense | 18 | 36 | 54 |
| 21809xx | Helm | defense | 23 | 47 | 70 |
| 31109xx | Sash | carry weight | 282 | 538 | 794 |
| 31209xx | Ring | HP regeneration | 14 | 24 | 34 |
| 31309xx | Necklace | MP regeneration | 9 | 19 | 29 |
| 31409xx | Stone | max HP + max MP | 121 + 89 | 211 + 157 | 311 + 232 |

How the numbers come about (`tools/gear.mjs`):

- **Attack:** a parabola through the original *rare* weapons of that kind, as HP of
  monsters is one too. Plain ones would have been weaker at 50 than a rare one of 36.
- **Everything else**, also price, weight and durability: a straight line through the
  original pieces, never below the best of them.
- Original pieces with a most below their least (spears of level 36) are left out of it.
- All are plain (grade 0), without the extra effects of rare pieces. Who can wear them and
  attack speed are as in the original kind. They can be enhanced like any other.
- **Spears stay weak**, and staffs grow slowly, because the original ones do.
- Icon, model and look on the ground are borrowed from the original pieces of that kind,
  the best for the highest tier. Nothing of `equip/` or `maps/` is used.

### Where it drops

Each map drops the highest tier its players can wear before they leave it (table of maps);
all tiers drop somewhere. The gear is shared out among the monsters of the map: each drops
a part of the kinds, as many times more often as there are monsters.

| Maps | Drops | Chance per kill of one piece |
| --- | --- | --- |
| Level 1 to 48 | Gear of `level-drops.json` for those levels | its rate there x 6 or 7 |
| Level 37 to 60 | Also the original rings, necklaces and stones of level 41 to 55 | 0.6 to 0.7% |
| From level 49 on | 3 or 4 kinds per monster, of the map's tier | 0.9 to 1.05% |
| All | Potions, as `level-drops.json` has them | 1.5 to 5% |

To find who drops what: search `custom-monsters.json` for the item id.

## Adding more

**A monster.** Add a line to `tools/champions.json` with the next free `id` (now 173;
never one that was used before). Where it stands in the file decides its map and level.
The clip names of a model: [tools/CUSTOM-MONSTERS.md](../tools/CUSTOM-MONSTERS.md),
section 3. Then, with the server stopped:

```sh
node tools/convert-champions.mjs "New Name"
node tools/make-world.mjs
```

The others move up in the alphabet, and some to the next map. To change a height or a clip:
edit the line, then `node tools/convert-champions.mjs --force "Name"`.

**A map.** Add a row at the end of `tools/new-maps.mjs`: name, look, which way it is
turned, whose sky, hills, ponds, crags, and if wanted river, dunes or shore. Then
`extend-gamedata.mjs` if it goes beyond level 150 (raise `LEVELS` there),
`make-world.mjs`, `make-map.mjs --only <id>`, and the seed. The monsters spread over all
maps again.

**A tier or kind of gear.** Add it to `TIERS` or `KINDS` in `tools/gear.mjs`, then
`extend-gamedata.mjs`, `make-world.mjs` and the seed.

**Other numbers.** The formulas for monsters, `RADIUS`, `PLACES_EACH` and the drop rates
are in `tools/make-world.mjs`.

Check afterwards, and restart the server:

```sh
pnpm --filter @laxelore/server exec tsx --test test/world/custom-maps.test.ts test/world/levels-to-150.test.ts
```

The first walks over the ground of every map and names each place that is not wholly on
it. The second checks levels, formulas, ids, rules, icons, looks and drop sources. In the
browser, all maps with all monsters, and a picture of each:

```sh
E2E_ALL_MAPS=1 E2E_SHOTS=<folder> pnpm --filter @laxelore/server exec tsx --test test/e2e/new-maps.e2e.ts
```

## Decided without asking

- `exp[L]` of the plan is a total, so "1000 kills per level" uses the step to the next one.
- Cho'Gath keeps his ids, because an id must never go to another monster.
- Gear drops from the map on whose *last* level can wear it; otherwise nobody but the last
  monster would drop level 150.
- The gate costs nothing, as that of Sunmere Valley.
- The check of `custom-monsters.json` compares drops with `item_rules` (all items)
  instead of `item_templates` (the 125 of the original quests).

## To decide

- **Exp up to level 40 is low.** Original monsters give 10 + 5 x L + L² in today's code,
  ours 10 + 6 x L as planned: 250 instead of 1,810 at level 40. There a level takes about
  8,000 of our monsters, and from 41 on 1,000. One line changes it: `expFor` in
  `tools/make-world.mjs`, then run it and restart the server.
- Cho'Gath is no longer near the start, where he was made weak on purpose for beginners.

## Not checked

- Nobody has played it: how long fights take, whether gear is worth its price, how each class
  does above level 48.
- Every model was loaded and seen standing. Running, attack and death were not looked at for
  each: feet may slide, a blow may not meet its number (400 ms), and some models have an
  attack clip of only 0.3 s. Facing and heights are by rule, not tuned one by one. 1, 8 and 13 in
  `champions.json` change clips, `turn` the facing.
- The maps have no trees, houses, people, shops, music or `solid.bin`
  ([NEW-MAP.md](NEW-MAP.md)).
- Phones, and play with the fine graphics on a real graphics card.
