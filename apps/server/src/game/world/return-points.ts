import { isDeepStrictEqual } from "node:util";
import { encodeGateNews } from "@laxelore/protocol/space-gate.js";
import type { ServerContext } from "../../core/context.js";
import { withinLimit, type Limit } from "../../core/rate.js";
import type { SavedPoint } from "../../core/schema.js";
import type { GameSession } from "../../core/session.js";
import { NOT_OPEN } from "./gates.js";
import { CELL } from "./objects.js";
import { worldOf } from "./service.js";
import { spaceGatesOf } from "./space-gates.js";
import { defaultPointFrame, pointFrame } from "./wire.js";

const SLOTS = 9;
/** As the default point: the player chose none. 0, as a new character has it, would be the map visited last. */
export const NO_POINT = 255;
const TRAVELS: Limit = { burst: 3, everyMs: 5_000 };
const EMPTY: SavedPoint = { unlocked: true, mapId: 0, tileX: 0, tileY: 0, name: "" };

type Cell = [x: number, y: number];
const spots = new WeakMap<ServerContext, Promise<Map<number, Cell>>>();

async function findSpots(ctx: ServerContext): Promise<Map<number, Cell>> {
  const [maps, { gates }] = await Promise.all([worldOf(ctx).atlas(), spaceGatesOf(ctx).state]);
  const at = new Map<number, Cell>(gates.map((g) => [g.map, g.arrive]));
  for (const { toMap, toX, toY } of maps.flatMap((m) => m.gates)) if (!at.has(toMap) && !NOT_OPEN.has(toMap)) at.set(toMap, [toX, toY]);
  return at;
}

/** In cells, where the Space-Time Gate of a map lets people out, or else where the way on foot leads in. A map with neither has no return point. */
export function spotsOf(ctx: ServerContext): Promise<Map<number, Cell>> {
  let p = spots.get(ctx);
  if (!p) spots.set(ctx, (p = findSpots(ctx)));
  return p;
}

/** Puts the map the player is on first in the list, and tells the client which slots changed. What an older list had is set right as well. */
export async function visit(ctx: ServerContext, s: GameSession): Promise<void> {
  const known = await spotsOf(ctx);
  const c = s.char;
  const here = worldOf(ctx).standing(s)?.mapId;
  if (!c || here === undefined) return;
  const was = c.points;
  const chosen = was[c.defaultPoint]?.mapId;
  const order = [...new Set([here, ...was.map((p) => p.mapId)])].filter((map) => known.has(map));
  // The map to rise on stays, however long ago the visit was.
  const pinned = order.slice(SLOTS).filter((map) => map === chosen);
  const maps = [...order.slice(0, SLOTS - pinned.length), ...pinned];
  c.points = maps.map((mapId) => {
    const [tileX, tileY] = known.get(mapId)!;
    return { unlocked: true, mapId, tileX, tileY, name: "" };
  });
  const at = maps.indexOf(chosen ?? 0);
  const rise = at < 0 ? NO_POINT : at;
  const frames = Array.from({ length: SLOTS }, (_, i) => i)
    .filter((i) => !isDeepStrictEqual(was[i], c.points[i]))
    .map((i) => pointFrame(c.id, i, c.points[i] ?? EMPTY, ctx.enc));
  if (rise !== c.defaultPoint) frames.push(defaultPointFrame(c.id, rise));
  c.defaultPoint = rise;
  if (!frames.length) return;
  s.sendAll(frames);
  ctx.saves.saveSoon(c);
}

/** Where the player rises after a defeat. */
export function chooseRise(ctx: ServerContext, s: GameSession, slot: number): void {
  const c = s.char;
  if (!c) return;
  if (!c.points[slot]) return s.send(defaultPointFrame(c.id, slot, 1));
  c.defaultPoint = slot;
  ctx.saves.saveSoon(c);
  s.send(defaultPointFrame(c.id, slot));
}

/** At once and free; the client names only the slot, never a place. */
export async function toPoint(ctx: ServerContext, s: GameSession, slot: number): Promise<void> {
  const to = s.char?.points[slot];
  const why = !to
    ? "closed"
    : !withinLimit(s, "point.travel", TRAVELS)
      ? "wait"
      : await spaceGatesOf(ctx).take(s, to.mapId, { x: (to.tileX + 0.5) * CELL, y: (to.tileY + 0.5) * CELL }, true);
  if (why) s.send(encodeGateNews({ t: "refused", why }));
}
