import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Reader } from "@laxelore/protocol/reader.js";
import { BAG_SLOTS, decodeCharacterList, decodeMyCharacter } from "@laxelore/protocol/wire.js";
import { decodeInventory } from "@laxelore/protocol/item-codec.js";
import type { Frame } from "@laxelore/protocol/framing.js";
import { eq } from "drizzle-orm";
import { ACCOUNT, PASSWORD, RawClient, startTestServer, type TestServer } from "./helpers.js";
import { insertCharacter, Container } from "../src/core/characters.js";
import { accounts } from "../src/core/schema.js";

interface FixtureFrame {
  path: "/login" | "/game";
  dir: "c2s" | "s2c";
  id: number;
  body: string;
}
const fixture = JSON.parse(readFileSync(new URL("./fixtures/handshake.json", import.meta.url), "utf8")) as {
  frames: FixtureFrame[];
};
const frames = fixture.frames.map((f) => ({ ...f, bytes: new Uint8Array(Buffer.from(f.body, "base64")) }));
const first = (path: string, dir: string, id: number) => frames.find((f) => f.path === path && f.dir === dir && f.id === id)!;
const reader = (id: number, body: Uint8Array): Reader => new Reader({ id, body });

/**
 * 310000 is sent, but later and with every gate open (owner's decision): world/space-gates.test.ts holds it against this capture.
 * 310009 too, with the chances of craft.json (owner's decision): craft/craft.test.ts.
 */
const NOT_YET = new Set([310011, 310009, 310000]);

const MASKS: Record<number, [number, number][]> = {
  11000: [[4, 6]],
  11200: [[4, 6]],
  11001: [[6, 10]],
  11002: [[68, 70], [104, 106]],
  31031: [[8, 12], [68, 72]],
  31021: [[8, 12], [16, 20], [1340, 1344]],
  34023: [[8, 12]],
  34057: [[8, 12]],
  34006: [[8, 12]],
  34030: [[8, 12]],
  34070: [[8, 12]],
  48110: [[8, 12]],
};

function masked(id: number, body: Uint8Array): Uint8Array {
  const copy = body.slice();
  for (const [a, b] of MASKS[id] ?? []) copy.fill(0, a - 4, b - 4);
  return copy;
}

let server: TestServer;
let charId = 0;

before(async () => {
  server = await startTestServer({ staff: ["Chaos", "Lynn"] });
  const db = server.app.ctx.db;
  const [acc] = await db.select().from(accounts).where(eq(accounts.name, ACCOUNT));
  const listed = decodeCharacterList(reader(31031, first("/game", "s2c", 31031).bytes)).characters[0]!;
  const initBody = first("/game", "s2c", 31021).bytes;
  const me = decodeMyCharacter(reader(31021, initBody));
  const r = reader(31021, initBody);
  const pos = reader(11209, first("/game", "s2c", 11209).bytes);
  const bag = decodeInventory(reader(34006, first("/game", "s2c", 34006).bytes)).items;
  const items = [
    ...me.equipment.flatMap((it, slot) =>
      it ? [{ container: Container.equipment, slot, itemId: it.itemId, count: it.count, durability: it.durability }] : [],
    ),
    ...bag.flatMap((it, slot) =>
      it ? [{ container: Container.bag, slot, itemId: it.id, count: it.count, durability: it.durability }] : [],
    ),
  ];
  const made = await insertCharacter(
    db,
    {
      accountId: acc!.id,
      slot: listed.slot,
      name: listed.name,
      tribe: listed.tribe,
      classId: listed.classId,
      level: listed.level,
      gender: listed.gender,
      face: listed.face,
      faceVariant: r.u8(122),
      hairStyle: listed.hairStyle,
      hairColor: listed.hairColor,
      eye: listed.eye,
      bodySize: listed.bodySize,
      strength: me.stats.strength,
      condition: me.stats.condition,
      agility: me.stats.agility,
      intelligence: me.stats.intelligence,
      wisdom: me.stats.wisdom,
      statPoints: me.stats.statPoints,
      skillPoints: me.stats.skillPoints,
      hp: me.stats.hp,
      mp: me.stats.mp,
      mapId: listed.mapId,
      x: pos.f32(8),
      y: pos.f32(12),
      skills: me.skills,
      quickBar: Array.from({ length: 40 }, (_, i) => r.u32(333 + i * 4)),
    },
    items,
  );
  charId = made.id;
});

after(async () => {
  await server.stop();
});

test("captured handshake: same ids, sizes and bytes", async () => {
  const clients: Partial<Record<"/login" | "/game", RawClient>> = {};
  let token = 0;
  const diffs: string[] = [];
  for (const f of frames) {
    if (f.dir === "s2c" && NOT_YET.has(f.id)) continue;
    const client = (clients[f.path] ??= await RawClient.open(server.base + f.path));
    if (f.dir === "c2s") {
      const body = f.bytes.slice();
      const view = new DataView(body.buffer);
      if (f.id === 3000) body.set(new TextEncoder().encode(PASSWORD), 16);
      if (f.id === 3202) view.setUint32(0, token, true);
      if (f.id === 3205) {
        view.setUint32(32, token, true);
        view.setUint32(38, charId, true);
      }
      if (f.id === 34003) view.setUint32(4, charId, true);
      client.send(f.id, body);
      continue;
    }
    const got: Frame = await client.next();
    assert.equal(got.id, f.id, `expected ${f.id}, got ${got.id}`);
    if (f.id === 34006) {
      // Our bag has more slots than the original's (owner's decision): the same bytes, then the empty ones.
      assert.equal(got.body.length, f.bytes.length + (BAG_SLOTS - 60) * 64);
      assert.ok(got.body.subarray(f.bytes.length).every((b) => b === 0));
      got.body = got.body.subarray(0, f.bytes.length);
      // The header names the length as well.
      got.body.set(f.bytes.subarray(0, 4));
    }
    assert.equal(got.body.length, f.bytes.length, `size of ${f.id}`);
    if (f.id === 11001) token = new DataView(got.body.buffer, got.body.byteOffset).getUint32(2, true);
    const a = masked(f.id, got.body);
    const b = masked(f.id, f.bytes);
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) diffs.push(`${f.id} @${i + 4}: ${a[i]} != ${b[i]}`);
    }
  }
  clients["/login"]?.close();
  clients["/game"]?.close();
  assert.deepEqual(diffs, []);
});
