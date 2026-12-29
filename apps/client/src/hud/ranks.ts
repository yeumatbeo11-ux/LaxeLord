import { namespace } from "../i18n/i18n.js";

export const fighterTexts = {
  title1: "Brave",
  title2: "Fierce Warrior",
  title3: "Hero",
  title4: "General",
  title5: "Commander",
  title6: "Overlord",
  title7: "God of War",
  duels: "Duels",
  winner: "Winner Points",
  battle: "Battle Points",
  record: "Won and lost",
  score: "{wins} / {losses} ({rate})",
  next: "A title everybody sees: {title} at {n} Winner Points.",
  highest: "You carry the highest title there is.",
  won: "You earned {winner} Winner Points and {battle} Battle Points.",
  lost: "You lost {battle} Battle Points.",
};

const fighterText = namespace("fighters", fighterTexts);

export const RANK_STEPS: [points: number, color: number][] = [
  [100, 16777205],
  [300, 16777185],
  [900, 16777157],
  [1800, 16777115],
  [3600, 16640107],
  [4200, 16767047],
  [8400, 16763401],
];

const RANK_TINTS = RANK_STEPS.map(([, color]) => ({
  r: (color >> 16) / 255,
  g: ((color >> 8) & 255) / 255,
  b: (color & 255) / 255,
}));

export const rankStep = (winnerPoints: number): number =>
  RANK_STEPS.findLastIndex(([points]) => winnerPoints >= points) + 1;

export const rankTitle = (step: number): string => fighterText(`title${step}` as keyof typeof fighterTexts);

const ranks = new Map<number, number>();
let shown = false;

export function rankOf(objectId: number): { step: number; name: string; tint: { r: number; g: number; b: number } } | null {
  const step = shown ? (ranks.get(objectId) ?? 0) : 0;
  return step > 0 ? { step, name: rankTitle(step), tint: RANK_TINTS[step - 1]! } : null;
}

export function setRank(objectId: number, winnerPoints: number): void {
  const step = rankStep(winnerPoints);
  if (step > 0) ranks.set(objectId, step);
  else ranks.delete(objectId);
}

export function showRanks(on: boolean): void {
  shown = on;
}

export function clearRanks(): void {
  ranks.clear();
  shown = false;
}
