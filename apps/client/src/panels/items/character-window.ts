import { fixed, pair, signed } from "../../i18n/i18n.js";
import { classNames } from "../../ui/classes.js";
import { el, setText } from "../../ui/dom.js";
import { statValues } from "../social/card/item-rules.js";
import { canLearnAnySkill } from "../social/card/skill-rules.js";
import { itemText, itemTextList, statNames, type ItemTextKey } from "../social/card/texts.js";
import { tagThing } from "../social/card/things.js";
import type { Thing } from "../social/card/types.js";
import { TIP_ID } from "./about.js";
import { duelRecord } from "./duels.js";
import type { ItemStore } from "./store.js";
import { createItemWindow, type ItemWindowControl } from "./window.js";

export const STAT_ADD_LABELS = itemTextList("moreStrength", "moreCondition", "moreAgility", "moreIntelligence", "moreWisdom");

const DERIVED = ["meleeAttack", "rangedAttack", "magicAttack", "defence", "magicDefence", "attackSpeed", "walkingSpeed"] as const;

export function characterWindow(store: ItemStore, windows: ItemWindowControl): { el: HTMLElement; draw(): void } {
  const line = (label: string, what: number | string, className = ""): { value: HTMLElement; el: HTMLDivElement } => {
    const value = el("b");
    return {
      value,
      el: tagThing(
        el(
          "div",
          `it-line ${className}`.trim(),
          {},
          typeof what == "number"
            ? el("button", "lx-about", { type: "button", attrs: { "aria-describedby": TIP_ID } }, label)
            : el("span", "lx-about", { tabIndex: 0, attrs: { "aria-describedby": TIP_ID } }, label),
          value,
        ),
        { t: "about", what } as Thing,
      ),
    };
  };
  const who = el("strong", "it-who");
  const points = el("b");
  const vitals = [line(itemText("health"), "health"), line(itemText("mana"), "mana")];
  const stats = statNames.map((name, i) => {
    const row = line(name, i, "is-stat");
    const extra = el("em");
    const plus = el("button", "it-add", {
      type: "button",
      onclick: () => store.spendStat(i),
      attrs: { "aria-label": STAT_ADD_LABELS[i]! },
    });
    row.value.after(extra);
    row.el.append(plus);
    return { ...row, extra, plus };
  });
  const derived = DERIVED.map((key) => line(itemText(key as ItemTextKey), key));
  const pointsLine = el("div", "it-points", {}, el("span", "", {}, itemText("pointsToSpend")), points);
  const skillPoints = el("b");
  const toSkills = el(
    "button",
    "it-to-skills",
    { type: "button", onclick: () => windows.open("skills") },
    el("span", "", {}, itemText("skillPoints")),
    skillPoints,
  );
  const { el: window } = createItemWindow(
    "character",
    itemText("character"),
    windows,
    who,
    el(
      "div",
      "it-columns",
      {},
      el("div", "", {}, el("h3", "", {}, itemText("attributes")), ...stats.map((row) => row.el), pointsLine, toSkills),
      el("div", "", {}, el("h3", "", {}, itemText("inBattle")), ...vitals.map((row) => row.el), ...derived.map((row) => row.el)),
    ),
    duelRecord.panel(),
  );
  return {
    el: window,
    draw() {
      const s = store.stats;
      if (!s) return;
      setText(who, itemText("classLevel", { class: classNames[s.classId] ?? "", level: s.level }));
      setText(vitals[0]!.value, pair(String(s.hp), String(s.maxHp)));
      setText(vitals[1]!.value, pair(String(s.mp), String(s.maxMp)));
      setText(points, String(s.statPoints));
      pointsLine.classList.toggle("has-points", s.statPoints > 0);
      setText(skillPoints, String(s.skillPoints));
      toSkills.classList.toggle("has-points", canLearnAnySkill(store.tables, store.skills, s));
      statValues(s).forEach((value, i) => {
        const { value: shown, extra, plus } = stats[i]!;
        const bonus = s.bonus[i] ?? 0;
        setText(shown, String(value));
        setText(extra, bonus === 0 ? "" : bonus > 0 ? signed(bonus) : String(bonus));
        plus.disabled = s.statPoints === 0;
      });
      const range = ([low, high]: [number, number]): string => pair(String(low), String(high), " - ");
      [
        range(s.meleeAttack),
        range(s.rangedAttack),
        range(s.magicAttack),
        String(s.defense),
        String(s.magicDefense),
        itemText("seconds", { n: fixed(s.attackSpeed / 1e3, 2) }),
        String(s.moveSpeed),
      ].forEach((text, i) => setText(derived[i]!.value, text));
    },
  };
}
