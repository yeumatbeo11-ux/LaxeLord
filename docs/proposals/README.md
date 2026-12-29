# Proposals waiting for your decision

Written 2026-12-30 for `prompt/ROADMAP-PROMPTS.md`. No code was changed. Every
file ends with "Decisions for you" and a recommendation for each. "Approve 2.3,
all recommended" is enough as an answer.

**Main finding:** the client already has windows, texts and messages for
friends, party, trade, duels, guild, market, crafting, taming, mounts and the
crypt. No new message ids are needed for the recommended versions. What is
missing is the server, some tables, and your numbers.

Numbers marked NEW are suggestions, not original game data.

| File | In one line | Needs from you |
|---|---|---|
| [2.3-formulas.md](2.3-formulas.md) | Defense, exp, drops, bosses | Numbers |
| [2.4-monster-ai.md](2.4-monster-ai.md) | Monsters that attack first, leash, healing | Rules, numbers |
| [2.5-spawns.md](2.5-spawns.md) | 7 of 14 maps have monsters, only 4 maps can be reached | Map design |
| [3.1-friends.md](3.1-friends.md) | Friends and block list | 1 table, one-way or accept |
| [3.2-party.md](3.2-party.md) | Shared exp and loot | Sharing rules |
| [3.3-trade.md](3.3-trade.md) | Safe exchange of items and gold | Rules, optional log table |
| [3.4-duels.md](3.4-duels.md) | Player against player by agreement | Rules, 1 table |
| [3.5-guild.md](3.5-guild.md) | Guilds with ranks and chat | 2 tables, 1 column, rules |
| [4-systems.md](4-systems.md) | Market, crafting, cards, taming, mounts, crypt | Order, what to skip |

## Suggested order

1. **2.3** and **2.4**: small, and they change how the game feels at once.
2. **2.5**, first the teleport scrolls: opens two maps with monsters.
3. **3.1 friends**, then **3.2 party**. Party builds the invitation module that
   trade and duels use too.
4. **3.3 trade**, then **3.4 duels** (bets need trade), then **3.5 guild**.
5. **4**: mounts, crafting, taming, market, crypt.

## Can be built without a decision

These are bugs or gaps with no new number, message or table:

- **Leash bug (2.4):** about a third of all monsters give up at once when hit,
  because the leash is measured from the wrong place.
- **One stat formula instead of two (2.3):** the recording shows which is right.

Close to it, but they change balance, so please say yes first:

- Bows and spears use the wrong attack value (2.3).
- Teleport scrolls do nothing (2.5). Price and cooldown are in the game data;
  only the arrival points must be chosen.
- Item effects without any result, such as Evasion and HP regeneration (2.3).

## Not checked

- The simulation in 2.3 covers the Fighter only.
- The client parts were read, not tried against a server that answers.
- The recording comes from one short session at level 1-3.
