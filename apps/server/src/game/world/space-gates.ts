import { readFileSync } from "node:fs";
import type { Frame } from "@laxelore/protocol/framing.js";
import { encodeGateNews, isFreeWay, isOpenWay, type GateNews, type GatesState, type SpaceGate } from "@laxelore/protocol/space-gate.js";
import type { ServerContext } from "../../core/context.js";
import { withinLimit, type Limit } from "../../core/rate.js";
import type { GameSession } from "../../core/session.js";
import { customMaps, lacksFiles } from "./custom-maps.js";
import { maps } from "./schema.js";
import { CELL } from "./objects.js";
import { worldOf, type WorldService } from "./service.js";
import { isCopy, moneyFrame, type XY } from "./wire.js";

export interface SpaceGateData {
  castMs: number;
  range: number;
  free: [number, number][];
  open: [number, number][];
  gates: SpaceGate[];
}

const FILE = "space-gates.json";
export const spaceGateData = JSON.parse(readFileSync(new URL(`./data/${FILE}`, import.meta.url), "utf8")) as SpaceGateData;
for (const g of spaceGateData.gates) g.name = customMaps[g.map]?.name ?? g.name;

/** In cells, on top of the `range` within which the client opens the window: it is ahead of the server while walking. */
export const RANGE_SLACK = 1;
/** In world units: who gets farther than this from where the journey began has moved. */
const STILL = CELL;
const TRAVELS: Limit = { burst: 3, everyMs: 5_000 };

/** Why a gate cannot be used, or undefined. `rect` is that of its map, null when unknown. */
export function gateFault(g: SpaceGate, known: Map<number, number[] | null>): string | undefined {
  if (!known.has(g.map)) return "its map does not exist (a new one needs a seed)";
  if (![...g.at, ...g.arrive, g.radius, g.price, g.minLevel].every(Number.isFinite)) return "a number is missing";
  if (g.price < 0) return "its price is below 0";
  const [left, top, right, bottom] = known.get(g.map) ?? [-Infinity, -Infinity, Infinity, Infinity];
  const [x, y] = g.arrive;
  if (x < left! || y < top! || x > right! || y > bottom!) return `its arrival point ${x},${y} is off the map`;
  return undefined;
}

interface Trip {
  from: number;
  to: SpaceGate;
  price: number;
  at: XY;
  until: number;
  leaving: boolean;
}

const middle = ([x, y]: [number, number]): XY => ({ x: (x + 0.5) * CELL, y: (y + 0.5) * CELL });
const far = (a: XY, b: XY): number => Math.hypot(a.x - b.x, a.y - b.y);

export class SpaceGates {
  private readonly ctx: ServerContext;
  private readonly w: WorldService;
  private readonly trips = new Map<GameSession, Trip>();
  /** Which way to face, for who has left and not loaded the new map yet. */
  private readonly arriving = new Map<GameSession, number>();
  readonly state: Promise<GatesState>;

  constructor(ctx: ServerContext) {
    this.ctx = ctx;
    this.w = worldOf(ctx);
    this.state = this.load();
  }

  private async load(): Promise<GatesState> {
    const { castMs, range, free, open } = spaceGateData;
    let gates: SpaceGate[] = [];
    try {
      const known = new Map((await this.ctx.db.select({ id: maps.id, rect: maps.rect }).from(maps)).map((m) => [m.id, m.rect]));
      gates = spaceGateData.gates.filter((g) => {
        const fault = gateFault(g, known) ?? (lacksFiles(g.map, this.ctx.config.cacheDir) ? `the files of its map are missing, run node tools/${customMaps[g.map]?.donor ? "clone" : "make"}-map.mjs` : undefined);
        if (fault) console.error(`[gates] ${FILE}: the gate of ${g.name} (${g.map}) is left out: ${fault}`);
        return !fault;
      });
    } catch (e) {
      console.error("[gates] no Space-Time Gate works:", e);
    }
    // The original had each player find the gates and a quest unlock them; here all are open (owner's decision).
    return { unlocked: true, found: gates.map((g) => g.map), castMs, range, gates, free, open };
  }

  async enter(s: GameSession): Promise<void> {
    s.send(encodeGateNews({ t: "state", ...(await this.state) }));
  }

  leave(s: GameSession): void {
    this.stop(s, "stopped");
    this.arriving.delete(s);
  }

  private tell(s: GameSession, news: GateNews): void {
    const p = this.w.playerOf(s);
    if (p) this.w.emit(p, encodeGateNews(news), { self: true });
  }

  /** Ends the journey before it left, if there is one; nothing was paid yet. */
  stop(s: GameSession, why: "moved" | "hit" | "dead" | "gold" | "stopped" | "closed"): void {
    if (this.trips.delete(s)) this.tell(s, { t: "stop", who: s.objectId, why });
  }

  /** Begins the journey, or says why not. */
  async travel(s: GameSession, target: number): Promise<void> {
    const state = await this.state;
    const to = state.gates.find((g) => g.map === target);
    // Loaded now, so that nothing waits between paying and leaving.
    const there = to && (await this.w.map(to.map));
    const v = this.w.viewer(s);
    const c = s.char;
    if (!v || !c) return;
    const refuse = (why: string): void => s.send(encodeGateNews({ t: "refused", why }));
    if (c.hp <= 0) return refuse("dead");
    if (v.travel || this.trips.has(s)) return refuse("wait");
    const from = v.player.mapId;
    const now = this.w.now();
    const at = v.player.at(now);
    const gate = state.gates.find((g) => g.map === from);
    if (!gate || far(at, { x: gate.at[0] * CELL, y: gate.at[1] * CELL }) > (state.range! + RANGE_SLACK) * CELL) {
      // With no gate at hand, the same message with the id of one of our own maps (custom-maps.json) is the Travel button
      // of the map window: at once and free, to where the gate of that map lets people out. All other maps need the gate.
      if (!customMaps[target]) return refuse("far");
      const why = !to ? "closed" : !withinLimit(s, "map.travel", TRAVELS) ? "wait" : await this.take(s, target, middle(to.arrive));
      return why ? refuse(why) : undefined;
    }
    if (target === from) return refuse("here");
    if (!to || !there) return refuse("closed");
    const price = isFreeWay(state, from, target) ? 0 : to.price;
    if (this.tooLow(state, from, to, c.level)) return refuse("level");
    if (c.money < price) return refuse("gold");
    const ms = state.castMs!;
    this.trips.set(s, { from, to, price, at, until: now + ms, leaving: false });
    this.tell(s, { t: "cast", who: s.objectId, map: target, ms });
  }

  /** After the world's tick: by then the others there have been told of who arrived. */
  tick(now: number): void {
    for (const [s, trip] of this.trips) {
      if (this.moved(s, trip, now)) this.stop(s, "moved");
      else if (now >= trip.until && !trip.leaving) {
        trip.leaving = true;
        // In line with the player's own messages: a purchase being written would otherwise undo the payment.
        void s.conn.enqueue("gate", () => this.depart(s, trip));
      }
    }
    for (const [s, face] of this.arriving) {
      if (this.w.viewer(s)?.travel) continue;
      this.arriving.delete(s);
      this.tell(s, { t: "arrive", who: s.objectId, face });
    }
  }

  private moved(s: GameSession, trip: Trip, now: number): boolean {
    const p = this.w.standing(s);
    return !p || p.mapId !== trip.from || far(p.at(now), trip.at) > STILL;
  }

  private async depart(s: GameSession, trip: Trip): Promise<void> {
    const c = s.char;
    // Stopped while it waited in line.
    if (!c || this.trips.get(s) !== trip) return;
    const now = this.w.now();
    if (this.moved(s, trip, now)) return this.stop(s, "moved");
    if (c.hp <= 0) return this.stop(s, "dead");
    if (c.money < trip.price) return this.stop(s, "gold");
    this.trips.delete(s);
    const { x, y } = this.w.playerOf(s)!.at(now);
    this.tell(s, { t: "leave", who: s.objectId, x, y });
    c.money -= trip.price;
    if (await this.w.teleport(s, trip.to.map, middle(trip.to.arrive), [moneyFrame(c.id, c.money)])) {
      this.arriving.set(s, trip.to.face);
      return;
    }
    c.money += trip.price;
    s.send(encodeGateNews({ t: "refused", why: "closed" }));
  }

  private tooLow(state: GatesState, from: number, to: SpaceGate, level: number): boolean {
    return from !== to.map && !isFreeWay(state, from, to.map) && !isOpenWay(state, from, to.map) && level < to.minLevel;
  }

  /** At once and free, to a place of a map that has a gate, with the level limit of that gate; or says why not. Never into or out of a private copy. To a map without a gate only who has `been` there. */
  async take(s: GameSession, target: number, at: XY, been = false): Promise<string | undefined> {
    const state = await this.state;
    const to = state.gates.find((g) => g.map === target);
    const p = this.w.standing(s);
    if (!s.char || !p || this.trips.has(s)) return "wait";
    if ((!to && !been) || isCopy(p.mapId)) return "closed";
    if (to && this.tooLow(state, p.mapId, to, s.char.level)) return "level";
    if (!(await this.w.map(target))) return "closed";
    // After the map was read: a blow may have fallen meanwhile.
    if (s.char.hp <= 0) return "dead";
    return (await this.w.teleport(s, target, at)) ? undefined : "wait";
  }

  /** What a teleport scroll does: at once and free, to where the gate of that map lets people out. False when it cannot be now. */
  async carry(s: GameSession, target: number, before: Frame[]): Promise<boolean> {
    const to = (await this.state).gates.find((g) => g.map === target);
    if (!to || !(await this.w.map(to.map)) || !s.char || s.char.hp <= 0 || this.trips.has(s)) return false;
    return this.w.teleport(s, to.map, middle(to.arrive), before);
  }
}

const services = new WeakMap<ServerContext, SpaceGates>();

export function spaceGatesOf(ctx: ServerContext): SpaceGates {
  let g = services.get(ctx);
  if (!g) services.set(ctx, (g = new SpaceGates(ctx)));
  return g;
}
