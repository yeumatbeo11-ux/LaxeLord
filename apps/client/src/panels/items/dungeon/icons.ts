import { EFFECT_ICONS } from "../../../data/effect-icons.js";

export const ICON_EFFECTS: Record<string, number> = {
  out: 16150,
  front: 10160,
  together: 10140,
  light: 10190,
  soul: 13e3,
  shield: 12e3,
  brand: 16090,
  rise: 16120,
  pulse: 16100,
  mend: 10040,
  flame: 16060,
  strong: 1e4,
  dim: 10200,
  frenzy: 10310,
  stun: 16080,
};
const ICONS_PER_ROW = 16;

export function effectIcon(name: string, className = "dg-icon"): HTMLElement {
  const icon = document.createElement("i");
  const index = EFFECT_ICONS[ICON_EFFECTS[name]!]!;
  icon.className = `${className} ef-picture`;
  icon.style.backgroundPosition = `${((index % ICONS_PER_ROW) * 100) / 15}% ${(Math.floor(index / ICONS_PER_ROW) * 100) / 4}%`;
  icon.setAttribute("aria-hidden", "true");
  return icon;
}
