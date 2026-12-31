import { and, asc, eq, sql } from "drizzle-orm";
import {
  FRIENDS_MAX,
  FRIEND_NAME_BYTES,
  FriendRequest,
  FriendStatus,
  type FriendChangeCode,
  type FriendStatusName,
  type FriendView,
} from "@laxelore/protocol/friends.js";
import type { RequestReply } from "@laxelore/protocol/party.js";
import type { ServerContext } from "../../core/context.js";
import { withinLimit } from "../../core/rate.js";
import { characters } from "../../core/schema.js";
import type { GameSession } from "../../core/session.js";
import { clean } from "../../core/text.js";
import { ADDS, Kind, NEWS_MS } from "./data.js";
import { characterRelations } from "./schema.js";
import { listFrame, refusedFrame, updateFrame } from "./wire.js";

interface Relation {
  kind: number;
  /** As the client was last told. */
  told: FriendView;
}

interface Entry {
  s: GameSession;
  /** Starts anew with each login. */
  status: FriendStatusName;
  /** By the other's character id. */
  relations: Map<number, Relation>;
}

const STATUS_BY_CODE = new Map(Object.entries(FriendStatus).map(([name, code]) => [code as number, name as FriendStatusName]));
const ADDED = { [Kind.friend]: "added", [Kind.blocked]: "blocked" } as const;
const REMOVED: Record<number, "removed" | "unblocked"> = { [Kind.friend]: "removed", [Kind.blocked]: "unblocked" };

const OTHER = { key: characters.id, name: characters.name, level: characters.level, classId: characters.classId };
const offline = (o: Pick<FriendView, "key" | "name" | "level" | "classId">): FriendView => ({ ...o, mapId: 0, status: "online" });

/** One way, like following somebody: the other one is not asked, and gets out of it by blocking. */
export class FriendService {
  private readonly ctx: ServerContext;
  /** By character id; only who is in the world. */
  private readonly online = new Map<number, Entry>();
  private nextNews = 0;

  constructor(ctx: ServerContext) {
    this.ctx = ctx;
  }

  /** Whether `ownerId`, who is online, has blocked `otherId`. */
  blocks(ownerId: number, otherId: number): boolean {
    return this.online.get(ownerId)?.relations.get(otherId)?.kind === Kind.blocked;
  }

  /** The same for an owner who may be offline. */
  async hasBlocked(ownerId: number, otherId: number): Promise<boolean> {
    const { characterId, otherId: other, kind } = characterRelations;
    const [row] = await this.ctx.db.select({ kind }).from(characterRelations).where(and(eq(characterId, ownerId), eq(other, otherId)));
    return row?.kind === Kind.blocked;
  }

  async enter(s: GameSession): Promise<void> {
    const rows = await this.ctx.db
      .select({ kind: characterRelations.kind, other: OTHER })
      .from(characterRelations)
      .innerJoin(characters, eq(characters.id, characterRelations.otherId))
      .where(eq(characterRelations.characterId, s.charId))
      .orderBy(asc(characterRelations.createdAt), asc(characterRelations.otherId));
    const relations = new Map(rows.map(({ kind, other }) => [other.key, { kind, told: this.view(s.charId, kind, offline(other)) }]));
    this.online.set(s.charId, { s, status: "online", relations });
    const of = (kind: number): FriendView[] => [...relations.values()].filter((r) => r.kind === kind).map((r) => r.told);
    s.send(listFrame(s.charId, of(Kind.friend), of(Kind.blocked), this.ctx.enc));
  }

  leave(s: GameSession): void {
    if (this.online.get(s.charId)?.s === s) this.online.delete(s.charId);
  }

  /** Before a character is deleted; its rows go with it. */
  forget(charId: number): void {
    for (const e of this.online.values()) {
      const gone = e.relations.get(charId);
      if (!gone) continue;
      e.relations.delete(charId);
      this.tell(e.s, REMOVED[gone.kind]!, gone.told);
    }
  }

  /** Logins, logouts and blocks need no message of their own: they show here as a changed view. */
  tick(now: number): void {
    if (now < this.nextNews) return;
    this.nextNews = now + NEWS_MS;
    for (const [id, { s, relations }] of this.online) {
      for (const r of relations.values()) {
        const view = this.view(id, r.kind, r.told);
        if (JSON.stringify(view) === JSON.stringify(r.told)) continue;
        r.told = view;
        this.tell(s, "updated", view);
      }
    }
  }

  async request(s: GameSession, q: RequestReply): Promise<void> {
    if (!(await this.apply(s, q))) s.send(refusedFrame(s.charId, q, this.ctx.enc));
  }

  private async apply(s: GameSession, q: RequestReply): Promise<boolean> {
    const me = this.online.get(s.charId);
    if (!me) return false;
    switch (q.subtype) {
      case FriendRequest.friendStatus:
        me.status = STATUS_BY_CODE.get(q.arg) ?? me.status;
        return true;
      case FriendRequest.friendAdd:
        return this.add(me, q.nameB, Kind.friend);
      case FriendRequest.blockAdd:
        return this.add(me, q.nameB, Kind.blocked);
      case FriendRequest.friendRemove:
        return this.remove(me, q.keyB, Kind.friend);
      case FriendRequest.blockRemove:
        return this.remove(me, q.keyB, Kind.blocked);
      default:
        return false;
    }
  }

  private async add({ s, relations }: Entry, asked: string, kind: 1 | 2): Promise<boolean> {
    const { db, enc } = this.ctx;
    const name = clean(asked);
    if (!name || enc.encode(name).length > FRIEND_NAME_BYTES || !withinLimit(s, "friends.add", ADDS)) return false;
    if ([...relations.values()].filter((r) => r.kind === kind).length >= FRIENDS_MAX) return false;
    const [other] = await db.select(OTHER).from(characters).where(sql`lower(${characters.name}) = lower(${name})`).limit(1);
    const before = other && relations.get(other.key);
    if (!other || other.key === s.charId || before?.kind === kind) return false;
    const createdAt = new Date();
    await db
      .insert(characterRelations)
      .values({ characterId: s.charId, otherId: other.key, kind, createdAt })
      .onConflictDoUpdate({ target: [characterRelations.characterId, characterRelations.otherId], set: { kind, createdAt } });
    if (before) this.tell(s, REMOVED[before.kind]!, before.told);
    const told = this.view(s.charId, kind, offline(other));
    relations.set(other.key, { kind, told });
    this.tell(s, ADDED[kind], told);
    return true;
  }

  private async remove({ s, relations }: Entry, otherId: number, kind: number): Promise<boolean> {
    const gone = relations.get(otherId);
    if (gone?.kind !== kind) return false;
    await this.ctx.db
      .delete(characterRelations)
      .where(and(eq(characterRelations.characterId, s.charId), eq(characterRelations.otherId, otherId)));
    relations.delete(otherId);
    this.tell(s, REMOVED[kind]!, gone.told);
    return true;
  }

  /** What `viewerId` may know: whoever is blocked, or has blocked the viewer, is offline. */
  private view(viewerId: number, kind: number, known: FriendView): FriendView {
    const other = this.online.get(known.key);
    const c = other?.s.char;
    if (!other || !c || kind !== Kind.friend || this.blocks(known.key, viewerId)) return offline(known);
    return { key: c.id, name: c.name, level: c.level, classId: c.classId, mapId: c.mapId, status: other.status };
  }

  private tell(s: GameSession, change: keyof typeof FriendChangeCode, f: FriendView): void {
    s.send(updateFrame(s.charId, change, f, this.ctx.enc));
  }
}

const services = new WeakMap<ServerContext, FriendService>();

export function friendsOf(ctx: ServerContext): FriendService {
  let f = services.get(ctx);
  if (!f) services.set(ctx, (f = new FriendService(ctx)));
  return f;
}
