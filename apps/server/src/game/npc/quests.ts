import { and, eq } from "drizzle-orm";
import type { Frame } from "@laxelore/protocol/framing.js";
import type { Reader } from "@laxelore/protocol/reader.js";
import type { Db } from "../../db/client.js";
import { rated } from "../../config.js";
import type { CharacterRow, GameSession } from "../../core/session.js";
import { announce, questBook } from "../../core/wire.js";
import { mountsOf } from "../mounts/service.js";
import { characterQuests } from "./schema.js";
import { Box, type Change, type Container } from "./bag.js";
import { PER_DAY, listedBounties, today } from "./bounty-data.js";
import { QuestWhat, type NpcData, type QuestDef } from "./data.js";
import { own, type NpcService, type Op, type QuestState } from "./service.js";
import { NO_CHOICE, handedIn, ItemOp, itemUpdate, money, processEcho, questBlock, questProgress, type QuestBlock } from "./wire.js";

const MAX_ACTIVE = 25;
export const REFUSED = 1;
export const ACTIVE = 1;
export const DONE = 2;
const COMPLETED_PREFIX = "Quest completed: ";

let textSerial = 100150;

const counted = (q: QuestDef): boolean =>
  q.what === QuestWhat.kill || q.what === QuestWhat.killAll || q.what === QuestWhat.collect;

const carried = (q: QuestDef): [number, number][] => (q.what ? [] : q.bring);

export async function quests(n: NpcService, s: GameSession, db: Db): Promise<Map<number, QuestState>> {
  const st = n.session(s);
  if (st.quests) return st.quests;
  const rows = await db.select().from(characterQuests).where(eq(characterQuests.characterId, s.charId));
  // An operation may have committed its map while the rows loaded.
  return (st.quests ??= new Map(rows.map((r) => [r.questId, { state: r.state, progress: r.progress }])));
}

/** The operation's own copy, which becomes the session's quest map on commit. */
export async function draftQuests(n: NpcService, op: Op): Promise<Map<number, QuestState>> {
  const all = structuredClone(await quests(n, op.s, op.db));
  op.onCommit(() => (n.session(op.s).quests = all));
  return all;
}

export function block(q: QuestDef, st: QuestState): QuestBlock {
  const need = [0, 1, 2].map((i) => q.need[i] ?? [0, 0]);
  return {
    what: q.what,
    targets: need.map(([t]) => t) as [number, number, number],
    remaining: [0, 1, 2].map((i) => st.progress[i] ?? 0) as [number, number, number],
    text: st.progress[3] ?? 0,
    npc: q.end,
  };
}

export function book(n: NpcService, data: NpcData, s: GameSession, all: Map<number, QuestState>): Frame {
  const active = [...all].filter(([, st]) => st.state === ACTIVE);
  const completed = [...all].filter(([, st]) => st.state === DONE).map(([id]) => id);
  // The client would go on showing those of another day as open; it hides what is completed.
  const { bounties, toldBounties } = n.session(s);
  completed.push(...[...toldBounties].filter((id) => !bounties?.offered.includes(id) && !all.has(id)));
  return questBook(
    s.charId,
    active.map(([questId, st]) => {
      const q = data.quests.get(questId);
      return { questId, ...(q && { block: questBlock(block(q, st)) }) };
    }),
    completed,
  );
}

export async function save({ db, c }: Pick<Op, "db" | "c">, questId: number, st: QuestState | undefined): Promise<void> {
  const where = and(eq(characterQuests.characterId, c.id), eq(characterQuests.questId, questId));
  if (!st) {
    await db.delete(characterQuests).where(where);
    return;
  }
  await db
    .insert(characterQuests)
    .values({ characterId: c.id, questId, state: st.state, progress: st.progress })
    .onConflictDoUpdate({ target: [characterQuests.characterId, characterQuests.questId], set: { state: st.state, progress: st.progress } });
}

const added = (s: GameSession, changes: Change[]): Frame[] =>
  changes.map((ch) => itemUpdate(s.charId, ItemOp.added, undefined, own(s, Box.bag, ch)));

/** The weight after these changes. NEW on accepting and giving up, where the original did not tell it: last, after what it sent. */
const weighed = async (n: NpcService, op: Op, bag: Container, changes: Change[]): Promise<Frame[]> => (changes.length ? [await n.charUi(op, bag)] : []);

/** The bounties of today; none when the session still has those of another day. */
function bountiesNow(n: NpcService, s: GameSession): number[] {
  const { bounties } = n.session(s);
  return bounties?.day === today() ? bounties.offered : [];
}

/** The ones done today are in `all`, from the DB, until the next day's come. */
const bountyPays = (q: QuestDef, all: Map<number, QuestState>, bounties: number[]): boolean =>
  bounties.includes(q.id) && [...all].filter(([id, st]) => st.state === DONE && listedBounties.has(id)).length < PER_DAY;

function mayAccept(q: QuestDef, c: CharacterRow, all: Map<number, QuestState>, bounties: number[]): boolean {
  const active = [...all.values()].filter((st) => st.state === ACTIVE).length;
  return (
    !all.has(q.id) &&
    (!q.daily || bounties.includes(q.id)) &&
    active < MAX_ACTIVE &&
    c.level >= q.level &&
    !(q.classId && c.classId % 8 !== (q.classId & 7)) &&
    !(q.after && all.get(q.after)?.state !== DONE)
  );
}

/** After `fits` said yes; should it be wrong, the throw rolls everything back. */
async function grant(bag: Container, items: [number, number][], data: NpcData): Promise<Change[]> {
  const out: Change[] = [];
  for (const [itemId, count] of items) {
    const ch = await bag.add(itemId, count, data);
    if (!ch) throw new Error(`no room for item ${itemId} x${count}`);
    out.push(...ch);
  }
  return out;
}

/** Accepting and turning in happen at the NPC the message names. */
const atNpc = async (n: NpcService, s: GameSession, r: Reader, work: (op: Op) => Promise<Frame[]>): Promise<Frame[]> =>
  n.nearTemplate(s, r.u32(56)) ? n.transact(s, work) : [processEcho(s.charId, r.frame.body, REFUSED)];

export const accept = (n: NpcService, s: GameSession, r: Reader): Promise<Frame[]> => atNpc(n, s, r, (op) => acceptQuest(n, op, r));

/** What is still to do; for a collect quest, what the bag holds is done already. */
function begun(q: QuestDef, bag?: Container): QuestState {
  const need = [0, 1, 2].map((i) => q.need[i]?.[1] ?? 0);
  if (bag && q.what === QuestWhat.collect) need.forEach((v, i) => (need[i] = Math.max(0, v - bag.count(q.need[i]?.[0] ?? 0))));
  return { state: ACTIVE, progress: [...need, counted(q) ? textSerial++ : 0] };
}

/** NEW: a fresh character has the first quest open to it accepted, so its player knows where to begin. */
export async function acceptFirst(data: NpcData, db: Db, c: CharacterRow): Promise<void> {
  const open = [...data.quests.values()].filter((q) => !q.bring.length && mayAccept(q, c, new Map(), []));
  const first = open.sort((a, b) => a.id - b.id)[0];
  if (first) await save({ db, c }, first.id, begun(first));
}

async function acceptQuest(n: NpcService, op: Op, r: Reader): Promise<Frame[]> {
  const { s, c, data } = op;
  const npcId = r.u32(56);
  const q = data.quests.get(r.u32(88));
  const all = await draftQuests(n, op);
  const request = r.frame.body;
  if (!q || q.start !== npcId || !mayAccept(q, c, all, bountiesNow(n, s))) return [processEcho(s.charId, request, REFUSED)];
  const bag = await n.open(op, Box.bag);
  if (!bag.fits(carried(q), data)) return [processEcho(s.charId, request, REFUSED)];
  const given = await grant(bag, carried(q), data);
  const st = begun(q, bag);
  all.set(q.id, st);
  await save(op, q.id, st);
  return [...added(s, given), processEcho(s.charId, request), book(n, data, s, all), ...(await weighed(n, op, bag, given))];
}

function finished(q: QuestDef, st: QuestState, bag: Container): boolean {
  if (q.what === QuestWhat.collect) return q.need.every(([t, need]) => need <= 0 || bag.count(t) >= need);
  return !q.what || st.progress.slice(0, 3).every((left) => left <= 0);
}

export const complete = (n: NpcService, s: GameSession, r: Reader): Promise<Frame[]> => atNpc(n, s, r, (op) => completeQuest(n, op, r));

async function completeQuest(n: NpcService, op: Op, r: Reader): Promise<Frame[]> {
  const { s, c, data } = op;
  const npcId = r.u32(56);
  const q = data.quests.get(r.u32(88));
  const choice = r.u32(92);
  const all = await draftQuests(n, op);
  const st = q && all.get(q.id);
  const request = r.frame.body;
  const bag = await n.open(op, Box.bag);
  if (!q || !st || st.state !== ACTIVE || q.end !== npcId || !finished(q, st, bag)) return [processEcho(s.charId, request, REFUSED)];
  if (q.daily && !bountyPays(q, all, bountiesNow(n, s))) return [processEcho(s.charId, request, REFUSED)];
  const pick = q.pick.length ? q.pick[Math.floor(choice / Math.max(1, q.pickStep))] : undefined;
  if (q.pick.length && (choice === NO_CHOICE || !pick)) return [processEcho(s.charId, request, REFUSED)];
  const rewards = [...q.items, ...(pick ? [pick] : [])];
  const taken = [...carried(q), ...(q.what === QuestWhat.collect ? q.need.filter(([t, k]) => t && k > 0) : [])];
  if (!bag.fits(rewards, data)) return [processEcho(s.charId, request, REFUSED)];
  const out: Frame[] = [];
  const changes = await grant(bag, rewards, data);
  for (const [itemId, count] of taken) changes.push(...(await bag.take(itemId, count)));
  out.push(...added(s, changes), ...(await weighed(n, op, bag, changes)));
  const { expRate, goldRate } = n.ctx.config;
  c.money += rated(q.money, goldRate);
  out.push(money(s.charId, c.money), ...(await n.gainExp(op, rated(q.exp, expRate))));
  if (q.mount) {
    const mounts = mountsOf(n.ctx);
    await mounts.tame(op.db, c.id, q.mount);
    op.onCommit(() => void mounts.tellOwned(s, q.mount).catch((e: unknown) => console.error("[npc] mount:", e)));
  }
  st.state = DONE;
  st.progress = [];
  await save(op, q.id, st);
  out.push(handedIn(s.charId, q.id), book(n, data, s, all));
  if (!q.next) out.push(announce(COMPLETED_PREFIX + q.title, n.ctx.enc));
  return out;
}

export const abandon = (n: NpcService, s: GameSession, r: Reader): Promise<Frame[]> => n.transact(s, (op) => abandonQuest(n, op, r));

async function abandonQuest(n: NpcService, op: Op, r: Reader): Promise<Frame[]> {
  const { s, data } = op;
  const q = data.quests.get(r.u32(88));
  const all = await draftQuests(n, op);
  const request = r.frame.body;
  if (!q || all.get(q.id)?.state !== ACTIVE) return [processEcho(s.charId, request, REFUSED)];
  const bag = await n.open(op, Box.bag);
  const changes: Change[] = [];
  for (const [itemId, count] of carried(q)) changes.push(...(await bag.take(itemId, count)));
  all.delete(q.id);
  await save(op, q.id, undefined);
  return [...added(s, changes), processEcho(s.charId, request), book(n, data, s, all), ...(await weighed(n, op, bag, changes))];
}

export async function advance(n: NpcService, s: GameSession, kinds: number[], target: number): Promise<Frame[]> {
  const data = await n.tables();
  const tracked = (questId: number, st: QuestState): QuestDef | undefined => {
    const q = data.quests.get(questId);
    return q && st.state === ACTIVE && kinds.includes(q.what) ? q : undefined;
  };
  // Runs on every kill and skill, mostly with nothing to count: no transaction for those.
  if (![...(await quests(n, s, n.ctx.db))].some(([id, st]) => tracked(id, st))) return [];
  return n.transact(s, (op) => count(n, op, tracked, target));
}

async function count(n: NpcService, op: Op, tracked: (questId: number, st: QuestState) => QuestDef | undefined, target: number): Promise<Frame[]> {
  const out: Frame[] = [];
  for (const [questId, st] of await draftQuests(n, op)) {
    const q = tracked(questId, st);
    if (!q) continue;
    let changed = false;
    q.need.forEach(([t], i) => {
      // A skill quest names the first and the last code that count: 2000 to 9099 is every skill of every class.
      const last = q.what === QuestWhat.skill ? (q.need[1]?.[0] ?? t) : t;
      if (target >= t && target <= last && (st.progress[i] ?? 0) > 0) {
        st.progress[i]!--;
        changed = true;
      }
    });
    if (!changed) continue;
    await save(op, questId, st);
    out.push(questProgress(op.s.charId, questId, block(q, st)));
  }
  return out;
}

export async function questItems(n: NpcService, s: GameSession): Promise<Frame[]> {
  const data = await n.tables();
  // Runs on every pick-up: no transaction without a quest to count for.
  const collects = [...(await quests(n, s, n.ctx.db))].some(([id, st]) => st.state === ACTIVE && data.quests.get(id)?.what === QuestWhat.collect);
  return collects ? n.transact(s, (op) => recount(n, op)) : [];
}

export async function recount(n: NpcService, op: Op, bag?: Container): Promise<Frame[]> {
  const { s, data } = op;
  const all = await draftQuests(n, op);
  const b = bag ?? (await n.open(op, Box.bag));
  const out: Frame[] = [];
  for (const [questId, st] of all) {
    const q = data.quests.get(questId);
    if (!q || st.state !== ACTIVE || q.what !== QuestWhat.collect) continue;
    const left = [0, 1, 2].map((i) => {
      const [t = 0, need = 0] = q.need[i] ?? [];
      return Math.max(0, need - (t ? b.count(t) : 0));
    });
    if (left.every((v, i) => v === (st.progress[i] ?? 0))) continue;
    st.progress = [...left, st.progress[3] ?? 0];
    await save(op, questId, st);
    out.push(questProgress(s.charId, questId, block(q, st)));
  }
  return out;
}
