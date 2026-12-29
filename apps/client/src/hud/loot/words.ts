import { namespace } from "../../i18n/i18n.js";

export type LootPick = "need" | "greed" | "pass";
export type LootMode = "dice" | "leader";

export interface LotRoll {
  objectId: number;
  name: string;
  classId: number;
  pick: LootPick;
  value: number;
}

export interface LotWinner {
  objectId: number;
  name: string;
  classId: number;
}

export interface LotItem {
  id: number;
  count: number;
  quality: number;
}

export interface LotEnd {
  id: number;
  item: LotItem;
  by: "dice" | "leader" | "taken" | "nobody";
  winner?: LotWinner | null;
  rolls: LotRoll[];
  chest: boolean;
  full?: boolean;
}

const lootDefaults = {
  title: "Who gets it?",
  need: "Need",
  greed: "Greed",
  pass: "Pass",
  needAbout: "You will wear it yourself. Goes before Greed.",
  greedAbout: "You can use it for something else.",
  passAbout: "Leave it to the others.",
  notClass: "Your class cannot wear this.",
  tooHigh: "Your level is too high to need this.",
  choice: "Your choice: {pick}",
  wait: "Waiting for the others",
  tie: "A tie! They roll again.",
  rolls: "{name} rolls {n} ({pick}).",
  passes: "{name} passes.",
  wins: "{name} wins {item}.",
  youWin: "You win {item}!",
  nobody: "Everybody passed. {item} stays in the chest. Whoever wants it can take it.",
  nobodyGround: "Everybody passed. {item} lies on the ground. Whoever wants it can take it.",
  take: "Take",
  took: "{name} takes {item} from the chest.",
  ask: "Give {item} to {name}?",
  give: "Give",
  leaderBusy: "The leader is choosing.",
  gave: "{name} gets {item}. The leader chose.",
  leaderLate: "The leader did not choose. Now you roll for it.",
  cannotWear: "Cannot wear it",
  away: "Not here now",
  mode: "Boss loot",
  dice: "Dice",
  leader: "Leader decides",
  diceAbout: "Everybody who fought can roll for the rare pieces of a boss.",
  leaderAbout: "The leader chooses who gets the rare pieces of a boss.",
  modeIs: "Boss loot: {mode}.",
  modeJoin: "In this party the leader decides who gets the rare pieces of a boss.",
  modeLocked: "Not during a boss fight, and not before the loot is divided.",
  kept: "Your bag is full. {item} is kept for you.",
  keptGround: "Your bag is full. {item} lies on the ground for you.",
  piece: "Piece {n} of {max}",
};

export const lootText = namespace("loot", lootDefaults);

const ITEM_MARK = "\uFFFC";

const markItem = (text: string, itemName: string): { text: string; at: number; length: number } => {
  const shown = `[${itemName}]`;
  const at = text.indexOf(ITEM_MARK);
  return { text: text.replace(ITEM_MARK, () => shown), at, length: at < 0 ? 0 : shown.length };
};

export const pickLabel = (pick: LootPick): string => lootText(pick);

export const lootModeLabel = (mode: LootMode): string => lootText(mode === "leader" ? "leader" : "dice");

export const lootModeAbout = (mode: LootMode): string => lootText(mode === "leader" ? "leaderAbout" : "diceAbout");

const MANY_ROLLERS = 8;

function rollsLine({ rolls, winner }: LotEnd, me: number): string {
  const seen = new Set<string>();
  const lines: string[] = [];
  const many = new Set(rolls.map((roll) => `${roll.objectId} ${roll.name}`)).size > MANY_ROLLERS;
  for (const roll of rolls) {
    if (many && roll.objectId !== me && roll.objectId !== winner?.objectId) continue;
    if (roll.pick === "pass") {
      lines.push(lootText("passes", { name: roll.name }));
      continue;
    }
    if (!roll.value) continue;
    const key = `${roll.objectId} ${roll.name}`;
    if (seen.has(key)) {
      lines.push(lootText("tie"));
      seen.clear();
    }
    seen.add(key);
    lines.push(lootText("rolls", { name: roll.name, n: roll.value, pick: pickLabel(roll.pick) }));
  }
  return lines.join(" ");
}

export function lootEndLines(end: LotEnd, me: number, itemName: string): { text: string; at: number; length: number }[] {
  const { winner, chest } = end;
  const values = { name: winner?.name ?? "", item: ITEM_MARK };
  const lines: string[] = [];
  if (end.by === "nobody" || !winner) lines.push(lootText(chest ? "nobody" : "nobodyGround", { item: ITEM_MARK }));
  else if (end.by === "taken") lines.push(lootText("took", values));
  else if (end.by === "leader") lines.push(lootText("gave", values));
  else lines.push(rollsLine(end, me), winner.objectId === me ? lootText("youWin", { item: ITEM_MARK }) : lootText("wins", values));
  if (end.full) lines.push(lootText(chest ? "kept" : "keptGround", { item: ITEM_MARK }));
  return lines.filter(Boolean).map((line) => markItem(line, itemName));
}

export function lootModeNotice(
  update: { by?: unknown; mode: LootMode; locked?: boolean },
  before?: { mode: LootMode; locked?: boolean },
): string {
  if (update.by) return update.mode === before?.mode ? "" : `${lootText("modeIs", { mode: lootModeLabel(update.mode) })} ${lootModeAbout(update.mode)}`;
  return update.mode === "leader" && (before?.mode !== "leader" || before.locked === update.locked) ? lootText("modeJoin") : "";
}
