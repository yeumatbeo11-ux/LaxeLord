import { namespace } from "../i18n/i18n.js";

const POINTER_DELAY_MS = 200;

export function watchTouch(win: Window, set: (touch: boolean) => void, signal: AbortSignal): void {
  set(win.matchMedia("(pointer: coarse)").matches);
  const seen = (e: PointerEvent): void => {
    setTimeout(() => {
      if (!signal.aborted) set(e.pointerType !== "mouse");
    }, POINTER_DELAY_MS);
  };
  win.addEventListener("pointerup", seen, { capture: true, signal });
  win.addEventListener("pointercancel", seen, { capture: true, signal });
}

const { text } = namespace("classes", {
  c1: "Fighter",
  c2: "Mechanician",
  c3: "Blade Runner",
  c4: "Ranger",
  c5: "Knight",
  c6: "Atalanta",
  c7: "Magician",
  c8: "Priest",
  c9: "Mercenary",
  c10: "Defender",
  c11: "Slasher",
  c12: "Bard",
  c13: "Templar",
  c14: "Amazon",
  c15: "Mage",
  c16: "High Priest",
  c17: "Berserker",
  c18: "Engineer",
  c19: "Phantom",
  c20: "Conjurer",
  c21: "Paladin",
  c22: "Shifter",
  c23: "Enchanter",
  c24: "Bishop",
  c25: "Warrior",
  c26: "Meister",
  c27: "Shadow Blade",
  c28: "Sniper",
  c29: "Royal Guard",
  c30: "Dryad",
  c31: "Sage",
  c32: "Cardinal",
  c33: "Warlord",
  c34: "Guardian",
  c35: "Joker",
  c36: "Troubadour",
  c37: "Champion",
  c38: "Valkyrie",
  c39: "Arcane Walker",
  c40: "Disciple",
});

export const className = (id: number): string => (text as Record<string, string>)[`c${id}`] ?? "";

export const classNames: readonly string[] = Object.defineProperties(
  [] as string[],
  Object.fromEntries(Array.from({ length: 41 }, (_, i) => [i, { enumerable: true, get: () => className(i) }])),
);
