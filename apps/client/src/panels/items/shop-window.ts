import { button, el, setText } from "../../ui/dom.js";
import { ItemCell } from "../social/card/item-cell.js";
import { goldText, itemText } from "../social/card/texts.js";
import { tagThing } from "../social/card/things.js";
import type { Thing } from "../social/card/types.js";
import type { ItemStore } from "./store.js";
import { createItemWindow, createTabs, type ItemWindowControl } from "./window.js";

export function shopWindow(store: ItemStore, windows: ItemWindowControl): { el: HTMLElement; draw: () => void } {
  const list = el("div", "it-list");
  const repairAll = button(itemText("repairAll"), "it-small", () => store.repairAll());
  let drawn = "";
  const tabs = createTabs([itemText("buy"), itemText("buyBack")], () => {
    drawn = "";
    list.scrollTop = 0;
    draw();
  });
  const { el: window, title } = createItemWindow(
    "shop",
    itemText("shop"),
    windows,
    tabs.el,
    list,
    el("div", "it-foot", {}, repairAll),
  );
  function draw(): void {
    const npc = store.trade?.kind === "shop" ? store.trade.npc : void 0;
    const buyBack = tabs.index === 1;
    setText(title, npc?.info.title || itemText("shop"));
    const cost = store.repairCost(store.wornSpots);
    const money = store.stats?.money ?? 0;
    repairAll.disabled = cost === 0;
    setText(repairAll, cost > 0 ? itemText("repairAllFor", { price: goldText(cost) }) : itemText("repairAll"));
    const sold = npc ? store.soldTo(npc.objectId) : [];
    const key = JSON.stringify([
      npc?.objectId,
      buyBack,
      buyBack ? sold.map((entry) => [entry.item.id, entry.item.count, entry.price]) : 0,
      store.stats?.level,
      store.stats?.classId,
      store.stats?.tendency,
    ]);
    if (key !== drawn) {
      drawn = key;
      const row = (thing: Thing, cell: ItemCell, name: string, price: number): HTMLButtonElement => {
        const line = tagThing(
          el("button", "it-row", { type: "button" }, cell.el, el("span", "it-name", {}, name), el("span", "it-price", {}, goldText(price))),
          thing,
        );
        line.dataset.price = String(price);
        const face = el("span", cell.el.className.replace("it-thing", "").trim());
        face.append(...cell.el.childNodes);
        cell.el.replaceWith(face);
        return line;
      };
      const rows = buyBack
        ? sold
            .map(({ item, price }, index) => {
              const thing: Thing = { t: "sold", index };
              const cell = new ItemCell(thing);
              cell.item(store, item);
              return row(thing, cell, `${store.nameOf(item)}${item.count > 1 ? ` (${item.count})` : ""}`, price);
            })
            .reverse()
        : store.stock().map(({ index, info, price }) => {
            const thing: Thing = { t: "goods", index };
            const cell = new ItemCell(thing);
            cell.item(
              store,
              { id: info.id, count: 1, durability: info.durability, intensify: 0, quality: 0, options: [], text: "" },
              info,
            );
            return row(thing, cell, info.name, price);
          });
      list.replaceChildren(
        ...(rows.length > 0 ? rows : [el("p", "it-none", {}, itemText(buyBack ? "buyBackHint" : "nothingForSale"))]),
      );
    }
    for (const line of list.querySelectorAll<HTMLElement>(".it-row"))
      line.classList.toggle("is-dear", Number(line.dataset.price) > money);
  }
  return { el: window, draw };
}
