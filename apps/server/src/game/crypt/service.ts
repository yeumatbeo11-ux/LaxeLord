import type { ServerContext } from "../../core/context.js";
import type { GameSession } from "../../core/session.js";
import { announce, type Json } from "../../core/wire.js";
import { partyOf, type PartyService } from "../party/index.js";
import type { Party } from "../party/service.js";
import { tradesOf } from "../trade/index.js";
import { CELL } from "../world/objects.js";
import { worldOf, type WorldService } from "../world/service.js";
import type { XY } from "../world/wire.js";
import { ADVICE, BOSSES, CRYPT_MAP, EMPTY_MS, ENTRANCE, EXPEL_MS, KINDS, MAX_PLAYERS, MAX_RUNS, MIN_LEVEL, OFFER_MS, OFFERS } from "./data.js";
import { BAG_FULL, bossLootOf, isPick, setBossLoot } from "./loot.js";
import { addRecord, records } from "./records.js";
import { chestDays, give, nextUtc, paySeals, sealsOf, today } from "./rewards.js";
import { CryptRun } from "./run.js";
import { CryptMessage, cryptFrame } from "./wire.js";

const NEWS_MS = 1000;
const NEAR = 40 * CELL;
const NEAR_MOST = 12;

/** The leader has asked the party to go in. */
interface Ask {
  id: number;
  leader: GameSession;
  party: Party;
  endsAt: number;
  /** null until it answered. The leader is ready. */
  answers: Map<GameSession, boolean | null>;
}

export class CryptService {
  private readonly ctx: ServerContext;
  private readonly w: WorldService;
  private readonly parties: PartyService;
  readonly runs = new Set<CryptRun>();
  /** Copies being made. */
  private opening = 0;
  private readonly asks = new Set<Ask>();
  private lastAsk = 0;
  private nextNews = 0;
  /** What each was last told of its party's run, and of how boss loot is divided. */
  private readonly told = new WeakMap<GameSession, { open: boolean; loot: string }>();

  constructor(ctx: ServerContext) {
    this.ctx = ctx;
    this.w = worldOf(ctx);
    this.parties = partyOf(ctx);
  }

  runOf(s: GameSession): CryptRun | undefined {
    return [...this.runs].find((r) => r.members.has(s));
  }

  /** The one it may join: its party's, or its own when it has no party. */
  private openTo(s: GameSession): CryptRun | undefined {
    const party = this.parties.of(s)?.id;
    return [...this.runs].find((r) => (r.partyId ? r.partyId === party : r.ownerId === s.charId));
  }

  riseAt(s: GameSession): XY | false | undefined {
    return this.runOf(s)?.riseAt(s);
  }

  private send(s: GameSession, message: Json, id: number = CryptMessage.crypt): void {
    s.send(cryptFrame(id, this.w.now(), message));
  }

  private refuse(s: GameSession, op: string, why: string): void {
    this.send(s, { t: "refused", op, why });
  }

  async request(s: GameSession, q: Json & { op: string }): Promise<void> {
    switch (q.op) {
      case "hello":
        return this.hello(s);
      case "clock":
        return this.send(s, { t: "clock", c: typeof q.c === "number" ? q.c : 0 });
      case "near":
        return this.send(s, { t: "near", players: this.near(s) });
      case "ask":
        return this.ask(s);
      case "ready":
        return this.answer(s, q.id, q.yes === true);
      case "cancel": {
        const ask = [...this.asks].find((a) => a.id === q.id && a.leader === s);
        if (ask) this.endAsk(ask, "cancelled");
        return;
      }
      case "enter":
        return this.join(s);
      case "leave": {
        const run = this.runOf(s);
        if (!run) return this.refuse(s, "leave", "noCopy");
        await run.leave(s);
        return;
      }
      case "use": {
        const run = this.runOf(s);
        if (run && typeof q.id === "string") await run.loot.use(s, q.id);
        return;
      }
      case "records":
        return this.send(s, { t: "records", ...(await records(this.ctx.db)) });
      case "trader":
        return this.send(s, { t: "trader", seals: await sealsOf(this.ctx, s.charId), offers: OFFERS });
      case "trade":
        return this.trade(s, q);
    }
  }

  private async hello(s: GameSession): Promise<void> {
    const [seals, days] = await Promise.all([sealsOf(this.ctx, s.charId), chestDays(this.ctx, s.charId)]);
    const { map, at, reach } = ENTRANCE;
    const crypt = {
      ...{ id: "crypt", map: CRYPT_MAP, minLevel: MIN_LEVEL, adviceMin: ADVICE[0], adviceMax: ADVICE[1], recordMaxLevel: 0, maxPlayers: MAX_PLAYERS },
      entrance: { map, x: at[0] * CELL, y: at[1] * CELL, radius: reach * CELL },
      bosses: BOSSES.map(({ key }, order) => ({ key, order })),
    };
    const kinds = KINDS.map(({ id, key, model, scale, stats, boss = false, elite = false }) => ({ id, key, model, scale, level: stats.level, boss, elite }));
    this.send(s, { t: "hello", dungeons: [crypt], kinds, beaten: [...days.keys()], seals, titles: [], chests: this.chests(days) });
    this.told.delete(s);
    this.tellInvite(s);
  }

  /** When each chest that was had today is there again. */
  private chests(days: Map<string, number>): Record<string, number> {
    return Object.fromEntries([...days].filter(([, day]) => day >= today()).map(([boss, day]) => [boss, nextUtc(day)]));
  }

  /** Those by the portal who have no party. */
  private near(s: GameSession): object[] {
    const p = this.w.standing(s);
    if (!p || p.mapId !== ENTRANCE.map || this.distance(p.at(this.w.now())) > NEAR) return [];
    return [...this.w.viewers.keys()]
      .filter((o) => o !== s && o.char && o.char.level >= MIN_LEVEL && !this.parties.of(o))
      .filter((o) => {
        const q = this.w.standing(o);
        return q?.mapId === ENTRANCE.map && this.distance(q.at(this.w.now())) <= NEAR;
      })
      .slice(0, NEAR_MOST)
      .map((o) => ({ objectId: o.objectId, name: o.char!.name, classId: o.char!.classId, level: o.char!.level }));
  }

  private distance(p: XY): number {
    return Math.hypot(p.x - ENTRANCE.at[0] * CELL, p.y - ENTRANCE.at[1] * CELL);
  }

  /** Why it cannot go in now, as a key of the client's texts; empty when it can. */
  private reason(s: GameSession): string {
    const c = s.char;
    const p = this.w.standing(s);
    if (!c || !p || p.mapId !== ENTRANCE.map || this.distance(p.at(this.w.now())) > ENTRANCE.reach * CELL) return "far";
    if (c.hp <= 0) return "dead";
    if (c.level < MIN_LEVEL) return "level";
    return tradesOf(this.ctx).of(s) || this.runOf(s) ? "busy" : "";
  }

  private async ask(s: GameSession): Promise<void> {
    if (this.openTo(s)) return this.join(s);
    const party = this.parties.of(s);
    const why =
      (party && party.leaderId !== s.charId && "notLeader") ||
      (party && party.members.length > MAX_PLAYERS && "partyFull") ||
      this.reason(s) ||
      ([...this.asks].some((a) => a.leader === s) && "busy") ||
      (this.runs.size + this.opening >= MAX_RUNS && "full");
    if (why) return this.refuse(s, "ask", why);
    const others = (this.parties.online(s) ?? []).filter((o) => o !== s);
    if (!party || !others.some((o) => !this.reason(o))) return this.start([s], party);
    const ask: Ask = { id: ++this.lastAsk, leader: s, party, endsAt: this.w.now() + OFFER_MS, answers: new Map([[s, true], ...others.map((o) => [o, null] as const)]) };
    this.asks.add(ask);
    this.tellAsk(ask);
  }

  private tellAsk({ id, leader, endsAt, answers }: Ask): void {
    const members = [...answers].flatMap(([s, ready]) =>
      s.char ? [{ objectId: s.objectId, name: s.char.name, classId: s.char.classId, level: s.char.level, ready, reason: this.reason(s) }] : [],
    );
    for (const s of answers.keys()) this.send(s, { t: "offer", id, endsAt, leader: leader.objectId, members });
  }

  private endAsk(ask: Ask, why: string): void {
    if (!this.asks.delete(ask)) return;
    for (const s of ask.answers.keys()) this.send(s, { t: "offerEnd", id: ask.id, why });
  }

  private async answer(s: GameSession, id: unknown, yes: boolean): Promise<void> {
    const ask = [...this.asks].find((a) => a.id === id);
    if (ask?.answers.get(s) !== null) return;
    ask.answers.set(s, yes);
    this.tellAsk(ask);
    await this.settle(ask);
  }

  /** Goes in once everybody who can has answered, or the time is over. */
  private async settle(ask: Ask): Promise<void> {
    const { leader, party, answers } = ask;
    if (this.parties.of(leader) !== party || party.leaderId !== leader.charId || this.reason(leader)) return this.endAsk(ask, "cancelled");
    for (const s of answers.keys()) if (this.parties.of(s) !== party || !this.w.viewer(s)) answers.delete(s);
    const waiting = [...answers].some(([s, a]) => a === null && !this.reason(s));
    if (waiting && this.w.now() < ask.endsAt) return;
    const ready = [...answers].filter(([s, a]) => a && !this.reason(s)).map(([s]) => s);
    if (ready.length < 2) return this.endAsk(ask, "nobody");
    this.endAsk(ask, "start");
    await this.start(ready, party);
  }

  private async start(who: GameSession[], party: Party | undefined): Promise<void> {
    const leader = who[0]!;
    if (this.runs.size + this.opening >= MAX_RUNS) return this.refuse(leader, "ask", "full");
    this.opening++;
    try {
      const map = await this.w.openCopy(CRYPT_MAP);
      if (!map) throw new Error(`there is no map ${CRYPT_MAP}`);
      // Its party may have ended or got a run meanwhile.
      const still = party && this.parties.of(leader) === party ? party : undefined;
      if (this.openTo(leader)) return this.w.closeCopy(map.id);
      const run = new CryptRun(this.ctx, map, { partyId: still?.id ?? 0, ownerId: leader.charId }, this.w.now(), (r, now) => {
        this.finished(r, now).catch((e: unknown) => console.error("[crypt] result:", e));
      });
      this.runs.add(run);
      // In line with each one's own messages. Not awaited: one of them may be the one handled right now.
      for (const s of who) {
        void s.conn.enqueue("crypt", async () => {
          if (this.openTo(s) === run && !this.reason(s)) await run.enter(s);
        });
      }
    } finally {
      this.opening--;
    }
  }

  private async join(s: GameSession): Promise<void> {
    const run = this.openTo(s);
    const why = !run ? "noCopy" : this.reason(s) || (run.fight?.on && "fight") || (run.members.size >= MAX_PLAYERS && "partyFull") || (this.w.now() >= run.closesAt && "closed");
    if (!run || why) return this.refuse(s, "enter", why || "noCopy");
    await run.enter(s);
  }

  private async trade(s: GameSession, q: Json): Promise<void> {
    const offer = OFFERS.find((o) => o.id === q.offer);
    const items = offer?.choose ? offer.items.filter((i) => i.id === q.item) : offer?.items;
    if (!offer || !items?.length) return this.refuse(s, "trade", "notNow");
    // Inside is as good as at the entrance.
    const why = this.runOf(s) ? "" : this.reason(s);
    if (why) return this.refuse(s, "trade", why);
    if (tradesOf(this.ctx).of(s)) return this.refuse(s, "trade", "busy");
    const done = await give(this.ctx, s, items, (t) => paySeals(t, offer.cost));
    if (done === "no") return this.refuse(s, "trade", "seals");
    if (done === "full") return s.send(announce(BAG_FULL, this.ctx.enc));
    this.send(s, { t: "traded", offer: offer.id, items, seals: await sealsOf(this.ctx, s.charId) });
  }

  private async finished(run: CryptRun, now: number): Promise<void> {
    const who = run.present();
    const ms = Math.round(now - run.startedAt);
    const { size, rank, serverFirst, before } = await addRecord(this.ctx.db, ms, who.map((s) => s.char!.name));
    for (const s of who) {
      const best = s.char && before.get(s.char.name);
      const days = await chestDays(this.ctx, s.charId);
      const mine = { best: { ms: best ?? 0 }, record: best === undefined || ms < best, chests: this.chests(days) };
      if (run.members.has(s)) this.send(s, { t: "result", ms, rank, class: size, serverFirst, counts: true, why: "", deaths: run.deaths, players: who.length, party: [], ...mine });
    }
  }

  /** The other channel: who gets the pieces of a boss that a party shares. */
  lootRequest(s: GameSession, q: Json & { op: string }): void {
    const run = this.runOf(s);
    if (q.op === "hello") this.tellLoot(s);
    else if (q.op === "chestMode") this.setMode(s, q.mode);
    else if (q.op === "lot" && run && typeof q.id === "number") {
      if (isPick(q.pick)) run.loot.pick(s, q.id, q.pick);
      else if (typeof q.to === "number") run.loot.assign(s, q.id, q.to);
    }
  }

  private locked(party: Party): boolean {
    const run = [...this.runs].find((r) => r.partyId === party.id);
    return run !== undefined && (run.fight?.on === true || run.loot.dividing);
  }

  private setMode(s: GameSession, mode: unknown): void {
    const party = this.parties.of(s);
    if (!party || party.leaderId !== s.charId || (mode !== "dice" && mode !== "leader")) return;
    if (this.locked(party)) return this.send(s, { t: "refused", op: "chestMode", why: "fight" }, CryptMessage.loot);
    setBossLoot(party, mode);
    for (const o of this.parties.online(s) ?? []) this.send(o, { t: "chestMode", mode, by: s.char!.name, locked: false }, CryptMessage.loot);
  }

  private tellLoot(s: GameSession): void {
    const party = this.parties.of(s);
    const chestMode = party ? { mode: bossLootOf(party), locked: this.locked(party) } : null;
    this.send(s, { t: "hello", chestMode, lots: this.runOf(s)?.loot.lotsFor(s) ?? [] }, CryptMessage.loot);
  }

  private tellInvite(s: GameSession): void {
    const told = this.told.get(s) ?? { open: false, loot: "" };
    const run = this.runOf(s) ? undefined : this.openTo(s);
    if (told.open !== (run !== undefined)) this.send(s, { t: "invite", open: !told.open, inside: run?.members.size ?? 0 });
    const party = this.parties.of(s);
    const loot = party ? `${party.id} ${bossLootOf(party)} ${this.locked(party)}` : "";
    if (told.loot !== loot) this.tellLoot(s);
    this.told.set(s, { open: run !== undefined, loot });
  }

  leave(s: GameSession): void {
    this.runOf(s)?.drop(s);
    for (const ask of [...this.asks]) if (ask.leader === s) this.endAsk(ask, "cancelled");
  }

  async tick(now: number): Promise<void> {
    for (const run of [...this.runs]) {
      run.tick(now);
      if (!run.members.size && (now >= run.emptyAt + EMPTY_MS || now >= run.closesAt)) this.close(run);
    }
    if (now < this.nextNews) return;
    this.nextNews = now + NEWS_MS;
    for (const run of this.runs) this.belong(run, now);
    for (const s of this.w.viewers.keys()) this.tellInvite(s);
    for (const ask of [...this.asks]) await this.settle(ask);
  }

  private close(run: CryptRun): void {
    // Between leaving for it and being written down as a member.
    if ([...this.w.viewers.keys()].some((s) => this.w.whereabouts(s) === run.map.id)) return;
    this.runs.delete(run);
    this.w.closeCopy(run.map.id);
  }

  /** Who left the party has to go. When the party has ended, the run is its owner's, or that of the first who is there. */
  private belong(run: CryptRun, now: number): void {
    const members = [...run.members.values()];
    if (!members.length) return;
    const party = (s: GameSession): number => this.parties.of(s)?.id ?? 0;
    const owner = members.find((m) => m.s.charId === run.ownerId) ?? members[0]!;
    if (run.partyId && !members.some((m) => party(m.s) === run.partyId)) {
      run.partyId = 0;
      run.ownerId = owner.s.charId;
    }
    if (!run.partyId && owner.s.charId === run.ownerId) {
      const id = party(owner.s);
      if (id && ![...this.runs].some((r) => r.partyId === id)) run.partyId = id;
    }
    for (const m of members) {
      const belongs = run.partyId ? party(m.s) === run.partyId : m.s.charId === run.ownerId;
      m.leavesAt = belongs ? 0 : m.leavesAt || now + EXPEL_MS;
    }
  }
}

const services = new WeakMap<ServerContext, CryptService>();

export function cryptOf(ctx: ServerContext): CryptService {
  let c = services.get(ctx);
  if (!c) services.set(ctx, (c = new CryptService(ctx)));
  return c;
}
