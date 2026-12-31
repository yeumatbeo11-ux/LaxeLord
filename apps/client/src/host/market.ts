import type { Frame } from "@laxelore/protocol/framing.js";
import { button, el } from "../ui/dom.js";
import { currentLanguage, signed } from "../i18n/i18n.js";
import { renderName } from "../ui/name-tags.js";
import { classNames } from "../ui/classes.js";
import { marketText } from "../i18n/texts/market.js";
import { Market, isShopItem } from "../app/market.js";
import { goldText } from "../panels/social/card/texts.js";
import { unmetNeeds } from "../panels/social/card/item-rules.js";
import { createTabs } from "../panels/items/window.js";
import {
  INPUT_DELAY_MS,
  MarketView,
  OwnStallView,
  VisitStallView,
  matchesWords,
  para,
  parseDigits,
  type ItemInfoLike,
  type ListPage,
  type MarketAsks,
  type MarketShop,
  type MarketStore,
} from "./market-views.js";

export { matchesWords };

type ListingRow = [shop: number, wanted: number, line: number, item: number, count: number, price: number, intensify: number, quality: number];

interface SearchFilter {
  wanted: boolean;
  text: string;
  kinds: number[] | "other";
  classOf: number;
  minLevel: number;
  maxLevel: number;
  maxPrice: number;
  sort: "price" | "level" | "name";
}

const NO_FILTER: SearchFilter = {
  wanted: false,
  text: "",
  kinds: [],
  classOf: 0,
  minLevel: 0,
  maxLevel: 0,
  maxPrice: 0,
  sort: "price",
};

const ITEM_TYPES: [Parameters<typeof marketText>[0], number[] | "other"][] = [
  ["allTypes", []],
  ["weapons", [1, 2, 3, 4, 5, 6, 7, 8]],
  ["swords", [1]],
  ["axes", [2]],
  ["blunts", [3]],
  ["claws", [4]],
  ["scythes", [5]],
  ["spears", [6]],
  ["bows", [7]],
  ["staffs", [8]],
  ["shields", [9]],
  ["armour", [10]],
  ["gloves", [11]],
  ["boots", [12]],
  ["headgear", [13]],
  ["sashes", [14]],
  ["jewels", [15, 16]],
  ["others", "other"],
];

interface Found {
  row: ListingRow;
  info: ItemInfoLike;
}

function search(rows: ListingRow[], filter: SearchFilter, item: (id: number) => ItemInfoLike | undefined): Found[] {
  const found = rows.flatMap((row) => {
    const info = item(row[3]);
    if (
      !info ||
      (row[1] === 1) !== filter.wanted ||
      !matchesWords(info.name, filter.text) ||
      (filter.kinds === "other"
        ? info.type === 1
        : filter.kinds.length > 0 && (info.type !== 1 || !filter.kinds.includes(info.kind)))
    )
      return [];
    const { classMask, level } = info.needs;
    return (filter.classOf > 0 && classMask !== 0 && !(classMask & (1 << (filter.classOf - 1)))) ||
      (filter.minLevel > 0 && level < filter.minLevel) ||
      (filter.maxLevel > 0 && level > filter.maxLevel) ||
      (filter.maxPrice > 0 && row[5] > filter.maxPrice)
      ? []
      : [{ row, info }];
  });
  const byPrice = (a: Found, b: Found) => (filter.wanted ? b.row[5] - a.row[5] : a.row[5] - b.row[5]);
  const sorts = {
    price: byPrice,
    level: (a: Found, b: Found) => a.info.needs.level - b.info.needs.level || byPrice(a, b),
    name: (a: Found, b: Found) => a.info.name.localeCompare(b.info.name, currentLanguage().locale) || byPrice(a, b),
  };
  return found.sort(sorts[filter.sort]);
}

interface SearchStore extends MarketStore {
  rows: ListingRow[];
  shops: Map<number, MarketShop>;
  searchedAt: number | null;
  search(): void;
  show(shop: MarketShop | undefined): void;
}

interface ItemTabs {
  el: HTMLDivElement;
  index: number;
  choose(i: number): void;
}

class SearchView extends MarketView {
  declare store: SearchStore;
  mine: () => void;
  #tabs: ItemTabs;
  #text = el("input", "lx-input mk-find", {
    type: "text",
    placeholder: marketText("itemName"),
    title: marketText("itemName"),
    attrs: { "aria-label": marketText("itemName"), autocomplete: "off" },
  });
  #type = this.#select(
    marketText("type"),
    ITEM_TYPES.map(([key], i) => [String(i), marketText(key)]),
  );
  #class = this.#select(marketText("class"), [
    ["0", marketText("allClasses")],
    ...classNames.slice(1, 9).map((name, i): [string, string] => [String(i + 1), name]),
  ]);
  #sort = this.#select(marketText("sorting"), [
    ["price", marketText("bestPrice")],
    ["level", marketText("sortLevel")],
    ["name", marketText("sortName")],
  ]);
  #minLevel = this.#small(marketText("levelFrom"));
  #maxLevel = this.#small(marketText("levelTo"));
  #maxPrice = this.#small(marketText("priceUpTo"));
  #found: Found[] = [];
  #foundFor: unknown[] = [];

  constructor(store: SearchStore, asks: MarketAsks, mine: () => void) {
    super("market", marketText("market"), store, asks);
    this.mine = mine;
    this.#tabs = createTabs([marketText("forSale"), marketText("wanted")], () => {
      this.chosen = "";
      this.draw();
    }) as unknown as ItemTabs;
    this.top.append(
      this.#tabs.el,
      button(marketText("refresh"), "it-small", () => store.search()),
      button(marketText("myShop"), "it-small", () => this.mine()),
    );
    this.el
      .querySelector(".it-body")!
      .insertBefore(
        el(
          "div",
          "mk-filters",
          {},
          this.#text,
          this.#type,
          this.#class,
          this.#minLevel,
          this.#maxLevel,
          this.#maxPrice,
          this.#sort,
        ),
        this.el.querySelector(".mk-body"),
      );
    this.#text.addEventListener("input", () => this.draw());
    this.foot.hidden = true;
  }

  #select(title: string, options: [string, string][]): HTMLSelectElement {
    return el(
      "select",
      "lx-drop mk-select",
      { title, onchange: () => this.draw(), attrs: { "aria-label": title } },
      ...options.map(([value, label]) => el("option", "", { value }, label)),
    );
  }

  #small(title: string): HTMLInputElement {
    return el("input", "lx-input mk-small", {
      type: "text",
      inputMode: "numeric",
      placeholder: title,
      title,
      oninput: () => this.draw(),
      attrs: { "aria-label": title, autocomplete: "off" },
    });
  }

  #filter(): SearchFilter {
    return {
      ...NO_FILTER,
      wanted: this.#tabs.index === 1,
      text: this.#text.value.trim(),
      kinds: ITEM_TYPES[Number(this.#type.value)]?.[1] ?? [],
      classOf: Number(this.#class.value),
      sort: this.#sort.value as SearchFilter["sort"],
      minLevel: parseDigits(this.#minLevel.value),
      maxLevel: parseDigits(this.#maxLevel.value),
      maxPrice: parseDigits(this.#maxPrice.value),
    };
  }

  page(): ListPage {
    const { store } = this;
    const { items, rows } = store;
    const filter = this.#filter();
    const key = [rows, JSON.stringify(filter)];
    if (key.some((k, i) => k !== this.#foundFor[i])) {
      this.#foundFor = key;
      this.#found = search(rows, filter, (id) => items.tables.item(id)).filter(({ row }) => store.shops.has(row[0]));
    }
    const keyOf = ({ row }: Found) => `${row[0]}.${row[2]}`;
    const chosen = this.#found.find((f) => keyOf(f) === this.chosen);
    return {
      sections: [
        {
          title:
            store.searchedAt === null
              ? ""
              : marketText(this.#found.length > INPUT_DELAY_MS ? "foundMost" : "found", {
                  n: this.#found.length,
                  most: INPUT_DELAY_MS,
                }),
          none: store.searchedAt === null ? marketText("looking") : marketText("nobodyOffers"),
          rows: this.#found.slice(0, INPUT_DELAY_MS).map((f) => ({
            key: keyOf(f),
            item: this.plain(f.row[3], f.row[6], f.row[7], f.row[4]),
            name: `${f.info.name}${f.row[6] > 0 ? ` ${signed(f.row[6])}` : ""}`,
            note: store.shops.get(f.row[0])?.name ?? marketText("closedShop"),
            price: goldText(f.row[5]),
          })),
        },
      ],
      detailKey: chosen?.row ?? "",
      detail: () => (chosen ? this.#detail(chosen) : [para(marketText("choose"), "it-none")]),
    };
  }

  #detail({ row, info }: Found): Node[] {
    const { store } = this;
    const shop = store.shops.get(row[0]);
    const wanted = row[1] === 1;
    const own = row[0] === store.items.charId;
    const cannot = !wanted && store.items.stats && unmetNeeds(info as never, store.items.stats as never).length > 0;
    return [
      this.card(this.plain(row[3], row[6], row[7]), [
        para(marketText(wanted ? "wantedN" : "saleCount", { n: row[4] }), "is-need"),
        para(row[4] > 1 ? marketText("goldEach", { gold: goldText(row[5]) }) : goldText(row[5]), "is-price"),
        !!cannot && para(marketText("cannotUse"), "is-quiet"),
        el("h3", "", {}, shop?.name ?? marketText("shopClosed")),
        !!shop &&
          renderName(
            para("", "is-quiet"),
            marketText("ownerAt", { name: shop.owner, x: Math.floor(shop.x / 25), y: Math.floor(shop.y / 25) }),
            shop.owner,
          ),
      ]),
      this.actions({
        label: marketText(own ? "yourOwn" : "showWay"),
        enabled: !!shop && !own,
        run: () => {
          store.show(shop);
          this.asks.close("market");
        },
      }),
    ];
  }
}

const KEEP_PLACING_MS = 15000;

interface MarketFigures {
  signs: HTMLElement;
  onTap: (id: number) => boolean;
  set(shops: Iterable<MarketShop>, ownId: number, guideId: number): void;
  placing(spot: { x: number; y: number; changes: unknown; good(x: number, y: number): boolean } | null): void;
}

interface MarketGround {
  x: number;
  y: number;
  size: number;
  tiles: number[];
}

interface FullMarket extends SearchStore {
  npcName: unknown;
  mapId: () => number;
  ready: boolean;
  guide: { shop: MarketShop } | null;
  changes: unknown;
  keeper: unknown;
  ground: MarketGround | null;
  map: number;
  npc: number[];
  verdict(p: { x: number; y: number }): { why: string } | null;
  inReach(shop: MarketShop): boolean;
  visit(id: number): void;
  leave(): void;
  tick(): void;
  reset(): void;
  receive(frame: Frame): void;
  on(listener: (e: { t: string }) => void): () => void;
}

interface MarketItemsPanel {
  store: {
    charId: number;
    bag: unknown[];
    info(item: unknown): unknown;
    say(kind: string, text: string): void;
    position(): { x: number; y: number } | null | undefined;
  };
  ui: {
    el: HTMLElement;
    open(name: string): void;
    close(name: string): void;
    isOpen(name: string): boolean;
    update(): void;
  };
  extend(ext: {
    receive(frame: Frame): void;
    windows: { name: string; title: string; key: string; keyLabel: string; make(asks: MarketAsks): unknown }[];
    actions(slot: number): { label: string; run(): void }[];
    tick(): void;
  }): void;
}

export interface MarketOptions {
  items: MarketItemsPanel;
  facing: () => number;
  walkTo(to: MarketShop, radius: number, then: () => void): void;
  npcName: unknown;
  mapId(): number;
  figures(): MarketFigures | null | undefined;
}

export function createMarket({ items, facing, walkTo, npcName, mapId, figures }: MarketOptions) {
  const store = new Market(items.store as never) as unknown as FullMarket;
  const { ui } = items;
  let own!: OwnStallView;
  let visiting = false;
  let shown = false;
  let placingUntil = 0;
  let area: { ground: MarketGround; picture: string } | null = null;
  store.npcName = npcName;
  store.mapId = mapId;
  const openOwn = () => {
    if (store.ready) ui.open("stall");
    else items.store.say("toast", marketText("noMarket"));
  };
  const drawSigns = () => {
    const f = figures();
    if (!f) return;
    if (!f.signs.isConnected) (ui.el.parentElement?.querySelector(":scope > .lx-ui") ?? ui.el).before(f.signs);
    f.onTap = tap;
    f.signs.hidden = !shown;
    f.set(store.shops.values(), items.store.charId, store.guide?.shop.id ?? 0);
  };
  const drawPlacing = () => {
    const now = performance.now();
    const { mine } = store;
    if (ui.isOpen("stall")) placingUntil = mine.goods.length + mine.wanted.length > 0 ? now + KEEP_PLACING_MS : now;
    const at =
      shown && (ui.isOpen("stall") || now < placingUntil) && store.ready && !mine.open ? items.store.position() : null;
    const inside =
      at &&
      [0, 1, 2, 3, 4, 5, 6, 7, 8].some((i) => {
        const r = i && 225;
        const v = store.verdict({ x: at.x + r * Math.cos((i * Math.PI) / 4), y: at.y + r * Math.sin((i * Math.PI) / 4) });
        return v && v.why !== "outside";
      });
    figures()?.placing(
      !at || !inside
        ? null
        : {
            x: at.x / 25,
            y: at.y / 25,
            changes: store.changes,
            good: (x, y) => store.verdict({ x: x * 25, y: y * 25 })?.why === "",
          },
    );
  };
  function tap(id: number): boolean {
    const shop = store.shops.get(id);
    if (!shop) return false;
    if (id === items.store.charId) openOwn();
    else if (store.inReach(shop)) store.visit(id);
    else walkTo(shop, store.rules.range * 25 * 0.8, () => store.visit(id));
    return true;
  }
  store.on((e) => {
    switch (e.t) {
      case "change":
        ui.el.classList.toggle("has-market", store.ready);
        ui.update();
        break;
      case "shops":
        drawSigns();
        ui.update();
        break;
      case "visit":
        ui.open("visit");
        break;
      case "leave":
        ui.close("visit");
    }
  });
  items.extend({
    receive: (frame) => store.receive(frame),
    windows: [
      { name: "stall", title: marketText("myShop"), key: "KeyB", keyLabel: "B", make: (asks) => (own = new OwnStallView(store, asks, facing)) },
      { name: "visit", title: marketText("shop"), key: "", keyLabel: "", make: (asks) => new VisitStallView(store, asks) },
      { name: "market", title: marketText("market"), key: "", keyLabel: "", make: (asks) => new SearchView(store, asks, openOwn) },
    ],
    actions: (slot) =>
      store.ready && store.here && isShopItem(items.store.info(items.store.bag[slot] ?? null) as never)
        ? [
            {
              label: marketText("putInShop"),
              run: () => {
                own.choose(0, `b${slot}`);
                openOwn();
              },
            },
          ]
        : [],
    tick() {
      store.tick();
      drawPlacing();
      const open = ui.isOpen("visit");
      if (visiting && !open) store.leave();
      visiting = open;
    },
  });
  return {
    store,
    openOwn,
    tap,
    toggleOwn: () => {
      if (ui.isOpen("stall")) ui.close("stall");
      else openOwn();
    },
    openSearch: () => {
      ui.open("market");
      store.search();
    },
    marks() {
      if (!store.here) return [];
      const { guide, shops, npc, map } = store;
      return [
        { mapId: map, x: npc[0]! + 0.5, y: npc[1]! + 0.5, kind: "market", label: marketText("playerMarket") },
        ...[...shops.values()].map((shop) => ({
          mapId: map,
          x: shop.x / 25,
          y: shop.y / 25,
          kind: shop.id === guide?.shop.id ? "way" : shop.id === items.store.charId ? "own" : "shop",
          label:
            shop.id === guide?.shop.id ? shop.name : shop.id === items.store.charId ? marketText("myShop") : "",
        })),
      ];
    },
    keeper: () => store.keeper,
    area() {
      const { ground } = store;
      if (!ground) return null;
      if (area?.ground !== ground) area = { ground, picture: groundPicture(ground) };
      return { mapId: store.map, x: ground.x, y: ground.y, size: ground.size, picture: area.picture };
    },
    show(on: boolean) {
      if (on === shown) return;
      shown = on;
      drawSigns();
      drawPlacing();
    },
    reset: () => store.reset(),
  };
}

function groundPicture({ size, tiles }: MarketGround): string {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";
  canvas.width = canvas.height = size;
  const image = ctx.createImageData(size, size);
  tiles.forEach((tile, i) => {
    if (tile === 0) image.data.set([255, 214, 90, 255], ((size - 1 - Math.floor(i / size)) * size + (i % size)) * 4);
  });
  ctx.putImageData(image, 0, 0);
  return canvas.toDataURL();
}
