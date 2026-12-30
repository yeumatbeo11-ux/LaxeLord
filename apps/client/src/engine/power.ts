export type Unfocused = "sleep" | "eco" | "normal";
export type Power = "full" | "eco" | "sleep";

export const ECO_FPS = 10;

/** Nobody sees a hidden page, so it sleeps whatever the player chose. */
export function powerOf(hidden: boolean, focused: boolean, choice: Unfocused): Power {
  if (hidden) return "sleep";
  return focused || choice === "normal" ? "full" : choice;
}

let current: Power = "full";
const waiting: (() => void)[] = [];

export const power = (): Power => current;

export function setPower(next: Power): void {
  current = next;
  if (next !== "sleep") for (const fn of waiting.splice(0)) fn();
}

/** Runs it now, or when the window wakes: a loop that asks for its frames here stands still while the window sleeps. */
export function whenAwake(fn: () => void): void {
  if (current === "sleep") waiting.push(fn);
  else fn();
}

/** The time between two pictures of a small view (bag, character list) that wants one every `ms`. */
export const viewGap = (ms: number): number => (current === "sleep" ? Infinity : current === "eco" ? Math.max(ms, 1000 / ECO_FPS) : ms);
