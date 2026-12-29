import { el } from "../../ui/dom.js";
import { ItemCell } from "../social/card/item-cell.js";
import { itemText } from "../social/card/texts.js";
import type { Item, Thing } from "../social/card/types.js";
import type { ItemStore, Place } from "./store.js";
import { createTabs, PAGE_SIZE, type ItemTabs, type ItemWindowControl } from "./window.js";

export class SlotPages {
  store: ItemStore;
  el: HTMLDivElement;
  #cells: ItemCell[];
  #tabs: ItemTabs;
  #sort: HTMLButtonElement;

  constructor(place: Place, count: number, store: ItemStore, windows: Pick<ItemWindowControl, "sort">) {
    this.store = store;
    this.#sort = el(
      "button",
      "it-sort",
      { type: "button", title: itemText("sortHint"), onclick: () => windows.sort(place) },
      el("span", "", {}, itemText("sort")),
    );
    this.#cells = Array.from({ length: count }, (_, slot) => new ItemCell({ t: "spot", spot: { place, slot } } as Thing));
    const grid = el("div", "it-grid", {}, ...this.#cells.map((cell) => cell.el));
    const show = (page: number): void =>
      this.#cells.forEach((cell, i) => {
        cell.el.hidden = Math.floor(i / PAGE_SIZE) !== page;
      });
    this.#tabs = createTabs(
      Array.from({ length: Math.ceil(count / PAGE_SIZE) }, (_, i) => String(i + 1)),
      show,
    );
    [...this.#tabs.el.children].forEach((tab, i) => {
      (tab as HTMLElement).dataset.page = String(i);
      (tab as HTMLElement).dataset.place = place;
    });
    show(0);
    this.el = el("div", "it-pages", {}, el("div", "it-top", {}, this.#tabs.el, this.#sort), grid);
  }

  draw(items: (Item | null)[]): void {
    this.#sort.hidden = !this.store.sorts;
    this.#sort.disabled = this.store.sorting;
    this.#cells.forEach((cell, i) => cell.item(this.store, items[i] ?? null));
    [...this.#tabs.el.children].forEach((tab, i) =>
      tab.classList.toggle("has-items", items.slice(i * PAGE_SIZE, (i + 1) * PAGE_SIZE).some(Boolean)),
    );
  }

  tick(items: (Item | null)[]): void {
    this.#cells.forEach((cell, i) => {
      const item = items[i];
      if (item) cell.cooldown(this.store.cooldownFraction(item.id));
    });
  }
}
