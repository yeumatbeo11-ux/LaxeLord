import { namespace } from "../../i18n/i18n.js";
import type { Item } from "../social/card/types.js";
import type { ItemStore, Spot } from "./store.js";

export const itemLinkText = namespace("itemlink", {
  linkInChat: "Link in chat",
  orShift: "Or hold Shift and click the item.",
  atMost: "At most {n} items in one line.",
  gone: "You no longer have that item. Your text is back in the chat.",
  card: "Item from the chat",
  justKind: "From a shop or a list, not an item of this player.",
  close: "Close",
});

export const LINK_PLACES = [
  ["bag", "bag"],
  ["equip", "worn"],
  ["storage", "storage"],
] as const;

export type LinkTarget = { in: string; slot: number; id: number } | { id: number };
export interface ItemLink {
  name: string;
  find(): LinkTarget;
}

export function spotLink(store: ItemStore, { place, slot }: Spot): ItemLink | null {
  const item = store.at({ place, slot });
  const where = LINK_PLACES.find(([name]) => name === place);
  if (!item || !where) return null;
  const same = (other: Item | null): boolean =>
    other !== null &&
    other.id === item.id &&
    other.intensify === item.intensify &&
    other.quality === item.quality &&
    other.text === item.text &&
    other.options.join() === item.options.join();
  const here = { in: where[1], slot, id: item.id };
  return {
    name: store.nameOf(item),
    find() {
      if (same(store[where[0]][slot] ?? null)) return here;
      for (const [name, label] of LINK_PLACES) {
        const i = store[name].findIndex(same);
        if (i >= 0) return { in: label, slot: i, id: item.id };
      }
      return here;
    },
  };
}

export function itemIdLink(store: ItemStore, itemId: number): ItemLink | null {
  const info = store.tables.item(itemId);
  return info ? { name: info.name, find: () => ({ id: itemId }) } : null;
}
