import type { Frame } from "./framing.js";
import { UTF8_BOM, type Reader } from "./reader.js";
import type { TextCodec } from "./text-codec.js";
import { Writer } from "./writer.js";

/** JSON both ways: `GuildRequest` to the server, `GuildMessage` to the client. */
export const GUILD_MESSAGE = 48211;
/** Binary: founding and leaving both ways, the roster to the client. */
export const GuildFrame = { action: 304500, info: 304501 } as const;

/** What `GuildFrame.action` is about. The master leaving disbands the guild. */
export const GuildActionType = { found: 7, leave: 8 } as const;

/** More members than this do not fit the roster frame as the client reads it. */
export const GUILD_MAX = 10;
export const GUILD_RANKS = 6;
export const GUILD_NOTICES = 3;
export const GUILD_NOTICE_CHARS = 60;
export const GUILD_TITLE_CHARS = 8;
export const GUILD_RANK_NAME_CHARS = 16;

export const GuildRight = {
  invite: 1,
  remove: 2,
  promoting: 4,
  demoting: 8,
  notices: 16,
  ownTitle: 32,
  titles: 64,
  listen: 128,
  talk: 256,
} as const;
export type GuildRightName = keyof typeof GuildRight;

const JSON_AT = 12;

export const clampNumber = (value: unknown, most: number): number =>
  typeof value == "number" && Number.isFinite(value) && value > 0 ? Math.min(value, most) : 0;
export const asString = (value: unknown): string => (typeof value == "string" ? value : "");
export const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

export interface NameLimit {
  letters: number;
  /** In UTF-8. */
  bytes: number;
}

export const GUILD_NAME: NameLimit = { letters: 10, bytes: 30 };

/** The invitation comes as a line of text; the client makes its question from it. */
export const GUILD_INVITE_PATTERN = /^(.+) invites you to the guild (.+)\. Type \.gaccept to join\.$/;
export const guildInviteText = (from: string, guild: string): string => `${from} invites you to the guild ${guild}. Type .gaccept to join.`;

export interface GuildMember {
  key: number;
  rank: number;
  title: string;
}

export interface GuildRanks {
  t: "guildRanks";
  id: number;
  max: number;
  name: string;
  leave: number;
  disband: number;
  names: string[];
  rights: number[];
  notices: string[];
  members: GuildMember[];
}

/** The guild name over the head of the player `id`; empty once it has no guild. */
export interface GuildTag {
  t: "guildTag";
  id: number;
  name: string;
}

export type GuildMessage = { t: "guildHello"; name: NameLimit | null } | GuildRanks | GuildTag;

function readJson({ body }: Frame): Record<string, unknown> | null {
  try {
    const data: unknown = JSON.parse(new TextDecoder().decode(body.subarray(JSON_AT)));
    return typeof data == "object" ? (data as Record<string, unknown> | null) : null;
  } catch {
    return null;
  }
}

function writeJson(payload: object): Frame {
  const json = new TextEncoder().encode(JSON.stringify(payload));
  const body = new Uint8Array(JSON_AT + json.length);
  new DataView(body.buffer).setUint32(0, body.byteLength + 4, true);
  body.set(json, JSON_AT);
  return { id: GUILD_MESSAGE, body };
}

export const encodeGuildMessage = (message: GuildMessage): Frame =>
  writeJson(message.t === "guildHello" ? { t: "hello", ...message.name } : { ...message, t: message.t === "guildTag" ? "tag" : "guild" });

export function parseGuildMessage(frame: Frame): GuildMessage | null {
  const data = readJson(frame);
  if (!data) return null;
  if (data.t === "hello") {
    const letters = clampNumber(data.letters, 100);
    const bytes = clampNumber(data.bytes, 1000);
    return { t: "guildHello", name: letters && bytes ? { letters, bytes } : null };
  }
  if (data.t === "tag") return { t: "guildTag", id: clampNumber(data.id, 4294967295), name: asString(data.name) };
  if (data.t !== "guild") return null;
  const names = asArray(data.names);
  const rights = asArray(data.rights);
  const notices = asArray(data.notices);
  return {
    t: "guildRanks",
    id: clampNumber(data.id, 4294967295),
    max: clampNumber(data.max, 1000),
    name: asString(data.name),
    leave: clampNumber(data.leave, 10000),
    disband: clampNumber(data.disband, 10000),
    names: Array.from({ length: 6 }, (_, i) => asString(names[i])),
    rights: Array.from({ length: 6 }, (_, i) => clampNumber(rights[i], 511)),
    notices: Array.from({ length: 3 }, (_, i) => asString(notices[i])),
    members: asArray(data.members).flatMap((member) => {
      if (typeof member != "object" || !member) return [];
      const raw = member as Record<string, unknown>;
      return [{ key: clampNumber(raw.key, 4294967295), rank: clampNumber(raw.rank, 5), title: asString(raw.title) }];
    }),
  };
}

export type GuildRequest =
  | { op: "ready" | "decline" }
  | { op: "found"; text: string }
  | { op: "up" | "down"; key: number }
  | { op: "title" | "master"; key: number; text: string }
  | { op: "notice"; n: number; text: string }
  | { op: "rights"; rank: number; rights: number }
  | { op: "name"; rank: number; text: string };

const REQUEST_FIELDS = new Map<unknown, readonly string[]>(
  Object.entries({
    ready: [],
    decline: [],
    found: ["text"],
    up: ["key"],
    down: ["key"],
    title: ["key", "text"],
    master: ["key", "text"],
    notice: ["n", "text"],
    rights: ["rank", "rights"],
    name: ["rank", "text"],
  } satisfies Record<GuildRequest["op"], string[]>),
);

export const encodeGuildRequest = (request: GuildRequest): Frame => writeJson(request);

/** Checks the kind of every field, not what it may be: that is up to the server's rules. */
export function decodeGuildRequest(frame: Frame): GuildRequest | null {
  const data = readJson(frame);
  const fields = REQUEST_FIELDS.get(data?.op);
  if (!data || !fields) return null;
  const right = (field: string): boolean => {
    const value = data[field];
    return field === "text" ? typeof value == "string" : Number.isSafeInteger(value) && (value as number) >= 0;
  };
  if (!fields.every(right)) return null;
  return Object.fromEntries(["op", ...fields].map((field) => [field, data[field]])) as unknown as GuildRequest;
}

export interface GuildAction {
  key: number;
  type: number;
  /** 0 is done; anything else refused, with the reason in the announcement that follows. */
  result: number;
  guildId: number;
  name: string;
}

const ACTION_NAME = 20;

export const encodeGuildAction = (id: number, a: GuildAction, encoding?: TextCodec): Uint8Array =>
  new Writer(52, encoding)
    .header(id)
    .u32(16, a.key)
    .u32(20, a.type)
    .u32(24, a.result)
    .u32(28, a.guildId)
    .text(32, ACTION_NAME, a.name).body;

export const decodeGuildAction = (r: Reader): GuildAction => ({
  key: r.u32(16),
  type: r.u32(20),
  result: r.u32(24),
  guildId: r.u32(28),
  name: r.text(32, ACTION_NAME),
});

export interface GuildInfoMember {
  key: number;
  name: string;
  title: string;
  master: boolean;
  classId: number;
  level: number;
  mapId: number;
  online: boolean;
}

export interface GuildInfo {
  id: number;
  name: string;
  /** Whether the one who gets this is the master. */
  master: boolean;
  notice: string;
  members: GuildInfoMember[];
}

/** With the closing zero, so a longer character name arrives cut to 15 bytes. */
export const GUILD_MEMBER_NAME = 16;
const MEMBER_TITLE = 20;
const MEMBERS_AT = 342;
const MEMBER_STRIDE = 66;
const NOTICE = 180;

export function encodeGuildInfo(id: number, info: GuildInfo, encoding?: TextCodec): Uint8Array {
  const members = info.members.slice(0, GUILD_MAX);
  const notice = new Uint8Array(NOTICE - UTF8_BOM.length - 1);
  // Stops at the last whole character that fits.
  new TextEncoder().encodeInto(info.notice, notice);
  const w = new Writer(MEMBERS_AT + members.length * MEMBER_STRIDE, encoding)
    .header(id)
    .u32(20, info.id)
    .text(24, 16, info.name)
    .u8(40, info.master ? 1 : 0)
    .bytes(41, UTF8_BOM)
    .bytes(41 + UTF8_BOM.length, notice)
    .u8(341, members.length);
  members.forEach((m, i) => {
    const at = MEMBERS_AT + i * MEMBER_STRIDE;
    w.u32(at + 20, m.key)
      .text(at + 24, GUILD_MEMBER_NAME, m.name)
      .text(at + 40, MEMBER_TITLE, m.title)
      .u8(at + 60, m.master ? 1 : 0)
      .u8(at + 61, m.classId)
      .u8(at + 62, m.level)
      .u16(at + 63, m.mapId)
      .u8(at + 65, m.online ? 1 : 0);
  });
  return w.body;
}

export const decodeGuildInfo = (r: Reader): GuildInfo => ({
  id: r.u32(20),
  name: r.text(24, 16),
  master: r.u8(40) === 1,
  notice: r.freeText(41, 60, NOTICE),
  members: r
    .list(MEMBERS_AT, Math.min(r.u8(341), GUILD_MAX), MEMBER_STRIDE, (a) => ({
      key: r.u32(a + 20),
      name: r.text(a + 24, GUILD_MEMBER_NAME),
      title: r.text(a + 40, MEMBER_TITLE),
      master: r.u8(a + 60) === 1,
      classId: r.u8(a + 61),
      level: r.u8(a + 62),
      mapId: r.u16(a + 63),
      online: r.u8(a + 65) === 1,
    }))
    .filter((member) => member.key !== 0),
});

export const letterCount = (text: string): number => text.replace(/[\p{M}\p{Cf}]/gu, "").match(/./gsu)?.length ?? 0;

export const fitsName = (text: string, limit: NameLimit): boolean =>
  letterCount(text) <= limit.letters && new TextEncoder().encode(text).length <= limit.bytes;

export function cutName(text: string, limit: NameLimit): string {
  const chars = [...text];
  for (; !fitsName(chars.join(""), limit); ) chars.pop();
  return chars.join("");
}

export interface RankedGuild {
  members: Pick<GuildMember, "key" | "rank">[];
  rights: number[];
}

export const rankOf = (guild: Pick<RankedGuild, "members">, key: number): number =>
  guild.members.find((member) => member.key === key)?.rank ?? 5;

export const hasRight = (guild: RankedGuild, key: number, right: GuildRightName): boolean =>
  (guild.rights[rankOf(guild, key)]! & GuildRight[right]) !== 0;

export const mayChange = (
  guild: RankedGuild,
  key: number,
  other: number,
  right: GuildRightName,
): boolean => hasRight(guild, key, right) && rankOf(guild, key) < rankOf(guild, other);
