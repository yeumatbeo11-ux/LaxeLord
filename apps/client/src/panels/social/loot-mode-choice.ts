import { el } from "../../ui/dom.js";
import { lootModeAbout, lootModeLabel, lootText } from "../../hud/loot/words.js";
import { lootMode, type ChestModeName } from "./loot-mode.js";

export function lootModeChoice(isLeader: boolean): HTMLElement | null {
  const { now } = lootMode;
  return now
    ? el(
        "div",
        "sx-loot cl-mode",
        { attrs: { role: "radiogroup", "aria-label": lootText("mode") } },
        el("span", "", {}, lootText("mode")),
        ...(["dice", "leader"] as ChestModeName[]).map((mode) =>
          el(
            "button",
            "lx-choice",
            {
              type: "button",
              disabled: !isLeader || now.locked,
              title: isLeader && now.locked ? lootText("modeLocked") : lootModeAbout(mode),
              onclick: () => {
                lootMode.choose(mode);
              },
              attrs: { role: "radio", "aria-checked": String(now.mode === mode) },
            },
            lootModeLabel(mode),
          ),
        ),
      )
    : null;
}
