export const CHAT_GROUPS = ["normal", "world", "shout", "whisper", "party", "guild", "trade", "system", "combat"] as const;
export type ChatGroup = (typeof CHAT_GROUPS)[number];

export const GROUP_OF_KIND = {
  normal: "normal",
  world: "world",
  worldNote: "world",
  shout: "shout",
  whisperFrom: "whisper",
  whisperTo: "whisper",
  party: "party",
  guild: "guild",
  trade: "trade",
  system: "system",
  notice: "system",
  dealt: "combat",
  taken: "combat",
  missed: "combat",
  evaded: "combat",
  skill: "combat",
} as const satisfies Record<string, ChatGroup>;
export type ChatKind = keyof typeof GROUP_OF_KIND;

export const isCombatKind = (kind: ChatKind): boolean => GROUP_OF_KIND[kind] === "combat";

export const DEFAULT_TAB_GROUPS: Record<string, readonly ChatGroup[]> = {
  all: CHAT_GROUPS,
  world: ["world"],
  whisper: ["whisper"],
  shout: ["shout"],
  party: ["party", "system"],
  guild: ["guild", "system"],
  trade: ["trade", "system"],
  combat: ["combat", "system"],
};

export const STORAGE_KEY = "laxelore.chat";

let saved: Record<string, ChatGroup[]> | null = null;

export function loadFilters(): Record<string, ChatGroup[]> {
  const filters: Record<string, ChatGroup[]> = {};
  try {
    const stored = JSON.parse(localStorage.getItem("laxelore.chat") ?? "null");
    if (typeof stored == "object" && stored) {
      for (const tab of Object.keys(DEFAULT_TAB_GROUPS)) {
        const groups = stored[tab];
        if (Array.isArray(groups)) filters[tab] = CHAT_GROUPS.filter((group) => groups.includes(group));
      }
    }
  } catch {
  }
  return filters;
}

export function saveFilters(): void {
  try {
    if (Object.keys(saved!).length) localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
  }
}

export const tabGroups = (tab: string): readonly ChatGroup[] => (saved ??= loadFilters())[tab] ?? DEFAULT_TAB_GROUPS[tab]!;

export const tabShowsGroup = (tab: string, group: ChatGroup): boolean => tabGroups(tab).includes(group);

export const tabShowsKind = (tab: string, kind: ChatKind): boolean => tabShowsGroup(tab, GROUP_OF_KIND[kind]);

export function setTabGroup(tab: string, group: ChatGroup, on: boolean): void {
  const groups = tabGroups(tab);
  const next = CHAT_GROUPS.filter((g) => (g === group ? on : groups.includes(g)));
  if (CHAT_GROUPS.every((g) => next.includes(g) === DEFAULT_TAB_GROUPS[tab]!.includes(g))) delete saved![tab];
  else saved![tab] = next;
  saveFilters();
}

export const isDefaultTab = (tab: string): boolean => (tabGroups(tab), !saved![tab]);

export function resetTab(tab: string): void {
  tabGroups(tab);
  delete saved![tab];
  saveFilters();
}

export const showsInBubble = (kind: ChatKind, tab: string): boolean =>
  (isCombatKind(kind) && tab === "combat") || (tabShowsKind("all", kind) && !isCombatKind(kind));

export function firstToDrop<T>(lines: Iterable<T>, added: T, isCombat: (line: T) => boolean): T | null {
  const combat = isCombat(added);
  let first: T | null = null;
  let count = 0;
  for (const line of lines) {
    if (isCombat(line) === combat) {
      first ??= line;
      count++;
    }
  }
  return count > (combat ? 100 : 200) ? first : null;
}
