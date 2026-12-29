import { button, el, setText } from "../../ui/dom.js";
import { goldText, itemText } from "../social/card/texts.js";
import { SlotPages } from "./slot-pages.js";
import type { ItemStore } from "./store.js";
import { createItemWindow, type ItemWindowControl } from "./window.js";

export function storageWindow(store: ItemStore, windows: ItemWindowControl): { el: HTMLElement; draw(): void } {
  const pages = new SlotPages("storage", 45, store, windows);
  const gold = el("b");
  const putIn = button(itemText("putIn"), "it-small", () =>
    windows.amount(itemText("goldIn"), store.stats?.money ?? 0, itemText("putIn"), (n) => store.storeMoney(n)),
  );
  const takeOut = button(itemText("takeOut"), "it-small", () =>
    windows.amount(itemText("goldOut"), store.storageMoney, itemText("takeOut"), (n) => store.storeMoney(-n)),
  );
  const { el: window } = createItemWindow(
    "storage",
    itemText("storage"),
    windows,
    pages.el,
    el("div", "it-purse", {}, el("span", "it-coin", { attrs: { "aria-hidden": "true" } }), gold),
    el("div", "it-foot", {}, putIn, takeOut),
  );
  return {
    el: window,
    draw() {
      pages.draw(store.storage);
      setText(gold, goldText(store.storageMoney));
      putIn.disabled = !store.stats?.money;
      takeOut.disabled = store.storageMoney === 0;
    },
  };
}
