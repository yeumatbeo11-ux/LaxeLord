import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { Frame } from "@laxelore/protocol/framing.js";
import { QUEST_GO } from "@laxelore/protocol/ids.js";
import { decodeQuestGo, encodeQuestGo } from "@laxelore/protocol/quest-go.js";
import { Reader } from "@laxelore/protocol/reader.js";
import { decodeGateNews, encodeGateTravel } from "@laxelore/protocol/space-gate.js";
import { startTestServer, type TestServer } from "../helpers.js";
import { limitsUsed } from "../../src/core/rate.js";
import { combatOf } from "../../src/game/combat/index.js";
import { duelsOf } from "../../src/game/duels/index.js";
import { npcOf } from "../../src/game/npc/index.js";
import { landings } from "../../src/game/npc/quest-travel.js";
import { quests } from "../../src/game/npc/quests.js";
import { tradesOf } from "../../src/game/trade/index.js";
import { spaceGatesOf, worldOf, type WorldService } from "../../src/game/world/index.js";
import { spaceGateData } from "../../src/game/world/space-gates.js";
import { CELL, MIODEN, TWILIGHT, ask, join, loaded, place, type Player } from "../security/player.js";
import { walkableFrom } from "./walkable.js";

const ELF = 40001;
const GHOST = 50001;
const SUNMERE = 60002;
const WARP = 34003;
/** To talk to 41330, who is on Ghost Island only. */
const TALK_GHOST = 10730;
/** 15 of 10030, on Elf Island and our Sunmere Valley; back to 41340 in Mioden. */
const KILL = 15050;
/** 30 of 6100024, which monsters of Twilight Forest leave. */
const COLLECT = 11360;

let server: TestServer;
let w: WorldService;
let round = 0;
let p: Player;

before(async () => {
  server = await startTestServer();
  w = worldOf(server.app.ctx);
});
after(() => server.stop());
beforeEach(async (t) => {
  limitsUsed.clear();
  if (t.name.startsWith("data:")) return;
  p?.c.close();
  p = await join(server, `questgo${++round}`);
});

const npcs = () => npcOf(server.app.ctx);
async function take(questId: number, progress: number[], state = 1): Promise<void> {
  (await quests(npcs(), p.s, server.app.ctx.db)).set(questId, { state, progress });
}
const go = (questId: number): Promise<Frame[]> => ask(p.c, encodeQuestGo(questId));
const why = (out: Frame[]): string[] => out.flatMap((f) => { const n = decodeGateNews(f); return n?.t === "refused" ? [n.why] : []; });
const warps = (out: Frame[]): number[][] => out.filter((f) => f.id === WARP).map((f) => { const r = new Reader(f); return [r.u16(28), r.u16(22), r.u16(24)]; });

async function stays(questId: number, reason: string[]): Promise<void> {
  const was = [w.playerOf(p.s)!.mapId, w.playerOf(p.s)!.at(w.now())];
  const out = await go(questId);
  assert.deepEqual([why(out), warps(out)], [reason, []]);
  assert.deepEqual([w.playerOf(p.s)!.mapId, w.playerOf(p.s)!.at(w.now())], was);
}

test("data: the message keeps its layout and survives a round trip", () => {
  for (const id of [0, KILL, 0xffffffff]) {
    const f = encodeQuestGo(id);
    const view = new DataView(f.body.buffer);
    assert.deepEqual([f.id, f.body.length, view.getUint32(0, true), view.getUint32(12, true)], [QUEST_GO, 16, 20, id]);
    assert.equal(decodeQuestGo(new Reader(f)), id);
  }
});

test("data: nobody is put where there is no ground, or where the way from the gate does not lead", async () => {
  const all = [...(await npcs().tables()).quests.values()];
  for (const { map, name, arrive } of spaceGateData.gates.filter((g) => [MIODEN, ELF, TWILIGHT, GHOST, 40002].includes(g.map))) {
    const check = await walkableFrom(name, map, arrive);
    let seen = 0;
    for (const q of all) {
      for (const progress of [[0, 0, 0], [1, 1, 1]]) {
        for (const at of await landings(npcs(), q, { state: 1, progress })) if (at.map === map && ++seen) check(`quest ${q.id}`, at.x, at.y);
      }
    }
    assert.ok(seen, name);
  }
});

test("data: every quest to an NPC, to fight or to collect leads somewhere", async () => {
  const gated = new Set(spaceGateData.gates.map((g) => g.map));
  const lost: string[] = [];
  for (const q of (await npcs().tables()).quests.values()) {
    for (const progress of [[0, 0, 0], ...([1400, 1500, 1600].includes(q.what) ? [q.need.map(([, n]) => n)] : [])]) {
      if (!(await landings(npcs(), q, { state: 1, progress })).some((at) => gated.has(at.map))) lost.push(`${q.id} ${progress}`);
    }
  }
  // The original data names no monster that leaves the items of these two.
  assert.deepEqual(lost, ["11680 1,0,0", "11720 10,0,0"]);
});

test("done or only to talk: to the NPC on another map, who then is in reach", async () => {
  await take(TALK_GHOST, [0, 0, 0, 0]);
  const out = await go(TALK_GHOST);
  assert.deepEqual(why(out), []);
  const [[map, x, y] = []] = warps(out);
  const npc = (await w.atlas()).find((m) => m.id === GHOST)!.npcs.find((n) => n.npcId === 41330)!;
  assert.deepEqual([map, x, y], [GHOST, Math.floor(npc.x), Math.floor(npc.y)]);
  assert.deepEqual(why(await go(TALK_GHOST)), ["wait"], "on the way already");
  await ask(p.c, loaded());
  assert.ok(npcs().nearTemplate(p.s, 41330));
  assert.equal(p.s.char!.mapId, GHOST);
});

test("still to kill or to collect: among those monsters, and on the same map to the nearest of them", async () => {
  await take(KILL, [15, 0, 0, 0]);
  const [[map, x, y] = []] = warps(await go(KILL));
  assert.equal(map, ELF);
  const areas = (await w.atlas()).find((m) => m.id === ELF)!.spawns.filter((a) => a.monsterId === 10030);
  assert.ok(areas.some((a) => Math.hypot(a.x - x!, a.y - y!) <= a.radius));
  await ask(p.c, loaded());

  place(server, p, 720 * CELL, 560 * CELL);
  assert.deepEqual(warps(await go(KILL)), [[ELF, 739, 578]]);
  await ask(p.c, loaded());
  limitsUsed.clear();
  await take(KILL, [0, 0, 0, 0]);
  assert.equal(warps(await go(KILL))[0]?.[0], MIODEN, "done: back to who gave it");
  await ask(p.c, loaded());
  await take(COLLECT, [3, 0, 0, 0]);
  assert.equal(warps(await go(COLLECT))[0]?.[0], TWILIGHT);
});

test("refused: not an active quest, dead, in a duel or a trade, at a gate, in a private copy, too often", async () => {
  const { ctx } = server.app;
  await stays(KILL, ["closed"]);
  await stays(0xffffffff, ["closed"]);
  await take(KILL, [], 2);
  await stays(KILL, ["closed"]);
  await take(KILL, [15, 0, 0, 0]);
  for (const busy of [tradesOf(ctx), duelsOf(ctx)] as { of: unknown }[]) {
    busy.of = () => ({});
    await stays(KILL, ["busy"]);
    delete busy.of;
  }
  const hp = p.s.char!.hp;
  combatOf(ctx).setVitals(p.s, 0, 0);
  await stays(KILL, ["dead"]);
  combatOf(ctx).setVitals(p.s, hp, 0);

  const gate = spaceGateData.gates.find((g) => g.map === MIODEN)!;
  place(server, p, gate.at[0] * CELL, gate.at[1] * CELL);
  p.s.char!.money = 1000;
  await ask(p.c, encodeGateTravel(TWILIGHT));
  await stays(KILL, ["wait"]);
  await ask(p.c, encodeGateTravel(0));

  const copy = (await w.openCopy(40004))!;
  await w.teleport(p.s, copy.id, { x: 100 * CELL, y: 100 * CELL });
  await ask(p.c, loaded());
  await stays(KILL, ["closed"]);
  assert.equal(why(await go(KILL))[0], "wait", "the fourth in a row");
  assert.equal(w.whereabouts(p.s), copy.id);
});

test("the level limit of the gates holds, and another map with the same monsters is tried", async () => {
  const { gates } = await spaceGatesOf(server.app.ctx).state;
  const elf = gates.find((g) => g.map === ELF)!;
  const ghost = gates.find((g) => g.map === GHOST)!;
  const sunmere = gates.find((g) => g.map === SUNMERE);
  const limits = [elf, ghost, sunmere].map((g) => g?.minLevel);
  try {
    ghost.minLevel = 5;
    await take(TALK_GHOST, [0, 0, 0, 0]);
    await stays(TALK_GHOST, ["level"]);
    // Mioden and Elf Island are joined for who has the gold, whatever the level.
    elf.minLevel = 5;
    await take(KILL, [15, 0, 0, 0]);
    assert.equal(warps(await go(KILL))[0]?.[0], ELF);
    await ask(p.c, loaded());
    await w.teleport(p.s, TWILIGHT, { x: 312 * CELL, y: 662 * CELL });
    await ask(p.c, loaded());
    if (sunmere) assert.equal(warps(await go(KILL))[0]?.[0], SUNMERE);
    else await stays(KILL, ["level"]);
  } finally {
    [elf, ghost, sunmere].forEach((g, i) => g && (g.minLevel = limits[i]!));
  }
});
