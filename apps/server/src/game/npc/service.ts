import type { Frame } from "@laxelore/protocol/framing.js";
import { encodePromote, promotedClass } from "@laxelore/protocol/promotion.js";
import type { ItemSlot } from "@laxelore/protocol/item-codec.js";
import type { ServerContext } from "../../core/context.js";
import type { CharacterTx } from "../../core/saves.js";
import type { GameSession } from "../../core/session.js";
import { MAX_EXP } from "../../core/stats.js";
import { combatOf } from "../combat/index.js";
import { NpcObject, worldOf, type WorldService } from "../world/index.js";
import { Box, Container, type Change } from "./bag.js";
import { NpcData, type NpcInfo } from "./data.js";
import { charUi, exp, level, skillBook } from "./wire.js";
import type { Item } from "@laxelore/protocol/item-codec.js";

export const REACH = 300;
const STAT_POINTS_PER_LEVEL = 5;
const SKILL_POINTS_PER_LEVEL = 1;
const SOLD_MAX = 50;

export interface Sold {
  item: Item;
  price: number;
}

export interface QuestState {
  state: number;
  progress: number[];
}

export interface NpcSession {
  sold: Map<number, Sold[]>;
  storageNpc: number;
  quests: Map<number, QuestState> | undefined;
  bounties: { day: number; offered: number[] } | undefined;
  /** The bounties this client was told of; it cannot be made to forget one. */
  toldBounties: Set<number>;
}

export interface NearNpc {
  objectId: number;
  info: NpcInfo;
}

/** One economy operation: everything inside goes through `db`, the outer connection would deadlock. */
export interface Op extends CharacterTx {
  readonly s: GameSession;
  readonly data: NpcData;
}

export class NpcService {
  readonly ctx: ServerContext;
  readonly world: WorldService;
  private data: Promise<NpcData> | undefined;
  private warned = false;

  constructor(ctx: ServerContext) {
    this.ctx = ctx;
    this.world = worldOf(ctx);
  }

  tables(): Promise<NpcData> {
    return (this.data ??= NpcData.load(this.ctx.db).catch((e: unknown) => {
      if (!this.warned) console.error("[npc] data unavailable:", e instanceof Error ? e.message : e);
      this.warned = true;
      this.data = undefined;
      return new NpcData();
    }));
  }

  reload(): void {
    this.data = undefined;
  }

  session(s: GameSession): NpcSession {
    return s.state<NpcSession>("npc", () => ({ sold: new Map(), storageNpc: 0, quests: undefined, bounties: undefined, toldBounties: new Set() }));
  }

  async transact(s: GameSession, work: (op: Op) => Promise<Frame[]>): Promise<Frame[]> {
    const data = await this.tables();
    return this.ctx.saves.transact(s.char!, (t) => work({ ...t, s, data }));
  }

  open(op: Op, box: number): Promise<Container> {
    return Container.open(op.db, op.c.id, box);
  }

  async near(s: GameSession, objectId: number, reach = REACH): Promise<NearNpc | undefined> {
    const o = this.world.object(objectId);
    const me = this.world.standing(s);
    if (!(o instanceof NpcObject) || !me || o.mapId !== me.mapId) return undefined;
    const now = this.world.now();
    const a = o.at(now);
    const b = me.at(now);
    if (Math.hypot(a.x - b.x, a.y - b.y) > reach) return undefined;
    const info = (await this.tables()).npcs.get(o.templateId);
    return info && { objectId, info };
  }

  /** For messages that name an NPC by template: is any of that kind in reach? */
  nearTemplate(s: GameSession, templateId: number, reach = REACH): boolean {
    const me = this.world.standing(s);
    const here = me && this.world.loaded(me.mapId);
    if (!here) return false;
    const now = this.world.now();
    const b = me.at(now);
    return [...here.objects.values()].some((o) => {
      if (!(o instanceof NpcObject) || o.templateId !== templateId) return false;
      const a = o.at(now);
      return Math.hypot(a.x - b.x, a.y - b.y) <= reach;
    });
  }

  async weight(op: Op, bag?: Container): Promise<number> {
    const b = bag ?? (await this.open(op, Box.bag));
    const e = await this.open(op, Box.equipment);
    return b.weight(op.data) + e.weight(op.data);
  }

  async charUi(op: Op, bag?: Container): Promise<Frame> {
    const { c } = op;
    const derived = this.ctx.rules.deriveStats(c);
    const weight = await this.weight(op, bag);
    return charUi({ c, derived, weight, hp: Math.min(c.hp, derived.maxHp), mp: Math.min(c.mp, derived.maxMp) });
  }

  async gainExp(op: Op, amount: number): Promise<Frame[]> {
    const { s, c, data } = op;
    if (amount <= 0) return [];
    c.exp = Math.min(MAX_EXP, c.exp + amount);
    const out = [exp(c.id, c.exp)];
    const next = data.levelFor(c.exp);
    if (next <= c.level) return out;
    const gained = next - c.level;
    const wasClass = c.classId;
    c.level = next;
    c.classId = promotedClass(c.classId, next);
    c.statPoints += STAT_POINTS_PER_LEVEL * gained;
    c.skillPoints += SKILL_POINTS_PER_LEVEL * gained;
    const d = this.ctx.rules.deriveStats(c);
    const healed = c.hp > 0 ? { ...c, hp: d.maxHp, mp: d.maxMp } : c;
    out.push(level(c.id, c.level, c.exp, c.statPoints), await this.charUi({ ...op, c: healed }), skillBook(c.id, c.skills, c.skillPoints));
    if (c.classId !== wasClass) out.push(encodePromote(c.id, c.classId));
    op.onCommit(() => {
      // Healed on the live row, not the draft: who died meanwhile stays dead, with HP it could not revive.
      if (s.char && s.char.hp > 0) combatOf(this.ctx).setVitals(s, d.maxHp, d.maxMp, false);
      const me = this.world.playerOf(s);
      if (!me) return;
      Object.assign(me.look, { classId: c.classId, level: c.level });
      this.world.emit(me, level(c.id, c.level));
    });
    return out;
  }

  remember(s: GameSession, npcObject: number, sold: Sold): void {
    const list = this.session(s).sold.get(npcObject) ?? [];
    list.push(sold);
    if (list.length > SOLD_MAX) list.shift();
    this.session(s).sold.set(npcObject, list);
  }
}

export const own = (s: GameSession, box: number, c: Change): ItemSlot => ({ owner: s.charId, container: box, slot: c.slot, item: c.item });

const services = new WeakMap<ServerContext, NpcService>();

export function npcOf(ctx: ServerContext): NpcService {
  let n = services.get(ctx);
  if (!n) services.set(ctx, (n = new NpcService(ctx)));
  return n;
}
