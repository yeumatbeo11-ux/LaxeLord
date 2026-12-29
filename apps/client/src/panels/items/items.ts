import type { Frame } from "@laxelore/protocol/framing.js";
import { loadItemTables, type ItemTables } from "../social/card/item-tables.js";
import { shownSkillLevel } from "../social/card/skill-rules.js";
import { ItemsUi, type ItemsExtension, type ItemsUiOptions } from "./items-ui.js";
import type { QuickBarEntry } from "./quick-bars.js";
import { ItemStore, type ItemStoreHost, type StoreEvent } from "./store.js";

export type ItemsOptions = Omit<ItemStoreHost, "tables"> & ItemsUiOptions;

export interface Items {
  store: ItemStore;
  ui: ItemsUi;
  receive(frame: Frame): void;
  extend(extension: ItemsExtension): void;
  on(listener: (event: StoreEvent) => void): () => boolean;
  quickBar(n?: number): (QuickBarEntry | null)[];
  useQuick(index: number): { skill: number } | null;
  interact(objectId: number): boolean;
  destroy(): void;
}

export async function loadItems(options: ItemsOptions & { base: string }): Promise<Items> {
  return createItems({ ...options, tables: await loadItemTables(options.base) });
}

export function createItems(options: ItemsOptions & { tables: ItemTables }): Items {
  const store = new ItemStore(options);
  const ui = new ItemsUi(store, options);
  const extensions: ItemsExtension[] = [];
  const off = store.on((event) => {
    if (event.t === "change") ui.update();
    if (event.t === "trade") {
      if (event.trade) ui.open(event.trade.kind);
      else {
        ui.close("shop");
        ui.close("storage");
      }
    }
  });
  const timer = setInterval(() => ui.tick(), 100);
  return {
    store,
    ui,
    receive(frame) {
      store.receive(frame);
      for (const extension of extensions) extension.receive?.(frame);
    },
    extend(extension) {
      extensions.push(extension);
      ui.extend(extension);
    },
    on: (listener) => store.on(listener),
    quickBar: (n = 10) =>
      store.quick.slice(0, n).map(({ type, id }): QuickBarEntry | null => {
        if (type === "item") {
          const info = store.tables.item(id);
          const count = store.countOf(id);
          return info
            ? {
                type,
                code: id,
                name: info.name,
                icon: store.tables.icon(store.iconOf(info)),
                count,
                cooldownFraction: store.cooldownFraction(id),
                usable: count > 0,
              }
            : null;
        }
        const skill = type === "skill" ? store.tables.skill(id) : void 0;
        const level = skill ? shownSkillLevel(store.skills, skill) : 0;
        if (!skill || type !== "skill") return null;
        const code = level > 0 && !skill.gauge ? skill.baseId * 10 + level - 1 : id;
        return {
          type,
          code,
          name: skill.name,
          icon: store.tables.icon(skill.icon),
          count: 0,
          cooldownFraction: 0,
          usable: skill.gauge || (level > 0 && (store.stats?.mp ?? 0) >= (store.tables.skillLevel(code)?.mp ?? 0)),
        };
      }),
    useQuick(index) {
      const entry = this.quickBar(index + 1)[index];
      if (entry?.type === "skill") return { skill: entry.code };
      if (entry) {
        const slot = store.bag.findIndex((item) => item?.id === entry.code);
        if (slot >= 0) store.use(slot);
      }
      return null;
    },
    interact(objectId) {
      if (store.groundHas(objectId)) store.pickUp(objectId);
      else if (store.trades(objectId)) store.openTrade(objectId);
      else return extensions.some((extension) => extension.interact?.(objectId));
      return true;
    },
    destroy() {
      clearInterval(timer);
      off();
      ui.unmount();
    },
  };
}
