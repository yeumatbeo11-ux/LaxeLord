import { and, eq } from "drizzle-orm";
import type { Frame } from "@laxelore/protocol/framing.js";
import type { Reader } from "@laxelore/protocol/reader.js";
import type { GameSession } from "../../core/session.js";
import { announce, questBook } from "../../core/wire.js";
import { characterQuests } from "./schema.js";
import { Box, type Change, type Container } from "./bag.js";
import { QuestWhat, type NpcData, type QuestDef } from "./data.js";
import { own, type NpcService, type QuestState } from "./service.js";
import { NO_CHOICE, handedIn, ItemOp, itemUpdate, money, processEcho, questBlock, questProgress, type QuestBlock } from "./wire.js";

const MAX_ACTIVE = 25;
const REFUSED = 1;
const ACTIVE = 1;
const DONE = 2;
const COMPLETED_PREFIX = "Quest completed: ";

let textSerial = 100150;

const counted = (q: QuestDef): boolean =>
  q.what === QuestWhat.kill || q.what === QuestWhat.killAll || q.what === QuestWhat.collect;

const carried = (q: QuestDef): [number, number][] => (q.what ? [] : q.bring);

export async function quests(n: NpcService, s: GameSession): Promise<Map<number, QuestState>> {
  const st = n.session(s);
  if (st.quests) return st.quests;
  const rows = await n.ctx.db.select().from(characterQuests).where(eq(characterQuests.characterId, s.charId));
  st.quests = new Map(rows.map((r) => [r.questId, { state: r.state, progress: r.progress }]));
  return st.quests;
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

export async function book(n: NpcService, s: GameSession): Promise<Frame> {
  const data = await n.tables();
  const all = await quests(n, s);
  const active = [...all].filter(([, st]) => st.state === ACTIVE);
  const completed = [...all].filter(([, st]) => st.state === DONE).map(([id]) => id);
  return questBook(
    s.charId,
    active.map(([questId, st]) => {
      const q = data.quests.get(questId);
      return { questId, ...(q && { block: questBlock(block(q, st)) }) };
    }),
    completed,
  );
}

async function save(n: NpcService, s: GameSession, questId: number, st: QuestState | undefined): Promise<void> {
  const db = n.ctx.db;
  const where = and(eq(characterQuests.characterId, s.charId), eq(characterQuests.questId, questId));
  if (!st) {
    await db.delete(characterQuests).where(where);
    return;
  }
  await db
    .insert(characterQuests)
    .values({ characterId: s.charId, questId, state: st.state, progress: st.progress })
    .onConflictDoUpdate({ target: [characterQuests.characterId, characterQuests.questId], set: { state: st.state, progress: st.progress } });
}

const added = (s: GameSession, changes: Change[]): Frame[] =>
  changes.map((ch) => itemUpdate(s.charId, ItemOp.added, undefined, own(s, Box.bag, ch)));

function mayAccept(q: QuestDef, s: GameSession, all: Map<number, QuestState>): boolean {
  const c = s.char!;
  const active = [...all.values()].filter((st) => st.state === ACTIVE).length;
  return (
    !all.has(q.id) &&
    active < MAX_ACTIVE &&
    c.level >= q.level &&
    !(q.classId && c.classId % 8 !== (q.classId & 7)) &&
    !(q.after && all.get(q.after)?.state !== DONE)
  );
}

export async function accept(n: NpcService, s: GameSession, r: Reader): Promise<Frame[]> {
  const data = await n.tables();
  const npcId = r.u32(56);
  const q = data.quests.get(r.u32(88));
  const all = await quests(n, s);
  const request = r.frame.body;
  if (!q || q.start !== npcId || !mayAccept(q, s, all)) return [processEcho(s.charId, request, REFUSED)];
  const bag = await n.open(s, Box.bag);
  const given: Change[] = [];
  for (const [itemId, count] of carried(q)) {
    const ch = await bag.add(itemId, count, data);
    if (!ch) return [processEcho(s.charId, request, REFUSED)];
    given.push(...ch);
  }
  const need = [0, 1, 2].map((i) => q.need[i]?.[1] ?? 0);
  if (q.what === QuestWhat.collect) need.forEach((v, i) => (need[i] = Math.max(0, v - bag.count(q.need[i]?.[0] ?? 0))));
  const st: QuestState = { state: ACTIVE, progress: [...need, counted(q) ? textSerial++ : 0] };
  all.set(q.id, st);
  await save(n, s, q.id, st);
  return [...added(s, given), processEcho(s.charId, request), await book(n, s)];
}

function finished(q: QuestDef, st: QuestState, bag: Container): boolean {
  if (q.what === QuestWhat.collect) return q.need.every(([t, need]) => need <= 0 || bag.count(t) >= need);
  return !q.what || st.progress.slice(0, 3).every((left) => left <= 0);
}

export async function complete(n: NpcService, s: GameSession, r: Reader): Promise<Frame[]> {
  const c = s.char!;
  const data = await n.tables();
  const npcId = r.u32(56);
  const q = data.quests.get(r.u32(88));
  const choice = r.u32(92);
  const all = await quests(n, s);
  const st = q && all.get(q.id);
  const request = r.frame.body;
  const bag = await n.open(s, Box.bag);
  if (!q || !st || st.state !== ACTIVE || q.end !== npcId || !finished(q, st, bag)) return [processEcho(s.charId, request, REFUSED)];
  const pick = q.pick.length ? q.pick[Math.floor(choice / Math.max(1, q.pickStep))] : undefined;
  if (q.pick.length && (choice === NO_CHOICE || !pick)) return [processEcho(s.charId, request, REFUSED)];
  const rewards = [...q.items, ...(pick ? [pick] : [])];
  const taken = [...carried(q), ...(q.what === QuestWhat.collect ? q.need.filter(([t, k]) => t && k > 0) : [])];
  const out: Frame[] = [];
  const changes: Change[] = [];
  for (const [itemId, count] of rewards) {
    const ch = await bag.add(itemId, count, data);
    if (!ch) return [processEcho(s.charId, request, REFUSED)];
    changes.push(...ch);
  }
  for (const [itemId, count] of taken) changes.push(...(await bag.take(itemId, count)));
  out.push(...added(s, changes));
  if (changes.length) out.push(await n.charUi(s, bag));
  c.money += q.money;
  out.push(money(s.charId, c.money), ...(await n.gainExp(s, q.exp)));
  st.state = DONE;
  st.progress = [];
  await save(n, s, q.id, st);
  await n.save(s);
  out.push(handedIn(s.charId, q.id), await book(n, s));
  if (!q.next) out.push(announce(COMPLETED_PREFIX + q.title, n.ctx.enc));
  return out;
}

export async function abandon(n: NpcService, s: GameSession, r: Reader): Promise<Frame[]> {
  const data = await n.tables();
  const q = data.quests.get(r.u32(88));
  const all = await quests(n, s);
  const request = r.frame.body;
  if (!q || all.get(q.id)?.state !== ACTIVE) return [processEcho(s.charId, request, REFUSED)];
  const bag = await n.open(s, Box.bag);
  const changes: Change[] = [];
  for (const [itemId, count] of carried(q)) changes.push(...(await bag.take(itemId, count)));
  all.delete(q.id);
  await save(n, s, q.id, undefined);
  return [...added(s, changes), processEcho(s.charId, request), await book(n, s)];
}

export async function advance(n: NpcService, s: GameSession, kinds: number[], target: number): Promise<Frame[]> {
  const data = await n.tables();
  const all = await quests(n, s);
  const out: Frame[] = [];
  for (const [questId, st] of all) {
    const q = data.quests.get(questId);
    if (!q || st.state !== ACTIVE || !kinds.includes(q.what)) continue;
    let changed = false;
    q.need.forEach(([t], i) => {
      if (t === target && (st.progress[i] ?? 0) > 0) {
        st.progress[i]!--;
        changed = true;
      }
    });
    if (!changed) continue;
    await save(n, s, questId, st);
    out.push(questProgress(s.charId, questId, block(q, st)));
  }
  return out;
}

export async function recount(n: NpcService, s: GameSession, bag?: Container): Promise<Frame[]> {
  const data: NpcData = await n.tables();
  const all = await quests(n, s);
  const b = bag ?? (await n.open(s, Box.bag));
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
    await save(n, s, questId, st);
    out.push(questProgress(s.charId, questId, block(q, st)));
  }
  return out;
}
