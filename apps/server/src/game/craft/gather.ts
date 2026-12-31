import type { ServerContext } from "../../core/context.js";
import type { GameSession } from "../../core/session.js";
import { errorCode } from "../../core/wire.js";
import { mountsOf } from "../mounts/service.js";
import { Box, Container } from "../npc/bag.js";
import { recount } from "../npc/quests.js";
import { npcOf, own } from "../npc/service.js";
import { itemUpdate } from "../npc/wire.js";
import { CELL, NodeObject } from "../world/objects.js";
import { worldOf } from "../world/service.js";
import type { XY } from "../world/wire.js";
import { GATHER_REACH, ODDS, REGROW_MS, craftData } from "./data.js";
import { CraftMessage, CraftOp, collectReply, collectedFrame } from "./wire.js";

/** Codes the client's refusalText knows; anything else reads "not now". */
const Err = { tooFar: 40, gone: 54, level: 70, noRoom: 123, notNow: 125 } as const;
/** As for mounts: the client stops walking as it asks, and that arrives a little later. */
const STILL = 2 * CELL;

interface Gathering {
  node: NodeObject;
  productId: number;
  at: XY;
  until: number;
}

const far = (a: XY, b: XY, most: number): boolean => Math.hypot(a.x - b.x, a.y - b.y) > most;

export class Gatherers {
  private readonly ctx: ServerContext;
  private readonly busy = new Map<GameSession, Gathering>();
  private regrowing: { node: NodeObject; at: number }[] = [];

  constructor(ctx: ServerContext) {
    this.ctx = ctx;
  }

  async begin(s: GameSession, objectId: number): Promise<void> {
    const w = worldOf(this.ctx);
    const node = w.object(objectId);
    const rule = node instanceof NodeObject ? (await craftData(this.ctx)).nodes.get(node.templateId) : undefined;
    const data = await npcOf(this.ctx).tables();
    const room = rule ? (await Container.open(this.ctx.db, s.charId, Box.bag)).room(rule.productId, data) : 0;
    const p = w.standing(s);
    const now = w.now();
    const why = (): number => {
      if (!p || !rule || w.object(objectId) !== node || node?.mapId !== p.mapId) return Err.gone;
      if (this.busy.has(s) || s.char!.hp <= 0) return Err.notNow;
      if (far(p.at(now), node.at(now), GATHER_REACH)) return Err.tooFar;
      if (s.char!.level < rule.level) return Err.level;
      return room < 1 ? Err.noRoom : 0;
    };
    const error = why();
    // The first ends the client's waiting without a word, the second says why.
    if (error) return s.sendAll([collectReply(s.charId, objectId, error), errorCode(s.charId, CraftMessage.collect, error)]);
    mountsOf(this.ctx).end(s, "busy");
    this.busy.set(s, { node: node as NodeObject, productId: rule!.productId, at: p!.at(now), until: now + rule!.castMs });
    w.emit(p!, collectReply(p!.id, objectId), { self: true });
  }

  stop(s: GameSession): void {
    if (this.busy.delete(s)) this.tell(s, false);
  }

  leave(s: GameSession): void {
    this.busy.delete(s);
  }

  tick(now: number): void {
    const w = worldOf(this.ctx);
    for (const [s, g] of this.busy) {
      const p = w.standing(s);
      if (!p || p.mapId !== g.node.mapId || far(p.at(now), g.at, STILL)) this.stop(s);
      else if (now >= g.until) {
        this.busy.delete(s);
        void this.finish(s, g, now);
      }
    }
    const grown = this.regrowing.filter((r) => now >= r.at);
    if (!grown.length) return;
    this.regrowing = this.regrowing.filter((r) => now < r.at);
    for (const { node } of grown) w.loaded(node.mapId)?.add(node, now);
  }

  private async finish(s: GameSession, { node, productId }: Gathering, now: number): Promise<void> {
    const w = worldOf(this.ctx);
    // Another player may have been faster.
    if (w.object(node.id) !== node || w.rng() >= ODDS.gather) return this.tell(s, false);
    // Taken before anything waits, so it is gathered once.
    w.removeObject(node);
    const [least, most] = ODDS.gatherCount;
    const got = await this.give(s, productId, least + Math.floor(w.rng() * (most - least + 1))).catch((e: unknown) => {
      console.error("[craft] gather:", e);
      return false;
    });
    this.regrowing.push({ node, at: got ? now + REGROW_MS : now });
    this.tell(s, got);
  }

  private async give(s: GameSession, itemId: number, count: number): Promise<boolean> {
    const n = npcOf(this.ctx);
    const frames = await n.transact(s, async (op) => {
      const bag = await n.open(op, Box.bag);
      const changes = await bag.add(itemId, count, op.data);
      if (!changes) return [];
      return [
        ...changes.map((ch) => itemUpdate(s.charId, CraftOp.collected, undefined, own(s, Box.bag, ch))),
        await n.charUi(op, bag),
        ...(await recount(n, op, bag)),
      ];
    });
    s.sendAll(frames);
    return frames.length > 0;
  }

  private tell(s: GameSession, success: boolean): void {
    const w = worldOf(this.ctx);
    const p = w.playerOf(s);
    if (p) w.emit(p, collectedFrame(p.id, success), { self: true });
  }
}

const services = new WeakMap<ServerContext, Gatherers>();

export function gatherersOf(ctx: ServerContext): Gatherers {
  let g = services.get(ctx);
  if (!g) services.set(ctx, (g = new Gatherers(ctx)));
  return g;
}
