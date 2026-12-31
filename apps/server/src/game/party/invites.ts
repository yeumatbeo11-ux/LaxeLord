import { HandshakeResult, HandshakeStage, HandshakeType, type Handshake } from "@laxelore/protocol/party.js";
import type { ServerContext } from "../../core/context.js";
import { withinLimit } from "../../core/rate.js";
import type { GameSession } from "../../core/session.js";
import { announce } from "../../core/wire.js";
import { friendsOf } from "../friends/index.js";
import { worldOf } from "../world/service.js";
import { INVITES, INVITE_MS } from "./data.js";
import { inviteFrame } from "./wire.js";

const RESULTS = new Set<number>(Object.values(HandshakeResult));
/** Results the client shows nothing for, because the original server said why; it translates these (its server-text.ts). */
const SAID: Record<number, string> = {
  [HandshakeResult.notFound]: "That player is not near you.",
  [HandshakeResult.busy]: "That player is busy.",
  [HandshakeResult.inDuel]: "That player is busy.",
};
const TRADING = "That player is trading.";

export interface Invite {
  from: GameSession;
  to: GameSession;
  accepted: boolean;
  until: number;
  /** The terms of a duel, as the other one saw them. */
  bet: number;
  flags: number;
}

/** `stage` is `ask`, or `duelQuery` when a client only wants to know whether it may ask. */
export type Terms = Pick<Required<Handshake>, "stage" | "bet" | "flags">;

/** Who asked whom, for one kind of question. Only what was asked and answered here counts, never what a client writes. */
export class Invitations {
  private readonly ctx: ServerContext;
  private readonly type: number;
  /** Why `to` cannot be asked now, as a HandshakeResult. */
  private readonly check: (s: GameSession, to: GameSession, h: Terms) => number;
  /** By who asks. */
  private readonly invites = new Map<number, Invite>();

  constructor(ctx: ServerContext, type: number, check: (s: GameSession, to: GameSession, h: Terms) => number) {
    this.ctx = ctx;
    this.type = type;
    this.check = check;
  }

  handshake(s: GameSession, h: Required<Handshake>): void {
    const query = h.stage === HandshakeStage.duelQuery && this.type === HandshakeType.duel;
    if (query || h.stage === HandshakeStage.ask) return this.ask(s, h.targetName.trim(), h);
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

  /** What was answered with yes to `s`; each yes counts once. */
  take(s: GameSession): Invite | undefined {
    const invite = this.pending(s.charId);
    if (!invite?.accepted) return undefined;
    this.invites.delete(s.charId);
    return invite;
  }

  leave(s: GameSession): void {
    this.withdraw(s);
    for (const [askerId, invite] of this.invites) {
      if (invite.to !== s) continue;
      this.invites.delete(askerId);
      this.pass(invite, invite.from, HandshakeStage.answer, HandshakeResult.notFound);
    }
  }

  private ask(s: GameSession, name: string, h: Terms): void {
    const now = worldOf(this.ctx).now();
    const query = h.stage === HandshakeStage.duelQuery;
    const answer = (result: number): void => {
      const stage = query ? HandshakeStage.duelQueryAnswer : HandshakeStage.answer;
      this.send(s, { senderKey: s.charId, senderName: s.char!.name, targetName: name, stage, result });
    };
    if (!withinLimit(s, `invite.${this.type}.${h.stage}`, INVITES)) return answer(HandshakeResult.busy);
    this.withdraw(s);
    const to = this.ctx.inWorld(name);
    // Whoever blocked `s` is offline to it, as in its list of friends.
    if (!to || to === s || friendsOf(this.ctx).blocks(to.charId, s.charId)) return answer(HandshakeResult.notFound);
    const why = this.check(s, to, h);
    if (why) return answer(why);
    if ([...this.invites.values()].some((i) => i.to === to && i.until > now)) return answer(HandshakeResult.busy);
    // The other one is not asked yet, so nothing is in its way.
    if (query) return answer(HandshakeResult.none);
    const invite = { from: s, to, accepted: false, until: now + INVITE_MS, bet: h.bet, flags: h.flags };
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
    if (!invite || invite.until > worldOf(this.ctx).now()) return invite;
    this.invites.delete(askerId);
    return undefined;
  }

  private pass({ from, to, bet, flags }: Invite, receiver: GameSession, stage: number, result = 0): void {
    this.send(receiver, { senderKey: from.charId, senderName: from.char!.name, targetKey: to.charId, targetName: to.char!.name, stage, result, bet, flags });
  }

  private send(s: GameSession, h: Omit<Handshake, "type">): void {
    const { enc } = this.ctx;
    s.send(inviteFrame({ ...h, type: this.type }, enc));
    const result = h.result ?? HandshakeResult.none;
    const why = result === HandshakeResult.trading ? TRADING : this.type === HandshakeType.trade ? SAID[result] : undefined;
    if (why) s.send(announce(why, enc));
  }
}
