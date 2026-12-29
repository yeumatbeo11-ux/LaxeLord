import { tabShowsKind, type ChatKind } from "./chat-filters.js";
import type { LinkSpan } from "./link-text.js";

export interface Translation {
  id: number;
  lines: ChatLine[];
  text: string | null;
  from: string;
  original: boolean;
  ask: "can" | "busy" | "none" | null;
  links?: LinkSpan[];
}

export interface ChatLine {
  id: number;
  kind: ChatKind;
  sender: string;
  text: string;
  speaker?: number;
  links?: LinkSpan[];
  tr?: Translation;
}

export const shownText = (line: ChatLine): string | null =>
  !line.tr || line.tr.text === null || line.tr.original ? line.text : line.tr.lines[0] === line ? line.tr.text : null;

export const shownLinks = (line: ChatLine): LinkSpan[] =>
  (!line.tr || line.tr.text === null || line.tr.original ? line.links : line.tr.links) ?? [];

export const CHAT_TABS = ["all", "world", "party", "guild", "whisper", "trade", "shout", "combat"] as const;
export type ChatTab = (typeof CHAT_TABS)[number];

export const TAB_OF_KIND: Record<ChatKind, ChatTab | null> = {
  normal: null,
  world: "world",
  worldNote: "world",
  whisperFrom: "whisper",
  whisperTo: "whisper",
  party: "party",
  shout: "shout",
  guild: "guild",
  trade: "trade",
  system: null,
  notice: null,
  dealt: null,
  taken: null,
  missed: null,
  evaded: null,
  skill: null,
};

export const lineInTab = (kind: ChatKind, tab: string): boolean => tabShowsKind(tab, kind);

export const tabOfKind = (kind: ChatKind): ChatTab | null => TAB_OF_KIND[kind];
