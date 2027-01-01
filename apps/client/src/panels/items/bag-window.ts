import { BAG_SLOTS } from "@laxelore/protocol/wire.js";
import { pair } from "../../i18n/i18n.js";
import { classNames } from "../../ui/classes.js";
import { el, setText, setVar } from "../../ui/dom.js";
import { ItemCell } from "../social/card/item-cell.js";
import { goldText, itemText, itemTextList } from "../social/card/texts.js";
import { tagThing } from "../social/card/things.js";
import type { Thing } from "../social/card/types.js";
import { SlotPages } from "./slot-pages.js";
import type { ItemStore } from "./store.js";
import { createItemWindow, type ItemWindowControl } from "./window.js";

export const WORN_PLACE_NAMES = itemTextList(
  "head",
  "offHand",
  "mainHand",
  "offHand",
  "mainHand",
  "armour",
  "sash",
  "gloves",
  "boots",
  "ring",
  "ring",
  "necklace",
  "relicStone",
);

const GRID_AREAS = ["head", "off", "main", "off", "main", "armour", "sash", "gloves", "boots", "ringa", "ringb", "neck", "stone"];

export function bagWindow(
  store: ItemStore,
  windows: ItemWindowControl,
): { el: HTMLElement; draw(): void; tick: () => void } {
  const worn = Array.from({ length: 13 }, (_, slot) => {
    const cell = new ItemCell(
      { t: "spot", spot: { place: "equip", slot } } as Thing,
      itemText("placeEmpty", { place: WORN_PLACE_NAMES[slot]! }),
      "it-worn",
    );
    setVar(cell.el, "--place", String(slot));
    cell.el.style.gridArea = GRID_AREAS[slot]!;
    return cell;
  });
  const sets = [0, 1].map((set) =>
    el(
      "button",
      "it-set",
      {
        type: "button",
        title: itemText("weaponSet", { n: set + 1 }),
        onclick: () => store.chooseWeapons(set),
        attrs: { "aria-label": itemText("weaponSet", { n: set + 1 }) },
      },
      String(set + 1),
    ),
  );
  const pages = new SlotPages("bag", BAG_SLOTS, store, windows);
  const gold = el("b");
  const weight = el("b");
  const load = tagThing(el("div", "it-load", {}, el("i"), weight), { t: "about", what: "carry" });
  const classLine = el("span", "it-class");
  const coin = el("button", "it-coin", {
    type: "button",
    title: itemText("dropGold"),
    attrs: { "aria-label": itemText("dropGold") },
    onclick: () =>
      windows.amount(
        itemText("dropGold"),
        store.stats?.money ?? 0,
        itemText("drop"),
        (n) => store.dropMoney(n),
        1,
        (n) => itemText("dropAsk", { name: goldText(n) }),
      ),
  });
  const { el: window } = createItemWindow(
    "bag",
    itemText("inventory"),
    windows,
    el(
      "div",
      "it-doll",
      {},
      el("div", "it-figure", {}, classLine, el("div", "it-sets", {}, el("span", "", {}, itemText("weapons")), ...sets)),
      ...worn.map((cell) => cell.el),
    ),
    el(
      "div",
      "it-carry",
      {},
      pages.el,
      el("div", "it-purse", {}, coin, gold, el("span", "it-scales", { attrs: { "aria-hidden": "true" } }), load),
    ),
  );
  return {
    el: window,
    draw() {
      const { stats } = store;
      worn.forEach((cell, slot) => {
        cell.item(store, store.equip[slot] ?? null);
        if (slot >= 1 && slot <= 4) cell.el.hidden = +(slot > 2) !== store.weaponSet;
      });
      sets.forEach((button, set) => button.setAttribute("aria-pressed", String(set === store.weaponSet)));
      pages.draw(store.bag);
      setText(gold, goldText(stats?.money ?? 0));
      coin.disabled = !stats?.money || store.trade !== null;
      setText(weight, pair(String(stats?.weight ?? 0), String(stats?.maxWeight ?? 0)));
      setText(classLine, stats ? itemText("classOver", { class: classNames[stats.classId] ?? "", level: stats.level }) : "");
      const full = stats && stats.maxWeight > 0 ? stats.weight / stats.maxWeight : 0;
      setVar(load, "--f", Math.min(1, full).toFixed(3));
      load.classList.toggle("is-full", full >= 0.9);
    },
    tick: () => pages.tick(store.bag),
  };
}
