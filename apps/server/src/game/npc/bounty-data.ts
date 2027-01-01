import { readFileSync } from "node:fs";
import { MOUNTS } from "../mounts/data.js";
import { QuestWhat, type Pair, type QuestDef } from "./data.js";
import type { ListedQuest } from "./wire.js";

interface Bounty extends Pick<ListedQuest, "id" | "do" | "exp" | "money" | "title" | "goal"> {
  need: Pair;
}

const { npc, offer, progress, complete, bands, mountQuest: ride } = JSON.parse(readFileSync(new URL("./data/bounties.json", import.meta.url), "utf8")) as {
  npc: number;
  offer: string;
  progress: string;
  complete: string;
  mountQuest: Bounty & Pick<ListedQuest, "level" | "offer" | "progress" | "complete"> & { mount: number };
  bands: { level: number; quests: Bounty[] }[];
};

export const BOUNTY_NPC = npc;
export const PER_DAY = 3;
/** Days since 1970, UTC. */
export const today = (): number => Math.floor(Date.now() / 86_400_000);

/** As the client gets them: its own quest data has none of these. */
export const listedBounties: ReadonlyMap<number, ListedQuest> = new Map(
  bands.flatMap(({ level, quests }) =>
    quests.map((q): [number, ListedQuest] => [
      q.id,
      { ...q, need: [q.need], level, start: npc, end: npc, class: 0, items: [], pick: [], give: [], offer, progress, notyet: progress, complete },
    ]),
  ),
);

/** Done once: the first animal to ride. */
export const mountQuest: ListedQuest = {
  ...{ id: ride.id, level: ride.level, do: ride.do, need: [ride.need], exp: ride.exp, money: ride.money, title: ride.title, goal: ride.goal },
  ...{ offer: ride.offer, progress: ride.progress, notyet: ride.progress, complete: ride.complete },
  ...{ start: npc, end: npc, class: 0, items: [[MOUNTS.find((m) => m.id === ride.mount)!.item, 1]], pick: [], give: [] },
};

const toDef = ({ id, level, start, end, title, exp, money, need, items, do: what }: ListedQuest): QuestDef => ({
  ...{ id, level, start, end, title, exp, money, need, items, what: QuestWhat[what] },
  ...{ classId: 0, pick: [], pickStep: 1, after: 0, next: 0, bring: [] },
});

export const danvianQuests = (): QuestDef[] => [
  ...[...listedBounties.values()].map((q): QuestDef => ({ ...toDef(q), daily: true })),
  { ...toDef(mountQuest), mount: ride.mount },
];

/** The day's bounties for a level: the next ones of its pool each day. */
export function bountiesOf(level: number, day: number): number[] {
  const { quests } = bands.findLast((b) => level >= b.level) ?? bands[0]!;
  return Array.from({ length: PER_DAY }, (_, i) => quests[(day + i) % quests.length]!.id);
}
