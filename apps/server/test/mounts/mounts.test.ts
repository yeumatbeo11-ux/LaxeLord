import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import type { Frame } from "@laxelore/protocol/framing.js";
import { ClientMessage } from "@laxelore/protocol/ids.js";
import { encodeUseItem } from "@laxelore/protocol/item-codec.js";
import { Reader } from "@laxelore/protocol/reader.js";
import { Writer } from "@laxelore/protocol/writer.js";
import { loadConfig } from "../../src/config.js";
import { characters } from "../../src/core/schema.js";
import { seedGameData } from "../../src/db/seed-data.js";
import { combatOf } from "../../src/game/combat/index.js";
import { FIGHT_MS, MOUNTS, NO_RIDING } from "../../src/game/mounts/data.js";
import { mountsOf } from "../../src/game/mounts/index.js";
import { MountMessage, mountsFrame, rideFrame } from "../../src/game/mounts/wire.js";
import { BOUNTY_NPC, listedBounties, mountQuest } from "../../src/game/npc/bounty-data.js";
import { npcOf, questKill } from "../../src/game/npc/index.js";
import { NpcMessage, Process } from "../../src/game/npc/wire.js";
import { questTemplates } from "../../src/game/npc/schema.js";
import { MonsterObject, worldOf } from "../../src/game/world/index.js";
import { startTestServer, type TestServer } from "../helpers.js";
import { ask, beside, enter, join, place, state, type Player } from "../security/player.js";

// Not literals: the client's files need DOM types, which the server is checked without.
const riders: string = "../../../client/src/panels/items/ride/riders.js";
const animals: string = "../../../client/src/data/mounts.js";
const { parseRideFrame } = (await import(riders)) as { parseRideFrame(body: Uint8Array): Record<string, unknown> | null };
const { MOUNTS: CLIENT_MOUNTS } = (await import(animals)) as { MOUNTS: Map<number, { percent: number }> };

const WOLF = MOUNTS[0]!;
let server: TestServer;
before(async () => {
  server = await startTestServer();
  await seedGameData(server.app.ctx.db, loadConfig().cacheDir);
  npcOf(server.app.ctx).reload();
});
after(() => server.stop());

const w = () => worldOf(server.app.ctx);
const mounts = () => mountsOf(server.app.ctx);
const rides = (frames: Frame[]) => frames.filter((f) => f.id === MountMessage.ride).map((f) => parseRideFrame(f.body)!);
const use = async (p: Player, slot = 0) =>
  rides(await ask(p.c, encodeUseItem(p.id, WOLF.item, slot, 1, 1)));
const later = (ms: number) => mounts().tick(w().now() + ms);
const pace = (p: Player) => w().playerOf(p.s)!.look.moveSpeed;

async function ride(p: Player): Promise<void> {
  assert.deepEqual(await use(p), [{ t: "cast", who: p.id, mount: WOLF.id, ms: 3000 }]);
  later(3000);
  assert.deepEqual(rides(await ask(p.c)), [{ t: "on", who: p.id, mount: WOLF.id }]);
}

test("what the client is told is what its own files say", () => {
  assert.deepEqual(new Map(MOUNTS.map((m) => [m.id, m.percent])), new Map([...CLIENT_MOUNTS].map(([id, m]) => [id, m.percent])));
  assert.deepEqual(parseRideFrame(rideFrame({ t: "off", who: 7, why: "hit" }).body), { t: "off", who: 7, why: "hit" });
  const world = parseRideFrame(mountsFrame().body) as { t: string; animals: { id: number; item: number }[] };
  assert.equal(world.t, "world");
  assert.deepEqual(world.animals.map(({ id, item }) => [id, item]), MOUNTS.map(({ id, item }) => [id, item]));
});

test("a ride: only one's own animal, after the cast, faster for all to see, and off on using it again", async () => {
  const p = await join(server, "rider", { bag: [[WOLF.item, 1]] });
  const other = await join(server, "watcher", { at: [359, 450] });
  assert.deepEqual(await use(p), [{ t: "refused", why: "none" }], "the item alone is not enough");
  await mounts().tame(server.app.ctx.db, p.id, WOLF.id);
  assert.deepEqual(await use(p, 1), [], "no such item in that slot");
  assert.deepEqual(await use(p), [{ t: "cast", who: p.id, mount: WOLF.id, ms: 3000 }]);
  later(2900);
  assert.equal(pace(p), 65, "not yet");
  later(3000);
  assert.equal(pace(p), 78);
  await w().relook(p.s);
  assert.equal(pace(p), 78, "new gear keeps the speed");
  await ask(p.c);
  assert.deepEqual(rides(await ask(other.c)).map((r) => r.t), ["cast", "on", "on"], "told again after it appeared anew");
  // Out of sight the client forgets who rides.
  const back = w().playerOf(other.s)!.at(w().now());
  place(server, other, 100 * 25, 100 * 25);
  w().tick(w().now());
  place(server, other, back.x, back.y);
  w().tick(w().now());
  assert.deepEqual(rides(await ask(other.c)), [{ t: "on", who: p.id, mount: WOLF.id }]);
  assert.deepEqual(await use(p), [{ t: "off", who: p.id, why: "wish" }]);
  assert.equal(pace(p), 65);
  p.c.close();
  other.c.close();
});

test("moving breaks the cast; an attack or a hit ends the ride and forbids the next for a while; a helping skill only ends it", async () => {
  const p = await join(server, "fighter", { bag: [[WOLF.item, 1]] });
  await mounts().tame(server.app.ctx.db, p.id, WOLF.id);
  await use(p);
  const at = w().playerOf(p.s)!.at(w().now());
  place(server, p, at.x + 75, at.y);
  later(0);
  assert.deepEqual(rides(await ask(p.c)), [{ t: "stop", who: p.id, why: "moved" }]);

  await ride(p);
  combatOf(server.app.ctx).acted(p.s, "help");
  assert.deepEqual(rides(await ask(p.c)), [{ t: "off", who: p.id, why: "busy" }]);

  await ride(p);
  const strike = new Writer(85).header(p.id).u32(16, 0).u8(64, 1).u32(65, p.id).body;
  assert.deepEqual(rides(await ask(p.c, { id: ClientMessage.UseItem, body: strike })), [{ t: "off", who: p.id, why: "busy" }]);
  assert.equal(pace(p), 65);
  assert.deepEqual(await use(p), [{ t: "refused", why: "fight" }]);

  const { now } = w();
  const real = now.bind(w());
  w().now = () => real() + FIGHT_MS + 5000;
  try {
    assert.deepEqual(rides(await ask(p.c)), []);
    assert.equal((await use(p))[0]?.t, "cast");
    const m = (await w().spawnOnce(p.s, 10260)) as MonsterObject;
    combatOf(server.app.ctx).fighter(p.s)!.protectedUntil = 0;
    combatOf(server.app.ctx).monsterReached(m, w().playerOf(p.s)!, w().now());
    assert.deepEqual(rides(await ask(p.c)).at(-1), { t: "stop", who: p.id, why: "hit" });
  } finally {
    w().now = now;
  }
  p.c.close();
});

test("no riding in a dungeon: not to get on, and who comes in riding gets off", async () => {
  const [dungeon] = [...NO_RIDING].slice(1);
  const p = await join(server, "delver", { bag: [[WOLF.item, 1]] });
  await mounts().tame(server.app.ctx.db, p.id, WOLF.id);
  await ride(p);
  const player = w().playerOf(p.s)!;
  const home = player.mapId;
  player.mapId = dungeon!;
  later(0);
  assert.deepEqual(rides(await ask(p.c)), [{ t: "off", who: p.id, why: "busy" }, { t: "refused", why: "inside" }]);
  assert.deepEqual(await use(p), [{ t: "refused", why: "inside" }]);
  player.mapId = home;
  p.c.close();
});

test("Danvian's wolf: from level 10, once, with the item, and it is still there after a login", async () => {
  const { db } = server.app.ctx;
  assert.ok(!listedBounties.has(mountQuest.id));
  assert.deepEqual(await db.select().from(questTemplates).where(eq(questTemplates.id, mountQuest.id)), []);
  let p = await join(server, "tamer");
  beside(server, p, BOUNTY_NPC);
  const asked = async (kind: number): Promise<boolean> => {
    const body = new Writer(96).header(p.id).u32(20, kind).u32(56, BOUNTY_NPC).u32(88, mountQuest.id).u32(92, 0xffffffff).body;
    const echo = (await ask(p.c, { id: NpcMessage.process, body })).find((f) => f.id === NpcMessage.process)!;
    return new Reader(echo).i32(16) === 0;
  };
  assert.equal(await asked(Process.accept), false, "level 1");
  p.s.char!.level = mountQuest.level;
  assert.equal(await asked(Process.accept), true);
  assert.equal(await asked(Process.complete), false);
  const [prey, count] = mountQuest.need[0]!;
  for (let i = 0; i < count; i++) await questKill(npcOf(server.app.ctx), p.s, prey);
  assert.deepEqual(await mounts().tamed(p.id), []);
  assert.equal(await asked(Process.complete), true);
  assert.deepEqual(await mounts().tamed(p.id), [WOLF.id]);
  assert.deepEqual((await state(server, p)).items.map((i) => i.itemId), [WOLF.item]);
  assert.equal(await asked(Process.accept), false, "once");
  await ride(p);

  const gone = p.s.accountId!;
  p.c.close();
  while (server.app.ctx.online.has(gone)) await new Promise((r) => setTimeout(r, 20));
  await db.update(characters).set({ level: 12 }).where(eq(characters.id, p.id));
  p = await enter(server, "tamer", p.id);
  assert.equal(pace(p), 65, "on foot after a login");
  const hello = new Writer(28).header(0).u32(16, 0).body;
  const told = (await ask(p.c, { id: MountMessage.tame, body: hello })).filter((f) => f.id === MountMessage.tame).map((f) => parseRideFrame(f.body)!);
  assert.deepEqual([told[0]!.t, told[1]], ["world", { t: "mine", tamed: [WOLF.id], lost: [], patterns: [] }]);
  await ride(p);
  p.c.close();
});
