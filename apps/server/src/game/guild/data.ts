import { GUILD_NAME, GuildRight } from "@laxelore/protocol/guild.js";
import type { Limit } from "../../core/rate.js";

const R = GuildRight;
const MEMBER = R.ownTitle | R.listen | R.talk;
const ALL = Object.values(R).reduce((sum, right) => sum | right, 0);

/** What a new guild starts with, from the master to the newcomers; the original's are not known. The master changes ranks 1 to 5. */
export const FIRST_RIGHTS: number[] = [ALL, ALL, MEMBER | R.invite | R.remove | R.notices, MEMBER, MEMBER, R.listen | R.talk];
export const ALL_RIGHTS = ALL;
export const NEW_MEMBER_RANK = 5;
/** What the master becomes by handing the guild over; the client says so in its question. */
export const FORMER_MASTER_RANK = 1;

export const INVITES: Limit = { burst: 3, everyMs: 5_000 };
/** The client's question is open for 34 s. */
export const INVITE_MS = 40_000;
export const FOUNDING: Limit = { burst: 5, everyMs: 20_000 };
/** Ranks, rights, titles, notices: the page sends one for each tick of a box. */
export const CHANGES: Limit = { burst: 20, everyMs: 1_000 };
/** How often members hear who came, went, rose a level or changed maps. */
export const NEWS_MS = 2_000;

/** NEW, not original data: times the exp and gold of the kills of those who fought the guild boss, until the end of the day after it fell. */
export const BLESSING = 1.1;
/** Days since 1970, UTC. */
export const today = (): number => Math.floor(Date.now() / 86_400_000);

/** The client translates these: they are in its server-text.ts, except `tooFast` and `nameLetters`. */
export const TEXT = {
  notNow: "You cannot do that now.",
  noGuild: "You are in no guild.",
  nameLength: `A guild name has 1 to ${GUILD_NAME.letters} characters.`,
  nameLetters: "A guild name has only letters and digits.",
  nameStaff: "That name is kept for the people who run the game.",
  nameTaken: "That guild name is taken.",
  inGuild: "You are in a guild already.",
  notFounded: "The guild could not be founded. Please try again later.",
  rankNo: "Your guild rank does not allow that.",
  onlyMaster: "Only the guild master can do that.",
  full: "The guild is full.",
  busy: "That player is busy.",
  noInvitation: "There is no open guild invitation.",
  tooFast: "You are inviting too fast. Please wait a moment.",
  cost: (gold: number) => `Founding a guild costs ${gold}.`,
  notOnline: (name: string) => `${name} is not online.`,
  otherInGuild: (name: string) => `${name} is in a guild already.`,
  invited: (name: string) => `${name} was invited.`,
  declined: (name: string) => `${name} declined the guild invitation.`,
  joined: (name: string, guild: string) => `${name} joined the guild ${guild}.`,
  leftBy: (name: string) => `${name} left the guild.`,
  notRemoved: (name: string) => `${name} cannot be removed.`,
  removedBy: (name: string, other: string) => `${name} removed ${other} from the guild.`,
  out: (guild: string) => `You are no longer in the guild ${guild}.`,
  disbanded: (guild: string) => `The guild ${guild} was disbanded.`,
  promoted: (name: string) => `${name} was promoted in the guild.`,
  demoted: (name: string) => `${name} was demoted in the guild.`,
  newMaster: (name: string) => `${name} is the new guild master.`,
  noticeSet: (name: string, n: number) => `${name} changed guild notice ${n}.`,
} as const;
