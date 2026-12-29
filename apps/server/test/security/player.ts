import { eq } from "drizzle-orm";
import type { Frame } from "@laxelore/protocol/framing.js";
import { ClientMessage } from "@laxelore/protocol/ids.js";
import { Reader } from "@laxelore/protocol/reader.js";
import { encodeGameServerLogin, encodeLogin, encodeSelectCharacter, encodeWarp } from "@laxelore/protocol/wire.js";
import { Writer } from "@laxelore/protocol/writer.js";
import { PASSWORD, RawClient, type TestServer } from "../helpers.js";
import { insertCharacter } from "../../src/core/characters.js";
import { characters } from "../../src/core/schema.js";
import type { GameSession } from "../../src/core/session.js";
import { seedAccount } from "../../src/db/seed-data.js";
import { characterItems } from "../../src/game/items/schema.js";
import { characterQuests, characterStorage } from "../../src/game/npc/schema.js";
import { NpcObject, worldOf } from "../../src/game/world/index.js";

export const CELL = 25;
export const MIODEN = 40006;
export const TWILIGHT = 40003;
export const POTION = 5111001;

export interface Player {
  c: RawClient;
  s: GameSession;
  id: number;
}

let marks = 0;

/** Sends everything at once and returns what the server answered. It handles a connection's frames in order, so the ping comes back last. */
export async function ask(c: RawClient, ...frames: Frame[]): Promise<Frame[]> {
  const mark = ++marks;
  for (const f of frames) c.send(f.id, f.body);
  c.send(ClientMessage.Ping, new Writer(16).u32(4, mark).body);
  const out: Frame[] = [];
  for (;;) {
    const f = await c.next();
    if (f.id === ClientMessage.Ping && new Reader(f).u32(4) === mark) return out;
    out.push(f);
  }
}

/** Logged in, with the character list open. */
export async function select(server: TestServer, account: string): Promise<{ c: RawClient; token: number; accountId: number }> {
  const { db, enc } = server.app.ctx;
  const accountId = await seedAccount(db, account, PASSWORD);
  const login = await RawClient.open(`${server.base}/login`);
  await login.next();
  login.send(ClientMessage.LogIn, encodeLogin(account, PASSWORD, enc));
  const token = new Reader(await login.next()).u32(6);
  login.close();
  const c = await RawClient.open(`${server.base}/game`);
  await ask(c, { id: ClientMessage.GameServerLogin, body: encodeGameServerLogin(token) });
  return { c, token, accountId };
}

export const loaded = (): Frame => ({
  id: ClientMessage.Warp,
  body: encodeWarp({ charId: 0, serial: 0, tileX: 0, tileY: 0, type: 2, mapId: 0 }),
});

export async function enter(server: TestServer, account: string, id: number): Promise<Player> {
  const { c, token, accountId } = await select(server, account);
  await ask(c, { id: ClientMessage.SelectCharacter, body: encodeSelectCharacter(account, token, 1, id, server.app.ctx.enc) }, loaded());
  return { c, s: server.app.ctx.online.get(accountId)!, id };
}

export interface Start {
  at?: [number, number];
  money?: number;
  statPoints?: number;
  /** Item id and count, from slot 0 on. */
  bag?: [number, number][];
}

/** A fresh character, named like its account. */
export async function create(server: TestServer, account: string, { at = [357, 450], money = 0, statPoints = 0, bag = [] }: Start = {}): Promise<number> {
  const { db } = server.app.ctx;
  const { id } = await insertCharacter(
    db,
    {
      accountId: await seedAccount(db, account, PASSWORD),
      slot: 1,
      name: account,
      ...{ tribe: 1, classId: 1, gender: 1, face: 1, hairStyle: 1, hairColor: 1, eye: 1, bodySize: 2 },
      ...{ strength: 16, condition: 14, agility: 10, intelligence: 7, wisdom: 8, hp: 188, mp: 46 },
      ...{ money, statPoints, mapId: MIODEN, x: at[0] * CELL, y: at[1] * CELL },
    },
    bag.map(([itemId, count], slot) => ({ container: 1, slot, itemId, count })),
  );
  return id;
}

export const join = async (server: TestServer, account: string, start?: Start): Promise<Player> =>
  enter(server, account, await create(server, account, start));

/** What a cheat would want to change, in memory and in the DB. */
export async function state(server: TestServer, { id, s }: Player) {
  const { db } = server.app.ctx;
  const pick = ({ money, exp, level, strength, statPoints, skillPoints, mapId, skills }: typeof characters.$inferSelect) =>
    ({ money, exp, level, strength, statPoints, skillPoints, mapId, skills: [...skills] });
  const [row] = await db.select().from(characters).where(eq(characters.id, id));
  const [storage] = await db.select().from(characterStorage).where(eq(characterStorage.characterId, id));
  return {
    live: pick(s.char!),
    row: pick(row!),
    kept: storage?.money ?? 0,
    items: await db.select().from(characterItems).where(eq(characterItems.characterId, id)).orderBy(characterItems.id),
    quests: await db.select().from(characterQuests).where(eq(characterQuests.characterId, id)),
  };
}

export function place(server: TestServer, p: Player, x: number, y: number): void {
  const w = worldOf(server.app.ctx);
  w.playerOf(p.s)!.place({ x, y }, w.now());
}

/** Puts the player at the NPC of that template and returns the NPC's object id. */
export function beside(server: TestServer, p: Player, templateId: number): number {
  const w = worldOf(server.app.ctx);
  const npc = [...w.loaded(MIODEN)!.objects.values()].find((o) => o instanceof NpcObject && o.templateId === templateId)!;
  const at = npc.at(w.now());
  place(server, p, at.x, at.y);
  return npc.id;
}
