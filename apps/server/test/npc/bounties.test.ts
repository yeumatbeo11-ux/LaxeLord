import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { eq, inArray } from "drizzle-orm";
import type { Frame } from "@laxelore/protocol/framing.js";
import { Reader } from "@laxelore/protocol/reader.js";
import { Writer } from "@laxelore/protocol/writer.js";
import { startTestServer, type TestServer } from "../helpers.js";
import { MIODEN, ask, beside, enter, join, state, type Player } from "../security/player.js";
import { loadConfig } from "../../src/config.js";
import { characters } from "../../src/core/schema.js";
import { seedGameData } from "../../src/db/seed-data.js";
import { monsterTemplates } from "../../src/game/combat/schema.js";
import { itemDrops, itemTemplates } from "../../src/game/items/schema.js";
import { dailyBounties } from "../../src/game/npc/bounties.js";
import { BOUNTY_NPC, PER_DAY, bountiesOf, listedBounties, mountQuest, today } from "../../src/game/npc/bounty-data.js";
import { npcOf, questKill } from "../../src/game/npc/index.js";
import { ACTIVE, DONE } from "../../src/game/npc/quests.js";
import { characterBounties, characterQuests, questTemplates } from "../../src/game/npc/schema.js";
import { NpcMessage, Process } from "../../src/game/npc/wire.js";
import { mapNpcs, mapSpawns, maps } from "../../src/game/world/schema.js";

// Not a literal: the client's files need DOM types, which the server is checked without.
const wire: string = "../../../client/src/hud/world/protocol.js";
const { decodeWorldMessage, readClassQuests } = (await import(wire)) as {
  decodeWorldMessage(f: Frame): { t: string; completed: number[]; active: { questId: number }[] };
  readClassQuests(f: Frame): { quests: { id: number; start: number; need?: [number, number][] }[] };
};

let server: TestServer;
before(async () => {
  server = await startTestServer();
  await seedGameData(server.app.ctx.db, loadConfig().cacheDir);
  npcOf(server.app.ctx).reload();
});
after(() => server.stop());

const all = [...listedBounties.values()];
const npc = () => npcOf(server.app.ctx);
const request = (p: Player, kind: number, quest: number): Frame => ({
  id: NpcMessage.process,
  body: new Writer(96).header(p.id).u32(20, kind).u32(56, BOUNTY_NPC).u32(88, quest).u32(92, 0xffffffff).body,
});
/** Whether the server did it. */
async function asked(p: Player, kind: number, quest: number): Promise<boolean> {
  const echo = (await ask(p.c, request(p, kind, quest))).find((f) => f.id === NpcMessage.process)!;
  return new Reader(echo).i32(16) === 0;
}
/** The two frames as the client reads them. */
function told(frames: Frame[]) {
  const [list, book] = frames;
  const msg = decodeWorldMessage(book!);
  assert.equal(msg.t, "questBook");
  return { quests: readClassQuests(list!).quests, done: msg.completed, active: msg.active.map((q) => q.questId) };
}
const offered = (p: Player): number[] => npc().session(p.s).bounties!.offered;

test("the bounties hunt what lives where they say, and have ids of their own that a quest book can mark", async () => {
  const { db } = server.app.ctx;
  const ids = all.map((q) => q.id);
  assert.equal(new Set(ids).size, 35);
  assert.ok(ids.every((id) => id % 10 === 0 && id >= 10000 && id < 20240));
  assert.deepEqual(await db.select().from(questTemplates).where(inArray(questTemplates.id, ids)), []);
  assert.ok((await db.select().from(mapNpcs).where(eq(mapNpcs.npcId, BOUNTY_NPC))).some((n) => n.mapId === MIODEN));
  const monsters = new Map((await db.select().from(monsterTemplates)).map((m) => [m.id, m]));
  const items = new Map((await db.select().from(itemTemplates)).map((i) => [i.id, i.name]));
  const drops = new Map((await db.select().from(itemDrops)).map((d) => [d.itemId, d.monsters]));
  const names = new Map((await db.select().from(maps)).map((m) => [m.id, m.name]));
  const spawns = await db.select().from(mapSpawns);
  for (const { id, do: what, need, goal, exp, money } of all) {
    const [target, count] = need[0]!;
    const where = / (?:on|in) ([^.]+)\.$/.exec(goal)![1];
    const prey = what === "kill" ? [target] : drops.get(target)!;
    const there = prey.filter((m) => spawns.some((s) => s.monsterId === m && names.get(s.mapId) === where)).map((m) => monsters.get(m)!);
    assert.ok(there.length, `${id}: ${goal}`);
    const text = what === "kill" ? `Kill ${count} ${there[0]!.name} of level ${there[0]!.level} ` : `Collect ${count} ${items.get(target)} from `;
    assert.ok(goal.startsWith(text), `${id}: ${goal}`);
    if (what === "collect") assert.ok(there.some((m) => goal.includes(` from ${m.name} `)), `${id}: ${goal}`);
    assert.ok(exp > 0 && money > 0);
  }
});

test("three different ones a day from the pool of the level, both kinds, and others the next day", () => {
  for (const level of [1, 4, 5, 14, 29, 30, 160]) {
    for (let day = 20000; day < 20006; day++) {
      const quests = bountiesOf(level, day).map((id) => listedBounties.get(id)!);
      assert.equal(new Set(quests).size, 3);
      assert.equal(new Set(quests.map((q) => q.do)).size, 2);
      assert.ok(quests.every((q) => q.level <= level));
      assert.notDeepEqual(bountiesOf(level, day + 1), quests.map((q) => q.id));
    }
  }
  assert.equal(listedBounties.get(bountiesOf(160, 1)[0]!)!.level, 30);
});

test("a day: accept, hunt, one reward each; the next day clears them all, also the one in progress", async () => {
  let p = await join(server, "bounty", { bag: [[6100038, 6], [6100039, 6]] });
  beside(server, p, BOUNTY_NPC);
  const ids = offered(p);
  assert.deepEqual(ids, bountiesOf(1, today()));
  npc().session(p.s).bounties = undefined;
  const first = told(await dailyBounties(npc(), p.s));
  assert.deepEqual(first.quests.map((q) => q.id).sort(), [...ids].sort());
  assert.deepEqual([first.quests[0]!.start, first.quests[0]!.need?.length, first.done, first.active], [BOUNTY_NPC, 1, [], []]);
  assert.deepEqual(await dailyBounties(npc(), p.s), [], "told once");

  const other = all.find((q) => q.level === 1 && !ids.includes(q.id))!;
  assert.equal(await asked(p, Process.accept, other.id), false, "not of the day");
  const kill = listedBounties.get(ids.find((id) => listedBounties.get(id)!.do === "kill")!)!;
  const collect = listedBounties.get(ids.find((id) => listedBounties.get(id)!.do === "collect")!)!;
  const third = ids.find((id) => id !== kill.id && id !== collect.id)!;
  for (const id of ids) assert.equal(await asked(p, Process.accept, id), true);

  assert.equal(await asked(p, Process.complete, kill.id), false, "nothing killed yet");
  const [target, count] = kill.need[0]!;
  for (let i = 0; i < count; i++) await questKill(npc(), p.s, target);
  const before = await state(server, p);
  assert.equal(await asked(p, Process.complete, kill.id), true);
  assert.equal(await asked(p, Process.complete, collect.id), true);
  const paid = await state(server, p);
  assert.deepEqual([paid.row.money - before.row.money, paid.row.exp - before.row.exp], [kill.money + collect.money, kill.exp + collect.exp]);
  assert.equal(paid.items.find((i) => i.itemId === collect.need[0]![0]), undefined, "the items are handed over");
  for (const q of [kill, collect]) {
    assert.equal(await asked(p, Process.accept, q.id), false, "once a day");
    assert.equal(await asked(p, Process.complete, q.id), false);
  }

  // Neither a new login nor a new level brings others.
  p.c.close();
  while (server.app.ctx.online.has(p.s.accountId!)) await new Promise((r) => setTimeout(r, 20));
  await server.app.ctx.db.update(characters).set({ level: 12 }).where(eq(characters.id, p.id));
  p = await enter(server, "bounty", p.id);
  assert.deepEqual(offered(p), ids);
  beside(server, p, BOUNTY_NPC);
  assert.equal(await asked(p, Process.accept, kill.id), false, "done is done after a login");

  const next = told(await dailyBounties(npc(), p.s, today() + 1));
  assert.deepEqual(offered(p), bountiesOf(12, today() + 1));
  assert.deepEqual(next.quests.map((q) => q.id).sort(), offered(p).sort());
  assert.deepEqual(next.active, []);
  assert.deepEqual([...next.done].sort(), [...ids].sort(), "hidden from a client that knows them");
  assert.deepEqual((await state(server, p)).quests, []);
  assert.equal(await asked(p, Process.complete, third), false);
  assert.equal(await asked(p, Process.accept, third), false, "it was of the day before");

  // A clock that was put back pays for no day twice.
  await dailyBounties(npc(), p.s, today());
  const [row] = await server.app.ctx.db.select().from(characterBounties).where(eq(characterBounties.characterId, p.id));
  assert.equal(row!.day, today() + 1);
  p.c.close();
});

/** These states, in the DB and in the session. */
async function having(p: Player, day: number, quests: number[], states: [number, number][]): Promise<void> {
  const { db } = server.app.ctx;
  await db.delete(characterQuests).where(eq(characterQuests.characterId, p.id));
  await db.insert(characterQuests).values(states.map(([questId, s]) => ({ characterId: p.id, questId, state: s, progress: [0, 0, 0, 0] })));
  await db.update(characterBounties).set({ day, quests }).where(eq(characterBounties.characterId, p.id));
  const st = npc().session(p.s);
  st.quests = new Map(states.map(([id, s]) => [id, { state: s, progress: [0, 0, 0, 0] }]));
  st.bounties = { day, offered: quests };
  for (const id of quests) st.toldBounties.add(id);
}

test("who is online over midnight can neither hand in nor accept a bounty of yesterday, and its client drops it", async () => {
  const yesterday = bountiesOf(1, today() - 1);
  const old = listedBounties.get(yesterday.find((id) => !bountiesOf(1, today()).includes(id))!)!;
  const p = await join(server, "midnight", { bag: old.do === "collect" ? old.need : [] });
  beside(server, p, BOUNTY_NPC);
  const was = (await state(server, p)).row;
  await having(p, today() - 1, yesterday, [[old.id, ACTIVE]]);
  const out = await ask(p.c, request(p, Process.complete, old.id));
  assert.notEqual(new Reader(out.find((f) => f.id === NpcMessage.process)!).i32(16), 0);
  const at = out.findIndex((f) => f.id === NpcMessage.questList);
  const now = told(out.slice(at, at + 2));
  assert.deepEqual([now.active, now.done.includes(old.id)], [[], true]);
  assert.deepEqual(offered(p), bountiesOf(1, today()));
  const after = await state(server, p);
  assert.deepEqual([after.row.money, after.row.exp, after.quests], [was.money, was.exp, []]);

  await having(p, today() - 1, yesterday, [[mountQuest.id, DONE]]);
  assert.equal(await asked(p, Process.accept, old.id), false);
  p.c.close();
});

test("no more bounties are paid on a day than are offered", async () => {
  const ids = bountiesOf(1, today());
  const [mine] = ids.map((id) => listedBounties.get(id)!);
  const others = all.filter((q) => !ids.includes(q.id)).slice(0, PER_DAY).map((q): [number, number] => [q.id, DONE]);
  const p = await join(server, "greedy", { bag: mine!.do === "collect" ? mine!.need : [] });
  beside(server, p, BOUNTY_NPC);
  await having(p, today(), ids, [...others, [mine!.id, ACTIVE]]);
  assert.equal(await asked(p, Process.complete, mine!.id), false);
  await having(p, today(), ids, [...others.slice(1), [mine!.id, ACTIVE]]);
  assert.equal(await asked(p, Process.complete, mine!.id), true);
  p.c.close();
});
