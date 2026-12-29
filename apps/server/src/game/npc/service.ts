import type { Frame } from "@laxelore/protocol/framing.js";
import type { ItemSlot } from "@laxelore/protocol/item-codec.js";
import type { ServerContext } from "../../core/context.js";
import type { GameSession } from "../../core/session.js";
import { saveCharacter } from "../../core/characters.js";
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
}

export interface NearNpc {
  objectId: number;
  info: NpcInfo;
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
    return s.state<NpcSession>("npc", () => ({ sold: new Map(), storageNpc: 0, quests: undefined }));
  }

  open(s: GameSession, box: number): Promise<Container> {
    return Container.open(this.ctx.db, s.charId, box);
  }

  async near(s: GameSession, objectId: number, reach = REACH): Promise<NearNpc | undefined> {
    const o = this.world.object(objectId);
    const me = this.world.playerOf(s);
    if (!(o instanceof NpcObject) || !me || o.mapId !== me.mapId) return undefined;
    const now = this.world.now();
    const a = o.at(now);
    const b = me.at(now);
    if (Math.hypot(a.x - b.x, a.y - b.y) > reach) return undefined;
    const info = (await this.tables()).npcs.get(o.templateId);
    return info && { objectId, info };
  }

  async weight(s: GameSession, bag?: Container): Promise<number> {
    const data = await this.tables();
    const [b, e] = await Promise.all([bag ?? this.open(s, Box.bag), this.open(s, Box.equipment)]);
    return b.weight(data) + e.weight(data);
  }

  async charUi(s: GameSession, bag?: Container): Promise<Frame> {
    const c = s.char!;
    const derived = this.ctx.rules.deriveStats(c);
    const weight = await this.weight(s, bag);
    return charUi({ c, derived, weight, hp: Math.min(c.hp, derived.maxHp), mp: Math.min(c.mp, derived.maxMp) });
  }

  async gainExp(s: GameSession, amount: number): Promise<Frame[]> {
    const c = s.char!;
    if (amount <= 0) return [];
    const data = await this.tables();
    c.exp += amount;
    const out = [exp(c.id, c.exp)];
    const next = data.levelFor(c.exp);
    if (next <= c.level) return out;
    const gained = next - c.level;
    c.level = next;
    c.statPoints += STAT_POINTS_PER_LEVEL * gained;
    c.skillPoints += SKILL_POINTS_PER_LEVEL * gained;
    const d = this.ctx.rules.deriveStats(c);
    c.hp = d.maxHp;
    c.mp = d.maxMp;
    out.push(level(c.id, c.level, c.exp, c.statPoints), await this.charUi(s), skillBook(c.id, c.skills, c.skillPoints));
    const me = this.world.playerOf(s);
    if (me) this.world.emit(me, level(c.id, c.level));
    return out;
  }

  async save(s: GameSession): Promise<void> {
    if (s.char) await saveCharacter(this.ctx.db, s.char);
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
