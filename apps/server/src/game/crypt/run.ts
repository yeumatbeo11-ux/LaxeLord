import type { ServerContext } from "../../core/context.js";
import type { GameSession } from "../../core/session.js";
import type { Json } from "../../core/wire.js";
import { CELL, type MonsterObject } from "../world/objects.js";
import type { MapInstance } from "../world/maps.js";
import { worldOf, type WorldService } from "../world/service.js";
import type { XY } from "../world/wire.js";
import { BOSSES, CLOSING_MS, ENTRANCE, GATES, HERO_WAKES_MS, LIMIT_MS, OUTSIDE, START, type Kind, type Spot } from "./data.js";
import { BossFight } from "./fight.js";
import { CryptLoot } from "./loot.js";
import { CryptMessage, cryptFrame } from "./wire.js";

const MOB_AGGRO = 8;
const EXIT = { id: "exit", kind: "exit", x: 200.5 * CELL, y: 262.5 * CELL, z: 0, radius: 100, state: "idle", usable: true };

export const middle = ([x, y]: Spot): XY => ({ x: (Math.floor(x) + 0.5) * CELL, y: (Math.floor(y) + 0.5) * CELL });

export interface Member {
  s: GameSession;
  /** Its client has the map: before that it is told nothing, then everything. */
  here: boolean;
  dead: boolean;
  /** 0, or when it has to go because it is no longer of the party. */
  leavesAt: number;
  leaving: boolean;
  toldLeaving: string;
}

/** One party's copy of the crypt, from the first who enters until nobody is left. */
export class CryptRun {
  readonly ctx: ServerContext;
  readonly w: WorldService;
  readonly map: MapInstance;
  readonly members = new Map<GameSession, Member>();
  readonly loot: CryptLoot;
  readonly startedAt: number;
  closesAt: number;
  /** 0 for one without a party; then it is the owner's alone. */
  partyId: number;
  ownerId: number;
  deaths = 0;
  emptyAt: number;
  fight: BossFight | undefined;
  private readonly onDone: (run: CryptRun, now: number) => void;
  private rest: Spot = START;
  private wakesAt = 0;
  private lastId = 0;
  readonly done: string[] = [];

  constructor(ctx: ServerContext, map: MapInstance, owner: { partyId: number; ownerId: number }, now: number, onDone: (run: CryptRun, now: number) => void) {
    this.ctx = ctx;
    this.w = worldOf(ctx);
    this.map = map;
    this.partyId = owner.partyId;
    this.ownerId = owner.ownerId;
    this.startedAt = this.emptyAt = now;
    this.closesAt = now + LIMIT_MS;
    this.onDone = onDone;
    this.loot = new CryptLoot(this);
    this.meet(now);
  }

  nextId(): number {
    return ++this.lastId;
  }

  spawn(kind: Kind, at: Spot, now: number): MonsterObject {
    // Its own copy of the numbers: a boss that is enraged hits harder.
    return this.map.spawn({ templateId: kind.id, ...middle(at), radius: 0, fixed: true, once: true, aggro: MOB_AGGRO, own: { ...kind.stats } }, now);
  }

  /** Those whose clients are on the map. */
  present(): GameSession[] {
    return [...this.members.values()].filter((m) => m.here && this.w.standing(m.s)).map((m) => m.s);
  }

  alive(): GameSession[] {
    return this.present().filter((s) => (s.char?.hp ?? 0) > 0);
  }

  inside(charId: number): GameSession | undefined {
    return this.present().find((s) => s.charId === charId);
  }

  at(s: GameSession, now: number): XY {
    return this.w.playerOf(s)!.at(now);
  }

  send(s: GameSession, message: Json, id: number = CryptMessage.crypt): void {
    s.send(cryptFrame(id, this.w.now(), message));
  }

  tell(message: Json, id?: number): void {
    for (const s of this.present()) this.send(s, message, id);
  }

  say(key: string): void {
    this.tell({ t: "say", key, args: {} });
  }

  /** False when it could not leave where it is. */
  async enter(s: GameSession): Promise<boolean> {
    if (!(await this.w.teleport(s, this.map.id, middle(this.rest)))) return false;
    this.members.set(s, { s, here: false, dead: false, leavesAt: 0, leaving: false, toldLeaving: "" });
    return true;
  }

  /** Where the fallen rise; false during a fight. */
  riseAt(s: GameSession): XY | false {
    if (!this.fight?.on) return middle(this.rest);
    this.send(s, { t: "refused", op: "revive", why: "fight" });
    return false;
  }

  tick(now: number): void {
    for (const m of [...this.members.values()]) this.attend(m, now);
    if (this.fight?.tick(now)) this.won(this.fight, now);
    if (!this.fight && now >= this.wakesAt) this.meet(now);
    this.loot.tick(now);
    if (this.members.size) this.emptyAt = now;
  }

  private attend(m: Member, now: number): void {
    const { s } = m;
    if (this.w.whereabouts(s) !== this.map.id) return this.drop(s);
    if (now >= this.closesAt || (m.leavesAt && now >= m.leavesAt)) this.expel(m);
    const here = this.w.standing(s) !== undefined;
    const came = here && !m.here;
    m.here = here;
    if (!here) return;
    const dead = (s.char?.hp ?? 0) <= 0;
    const changed = dead !== m.dead;
    m.dead = dead;
    if (came) this.send(s, this.state(m, now));
    if (changed && dead) {
      this.deaths++;
      this.send(s, { t: "death", breath: null, wait: this.fight?.on === true, point: "" });
    }
    if (came || changed) this.tell({ t: "players", ...this.players() });
    const leaving = this.leaving(m, now) ?? { endsAt: 0, why: "" };
    const key = `${leaving.endsAt}`;
    if (key === (m.toldLeaving || "0")) return;
    m.toldLeaving = key;
    if (!came) this.send(s, { t: "leaving", ...leaving });
  }

  /** In line with its own messages, as through a gate. Tried again until it has gone. */
  expel(m: Member): void {
    if (m.leaving) return;
    m.leaving = true;
    void m.s.conn.enqueue("crypt", async () => {
      m.leaving = await this.leave(m.s);
    });
  }

  leave(s: GameSession): Promise<boolean> {
    return this.w.teleport(s, ENTRANCE.map, middle(OUTSIDE));
  }

  drop(s: GameSession): void {
    if (!this.members.delete(s)) return;
    this.send(s, { t: "left", why: "" });
    this.tell({ t: "players", ...this.players() });
  }

  /** The next boss and who is on the way to it. */
  private meet(now: number): void {
    const boss = BOSSES[this.done.length];
    if (!boss) return;
    for (const [kind, x, y] of boss.mobs) this.spawn(kind, [x, y], now);
    this.fight = new BossFight(this, boss, now);
  }

  private won({ boss }: BossFight, now: number): void {
    this.fight = undefined;
    this.done.push(boss.key);
    this.rest = boss.rest;
    const gate = GATES.find((g) => g.id === boss.gate);
    if (gate) this.tell({ t: "gate", ...gate, open: true });
    this.tell({ t: "point", id: boss.key });
    this.loot.add(boss, now);
    if (this.done.length < BOSSES.length) {
      this.wakesAt = now + (this.done.length === BOSSES.length - 1 ? HERO_WAKES_MS : 0);
      return;
    }
    this.closesAt = Math.min(this.closesAt, now + CLOSING_MS);
    this.wakesAt = Infinity;
    this.say("the-end");
    this.onDone(this, now);
  }

  private leaving(m: Member, now: number): { endsAt: number; why: string } | null {
    if (m.leavesAt) return { endsAt: m.leavesAt, why: "party" };
    return this.closesAt - now <= CLOSING_MS ? { endsAt: this.closesAt, why: "time" } : null;
  }

  private players(): { players: object[]; count: number } {
    const players = [...this.members.values()].flatMap(({ s, here, dead }) =>
      s.char ? [{ objectId: s.objectId, name: s.char.name, classId: s.char.classId, level: s.char.level, online: here, dead }] : [],
    );
    return { players, count: players.length };
  }

  private state(m: Member, now: number): Json {
    const points = [{ id: "start", at: START }, ...BOSSES.map((b) => ({ id: b.key as string, at: b.rest }))];
    const { fight, done } = this;
    return {
      t: "state",
      startedAt: this.startedAt,
      closesAt: this.closesAt,
      ...this.players(),
      point: done.at(-1) ?? "start",
      points: points.map(({ id, at }) => ({ id, ...middle(at), radius: 100, open: id === "start" || done.includes(id) })),
      done,
      bosses: fight?.on ? [fight.news()] : [],
      gates: GATES.map((g) => ({ ...g, open: BOSSES.some((b) => b.gate === g.id && done.includes(b.key)) })),
      objects: [EXIT, ...this.loot.objects()],
      marks: [],
      signs: fight?.signNews() ?? [],
      casts: [],
      breath: null,
      potionReadyAt: 0,
      leaving: this.leaving(m, now),
      acts: [],
      moments: [],
      using: [],
    };
  }
}
