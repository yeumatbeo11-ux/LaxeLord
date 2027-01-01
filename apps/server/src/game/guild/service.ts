import { asc, eq } from "drizzle-orm";
import {
  GUILD_MAX,
  GUILD_MEMBER_NAME,
  GUILD_NAME,
  GUILD_NOTICES,
  GUILD_NOTICE_CHARS,
  GUILD_RANKS,
  GUILD_RANK_NAME_CHARS,
  GUILD_TITLE_CHARS,
  encodeGuildMessage,
  fitsName,
  guildInviteText,
  hasRight,
  mayChange,
  type GuildInfoMember,
  type GuildMember,
  type GuildRequest,
} from "@laxelore/protocol/guild.js";
import type { ServerContext } from "../../core/context.js";
import { withinLimit } from "../../core/rate.js";
import { characters } from "../../core/schema.js";
import type { GameSession } from "../../core/session.js";
import { clean } from "../../core/text.js";
import { announce } from "../../core/wire.js";
import { friendsOf } from "../friends/index.js";
import { worldOf } from "../world/service.js";
import { moneyFrame } from "../world/wire.js";
import {
  ALL_RIGHTS,
  BLESSING,
  CHANGES,
  FIRST_RIGHTS,
  FORMER_MASTER_RANK,
  FOUNDING,
  INVITES,
  INVITE_MS,
  NEWS_MS,
  NEW_MEMBER_RANK,
  TEXT,
  today,
} from "./data.js";
import { guildBossDays, guildMembers, guilds } from "./schema.js";
import { infoFrame, notFoundedFrame, outFrame } from "./wire.js";

const COMMAND = /^\.(ginvite|gaccept|gkick|gnotice)(?:\s+(.*))?$/isu;
const NAME = /^[\p{L}\p{Nd}]+(?: [\p{L}\p{Nd}]+)*$/u;

/** `key` is the character's id, as everywhere in the client. */
interface Member extends GuildMember, Pick<GuildInfoMember, "name" | "classId" | "level" | "mapId"> {
  /** Undefined while offline; `level`, `classId` and `mapId` are then the last known ones. */
  session: GameSession | undefined;
}

export interface Guild {
  id: number;
  name: string;
  names: string[];
  rights: number[];
  notices: string[];
  bossDay: number;
  /** In the order they joined. */
  members: Member[];
  /** The roster as the members were last told. */
  told: string;
}

interface Invite {
  from: GameSession;
  guildId: number;
  until: number;
}

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
const tooLong = (text: string, most: number): boolean => [...text].length > most;
const replaced = <T>(list: T[], at: number, value: T): T[] => list.map((old, i) => (i === at ? value : old));

/** All guilds are in memory; every change is written to the DB first. */
export class GuildService {
  readonly ctx: ServerContext;
  private readonly guilds = new Map<number, Guild>();
  /** By character id. */
  private readonly byMember = new Map<number, Guild>();
  /** By character id: the day on which a boss it fought was last slain. */
  private readonly bossDays = new Map<number, number>();
  /** By who was asked; one open invitation each. */
  private readonly invites = new Map<number, Invite>();
  private queue: Promise<unknown> = Promise.resolve();
  private nextNews = 0;

  constructor(ctx: ServerContext) {
    this.ctx = ctx;
  }

  async load(): Promise<void> {
    const { db } = this.ctx;
    for (const { id, name, names, rights, notices, bossDay } of await db.select().from(guilds)) {
      this.guilds.set(id, { id, name, names, rights, notices, bossDay, members: [], told: "" });
    }
    const rows = await db
      .select({
        guildId: guildMembers.guildId,
        key: guildMembers.characterId,
        rank: guildMembers.rank,
        title: guildMembers.title,
        name: characters.name,
        classId: characters.classId,
        level: characters.level,
        mapId: characters.mapId,
      })
      .from(guildMembers)
      .innerJoin(characters, eq(characters.id, guildMembers.characterId))
      .orderBy(asc(guildMembers.joinedAt), asc(guildMembers.characterId));
    for (const { guildId, ...member } of rows) this.add(this.guilds.get(guildId)!, { ...member, session: undefined });
    for (const { characterId, day } of await db.select().from(guildBossDays)) this.bossDays.set(characterId, day);
  }

  of(charId: number): Guild | undefined {
    return this.byMember.get(charId);
  }

  /** Everybody of the guild who is online, `s` too; undefined without a guild. */
  online(s: GameSession): GameSession[] | undefined {
    return this.of(s.charId)?.members.flatMap((m) => m.session ?? []);
  }

  /** Times the exp and gold of the character's kills: only for who fought the guild's last boss. */
  blessing(charId: number): number {
    const guild = this.of(charId);
    return guild && today() <= guild.bossDay + 1 && this.bossDays.get(charId) === guild.bossDay ? BLESSING : 1;
  }

  foughtToday(charId: number): boolean {
    return this.bossDays.get(charId) === today();
  }

  /** Its boss is slain: no other one today for the guild and those who fought it, and their blessing begins. All of it or nothing. */
  bossSlain(guild: Guild, fighters: ReadonlySet<number>): Promise<void> {
    const day = today();
    return this.change(async () => {
      const rows = [...fighters].map((characterId) => ({ characterId, day }));
      await this.ctx.db.transaction(async (tx) => {
        await tx.update(guilds).set({ bossDay: day }).where(eq(guilds.id, guild.id));
        if (rows.length) await tx.insert(guildBossDays).values(rows).onConflictDoUpdate({ target: guildBossDays.characterId, set: { day } });
      });
      guild.bossDay = day;
      for (const { characterId } of rows) this.bossDays.set(characterId, day);
    });
  }

  /** Who reads what `s` says to its guild; undefined when it may not. */
  listeners(s: GameSession): GameSession[] | undefined {
    const guild = this.of(s.charId);
    if (!guild || !hasRight(guild, s.charId, "talk")) return undefined;
    // The speaker's client shows its own line only when it comes back.
    return guild.members.flatMap((m) => (m.session && (m.session === s || hasRight(guild, m.key, "listen")) ? m.session : []));
  }

  /** Runs one of the client's chat commands and returns the answer, "" for none; undefined when it is not one of the guild's. */
  async command(s: GameSession, text: string): Promise<string | undefined> {
    const [, word = "", argument = ""] = COMMAND.exec(text) ?? [];
    switch (word.toLowerCase()) {
      case "ginvite":
        return this.change(async () => this.invite(s, argument));
      case "gaccept":
        return this.change(() => this.accept(s));
      case "gkick":
        return this.change(() => this.kick(s, argument));
      case "gnotice":
        return this.change(() => this.apply(s, { op: "notice", n: 1, text: argument }));
      default:
        return undefined;
    }
  }

  async request(s: GameSession, q: GuildRequest): Promise<void> {
    const answer = await this.change(async () => {
      if (q.op !== "found") return withinLimit(s, "guild.change", CHANGES) ? this.apply(s, q) : TEXT.notNow;
      const refused = await this.found(s, clean(q.text));
      if (refused) s.send(notFoundedFrame(s.charId, this.ctx.enc));
      return refused;
    });
    if (answer) this.tell(s, answer);
  }

  /** The master leaving disbands the guild: the client has one message for both and asks for the guild's name first. */
  async quit(s: GameSession, guildId: number): Promise<void> {
    await this.change(async () => {
      const guild = this.of(s.charId);
      const me = guild?.members.find((m) => m.key === s.charId);
      if (!guild || !me || guild.id !== guildId) return this.tell(s, TEXT.noGuild);
      if (me.rank === 0) return this.disband(guild);
      await this.remove(guild, me, TEXT.leftBy(me.name));
    });
  }

  /** Before a character is deleted. A master's guild goes to the highest rank, among equals to who joined first. */
  forget(charId: number): Promise<void> {
    return this.change(async () => {
      const guild = this.of(charId);
      const gone = guild?.members.find((m) => m.key === charId);
      if (!guild || !gone) return;
      if (gone.rank === 0) {
        const [heir] = guild.members.filter((m) => m !== gone).sort((a, b) => a.rank - b.rank);
        if (!heir) return this.disband(guild);
        await this.handOver(guild, gone, heir);
      }
      await this.remove(guild, gone, TEXT.leftBy(gone.name));
    });
  }

  enter(s: GameSession): void {
    const guild = this.of(s.charId);
    const me = guild?.members.find((m) => m.key === s.charId);
    if (!guild || !me) return;
    me.session = s;
    this.label(s, guild.name);
  }

  leave(s: GameSession): void {
    this.invites.delete(s.charId);
    const guild = this.of(s.charId);
    const me = guild?.members.find((m) => m.session === s);
    if (!guild || !me) return;
    this.refresh(guild);
    me.session = undefined;
  }

  tick(now: number): void {
    if (now < this.nextNews) return;
    this.nextNews = now + NEWS_MS;
    for (const guild of this.guilds.values()) {
      if (guild.members.some((m) => m.session) && JSON.stringify(this.roster(guild)) !== guild.told) this.sync(guild);
    }
  }

  /** One change at a time: what it checked is still so when it writes. */
  private change<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work);
    this.queue = run.catch(() => {});
    return run;
  }

  /** Undefined once founded, else why not. */
  private async found(s: GameSession, name: string): Promise<string | undefined> {
    const { ctx } = this;
    const cost = ctx.config.guildCost;
    if (!withinLimit(s, "guild.found", FOUNDING)) return TEXT.notNow;
    if (this.of(s.charId)) return TEXT.inGuild;
    if (!name || !fitsName(name, GUILD_NAME)) return TEXT.nameLength;
    // The roster and the lines about the guild go out in EUC-KR.
    if (!NAME.test(name) || ctx.enc.decode(ctx.enc.encode(name)) !== name) return TEXT.nameLetters;
    if (ctx.config.staff.some((n) => same(n, name))) return TEXT.nameStaff;
    if ([...this.guilds.values()].some((g) => same(g.name, name))) return TEXT.nameTaken;
    const c = s.char!;
    let row: typeof guilds.$inferSelect | undefined;
    try {
      row = await ctx.saves.transact(c, async (t) => {
        if (t.c.money < cost) return undefined;
        t.c.money -= cost;
        const [made] = await t.db.insert(guilds).values({ name, masterId: c.id, rights: FIRST_RIGHTS }).returning();
        await t.db.insert(guildMembers).values({ characterId: c.id, guildId: made!.id, rank: 0 });
        return made;
      });
    } catch (e) {
      console.error("[guild] found:", e);
      return TEXT.notFounded;
    }
    if (!row) return TEXT.cost(cost);
    if (cost) s.send(moneyFrame(c.id, c.money));
    this.invites.delete(c.id);
    const { id, names, rights, notices, bossDay } = row;
    const guild: Guild = { id, name, names, rights, notices, bossDay, members: [], told: "" };
    this.guilds.set(id, guild);
    this.add(guild, this.memberOf(s, 0));
    this.label(s, name);
    this.sync(guild);
    return undefined;
  }

  private invite(s: GameSession, name: string): string {
    const guild = this.of(s.charId);
    if (!guild) return TEXT.noGuild;
    if (!hasRight(guild, s.charId, "invite")) return TEXT.rankNo;
    if (!name) return TEXT.notNow;
    if (guild.members.length >= GUILD_MAX) return TEXT.full;
    if (!withinLimit(s, "guild.invite", INVITES)) return TEXT.tooFast;
    const to = this.ctx.inWorld(name);
    if (!to || friendsOf(this.ctx).blocks(to.charId, s.charId)) return TEXT.notOnline(name);
    const other = to.char!;
    if (this.of(other.id)) return TEXT.otherInGuild(other.name);
    const now = performance.now();
    if ((this.invites.get(other.id)?.until ?? 0) > now) return TEXT.busy;
    this.invites.set(other.id, { from: s, guildId: guild.id, until: now + INVITE_MS });
    this.tell(to, guildInviteText(s.char!.name, guild.name));
    return TEXT.invited(other.name);
  }

  private async accept(s: GameSession): Promise<string> {
    const invite = this.takeInvite(s);
    const guild = invite && this.guilds.get(invite.guildId);
    // Whoever left the guild meanwhile, or lost the right, invites nobody any more.
    if (!guild || this.of(invite.from.charId) !== guild || !hasRight(guild, invite.from.charId, "invite")) return TEXT.noInvitation;
    if (this.of(s.charId)) return TEXT.inGuild;
    if (guild.members.length >= GUILD_MAX) return TEXT.full;
    await this.ctx.db.insert(guildMembers).values({ characterId: s.charId, guildId: guild.id, rank: NEW_MEMBER_RANK });
    this.add(guild, this.memberOf(s, NEW_MEMBER_RANK));
    this.label(s, guild.name);
    this.sync(guild);
    this.tellAll(guild, TEXT.joined(s.char!.name, guild.name));
    return "";
  }

  private takeInvite(s: GameSession): Invite | undefined {
    const invite = this.invites.get(s.charId);
    this.invites.delete(s.charId);
    return invite && invite.until > performance.now() ? invite : undefined;
  }

  private async kick(s: GameSession, name: string): Promise<string> {
    const guild = this.of(s.charId);
    if (!guild) return TEXT.noGuild;
    if (!hasRight(guild, s.charId, "remove")) return TEXT.rankNo;
    const cut = guild.members.filter((m) => same(this.shown(m), name));
    const other = guild.members.find((m) => same(m.name, name)) ?? (cut.length === 1 ? cut[0] : undefined);
    if (!other || !mayChange(guild, s.charId, other.key, "remove")) return TEXT.notRemoved(name);
    await this.remove(guild, other, TEXT.removedBy(s.char!.name, other.name));
    return "";
  }

  /** The requests of the guild page, except founding; returns what to say to who asked. */
  private async apply(s: GameSession, q: Exclude<GuildRequest, { op: "found" }>): Promise<string> {
    if (q.op === "decline") {
      const from = this.takeInvite(s)?.from;
      if (from?.phase === "world") this.tell(from, TEXT.declined(s.char!.name));
      return "";
    }
    const guild = this.of(s.charId);
    const me = guild?.members.find((m) => m.key === s.charId);
    if (q.op === "ready") {
      if (guild && me) this.sendTo(guild, me, this.roster(guild));
      return "";
    }
    if (!guild || !me) return TEXT.noGuild;
    const text = "text" in q ? clean(q.text) : "";
    const other = "key" in q ? guild.members.find((m) => m.key === q.key) : undefined;

    switch (q.op) {
      case "up":
      case "down": {
        const up = q.op === "up";
        const rank = (other?.rank ?? 0) + (up ? -1 : 1);
        if (!other || !mayChange(guild, me.key, other.key, up ? "promoting" : "demoting") || rank <= me.rank || rank >= GUILD_RANKS) return TEXT.rankNo;
        await this.setMember(other, { rank });
        this.sync(guild);
        this.tellAll(guild, up ? TEXT.promoted(other.name) : TEXT.demoted(other.name));
        return "";
      }
      case "title": {
        if (!other || !(other === me ? hasRight(guild, me.key, "ownTitle") : mayChange(guild, me.key, other.key, "titles"))) return TEXT.rankNo;
        if (tooLong(text, GUILD_TITLE_CHARS)) return TEXT.notNow;
        await this.setMember(other, { title: text });
        this.sync(guild);
        return "";
      }
      case "master":
        if (me.rank !== 0) return TEXT.onlyMaster;
        // The name that was typed to confirm it.
        if (!other || other === me || !(same(other.name, text) || same(this.shown(other), text))) return TEXT.notNow;
        await this.handOver(guild, me, other);
        return "";
      case "notice":
        if (!hasRight(guild, me.key, "notices")) return TEXT.rankNo;
        if (q.n < 1 || q.n > GUILD_NOTICES || tooLong(text, GUILD_NOTICE_CHARS)) return TEXT.notNow;
        await this.setGuild(guild, { notices: replaced(guild.notices, q.n - 1, text) });
        this.tellAll(guild, TEXT.noticeSet(me.name, q.n));
        return "";
      case "rights":
        if (me.rank !== 0) return TEXT.onlyMaster;
        // Rank 0 keeps all rights: the master could not get one back.
        if (q.rank < 1 || q.rank >= GUILD_RANKS || q.rights > ALL_RIGHTS) return TEXT.notNow;
        await this.setGuild(guild, { rights: replaced(guild.rights, q.rank, q.rights) });
        return "";
      case "name":
        if (me.rank !== 0) return TEXT.onlyMaster;
        if (q.rank >= GUILD_RANKS || tooLong(text, GUILD_RANK_NAME_CHARS)) return TEXT.notNow;
        await this.setGuild(guild, { names: replaced(guild.names, q.rank, text) });
        return "";
    }
  }

  private async setGuild(guild: Guild, fields: Partial<Pick<Guild, "names" | "rights" | "notices">>): Promise<void> {
    await this.ctx.db.update(guilds).set(fields).where(eq(guilds.id, guild.id));
    Object.assign(guild, fields);
    this.sync(guild);
  }

  private async setMember(m: Member, fields: Partial<Pick<Member, "rank" | "title">>): Promise<void> {
    await this.ctx.db.update(guildMembers).set(fields).where(eq(guildMembers.characterId, m.key));
    Object.assign(m, fields);
  }

  private async handOver(guild: Guild, from: Member, to: Member): Promise<void> {
    await this.ctx.db.transaction(async (tx) => {
      await tx.update(guilds).set({ masterId: to.key }).where(eq(guilds.id, guild.id));
      await tx.update(guildMembers).set({ rank: 0 }).where(eq(guildMembers.characterId, to.key));
      await tx.update(guildMembers).set({ rank: FORMER_MASTER_RANK }).where(eq(guildMembers.characterId, from.key));
    });
    to.rank = 0;
    from.rank = FORMER_MASTER_RANK;
    this.sync(guild);
    this.tellAll(guild, TEXT.newMaster(to.name));
  }

  private async remove(guild: Guild, gone: Member, toTheRest: string): Promise<void> {
    await this.ctx.db.delete(guildMembers).where(eq(guildMembers.characterId, gone.key));
    guild.members = guild.members.filter((m) => m !== gone);
    this.out(guild, gone, TEXT.out(guild.name));
    this.sync(guild);
    this.tellAll(guild, toTheRest);
  }

  private async disband(guild: Guild): Promise<void> {
    await this.ctx.db.delete(guilds).where(eq(guilds.id, guild.id));
    this.guilds.delete(guild.id);
    for (const m of guild.members) this.out(guild, m, TEXT.disbanded(guild.name));
  }

  private out(guild: Guild, { key, session }: Member, why: string): void {
    this.byMember.delete(key);
    if (!session) return;
    session.send(outFrame(key, guild.id, guild.name, this.ctx.enc));
    this.label(session, "");
    this.tell(session, why);
  }

  /** What everybody who sees the player reads over its head; "" for no guild. */
  private label(s: GameSession, name: string): void {
    const w = worldOf(this.ctx);
    const p = w.playerOf(s);
    if (!p) return;
    const f = encodeGuildMessage({ t: "guildTag", id: p.id, name });
    if (name) p.also.set("guild", f);
    else p.also.delete("guild");
    w.emit(p, f, { self: true });
  }

  private add(guild: Guild, m: Member): void {
    guild.members.push(m);
    this.byMember.set(m.key, guild);
  }

  private memberOf(s: GameSession, rank: number): Member {
    const { id, name, classId, level, mapId } = s.char!;
    return { key: id, rank, title: "", name, classId, level, mapId, session: s };
  }

  /** The name as the roster frame carries it: the client sends a long one back cut like that. */
  private shown({ name }: Member): string {
    return this.ctx.enc.decode(this.ctx.enc.encodeUpTo(name, GUILD_MEMBER_NAME - 1));
  }

  private refresh(guild: Guild): void {
    for (const m of guild.members) {
      const c = m.session?.char;
      if (c) Object.assign(m, { classId: c.classId, level: c.level, mapId: c.mapId });
    }
  }

  private roster(guild: Guild): GuildInfoMember[] {
    this.refresh(guild);
    return guild.members.map(({ key, name, title, rank, classId, level, mapId, session }) => ({
      ...{ key, name, title, classId, level, mapId },
      master: rank === 0,
      online: session !== undefined,
    }));
  }

  /** Both frames, in this order: the client drops ranks of a guild it does not know, and the first one cuts the guild's name. */
  private sendTo({ id, name, names, rights, notices, members }: Guild, to: Member, roster: GuildInfoMember[]): void {
    to.session?.send(infoFrame(to.key, { id, name, master: to.rank === 0, notice: notices[0] ?? "", members: roster }, this.ctx.enc));
    const ranks = members.map(({ key, rank, title }) => ({ key, rank, title }));
    // No waiting time after leaving or disbanding.
    to.session?.send(encodeGuildMessage({ t: "guildRanks", id, max: GUILD_MAX, name, leave: 0, disband: 0, names, rights, notices, members: ranks }));
  }

  private sync(guild: Guild): void {
    const roster = this.roster(guild);
    guild.told = JSON.stringify(roster);
    for (const m of guild.members) this.sendTo(guild, m, roster);
  }

  tellAll(guild: Guild, text: string): void {
    for (const { session } of guild.members) if (session) this.tell(session, text);
  }

  private tell(s: GameSession, text: string): void {
    s.send(announce(text, this.ctx.enc));
  }
}

const services = new WeakMap<ServerContext, GuildService>();

export function guildOf(ctx: ServerContext): GuildService {
  let g = services.get(ctx);
  if (!g) services.set(ctx, (g = new GuildService(ctx)));
  return g;
}
