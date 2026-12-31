import { readFileSync } from "node:fs";
import { QuestWhat, type Pair, type QuestDef } from "./data.js";
import type { ListedQuest } from "./wire.js";

interface Bounty extends Pick<ListedQuest, "id" | "do" | "exp" | "money" | "title" | "goal"> {
  need: Pair;
}

const { npc, offer, progress, complete, bands } = JSON.parse(readFileSync(new URL("./data/bounties.json", import.meta.url), "utf8")) as {
  npc: number;
  offer: string;
  progress: string;
  complete: string;
  bands: { level: number; quests: Bounty[] }[];
};

export const BOUNTY_NPC = npc;
export const PER_DAY = 3;

/** As the client gets them: its own quest data has none of these. */
export const listedBounties: ReadonlyMap<number, ListedQuest> = new Map(
  bands.flatMap(({ level, quests }) =>
    quests.map((q): [number, ListedQuest] => [
      q.id,
      { ...q, need: [q.need], level, start: npc, end: npc, class: 0, items: [], pick: [], give: [], offer, progress, notyet: progress, complete },
    ]),
  ),
);

export const bountyDefs = (): QuestDef[] =>
  [...listedBounties.values()].map(({ id, level, start, end, title, exp, money, need, do: what }) => ({
    ...{ id, level, start, end, title, exp, money, need, what: QuestWhat[what], daily: true },
    ...{ classId: 0, items: [], pick: [], pickStep: 1, after: 0, next: 0, bring: [] },
  }));

/** The day's bounties for a level: the next ones of its pool each day. */
export function bountiesOf(level: number, day: number): number[] {
  const { quests } = bands.findLast((b) => level >= b.level) ?? bands[0]!;
  return Array.from({ length: PER_DAY }, (_, i) => quests[(day + i) % quests.length]!.id);
}
