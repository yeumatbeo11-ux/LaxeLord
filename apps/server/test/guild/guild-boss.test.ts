import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { limitsUsed } from "../../src/core/rate.js";
import { characters } from "../../src/core/schema.js";
import { combatOf, killExp } from "../../src/game/combat/service.js";
import { ARENA_MAP, BOSS_AT, EMPTY_MS, ENTRY, LIMIT_MS, LOOT_MS, TEXT } from "../../src/game/guild-boss/data.js";
import { guildBossesOf } from "../../src/game/guild-boss/index.js";
import { guildBossDays } from "../../src/game/guild-boss/schema.js";
import { BLESSING, guildOf, today } from "../../src/game/guild/index.js";
import { guilds } from "../../src/game/guild/schema.js";
import { GuildService } from "../../src/game/guild/service.js";
import { MonsterObject, baseMap, worldOf } from "../../src/game/world/index.js";
import { startTestServer, type TestServer } from "../helpers.js";
import { ask, create, loaded } from "../security/player.js";
import { enterSocial, gone, said, settle, type Social } from "../social-client.js";
import { walkableFrom } from "../world/walkable.js";

let server: TestServer;
let all: Social[] = [];
let round = 0;
const ctx = () => server.app.ctx;
const world = () => worldOf(ctx());
const bosses = () => guildBossesOf(ctx());
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  server = await startTestServer();
});
after(() => server.stop());
beforeEach(async () => {
  round++;
  for (const m of all) if (!m.c.closed) await gone(m);
  all = [];
  // As if they had been empty for long; a tick ahead of time would hold up the later ones.
  for (const run of bosses().runs.values()) run!.emptyAt -= EMPTY_MS;
  await until("empty", () => bosses().runs.size === 0);
});

async function until(what: string, is: () => boolean, ms = 5000): Promise<void> {
  for (const end = Date.now() + ms; !is(); await sleep(20)) assert.ok(Date.now() < end, `not in time: ${what}`);
}

async function member(name: string, level = 30): Promise<Social> {
  const full = `gb${round}${name}`;
  const id = await create(server, full);
  await ctx().db.update(characters).set({ level }).where(eq(characters.id, id));
  const m = await enterSocial(server, full, id);
  all.push(m);
  return m;
}

async function guildOfThese(name: string, master: Social, ...others: Social[]): Promise<void> {
  limitsUsed.clear();
  await guildOf(ctx()).request(master.s, { op: "found", text: name });
  for (const o of others) {
    await guildOf(ctx()).command(master.s, `.ginvite ${o.name}`);
    await guildOf(ctx()).command(o.s, ".gaccept");
    assert.equal(guildOf(ctx()).of(o.id), guildOf(ctx()).of(master.id));
  }
}

/** Typed into the client's chat; returns what it read since. */
async function type(m: Social, text = ".gboss"): Promise<string[]> {
  limitsUsed.clear();
  const from = m.store.lines.length;
  m.store.submit(text);
  for (const f of await ask(m.c)) m.store.receive(f);
  return said(m).slice(from);
}

const runOf = (m: Social) => bosses().runs.get(guildOf(ctx()).of(m.id)!.id)!;
const inArena = (m: Social): boolean => baseMap(world().whereabouts(m.s)!) === ARENA_MAP;
const land = async (m: Social): Promise<void> => {
  for (const f of await ask(m.c, loaded())) m.store.receive(f);
  assert.ok(world().standing(m.s));
};

test("the arena's boss stands where one can walk to from the entry", async () => {
  const cell = ([x, y]: readonly [number, number]) => [Math.floor(x), Math.floor(y)] as [number, number];
  (await walkableFrom("arena", ARENA_MAP, cell(ENTRY)))("boss", ...cell(BOSS_AT), 2);
});

test("only the leaders call the boss, the members join it, nobody else gets in", async () => {
  const [master, other, stranger] = [await member("a"), await member("b"), await member("c")];
  assert.ok((await type(stranger)).includes("You are in no guild."));
  await guildOfThese(`Boss${round}`, master, other);
  assert.ok((await type(other)).includes(TEXT.onlyLeaders));
  assert.equal(bosses().runs.size, 0);

  const from = { ...master.s.char! };
  assert.ok((await type(master)).some((l) => l.includes("has called the guild boss")));
  assert.ok(inArena(master));
  await land(master);
  await type(other);
  await land(other);
  const run = runOf(master);
  assert.equal(world().whereabouts(other.s), run.map.id);
  const monsters = [...run.map.objects.values()].filter((o) => o instanceof MonsterObject);
  assert.deepEqual(monsters, [run.monster], "the boss and nothing else");
  assert.ok(run.monster.level <= 30);

  run.monster.target = world().playerOf(other.s);
  assert.ok((await type(other)).includes(TEXT.fight), "no way out of a fight");
  run.monster.target = undefined;
  await type(other);
  assert.equal(world().whereabouts(other.s), other.s.char!.mapId, "back where it was");
  await land(other);

  combatOf(ctx()).die(master.s, run.monster.id);
  assert.deepEqual(bosses().riseAt(master.s), { x: ENTRY[0] * 25, y: ENTRY[1] * 25 });
  assert.equal(bosses().riseAt(other.s), undefined);
  assert.deepEqual([master.s.char!.mapId, master.s.char!.x], [from.mapId, from.x], "a login finds the old place");

  // Who is no longer of the guild has to go.
  await type(other);
  await land(other);
  await guildOf(ctx()).quit(other.s, guildOf(ctx()).of(other.id)!.id);
  await until("sent away", () => !inArena(other));
});

test("the slain boss blesses the guild until the end of the next day, once a day for guild and character", async () => {
  const [master, other] = [await member("a"), await member("b")];
  await guildOfThese(`Win${round}`, master, other);
  await type(master);
  await land(master);
  const run = runOf(master);
  const guild = guildOf(ctx()).of(master.id)!;
  assert.equal(guildOf(ctx()).blessing(master.id), 1);
  await combatOf(ctx()).killed(master.s, run.monster);
  await until("won", () => run.won);
  assert.ok(run.closesAt <= world().now() + LOOT_MS);
  await settle(master, other);
  assert.ok(said(other).includes(TEXT.slain(guild.name, run.name)) && said(other).includes(TEXT.blessed));
  assert.deepEqual([master, other].map((m) => guildOf(ctx()).blessing(m.id)), [BLESSING, BLESSING]);
  assert.ok((await type(other)).includes(TEXT.slainToday));

  // Written down: a server that starts now knows it too.
  for (let i = 0; i < 100 && !(await ctx().db.select().from(guildBossDays)).length; i++) await sleep(20);
  assert.deepEqual(await ctx().db.select().from(guildBossDays), [{ characterId: master.id, day: today() }], "who was not there may still help another guild");
  assert.equal((await ctx().db.select().from(guilds).where(eq(guilds.id, guild.id)))[0]!.bossDay, today());
  const restarted = new GuildService(ctx());
  await restarted.load();
  assert.equal(restarted.blessing(other.id), BLESSING);

  // More exp from a kill.
  const m = (await world().spawnOnce(other.s, 10013))!;
  const { exp } = other.s.char!;
  await combatOf(ctx()).killed(other.s, m);
  assert.equal(other.s.char!.exp - exp, Math.round(killExp(30, m) * BLESSING));

  guild.bossDay = today() - 1;
  assert.equal(guildOf(ctx()).blessing(master.id), BLESSING);
  guild.bossDay = today() - 2;
  assert.equal(guildOf(ctx()).blessing(master.id), 1);

  // The time is over: out, and the copy is gone. A new guild gives the same character no second boss.
  run.closesAt = 0;
  await until("sent away", () => !inArena(master));
  await until("closed", () => bosses().runs.size === 0);
  assert.equal(world().loaded(run.map.id), undefined);
  await land(master);
  await guildOf(ctx()).quit(master.s, guild.id);
  await guildOfThese(`Again${round}`, master);
  assert.ok((await type(master)).includes(TEXT.onceADay));
});

test("a boss that nobody slew can be called again, and the weakest one comes for a low guild", async () => {
  const master = await member("a", 3);
  await guildOfThese(`Late${round}`, master);
  await type(master);
  await land(master);
  const first = runOf(master);
  assert.ok(first.closesAt <= world().now() + LIMIT_MS);
  first.closesAt = 0;
  await until("closed", () => bosses().runs.size === 0);
  await land(master);
  assert.ok(said(master).includes(TEXT.over) || (await type(master, ".nothing")).includes(TEXT.over));
  await type(master);
  assert.notEqual(runOf(master), first);
  assert.equal(runOf(master).name, first.name);
});
