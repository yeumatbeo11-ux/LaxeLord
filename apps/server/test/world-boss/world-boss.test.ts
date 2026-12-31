import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { ServerMessage } from "@laxelore/protocol/ids.js";
import { Reader } from "@laxelore/protocol/reader.js";
import { ChatType, decodeAnnounce, decodeChat } from "@laxelore/protocol/wire.js";
import { combatOf } from "../../src/game/combat/service.js";
import { monsterTemplates } from "../../src/game/combat/schema.js";
import { itemData } from "../../src/game/items/data.js";
import { isBoss, parseWorldBosses, worldBosses, type WorldBoss } from "../../src/game/monsters/index.js";
import { worldBossesOf, STAY_MINUTES } from "../../src/game/world-boss/service.js";
import { loadMap } from "../../src/game/world/data.js";
import { GroundObject, MonsterObject, worldOf } from "../../src/game/world/index.js";
import { startTestServer, type TestServer } from "../helpers.js";
import { ask, join, type Player } from "../security/player.js";
import { walkableFrom } from "../world/walkable.js";

const MINUTE = 60_000;
const EVERY = 120 * MINUTE;
/** An interval long after today, whose boss is the first of the list. */
const FIRST = 1_000_000 * worldBosses.length;
/** Where one stands who came to the map: next to an NPC or an entrance. */
const START: Record<number, [number, number]> = { 40001: [678, 43], 40003: [443, 987], 50001: [189, 505], 40002: [560, 870], 50002: [67, 328] };

let server: TestServer;
before(async () => {
  server = await startTestServer();
});
after(() => server.stop());

const alive = (b: WorldBoss): MonsterObject | undefined =>
  [...(worldOf(server.app.ctx).loaded(b.mapId)?.objects.values() ?? [])].find((o): o is MonsterObject => o instanceof MonsterObject && !o.dead && o.home.loot === b.drops);

/** What the player's client was told since the last call: shouts and announcements. */
async function heard(p: Player): Promise<{ shouts: string[]; notices: string[] }> {
  const { enc } = server.app.ctx;
  const frames = await ask(p.c);
  const shouts = frames.filter((f) => f.id === ServerMessage.Chat).map((f) => decodeChat(new Reader(f, enc)));
  assert.ok(shouts.every((c) => c.type === ChatType.shout && c.sender === "World Boss"));
  return { shouts: shouts.map((c) => c.text), notices: frames.filter((f) => f.id === ServerMessage.Announce).map((f) => decodeAnnounce(new Reader(f, enc)).text) };
}

test("every world boss is one of the original's bosses, on ground that can be walked to, with loot for its level", async () => {
  const { db } = server.app.ctx;
  const items = await itemData(server.app.ctx);
  const known = new Map((await db.select().from(monsterTemplates)).map((m) => [m.id, m]));
  assert.equal(new Set(worldBosses.map((b) => b.mapId)).size, worldBosses.length, "each on another map");
  for (const b of worldBosses) {
    const { name, level } = known.get(b.monsterId)!;
    assert.ok(isBoss(b.monsterId));
    assert.equal(b.name, name);
    const map = (await loadMap(db, b.mapId))!;
    (await walkableFrom(map.name, b.mapId, START[b.mapId]!))(b.name, b.x, b.y, 2);
    assert.equal(new Set(b.drops.map((d) => d.itemId)).size, b.drops.length, `${name} lists an item twice`);
    for (const d of b.drops) {
      const rule = items.rule(d.itemId);
      assert.ok(rule && rule.level < level + 5, `${d.name} (${d.itemId}) from ${name}`);
      assert.equal(d.announce, d.name.startsWith("Rare "), d.name);
    }
  }
});

test("a bad entry is refused, and the message says which field", () => {
  const boss = { monsterId: 20180, name: "Tanise", mapId: 40001, x: 1, y: 2, drops: [] };
  assert.deepEqual(parseWorldBosses([boss]), [boss]);
  const bad: [object, RegExp][] = [
    [{ ...boss, monsterId: "a" }, /world-bosses\.json\[0\]\.monsterId/],
    [{ ...boss, name: "" }, /\[0\]\.name/],
    [{ ...boss, x: -1 }, /\[0\]\.x/],
    [{ ...boss, drops: [{ itemId: 1, name: "Axe", rate: 2 }] }, /\[0\]\.drops\[0\]\.rate/],
    [{ ...boss, level: 3 }, /unknown field "level"/],
  ];
  for (const [entry, message] of bad) assert.throws(() => parseWorldBosses([entry]), message);
});

test("a boss comes to the next map every interval, is announced to all, drops its loot, and leaves when nobody kills it", async () => {
  const { ctx } = server.app;
  const bosses = worldBossesOf(ctx);
  const [first, second] = [worldBosses[0]!, worldBosses[1]!];
  const p = await join(server, "slayer");
  const far = await join(server, "bystander");
  await Promise.all([heard(p), heard(far)]);

  await bosses.tick(FIRST * EVERY);
  await bosses.tick((FIRST + 1) * EVERY);
  assert.ok(![first, second].some(alive), "off: WORLD_BOSS_MINUTES is 0");

  ctx.config.worldBossMinutes = 120;
  await bosses.tick(FIRST * EVERY - 1);
  assert.deepEqual((await heard(p)).shouts, [], "none at the start of the server");
  await bosses.tick(FIRST * EVERY);
  await bosses.tick(FIRST * EVERY + MINUTE);
  const m = alive(first)!;
  assert.deepEqual([m.templateId, m.level, m.home.once], [first.monsterId, 14, true]);
  const came = [`Tanise (level 14) has appeared in Elf Island at ${first.x},${first.y}! It leaves in 30 minutes.`];
  assert.deepEqual([(await heard(p)).shouts, (await heard(far)).shouts], [came, came]);

  const combat = combatOf(ctx);
  const rare = first.drops.filter((d) => d.announce);
  combat.rng = () => 0.0099;
  await combat.killed(p.s, m);
  combat.rng = Math.random;
  const ground = [...worldOf(ctx).loaded(first.mapId)!.objects.values()].filter((o) => o instanceof GroundObject).map((g) => g.itemId);
  for (const d of first.drops) assert.ok(ground.includes(d.itemId), d.name);
  await bosses.tick(FIRST * EVERY + 2 * MINUTE);
  const told = await heard(p);
  assert.deepEqual(told.shouts, ["Tanise was slain by slayer!"]);
  assert.deepEqual(told.notices.filter((t) => rare.some((d) => t.endsWith(`: ${d.name}`))).length, rare.length);
  assert.deepEqual(await heard(far), { shouts: ["Tanise was slain by slayer!"], notices: [] });

  const next = (FIRST + 1) * EVERY;
  await bosses.tick(next);
  assert.ok(alive(second) && !alive(first));
  await bosses.tick(next + STAY_MINUTES * MINUTE - 1);
  assert.ok(alive(second));
  await bosses.tick(next + STAY_MINUTES * MINUTE);
  assert.ok(!alive(second));
  const { shouts } = await heard(p);
  assert.equal(shouts.length, 2);
  assert.match(shouts[0]!, /^Soul-eating Black Wolf .*Twilight Forest/);
  assert.equal(shouts[1], "Soul-eating Black Wolf has left. Nobody could slay it.");
});
