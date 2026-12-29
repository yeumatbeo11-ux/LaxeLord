import { CraftWindow, type CraftTab } from "./craft-window.js";
import { gatherBar } from "./gather-bar.js";
import { CraftStore, WORN_OFFSET, type CraftEvent } from "./store.js";
import { AUTO_CRAFT_SCROLL, loadCraftTables, type CraftTables } from "./tables.js";
import { craftText } from "./texts.js";
import type { ItemAction, ItemsPanel } from "./types.js";

export interface Craft {
  store: CraftStore;
  on(listener: (event: CraftEvent) => void): () => boolean;
  open(tab?: CraftTab, key?: number): void;
}

export async function loadCraft({
  base,
  ...options
}: {
  base?: string;
  items: ItemsPanel;
  paceMs?: number;
}): Promise<Craft> {
  return createCraft({ ...options, tables: await loadCraftTables(base) });
}

export function createCraft({ items, tables, paceMs }: { items: ItemsPanel; tables: CraftTables; paceMs?: number }): Craft {
  const store = new CraftStore({ items: items.store, tables, ...(paceMs === undefined ? {} : { paceMs }) });
  const bar = gatherBar(store);
  const enhanceAction = (slot: number): ItemAction[] =>
    items.store.teachers.near("enhance") && store.pieces().some((piece) => piece.slot === slot)
      ? [{ label: craftText("enhance"), run: () => open("enhance", slot) }]
      : [];
  let view: CraftWindow | undefined;
  const open = (tab?: CraftTab, key?: number): void => {
    if (tab) view?.choose(tab, key);
    items.ui.open("craft");
  };
  store.on((event) => {
    if (event.t === "change") items.ui.update();
    if (event.t === "open") open(event.tab);
    if (event.t === "better" && view?.el.hidden !== false) {
      items.store.say("toast", craftText("betterMade", { item: store.nameWithMake(event.item) }));
    }
  });
  items.extend({
    receive: (message) => store.receive(message),
    interact: (objectId) => store.interact(objectId),
    windows: [
      {
        name: "craft",
        title: craftText("crafting"),
        key: "KeyO",
        keyLabel: "O",
        pageOf: "skills",
        make: (asks) => (view = new CraftWindow(store, asks)),
      },
    ],
    actions: (slot) =>
      items.store.bag[slot]?.id === AUTO_CRAFT_SCROLL
        ? [{ label: craftText("crafting"), run: () => open("recipes") }]
        : enhanceAction(slot),
    wornActions: (slot) => enhanceAction(WORN_OFFSET + slot),
    overlay: bar.el,
    update() {
      view?.shown();
      bar.draw();
    },
    tick() {
      store.tick();
      bar.draw();
    },
    cancel() {
      if (store.gathering) {
        store.stopGathering();
        return true;
      }
      return false;
    },
  });
  return { store, on: (listener) => store.on(listener), open };
}
