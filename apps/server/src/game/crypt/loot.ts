import { rated } from "../../config.js";
import type { GameSession } from "../../core/session.js";
import { announce, type Json } from "../../core/wire.js";
import { itemData, type ItemData } from "../items/index.js";
import { partyOf } from "../party/index.js";
import { tradesOf } from "../trade/index.js";
import { CELL } from "../world/objects.js";
import { moneyFrame } from "../world/wire.js";
import { CHEST_MS, CHEST_REACH, FIRST_TIMES, HP_POTION, LOT_MS, RARE, SUPERIOR, type Boss } from "./data.js";
import { claimChest, give, nextUtc, today, type Goods } from "./rewards.js";
import { middle, type CryptRun } from "./run.js";
import { CryptMessage } from "./wire.js";

export type Pick = "need" | "greed" | "pass";
export const isPick = (v: unknown): v is Pick => v === "need" || v === "greed" || v === "pass";
/** Who gets the shared pieces: the dice, or the leader of the party. */
export type LootMode = "dice" | "leader";

/** The client's place of itself is a little old. */
const SLACK = 3 * CELL;
export const BAG_FULL = "Your bag is full.";

interface Lot {
  id: number;
  chest: Chest;
  item: Goods;
  mode: LootMode;
  endsAt: number;
  /** By character id: who may have it, and who can need it. */
  who: Map<number, { needs: boolean }>;
  picks: Map<number, Pick>;
}

/** What nobody wanted, for anyone with a share of the chest (0), or what did not fit in the bag of the one it belongs to. */
interface Kept extends Goods {
  lot: number;
  charId: number;
}

interface Chest {
  boss: Boss;
  at: { x: number; y: number };
  /** By character id: who was in the run when the boss died. */
  who: Set<number>;
  /** Those of them who got their own share of it: nobody else gets any of the shared pieces. */
  claimed: Set<number>;
  state: "shut" | "open" | "done";
  since: number;
  by: number;
  lots: Lot[];
  kept: Kept[];
  /** Being written to somebody's bag. */
  busy: number;
  told: string;
}

interface Roll {
  objectId: number;
  name: string;
  classId: number;
  pick: Pick;
  value: number;
}

/** Of all runs: a client that was in two would mix them up. */
let lastLot = 0;

const nameOf = (s: GameSession) => ({ objectId: s.objectId, name: s.char!.name, classId: s.char!.classId });

/** The chests of one run. Whatever is taken leaves its list before anything is awaited, so nobody else can get it too. */
export class CryptLoot {
  private readonly run: CryptRun;
  private readonly chests: Chest[] = [];

  constructor(run: CryptRun) {
    this.run = run;
  }

  /** While it is divided, the way of dividing stays. */
  get dividing(): boolean {
    return this.chests.some((c) => c.lots.length > 0 || c.busy > 0);
  }

  add(boss: Boss, now: number): void {
    // Also those whose clients are still loading. Nobody can come in during a fight.
    const who = new Set([...this.run.members.keys()].map((s) => s.charId));
    const chest: Chest = { boss, at: middle(boss.chest), who, claimed: new Set(), state: "shut", since: now, by: 0, lots: [], kept: [], busy: 0, told: "" };
    this.chests.push(chest);
    this.refresh(chest);
  }

  objects(): object[] {
    return this.chests.map((c) => this.object(c));
  }

  private object({ boss, at, state, since, by, lots, kept }: Chest): object {
    const free = kept.filter((k) => !k.charId);
    const items = [...lots.map((l) => l.item), ...free].map(({ id, count }) => ({ id, count }));
    const usable = state === "shut" || (state === "open" && kept.length > 0);
    return { id: `chest-${boss.key}`, kind: "chest", boss: boss.key, ...at, z: 0, radius: CHEST_REACH, state, usable, since, by, items };
  }

  private refresh(chest: Chest): void {
    if (chest.state === "open" && !chest.lots.length && !chest.kept.length && !chest.busy) chest.state = "done";
    const object = this.object(chest);
    const key = JSON.stringify(object);
    if (key === chest.told) return;
    chest.told = key;
    this.run.tell({ t: "object", ...object });
  }

  /** Runs in line with the player's own messages. */
  async use(s: GameSession, id: string): Promise<void> {
    const { run } = this;
    const refuse = (why: string): void => run.send(s, { t: "refused", op: "use", why });
    const chest = this.chests.find((c) => `chest-${c.boss.key}` === id);
    const p = run.w.standing(s);
    if (!chest || !p || !run.inside(s.charId)) return refuse("notNow");
    if (s.char!.hp <= 0) return refuse("dead");
    const at = p.at(run.w.now());
    if (Math.hypot(at.x - chest.at.x, at.y - chest.at.y) > CHEST_REACH + SLACK) return refuse("far");
    if (!chest.who.has(s.charId)) return run.send(s, { t: "chest", boss: chest.boss.key, place: chest.at, reason: "noPart" });
    if (chest.state === "shut") return this.open(chest, s.objectId, run.w.now());
    if (tradesOf(run.ctx).of(s)) return refuse("busy");
    await this.takeKept(chest, s);
  }

  private async takeKept(chest: Chest, s: GameSession): Promise<void> {
    const { run } = this;
    const mine = chest.kept.filter((k) => (k.charId ? k.charId === s.charId : chest.claimed.has(s.charId)));
    if (!mine.length) return run.send(s, { t: "refused", op: "use", why: "notNow" });
    chest.kept = chest.kept.filter((k) => !mine.includes(k));
    chest.busy++;
    let full = false;
    try {
      while (mine.length && !full) {
        const k = mine[0]!;
        full = (await give(run.ctx, s, [k])) !== "ok";
        if (full) break;
        mine.shift();
        if (!k.charId) this.tellEnd(chest, k, { by: "taken", winner: nameOf(s), full: false, rolls: [] });
      }
    } finally {
      chest.kept.push(...mine);
      chest.busy--;
      this.refresh(chest);
    }
    if (full) s.send(announce(BAG_FULL, run.ctx.enc));
  }

  private open(chest: Chest, by: number, now: number): void {
    Object.assign(chest, { state: "open", since: now, by });
    chest.busy++;
    this.divide(chest)
      .catch((e: unknown) => console.error(`[crypt] chest of ${chest.boss.key}:`, e))
      .finally(() => {
        chest.busy--;
        this.refresh(chest);
      });
    this.refresh(chest);
  }

  /** First what each gets for itself; then the pieces to share, for those who had not been at this chest today. */
  private async divide(chest: Chest): Promise<void> {
    const { run } = this;
    const data = await itemData(run.ctx);
    const who = new Map<number, GameSession>();
    // In line with each one's own messages, or gold picked up meanwhile would be lost.
    await Promise.all(
      run.present()
        .filter((s) => chest.who.has(s.charId))
        .map((s) => s.conn.enqueue("crypt chest", async () => void ((await this.share(chest, s)) && who.set(s.charId, s)))),
    );
    if (!who.size) return;
    const { superior, rare } = chest.boss.loot;
    for (const [pool, count] of [[SUPERIOR, superior], [RARE, rare]] as const) {
      for (let i = 0; i < count; i++) this.addLot(chest, pool, who, data);
    }
  }

  /** False when it had this chest today. */
  private async share(chest: Chest, s: GameSession): Promise<boolean> {
    const { run } = this;
    const { boss } = chest;
    if (!run.members.has(s) || !s.char) return false;
    const told = { t: "chest", boss: boss.key, place: chest.at, opened: true, nextUtc: nextUtc(today()) };
    const got = await claimChest(run.ctx, s, boss.key, rated(boss.loot.gold, run.ctx.config.goldRate), boss.loot.seals, FIRST_TIMES);
    if (!got) {
      run.send(s, { ...told, already: true });
      return false;
    }
    chest.claimed.add(s.charId);
    s.send(moneyFrame(s.charId, s.char.money));
    const potions = { id: HP_POTION, count: boss.loot.potions };
    const full = (await give(run.ctx, s, [potions])) !== "ok";
    if (full) chest.kept.push({ ...potions, lot: 0, charId: s.charId });
    run.send(s, { ...told, gold: got.gold, seals: got.seals, first: got.first, items: full ? [] : [potions], full });
    run.send(s, { t: "seals", count: got.total, add: got.seals });
    return true;
  }

  private addLot(chest: Chest, pool: number[], who: Map<number, GameSession>, data: ItemData): void {
    const { run } = this;
    const all = [...who.values()].filter((s) => s.char);
    const needs = (id: number, s: GameSession): boolean => data.unmet(id, s.char!) === 0;
    // Something that at least one of them can wear.
    const useful = pool.filter((id) => all.some((s) => needs(id, s)));
    const from = useful.length ? useful : pool;
    const id = from[Math.floor(run.w.rng() * from.length)]!;
    const lot: Lot = {
      ...{ id: ++lastLot, chest, item: { id, count: 1 }, picks: new Map(), endsAt: run.w.now() + LOT_MS },
      mode: this.leader(new Set(who.keys())) && all.length > 1 ? "leader" : "dice",
      who: new Map(all.map((s) => [s.charId, { needs: needs(id, s) }])),
    };
    chest.lots.push(lot);
    this.tellLot(lot);
  }

  /** The leader who chooses; undefined with the dice, or when the leader is not here for it. */
  private leader(who: { has(charId: number): boolean }): GameSession | undefined {
    const parties = partyOf(this.run.ctx);
    const party = this.run.present().map((s) => parties.of(s)).find((p) => p && p.id === this.run.partyId);
    return party && bossLootOf(party) === "leader" && who.has(party.leaderId) ? this.run.inside(party.leaderId) : undefined;
  }

  private tellLot(lot: Lot): void {
    for (const s of this.run.present()) if (lot.who.has(s.charId)) this.run.send(s, { t: "lot", ...this.lotFor(lot, s) }, CryptMessage.loot);
  }

  private lotFor(lot: Lot, s: GameSession): Json {
    const { id, chest, item, mode, endsAt } = lot;
    const chooses = mode === "leader" && this.leader(lot.who) === s;
    return {
      ...{ id, boss: chest.boss.key, monster: chest.boss.kind.id, item, mode, endsAt, picked: lot.picks.get(s.charId) ?? null },
      can: mode === "dice" ? [...(lot.who.get(s.charId)?.needs ? ["need"] : []), "greed"] : [],
      names: chooses ? this.run.present().flatMap((o) => (lot.who.has(o.charId) ? [{ ...nameOf(o), fits: lot.who.get(o.charId)!.needs, inside: true }] : [])) : [],
    };
  }

  /** What is still open for that player. */
  lotsFor(s: GameSession): Json[] {
    if (!this.run.inside(s.charId)) return [];
    return this.chests.flatMap((c) => c.lots).filter((l) => l.who.has(s.charId)).map((l) => this.lotFor(l, s));
  }

  private lot(id: number): Lot | undefined {
    return this.chests.flatMap((c) => c.lots).find((l) => l.id === id);
  }

  pick(s: GameSession, id: number, pick: Pick): void {
    const lot = this.lot(id);
    const me = lot?.who.get(s.charId);
    if (!lot || !me || lot.mode !== "dice" || lot.picks.has(s.charId) || (pick === "need" && !me.needs) || !this.run.inside(s.charId)) return;
    lot.picks.set(s.charId, pick);
    this.settle(lot, this.run.w.now());
  }

  /** The leader's choice. */
  assign(s: GameSession, id: number, objectId: number): void {
    const lot = this.lot(id);
    const to = this.run.present().find((o) => o.objectId === objectId);
    if (lot?.mode !== "leader" || !to || !lot.who.has(to.charId) || this.leader(lot.who) !== s) return;
    this.award(lot, to, "leader", []);
  }

  tick(now: number): void {
    for (const chest of this.chests) {
      if (chest.state === "shut" && now >= chest.since + CHEST_MS) this.open(chest, 0, now);
      for (const lot of [...chest.lots]) this.settle(lot, now);
    }
  }

  private settle(lot: Lot, now: number): void {
    if (lot.mode === "leader") {
      if (now < lot.endsAt && this.leader(lot.who)) return;
      // The leader did not choose, or has gone.
      Object.assign(lot, { mode: "dice", endsAt: now + LOT_MS });
      return this.tellLot(lot);
    }
    const here = this.run.present().filter((s) => lot.who.has(s.charId));
    if (now < lot.endsAt && here.some((s) => !lot.picks.has(s.charId))) return;
    const picks = here.map((s) => ({ s, pick: lot.picks.get(s.charId) ?? ("pass" as const) }));
    const rolls: Roll[] = picks.filter((p) => p.pick === "pass").map(({ s, pick }) => ({ ...nameOf(s), pick, value: 0 }));
    let best = picks.filter((p) => p.pick === "need");
    if (!best.length) best = picks.filter((p) => p.pick === "greed");
    // A tie rolls again.
    while (best.length) {
      const round = best.map((p) => ({ ...p, value: 1 + Math.floor(this.run.w.rng() * 100) }));
      rolls.push(...round.map(({ s, pick, value }) => ({ ...nameOf(s), pick, value })));
      const most = Math.max(...round.map((r) => r.value));
      best = round.filter((r) => r.value === most);
      if (best.length === 1) return this.award(lot, best[0]!.s, "dice", rolls);
    }
    lot.chest.lots = lot.chest.lots.filter((l) => l !== lot);
    lot.chest.kept.push({ ...lot.item, lot: lot.id, charId: 0 });
    this.tellEnd(lot.chest, { ...lot.item, lot: lot.id }, { by: "nobody", winner: null, full: false, rolls });
    this.refresh(lot.chest);
  }

  private award(lot: Lot, s: GameSession, by: "dice" | "leader", rolls: Roll[]): void {
    const { chest, item } = lot;
    chest.lots = chest.lots.filter((l) => l !== lot);
    chest.busy++;
    const winner = nameOf(s);
    void s.conn.enqueue("crypt lot", async () => {
      let full = true;
      try {
        full = !s.char || (await give(this.run.ctx, s, [item])) !== "ok";
      } finally {
        if (full) chest.kept.push({ ...item, lot: lot.id, charId: s.charId });
        chest.busy--;
        this.tellEnd(chest, { ...item, lot: lot.id }, { by, winner, full, rolls });
        this.refresh(chest);
      }
    });
  }

  private tellEnd({ boss }: Chest, { id, count, lot }: Goods & { lot: number }, end: Json): void {
    this.run.tell({ t: "lotEnd", id: lot, boss: boss.key, monster: boss.kind.id, item: { id, count }, ...end }, CryptMessage.loot);
  }
}

/** By party, which lives in memory only as well. */
const modes = new WeakMap<object, LootMode>();
export const bossLootOf = (party: object): LootMode => modes.get(party) ?? "dice";
export const setBossLoot = (party: object, mode: LootMode): void => void modes.set(party, mode);
