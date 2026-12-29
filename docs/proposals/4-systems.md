# 4 Systems: market, crafting, cards, taming, mounts, crypt

Status: proposal, one short section per system. Each one gets its own detailed
design before it is built. Server lines are from commit `6c04a4a`; client paths
are under `apps/client/src/`. NEW = my suggestion, not original data.

| System | Client | Messages | Server | Can start after |
|---|---|---|---|---|
| Market | Finished | Exist | Nothing | Trade |
| Crafting | Finished | Exist | Nothing | Now |
| Cards | **Nothing** | **None** | Nothing | Your design |
| Taming | Finished, for mounts only | Exist | Nothing | Mounts |
| Mounts | Finished | Exist | Nothing | Now |
| Crypt | Finished | Exist | Nothing | Party |

## 4.1 Market

**In the client:** player shops standing in Mioden, not an auction house. A
shop has goods for sale, "wanted" orders, a till, search, and stays open while
the owner is offline (`app/market.ts`, `host/market.ts`). One message, 48101
with JSON, both ways.

**Design:** follow the client. Its built-in rules (`app/market.ts:173`):
48 hours, 20 goods, 10 orders, level 5, highest price 1 000 000 000, 3 cells
between shops. The server sends these rules, so you can change them.

- Goods leave the bag when put in the shop. Gold for an order is held at once.
- Buying is one transaction with the shop row locked. Of two buyers, one gets
  "Somebody was faster".
- Shop closed or time over: goods and gold stay in the shop to collect.
- The client has **no text for a fee**. A fee needs a small client change.

**DB:** `market_shops` (one per account, place, name, closing time, till),
`market_goods`, `market_orders`, `market_deals`.
**Effort:** large. **Risk:** high (items and gold). It also needs a map of
allowed places in Mioden.
**Question:** fee? Recommended: 0% at first; 3% (NEW) if gold piles up.

## 4.2 Crafting

**In the client:** window for combining, making many, taking apart, enhancing,
learning patterns, gathering from plants (`panels/social/craft/`). Messages
34063, 34067, 34068, 304307-304309. NPCs 41150 (enhance) and 41160 (craft).

**In game data** (`gamedata/data/craft/craft.json`): 225 recipes with
materials and fee, 3 take-apart skills, 18 plants, 55 stones, and the chances
that the client shows to players:

| Chance | Value in the file |
|---|---|
| Crafting fails | 0% |
| Better quality | 5% / 1.5% / 0.4% |
| Enhancing, step 1 to 12 | 100, 90, 80, 70, 60, 50, 40, 30, 25, 20, 15, 10% |
| A failure lowers the item | From +7 |
| Gathering works | 90%, 1-3 pieces |

**Design:** use the file as it is, read by the seed into tables. The server
rolls the dice; materials, fee and product change in one transaction. The 11
plants in Twilight Forest already stand there (`observed.json`), but nothing
happens on a click. The other maps need plant positions, a NEW design as in 2.5.

**DB:** `craft_recipes`, `craft_stones` (filled by the seed), and one column
`characters.recipes` for learned patterns.
**Effort:** medium. Split: gathering, crafting, enhancing.
**Risk:** medium.
**Question:** use the chances from the file? Recommended: yes; the client shows
them, so other numbers would mislead players. "Auto Craft" (item 5240001) has no
effect in the data: leave it out.

## 4.3 Cards

**Nothing exists**: no card item among 1936 items, no window, no message. Files
named "card" in the client are item info boxes and the crypt chest display.

So this is a new invention with new art, messages, tables and balance.
**Recommended: skip it** until everything else is done. If you want it, tell me
in two sentences what a card should do. The cheapest version: a card is an
item, used on a piece of equipment, filling one of its 5 option places
(`items/schema.ts:26`).

## 4.4 Taming

**In the client:** a finished riding game. You weaken a wild wolf or tiger, use
a collar, and hold on with left and right (`panels/items/tame/`). Messages
310095 (animals, masters, collars) and 310100 (the ride). The reward is a
**mount**. There are no pets that follow or fight.

**Design:** follow the client: taming gives mounts. The result depends on
playing well, not on a hidden chance. The server plays the same ride from the
sent key presses and decides itself.

**DB:** `character_mounts` (character, mount, tamed, lost).
**Effort:** large; the ride simulation must be moved to a shared place so both
sides calculate the same. **Risk:** medium.
**Questions:** drop pets from the plan? Recommended: yes. Collars from a quest,
a shop or crafting? Recommended: a quest for the first wolf, as the client text
says (`app/mounts-setting.ts:28`), crafting for the others.

## 4.5 Mounts

**In the client:** four animals with models, saddles and sounds
(`data/mounts.ts:90-98`): Wolf and Hell Wolf +20% speed, Jungle Tiger +30%,
Dark Tiger +40%. All four model files are in `gamedata`. Message 310090.

**Design:**

- The server says who rides and sets the speed. Movement validation already
  uses the server's speed value (`world/objects.ts:252`,
  `world/service.ts:336-344`), so riding faster is allowed by itself.
- 3 s to mount (from item 3177001), broken by moving or a hit. Not in a fight,
  duel or dungeon. Getting hit or attacking dismounts.
- The mount belongs to the character; no feeding, no death.

**DB:** the same `character_mounts` table as taming.
**Effort:** small to medium. **Risk:** low.
**Question:** without taming, how do players get a wolf? Recommended: build
mounts first and give them with a GM command for testing, then taming.

## 4.6 Crypt

**In the client:** the biggest finished part. Map 40004, entrance in Wind
Forest, up to 8 players, four bosses (Tanise, Guilty Gordon, Hero's Wraith,
Sleepless Hero), warning signs on the ground, chests, need / greed rolls, a
trader for seals, records (`host/crypt-protocol.ts`, `props/crypt/`). Messages
48440 and 48450. The boss models exist.

**Missing:** all rules. Boss HP, damage, timing, chest contents, seal prices and
monster positions are not in the repo. All would be NEW.

**Design:** one private copy of the map per party. Today the server keeps one
copy per map id (`world/service.ts:38-39`), so this needs a change in the core
of the world code. Slices:

1. Enter as a party, private copy, leave, time limit.
2. Normal monsters and gates.
3. First boss (Tanise: 6728 HP is recorded) and chest.
4. The other bosses.
5. Seals, trader, records.

**DB:** `crypt_progress` (character, bosses beaten, seals, next chest),
`crypt_records`.
**Effort:** very large. **Risk:** high.
**Questions:** private copy per party? Recommended: yes. Level? Recommended:
minimum 25, advice 28-32 (NEW). Chests: once per boss and day? Recommended: yes.

## Decisions for you

1. Order? **Recommended: mounts, crafting, taming, market, crypt.** Crafting
   and mounts need no trade or party.
2. Skip cards and pets? **Recommended: yes, both.**
3. Player shops instead of an auction house? **Recommended: yes,** the client
   is built for them.
4. Use the crafting chances from the game file? **Recommended: yes.**
5. Tables: approve per system when its detailed design is ready, not now.
