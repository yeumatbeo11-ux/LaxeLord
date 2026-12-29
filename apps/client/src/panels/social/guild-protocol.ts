import type { Frame } from "@laxelore/protocol/framing.js";

export const GUILD_MESSAGE = 48211;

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
  bytes: number;
}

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

export type GuildMessage = { t: "guildHello"; name: NameLimit | null } | GuildRanks;

export function parseGuildMessage({ body }: Frame): GuildMessage | null {
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(new TextDecoder().decode(body.subarray(JSON_AT)));
  } catch {
    return null;
  }
  if (typeof data != "object" || !data) return null;
  if (data.t === "hello") {
    const letters = clampNumber(data.letters, 100);
    const bytes = clampNumber(data.bytes, 1000);
    return { t: "guildHello", name: letters && bytes ? { letters, bytes } : null };
  }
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

export function encodeGuildRequest(request: object): Frame {
  const json = new TextEncoder().encode(JSON.stringify(request));
  const body = new Uint8Array(JSON_AT + json.length);
  new DataView(body.buffer).setUint32(0, body.byteLength + 4, true);
  body.set(json, JSON_AT);
  return { id: GUILD_MESSAGE, body };
}

export const letterCount = (text: string): number => text.replace(/[\p{M}\p{Cf}]/gu, "").match(/./gsu)?.length ?? 0;

export const fitsName = (text: string, limit: NameLimit): boolean =>
  letterCount(text) <= limit.letters && new TextEncoder().encode(text).length <= limit.bytes;

export function cutName(text: string, limit: NameLimit): string {
  const chars = [...text];
  for (; !fitsName(chars.join(""), limit); ) chars.pop();
  return chars.join("");
}

export const rankOf = (guild: { members: GuildMember[] }, key: number): number =>
  guild.members.find((member) => member.key === key)?.rank ?? 5;

export const hasRight = (guild: { members: GuildMember[]; rights: number[] }, key: number, right: GuildRightName): boolean =>
  (guild.rights[rankOf(guild, key)]! & GuildRight[right]) !== 0;

export const mayChange = (
  guild: { members: GuildMember[]; rights: number[] },
  key: number,
  other: number,
  right: GuildRightName,
): boolean => hasRight(guild, key, right) && rankOf(guild, key) < rankOf(guild, other);
