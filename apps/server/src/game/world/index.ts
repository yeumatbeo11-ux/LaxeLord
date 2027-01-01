import type { Reader } from "@laxelore/protocol/reader.js";
import type { Frame } from "@laxelore/protocol/framing.js";
import { ClientMessage, SPACE_GATE } from "@laxelore/protocol/ids.js";
import { decodeGateTravel } from "@laxelore/protocol/space-gate.js";
import type { ServerContext } from "../../core/context.js";
import type { GameSession } from "../../core/session.js";
import { changeMotion, errorCode, hpMp } from "../../core/wire.js";
import { gateBetween, gatePlace, gateShift, applyShift } from "./gates.js";
import { CELL, NpcObject } from "./objects.js";
import { worldOf, type Viewer, type WorldService } from "./service.js";
import { chooseRise, toPoint, visit } from "./return-points.js";
import { spaceGatesOf } from "./space-gates.js";
import { WarpKind, WorldMessage, gateFrame, isCopy, moneyFrame, warpFrame, type XY } from "./wire.js";

export { worldOf, WorldService } from "./service.js";
export { isOffGround, type MapData } from "./data.js";
export { spaceGatesOf } from "./space-gates.js";
export { baseMap, type XY } from "./wire.js";
export { checkCustomMaps, customMaps } from "./custom-maps.js";
export { mapAdditions } from "./map-additions.js";
export { checkSpawnOverrides, withOverrides } from "./custom-spawns.js";
export { SPAWN_EDITOR_PATH, handleSpawnEditor } from "./spawn-editor.js";
export { Kind, MonsterObject, NpcObject, NodeObject, GroundObject, PlayerObject, MapObject } from "./objects.js";

const LINKED = 1;
const UNLINKED = 2;
const REFUSED = 0;
const PORTAL_REACH = 30;
/** In cells. The client gives up the next map beyond 63 (UNASK_FAR in its onward.ts), so it never crosses from farther. */
const GATE_REACH = 70;

export function register(ctx: ServerContext): void {
  const w = worldOf(ctx);
  const gates = spaceGatesOf(ctx);

  ctx.onEnterWorld((s) => w.enter(s));
  ctx.onEnterWorld((s) => gates.enter(s));
  ctx.onEnterWorld((s) => visit(ctx, s));
  ctx.onLeaveWorld((s) => gates.leave(s));
  ctx.onLeaveWorld((s) => w.leave(s));
  ctx.onTick((_dt, now) => w.tick(now));
  ctx.onTick((_dt, now) => gates.tick(now));

  ctx.on(SPACE_GATE, async (s, r) => {
    const to = decodeGateTravel(r);
    if (to === 0) gates.stop(s, "stopped");
    else await gates.travel(s, to);
  });
  ctx.on(WorldMessage.warpToPoint, (s, r) => toPoint(ctx, s, r.u8(24)));
  ctx.on(WorldMessage.defaultPoint, (s, r) => chooseRise(ctx, s, r.u8(24)));

  const inWorld = (s: GameSession): Viewer | undefined => {
    const v = w.viewer(s);
    return v && !v.travel ? v : undefined;
  };

  const dead = (s: GameSession): boolean => (s.char?.hp ?? 0) <= 0;

  const relayMove = (s: GameSession, r: Reader, f: Frame): void => {
    const v = inWorld(s);
    const here = v && w.loaded(v.player.mapId);
    if (!v || !here || f.body.length < 52 || dead(s)) return;
    const to = { x: r.f32(16), y: r.f32(20) };
    const at = { x: r.f32(32), y: r.f32(36) };
    if (![to.x, to.y, at.x, at.y].every(Number.isFinite) || !here.inside(at) || !here.inside(to)) return;
    const now = w.now();
    const p = v.player;
    // Its client stands still by itself; what it walked before it knew is within the slack afterwards.
    if (p.rooted(now)) return;
    if (!p.claim(to, now, at)) return w.putBack(v, at, now);
    here.resector(p, now);
    if (s.char && !isCopy(p.mapId)) Object.assign(s.char, { x: at.x, y: at.y });
    const body = f.body.slice();
    new DataView(body.buffer).setUint32(4, p.id, true);
    w.emit(p, { id: f.id, body }, { except: s });
  };
  ctx.on(ClientMessage.SetTargetPos, relayMove);
  ctx.on(ClientMessage.SetJump, relayMove);

  ctx.on(ClientMessage.ChangeMotion, (s, r) => {
    const v = inWorld(s);
    if (!v) return;
    const { look } = v.player;
    w.emit(v.player, changeMotion(v.player.id, r.u8(16), look.moveSpeed, look.attackSpeed), { self: true });
  });

  ctx.on(WorldMessage.gates, async (s, r) => {
    const v = inWorld(s);
    if (!v) return;
    const target = r.u32(16);
    const id = v.player.id;
    if (target === 0) {
      v.link = 0;
      s.sendAll([gateFrame(WorldMessage.gates, id, 0, UNLINKED), ...w.refresh(v, w.now())]);
      return;
    }
    if (!gateBetween(v.player.mapId, target) || !(await w.map(target))) {
      s.send(gateFrame(WorldMessage.gates, id, target, REFUSED));
      return;
    }
    v.link = target;
    s.send(gateFrame(WorldMessage.gates, id, target, LINKED));
  });

  ctx.on(WorldMessage.cross, async (s, r) => {
    const v = inWorld(s);
    if (!v) return;
    const target = r.u32(16);
    const from = v.player.mapId;
    const gate = gateBetween(from, target);
    const shift = gate && gateShift(gate);
    const spot = v.player.at(w.now());
    const place = gate && gatePlace(gate);
    const near = place && Math.hypot(spot.x - place.x, spot.y - place.y) <= GATE_REACH * CELL;
    if (!shift || !near || !(await w.map(target)) || dead(s)) {
      s.send(gateFrame(WorldMessage.cross, v.player.id, target, 1));
      return;
    }
    const now = w.now();
    const at = v.player.at(now);
    w.detach(v.player);
    await w.attach(v, target, applyShift(shift, at.x, at.y), now);
    v.link = from;
    if (s.char) ctx.saves.saveSoon(s.char);
    s.sendAll([gateFrame(WorldMessage.cross, v.player.id, target, 0), ...w.snapshot(v, now)]);
    await visit(ctx, s);
  });

  ctx.on(ClientMessage.Warp, async (s, r) => {
    const v = w.viewer(s);
    if (!v || !s.char) return false;
    const kind = r.u16(26);
    if (kind === WarpKind.portal && !v.travel) return portal(w, s, v, r.u16(22), r.u16(24));
    if (kind === WarpKind.loaded && v.travel) return arrive(w, s, v);
    return false;
  });
}

async function portal(w: WorldService, s: GameSession, v: Viewer, fromId: number, toId: number): Promise<boolean> {
  const c = s.char!;
  const [src, dst] = await Promise.all([w.portal(fromId), w.portal(toId)]);
  const price = src?.destinations.find(([id]) => id === toId)?.[1];
  const here = w.loaded(v.player.mapId);
  const now = w.now();
  const refuse = (): true => {
    s.send(errorCode(v.player.id, WorldMessage.warp, 1));
    return true;
  };
  if (!src || !dst || price === undefined || !here || src.mapId !== here.id) return refuse();
  // Loaded before paying: from the debit to the arrival nothing waits, so no save sees one without the other.
  if (!(await w.map(dst.mapId))) return refuse();
  const at = v.player.at(now);
  const npc = [...here.objects.values()].find((o) => o instanceof NpcObject && o.templateId === src.npcId);
  const anchor: XY = npc ? npc.at(now) : { x: src.at[0]! * CELL, y: src.at[1]! * CELL };
  if (Math.hypot(at.x - anchor.x, at.y - anchor.y) > PORTAL_REACH * CELL || c.money < price || c.hp <= 0) return refuse();
  c.money -= price;
  const to = { x: dst.at[0]! * CELL, y: dst.at[1]! * CELL };
  if (!(await w.teleport(s, dst.mapId, to, [moneyFrame(v.player.id, c.money)]))) {
    c.money += price;
    return refuse();
  }
  return true;
}

async function arrive(w: WorldService, s: GameSession, v: Viewer): Promise<boolean> {
  const t = v.travel!;
  const now = w.now();
  const there = await w.attach(v, t.mapId, { x: t.x, y: t.y }, now);
  v.travel = undefined;
  if (!there) return true;
  const c = s.char!;
  const d = w.ctx.rules.deriveStats(c);
  s.sendAll([
    warpFrame(v.player.id, Math.floor(t.x / CELL), Math.floor(t.y / CELL), WarpKind.loaded, t.mapId),
    hpMp(v.player.id, Math.min(c.hp, d.maxHp), Math.min(c.mp, d.maxMp), d.maxHp, d.maxMp),
    ...v.player.also.values(),
    ...w.snapshot(v, now),
  ]);
  await visit(w.ctx, s);
  return true;
}
