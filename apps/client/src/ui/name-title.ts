import { cryptText } from "../props/crypt/texts.js";
import { inviteTitle } from "./invite-title.js";
import { guildTag } from "../hud/guild-tags.js";
import { rankOf } from "../hud/ranks.js";

const cryptbreakers = new Map<number, boolean>();
let refresh: (() => void) | null = null;

export const cryptbreakerTitle = (id: number): string => (cryptbreakers.has(id) ? cryptText("ui.cryptbreaker") : "");

export function markCryptbreaker(id: number, on: boolean): void {
  if (on) {
    if (!cryptbreakers.has(id)) cryptbreakers.set(id, false);
  } else cryptbreakers.delete(id);
}

export function refreshCryptbreakers(present: (id: number) => boolean, selfId: number): void {
  for (const [id, seen] of cryptbreakers) {
    if (present(id)) cryptbreakers.set(id, true);
    else if (seen && id !== selfId) cryptbreakers.delete(id);
  }
}

export function clearCryptbreakers(): void {
  cryptbreakers.clear();
}

export function setTitleRefresh(next: (() => void) | null): void {
  refresh = next;
}

export function refreshTitles(): void {
  refresh?.();
}

const GOLD = { r: 1, g: 0.86, b: 0.54 };
const GUILD = { r: 0.62, g: 0.9, b: 0.66 };

export function nameTitle(
  id: number | undefined,
  inviteName: string,
): { text: string; tint: { r: number; g: number; b: number } } | null {
  const special = (id === undefined ? "" : cryptbreakerTitle(id)) || inviteTitle(inviteName);
  if (special) return { text: special, tint: GOLD };
  const rank = id === undefined ? null : rankOf(id);
  if (rank) return { text: rank.name, tint: rank.tint };
  const guild = id === undefined ? "" : guildTag(id);
  return guild ? { text: `[${guild}]`, tint: GUILD } : null;
}
