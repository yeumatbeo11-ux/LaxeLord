import type { Frame } from "@laxelore/protocol/framing.js";
import {
  HandshakeResult,
  HandshakeStage,
  LootRule,
  PARTY_MAX,
  PartyRequest,
  type Handshake,
  type PartyMember,
  type PartyTarget,
  type RequestReply,
} from "@laxelore/protocol/party.js";
import type { ServerContext } from "../../core/context.js";
import { withinLimit } from "../../core/rate.js";
import type { GameSession } from "../../core/session.js";
import { CELL } from "../world/objects.js";
import { worldOf, type WorldService } from "../world/service.js";
import type { XY } from "../world/wire.js";
import { INVITES, INVITE_MS, NEWS_MS, OFFLINE_KEEP_MS, SHARE_CELLS } from "./data.js";
import { infoFrame, inviteFrame, memberFrame, requestFrame, targetFrame } from "./wire.js";

const REFUSED = 1;
const RESULTS = new Set<number>(Object.values(HandshakeResult));
const LOOT_RULES = new Set<number>(Object.values(LootRule));

interface Member {
  id: number;
  /** Undefined while offline. */
  session: GameSession | undefined;
  /** What the others were last told. */
  told: PartyMember;
  offlineAt: number;
  /** Numbers of the last drops it got in turn. */
  lastItem: number;
  lastGold: number;
}

export interface Party {
  id: number;
  leaderId: number;
  loot: number;
  /** In the order they joined. */
  members: Member[];
}

interface Invite {
  from: GameSession;
  to: GameSession;
  accepted: boolean;
  until: number;
}

/** Parties live in memory only: a restart of the server ends them. */
export class PartyService {
  readonly ctx: ServerContext;
  readonly w: WorldService;
  /** By character id; a character is in one party at most. */
  private readonly parties = new Map<number, Party>();
  /** By who asks. */
  private readonly invites = new Map<number, Invite>();
  private lastId = 0;
  private drops = 0;
  rng: () => number = Math.random;
  private nextNews = 0;

  constructor(ctx: ServerContext) {
    this.ctx = ctx;
    this.w = worldOf(ctx);
  }

  of(s: GameSession): Party | undefined {
    return this.parties.get(s.charId);
  }

  /** Everybody of the party who is online, `s` too; undefined without a party. */
  online(s: GameSession): GameSession[] | undefined {
    return this.of(s)?.members.flatMap((m) => m.session ?? []);
  }

  /** Who shares the exp of a monster that `killer` killed at `at`, the killer first; with `cells`, who a party skill cast there reaches. */
  sharers(killer: GameSession, mapId: number, at: XY, now: number, cells = SHARE_CELLS): GameSession[] {
    const others = (this.online(killer) ?? []).filter((o) => {
      const p = this.w.standing(o);
      if (o === killer || !p || p.mapId !== mapId || (o.char?.hp ?? 0) <= 0) return false;
      const here = p.at(now);
      return Math.hypot(here.x - at.x, here.y - at.y) <= cells * CELL;
    });
    return [killer, ...others];
  }

  /** Whose a drop is by the party's loot rule, among the `sharers` of the kill who are still in the party and online. */
  lootFor(killer: GameSession, sharers: GameSession[], gold: boolean): { ownerId: number; partyId: number } {
    const party = this.of(killer);
    const members = party?.members.filter((m) => m.session && sharers.includes(m.session)) ?? [];
    if (!party || members.length < 2) return { ownerId: killer.charId, partyId: 0 };
    if (party.loot === LootRule.free) return { ownerId: killer.charId, partyId: party.id };
    if (party.loot === LootRule.random) return { ownerId: members[Math.floor(this.rng() * members.length)]!.id, partyId: 0 };
    // Gold counts apart: with one count, two who always get gold and an item would never swap.
    const last = gold ? "lastGold" : "lastItem";
    const next = members.reduce((a, b) => (b[last] < a[last] ? b : a));
    next[last] = ++this.drops;
    return { ownerId: next.id, partyId: 0 };
  }

  handshake(s: GameSession, h: Required<Handshake>): void {
    if (h.stage === HandshakeStage.ask) return this.invite(s, h.targetName.trim());
    if (h.stage === HandshakeStage.cancel) return this.withdraw(s);
    if (h.stage !== HandshakeStage.prompted && h.stage !== HandshakeStage.answer) return;
    const invite = this.pending(h.senderKey);
    if (!invite || invite.to !== s || invite.accepted) return;
    let result: number = HandshakeResult.none;
    if (h.stage === HandshakeStage.answer) {
      result = RESULTS.has(h.result) ? h.result : HandshakeResult.declined;
      if (result === HandshakeResult.none) invite.accepted = true;
      else this.invites.delete(h.senderKey);
    }
    this.pass(invite, invite.from, h.stage, result);
  }

  private invite(s: GameSession, name: string): void {
    const now = this.w.now();
    const refuse = (result: number): void =>
      s.send(inviteFrame({ senderKey: s.charId, senderName: s.char!.name, targetName: name, stage: HandshakeStage.answer, result }, this.ctx.enc));
    if (!withinLimit(s, "party.invite", INVITES)) return refuse(HandshakeResult.busy);
    this.withdraw(s);
    const party = this.of(s);
    if (party && (party.leaderId !== s.charId || party.members.length >= PARTY_MAX)) return refuse(HandshakeResult.declined);
    const to = this.ctx.inWorld(name);
    if (!to || to === s) return refuse(HandshakeResult.notFound);
    if (this.of(to)) return refuse(HandshakeResult.hasParty);
    if ([...this.invites.values()].some((i) => i.to === to && i.until > now)) return refuse(HandshakeResult.busy);
    const invite = { from: s, to, accepted: false, until: now + INVITE_MS };
    this.invites.set(s.charId, invite);
    this.pass(invite, to, HandshakeStage.ask);
  }

  private withdraw(s: GameSession): void {
    const invite = this.pending(s.charId);
    if (!invite) return;
    this.invites.delete(s.charId);
    this.pass(invite, invite.to, HandshakeStage.cancel);
  }

  private pending(askerId: number): Invite | undefined {
    const invite = this.invites.get(askerId);
    if (!invite || invite.until > this.w.now()) return invite;
    this.invites.delete(askerId);
    return undefined;
  }

  private pass({ from, to }: Invite, receiver: GameSession, stage: number, result = 0): void {
    const names = { senderKey: from.charId, senderName: from.char!.name, targetKey: to.charId, targetName: to.char!.name };
    receiver.send(inviteFrame({ ...names, stage, result }, this.ctx.enc));
  }

  request(s: GameSession, q: RequestReply): void {
    if (!this.apply(s, q)) s.send(requestFrame(q.subtype, { result: REFUSED, keyB: q.keyB, nameB: q.nameB }, this.ctx.enc));
  }

  private apply(s: GameSession, q: RequestReply): boolean {
    if (q.subtype === PartyRequest.partyJoin) return this.join(s);
    const party = this.of(s);
    const me = party?.members.find((m) => m.id === s.charId);
    if (!party || !me) return false;
    if (q.subtype === PartyRequest.partyLeave) return this.remove(party, me, q.subtype);
    if (party.leaderId !== me.id) return false;
    const other = party.members.find((m) => m !== me && m.id === q.keyB);
    switch (q.subtype) {
      case PartyRequest.partyLoot:
        if (!LOOT_RULES.has(q.arg)) return false;
        party.loot = q.arg;
        this.tell(party, requestFrame(q.subtype, { arg: q.arg }, this.ctx.enc));
        return true;
      case PartyRequest.partyKick:
        return other !== undefined && this.remove(party, other, q.subtype);
      case PartyRequest.partyLeader:
        if (!other?.session) return false;
        this.lead(party, other);
        return true;
      case PartyRequest.partyDisbanded:
        this.disband(party);
        return true;
      default:
        return false;
    }
  }

  /** The one who asked says so after the answer: only an invite that was accepted here counts, never what the client writes. */
  private join(s: GameSession): boolean {
    const invite = this.pending(s.charId);
    if (!invite?.accepted) return false;
    this.invites.delete(s.charId);
    let party = this.of(s);
    if (this.of(invite.to) || (party && (party.leaderId !== s.charId || party.members.length >= PARTY_MAX))) return false;
    if (!party) {
      party = { id: ++this.lastId, leaderId: s.charId, loot: LootRule.free, members: [] };
      this.add(party, s);
    }
    this.add(party, invite.to);
    for (const m of party.members) if (m.session) this.sendInfo(party, m.session);
    return true;
  }

  private add(party: Party, s: GameSession): void {
    party.members.push({ id: s.charId, session: s, told: this.view(s), offlineAt: 0, lastItem: 0, lastGold: 0 });
    this.parties.set(s.charId, party);
  }

  private remove(party: Party, gone: Member, subtype: number): true {
    this.tell(party, requestFrame(subtype, { keyB: gone.id, nameB: gone.told.name }, this.ctx.enc));
    party.members = party.members.filter((m) => m !== gone);
    this.parties.delete(gone.id);
    if (party.members.length < 2) this.disband(party);
    else if (party.leaderId === gone.id) this.lead(party, party.members.find((m) => m.session) ?? party.members[0]!);
    return true;
  }

  private lead(party: Party, m: Member): void {
    party.leaderId = m.id;
    this.tell(party, requestFrame(PartyRequest.partyLeader, { keyB: m.id, nameB: m.told.name }, this.ctx.enc));
  }

  private disband(party: Party): void {
    this.tell(party, requestFrame(PartyRequest.partyDisbanded, {}, this.ctx.enc));
    for (const m of party.members) this.parties.delete(m.id);
  }

  target(s: GameSession, t: PartyTarget): void {
    const party = this.of(s);
    if (!party || (t.mark && party.leaderId !== s.charId) || (t.on && !this.w.object(t.objectId))) return;
    this.tell(party, targetFrame({ ...t, from: s.charId }), s);
  }

  enter(s: GameSession): void {
    const party = this.of(s);
    const me = party?.members.find((m) => m.id === s.charId);
    if (!party || !me) return;
    me.session = s;
    this.news(party, me, this.view(s));
    this.sendInfo(party, s);
  }

  leave(s: GameSession): void {
    this.withdraw(s);
    for (const [askerId, invite] of this.invites) {
      if (invite.to !== s) continue;
      this.invites.delete(askerId);
      this.pass(invite, invite.from, HandshakeStage.answer, HandshakeResult.notFound);
    }
    const party = this.of(s);
    const me = party?.members.find((m) => m.session === s);
    if (!party || !me) return;
    me.session = undefined;
    me.offlineAt = this.w.now();
    this.news(party, me, { ...me.told, state: "offline" });
  }

  /** Before a character is deleted. */
  forget(charId: number): void {
    const party = this.parties.get(charId);
    const gone = party?.members.find((m) => m.id === charId);
    if (party && gone) this.remove(party, gone, PartyRequest.partyLeave);
  }

  tick(now: number): void {
    if (now < this.nextNews) return;
    this.nextNews = now + NEWS_MS;
    for (const [id, party] of [...this.parties]) {
      const m = party.members.find((x) => x.id === id);
      // The party may have ended earlier in this round.
      if (!m || this.parties.get(id) !== party) continue;
      if (!m.session) {
        if (now - m.offlineAt > OFFLINE_KEEP_MS) this.remove(party, m, PartyRequest.partyLeave);
        continue;
      }
      const view = this.view(m.session);
      if (JSON.stringify(view) !== JSON.stringify(m.told)) this.news(party, m, view);
    }
  }

  private news(party: Party, m: Member, view: PartyMember): void {
    m.told = view;
    this.tell(party, memberFrame(view, this.ctx.enc), m.session);
  }

  private view(s: GameSession): PartyMember {
    const c = s.char!;
    const { maxHp, maxMp } = this.ctx.rules.deriveStats(c);
    const { x, y } = this.w.standing(s)?.at(this.w.now()) ?? c;
    const { id, name, mapId, level, classId } = c;
    const [hp, mp] = [Math.min(c.hp, maxHp), Math.min(c.mp, maxMp)];
    return { key: id, name, objectId: id, mapId, level, classId, state: hp > 0 ? "alive" : "dead", hp, maxHp, mp, maxMp, x, y };
  }

  private sendInfo(party: Party, s: GameSession): void {
    const members = [...party.members].sort((a, b) => Number(b.id === party.leaderId) - Number(a.id === party.leaderId)).map((m) => m.told);
    s.send(infoFrame(s.charId, { partyId: party.id, loot: party.loot, live: true, members }, this.ctx.enc));
  }

  private tell(party: Party, f: Frame, except?: GameSession): void {
    for (const { session } of party.members) if (session && session !== except) session.send(f);
  }
}

const services = new WeakMap<ServerContext, PartyService>();

export function partyOf(ctx: ServerContext): PartyService {
  let p = services.get(ctx);
  if (!p) services.set(ctx, (p = new PartyService(ctx)));
  return p;
}
