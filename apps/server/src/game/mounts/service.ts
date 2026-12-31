import { eq } from "drizzle-orm";
import type { ServerContext } from "../../core/context.js";
import type { GameSession } from "../../core/session.js";
import type { Db } from "../../db/client.js";
import { combatOf, type CombatAct } from "../combat/service.js";
import { duelsOf } from "../duels/service.js";
import { CELL } from "../world/objects.js";
import { worldOf } from "../world/service.js";
import { baseMap, type XY } from "../world/wire.js";
import { CAST_MS, FIGHT_MS, NO_RIDING, type Mount } from "./data.js";
import { characterMounts } from "./schema.js";
import { gotFrame, ownedFrame, rideFrame, type EndReason, type RideNews } from "./wire.js";

/** In world units, from where the cast began. The client stops walking as it asks, and that arrives a little later. */
const STILL = 2 * CELL;

interface Cast {
  mount: Mount;
  mapId: number;
  at: XY;
  until: number;
}

export class Mounts {
  private readonly ctx: ServerContext;
  private readonly casts = new Map<GameSession, Cast>();
  /** By character id: the stats are derived without a session. */
  private readonly riding = new Map<number, { s: GameSession; mount: Mount }>();
  private readonly calm = new WeakMap<GameSession, number>();

  constructor(ctx: ServerContext) {
    this.ctx = ctx;
  }

  mountOf(charId: number): Mount | undefined {
    return this.riding.get(charId)?.mount;
  }

  async tamed(charId: number): Promise<number[]> {
    const rows = await this.ctx.db.select().from(characterMounts).where(eq(characterMounts.characterId, charId));
    return rows.map((r) => r.mountId);
  }

  /** The item to ride it is given by the caller. */
  async tame(db: Db, charId: number, mountId: number): Promise<void> {
    await db.insert(characterMounts).values({ characterId: charId, mountId }).onConflictDoNothing();
  }

  /** Tells the player which animals it has, and of `got` that it is new. */
  async tellOwned(s: GameSession, got?: number): Promise<void> {
    const owned = ownedFrame(await this.tamed(s.charId));
    s.sendAll(got ? [owned, gotFrame(got)] : [owned]);
  }

  /** Gets off or breaks off getting on; else begins to get on `mount`, or says why not. */
  async toggle(s: GameSession, mount: Mount | undefined): Promise<void> {
    if (this.end(s, "wish") || !mount) return;
    const owned = (await this.tamed(s.charId)).includes(mount.id);
    const w = worldOf(this.ctx);
    const p = w.standing(s);
    const now = w.now();
    const refuse = (why: (RideNews & { t: "refused" })["why"]): void => s.send(rideFrame({ t: "refused", why }));
    if (!owned) return refuse("none");
    if (!p || (s.char?.hp ?? 0) <= 0 || duelsOf(this.ctx).of(s)) return refuse("now");
    if (NO_RIDING.has(baseMap(p.mapId))) return refuse("inside");
    if (now < (this.calm.get(s) ?? 0)) return refuse("fight");
    this.casts.set(s, { mount, mapId: p.mapId, at: p.at(now), until: now + CAST_MS });
    w.emit(p, rideFrame({ t: "cast", who: p.id, mount: mount.id, ms: CAST_MS }), { self: true });
  }

  /** False when the player neither rides nor is getting on. */
  end(s: GameSession, why: EndReason): boolean {
    const w = worldOf(this.ctx);
    const p = w.playerOf(s);
    if (!p) return false;
    if (this.casts.delete(s)) {
      w.emit(p, rideFrame({ t: "stop", who: p.id, why }), { self: true });
      return true;
    }
    if (!this.riding.delete(s.charId)) return false;
    p.also.delete("ride");
    combatOf(this.ctx).statsChanged(s, [rideFrame({ t: "off", who: p.id, why })], w.now());
    return true;
  }

  acted(s: GameSession, act: CombatAct): void {
    // A skill that helps is no fight: whoever buffs before a ride need not wait.
    if (act !== "help") this.calm.set(s, worldOf(this.ctx).now() + FIGHT_MS);
    this.end(s, act === "hurt" ? "hit" : "busy");
  }

  leave(s: GameSession): void {
    this.casts.delete(s);
    this.riding.delete(s.charId);
  }

  tick(now: number): void {
    const w = worldOf(this.ctx);
    for (const [s, { mount, mapId, at, until }] of this.casts) {
      const p = w.standing(s);
      const here = p?.at(now);
      if (!p || !here || p.mapId !== mapId || Math.hypot(here.x - at.x, here.y - at.y) > STILL) this.end(s, "moved");
      else if (now >= until) {
        this.casts.delete(s);
        this.riding.set(s.charId, { s, mount });
        const on = rideFrame({ t: "on", who: p.id, mount: mount.id });
        p.also.set("ride", on);
        combatOf(this.ctx).statsChanged(s, [on], now);
      }
    }
    for (const { s } of this.riding.values()) {
      const p = w.standing(s);
      if (!p || !NO_RIDING.has(baseMap(p.mapId))) continue;
      this.end(s, "busy");
      s.send(rideFrame({ t: "refused", why: "inside" }));
    }
  }
}

const services = new WeakMap<ServerContext, Mounts>();

export function mountsOf(ctx: ServerContext): Mounts {
  let m = services.get(ctx);
  if (!m) services.set(ctx, (m = new Mounts(ctx)));
  return m;
}
