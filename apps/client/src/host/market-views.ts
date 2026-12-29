import { button, el, setText } from "../ui/dom.js";
import { currentLanguage, lower, number, signed } from "../i18n/i18n.js";
import { renderName } from "../ui/name-tags.js";
import { makeItem } from "@laxelore/protocol/item-codec.js";
import { marketText } from "../i18n/texts/market.js";
import { countedName, isShopItem } from "../app/market.js";
import { goldText } from "../panels/social/card/texts.js";
import { setIcon } from "../panels/social/card/item-cell.js";
import { itemCard } from "../panels/social/card/item-card.js";
import { createItemWindow, createTabs } from "../panels/items/window.js";

const fmt = number;

export const para = (text: string, className = ""): HTMLParagraphElement => el("p", className, {}, text);

export const parseDigits = (text: string): number => Number(text.replaceAll(/\D/g, "")) || 0;

export const INPUT_DELAY_MS = 150;

export const matchesWords = (name: string, words: string): boolean => {
  const n = lower(name);
  return lower(words)
    .split(/\s+/)
    .every((w) => n.includes(w));
};

export interface MarketItem {
  id: number;
  count: number;
  intensify: number;
  quality: number;
  durability?: number;
  slot?: number;
}

export interface ItemInfoLike {
  id: number;
  name: string;
  grade?: number;
  type: number;
  kind: number;
  maxStack: number;
  durability?: number;
  needs: { level: number; classMask: number };
}

export interface MarketItemsStore {
  stats: { money: number; level?: number } | null | undefined;
  charId: number;
  bag: (MarketItem | null)[];
  tables: {
    item(id: number): ItemInfoLike | undefined;
    items: Map<number, ItemInfoLike>;
    icon(icon: unknown): unknown;
  };
  info(item: MarketItem | null): ItemInfoLike | undefined;
  iconOf(info: ItemInfoLike): unknown;
  nameOf(item: MarketItem): string;
  countOf(id: number): number;
}

export interface Good {
  id: number;
  item: MarketItem;
  sale: boolean;
  price: number;
}

export interface Wanted {
  id: number;
  item: number;
  asked: number;
  left: number;
  price: number;
}

export interface Deal {
  item: number;
  intensify: number;
  count: number;
  price: number;
  sold: boolean;
  who: string;
  at: number;
}

export interface MarketShop {
  id: number;
  name: string;
  owner: string;
  x: number;
  y: number;
}

export interface MarketStore {
  items: MarketItemsStore;
  busy: boolean;
  rules: { name: number; goods: number; wanted: number; maxPrice: number; stacks: number; range: number };
  mine: {
    open: boolean;
    name: string;
    goods: Good[];
    wanted: Wanted[];
    deals: Deal[];
    till: number;
    shelf: MarketItem[];
  };
  visited: (MarketShop & { goods: Good[]; wanted: Wanted[] }) | null;
  secondsLeft: number;
  here: boolean;
  ask(message: Record<string, unknown>): void;
  seen(): void;
  place(): { why: string } | null;
  placeText(place: { why: string }): string;
  put(slot: number, count: number, price: number | null): void;
  buy(good: Good, count: number): void;
  sell(wanted: Wanted, slot: number, count: number): void;
  offersFor(wanted: Wanted): { item: MarketItem; slot: number }[];
}

export interface MarketAsks {
  ask(title: string, text: string, ok: string, run: () => void): void;
  close(name: string): void;
  link?: (id: number) => Node | null | undefined;
}

export interface ListRow {
  key: string;
  item: MarketItem;
  name: string;
  note: string;
  price: string;
  dim?: boolean;
}

export interface ListSection {
  title?: string;
  none: string;
  rows: ListRow[];
}

export interface ListPage {
  sections: ListSection[];
  detailKey: unknown;
  detail(): (Node | string)[];
}

interface FormOptions {
  most: number;
  count?: number;
  price: number | null;
  most1: number;
  note?: (count: number, price: number) => string | null;
  label: string;
  run(count: number, price: number): void;
  beside?: { label: string; run(): void };
}

export abstract class MarketView {
  title: string;
  store: MarketStore;
  asks: MarketAsks;
  el: HTMLElement;
  top = el("div", "it-top");
  foot = el("div", "mk-foot");
  #list = el("div", "it-list mk-list is-pick");
  #detail = el("div", "mk-detail");
  chosen = "";
  #listKey = "";
  #detailKey = "";

  constructor(name: string, title: string, store: MarketStore, asks: MarketAsks) {
    this.title = title;
    this.store = store;
    this.asks = asks;
    const window = createItemWindow(name, title, asks as never, this.top, el("div", "mk-body", {}, this.#list, this.#detail), this.foot);
    this.el = window.el;
    this.heading = window.title;
  }

  heading: HTMLHeadingElement;

  abstract page(): ListPage;

  drawRest(): void {}

  named(text: string, name = ""): void {
    renderName(this.heading, text || this.title, name);
  }

  draw(): void {
    if (!this.store.items.stats) return;
    this.drawRest();
    const { sections, detailKey } = this.page();
    const rows = sections.flatMap((s) => s.rows);
    if (!rows.some((r) => r.key === this.chosen)) this.chosen = rows[0]?.key ?? "";
    const listKey = JSON.stringify(sections);
    if (listKey !== this.#listKey) {
      this.#listKey = listKey;
      const scroll = this.#list.scrollTop;
      this.#list.replaceChildren(
        ...sections.flatMap((s) => [
          ...(s.title ? [el("h3", "mk-section", {}, s.title)] : []),
          ...s.rows.map((r) => this.#row(r)),
          ...(s.rows.length === 0 ? [para(s.none, "it-none")] : []),
        ]),
      );
      this.#list.scrollTop = scroll;
    }
    for (const row of this.#list.querySelectorAll<HTMLElement>(".it-row"))
      row.classList.toggle("is-chosen", row.dataset.key === this.chosen);
    const detailKeyNow = JSON.stringify([
      this.chosen,
      detailKey === undefined ? null : this.page().detailKey,
      this.store.busy,
      this.store.items.stats.money,
    ]);
    if (detailKeyNow !== this.#detailKey) {
      this.#detailKey = detailKeyNow;
      this.#detail.replaceChildren(...this.page().detail());
    }
  }

  #row({ key, item, name, note, price, dim }: ListRow): HTMLButtonElement {
    const row = el(
      "button",
      `it-row mk-row${dim ? " is-dim" : ""}`,
      {
        type: "button",
        onclick: () => {
          this.chosen = key;
          this.picked();
          this.draw();
        },
      },
      this.picture(item),
      el("span", "it-name", {}, name, el("small", "", {}, note)),
      el("span", "it-price", {}, price),
    );
    row.dataset.key = key;
    return row;
  }

  picked(): void {}

  picture(item: MarketItem): HTMLSpanElement {
    const { items } = this.store;
    const info = items.info(item);
    const icon = el("span", "it-icon");
    setIcon(icon, (info ? items.tables.icon(items.iconOf(info)) : null) as never, info?.name);
    const cell = el(
      "span",
      "it-cell it-still",
      {},
      icon,
      el("span", "it-plus", {}, item.intensify > 0 ? signed(item.intensify) : ""),
      el("span", "it-count", {}, item.count > 1 ? String(item.count) : ""),
    );
    cell.dataset.grade = String(info?.grade ?? 0);
    return cell;
  }

  card(item: MarketItem, extra: (Node | false)[] = []): HTMLDivElement {
    return el(
      "div",
      "it-text",
      {},
      ...itemCard(this.store.items as never, item as never, this.store.items.info(item) as never),
      ...extra.filter((n): n is Node => n !== false),
      this.asks.link?.(item.id),
    );
  }

  plain(id: number, intensify = 0, quality = 0, count = 1): MarketItem {
    return {
      ...(makeItem(id, count) as unknown as MarketItem),
      durability: this.store.items.tables.item(id)?.durability ?? 0,
      intensify,
      quality,
    };
  }

  actions(...list: { label: string; run(): void; enabled?: boolean }[]): HTMLDivElement {
    return el(
      "div",
      "it-actions",
      {},
      ...list.map((a, i) => {
        const b = button(a.label, i === 0 ? "it-small is-main" : "it-small", () => a.run());
        b.disabled = a.enabled === false || this.store.busy;
        return b;
      }),
    );
  }

  form({ most, count = 1, price, most1, note, label, run, beside }: FormOptions): HTMLDivElement {
    const field = (title: string, start: number, max: number) => {
      const input = el("input", "lx-input mk-number", {
        type: "text",
        inputMode: "numeric",
        value: start > 0 ? fmt(start) : "",
        attrs: { "aria-label": title, autocomplete: "off" },
      });
      const now = () => Math.min(max, parseDigits(input.value));
      input.addEventListener("input", () => {
        update();
      });
      input.addEventListener("blur", () => {
        const n = now();
        input.value = n > 0 ? fmt(n) : "";
        update();
      });
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !ok.disabled) ok.click();
        if (e.key === "Escape") {
          e.stopPropagation();
          input.blur();
        }
      });
      return { input, now, el: el("label", "mk-field", {}, el("span", "", {}, title), input) };
    };
    const countField = most > 1 ? field(marketText("number"), count, most) : null;
    const priceField = price === null ? null : field(marketText(most > 1 ? "priceEach" : "price"), price, most1);
    const total = el("p", "mk-total");
    const ok = button(label, "it-small is-main", () => run(countField?.now() ?? 1, priceField?.now() ?? most1));
    const side = beside && button(beside.label, "it-small is-beside", () => beside.run());
    if (side) side.disabled = this.store.busy;
    const update = () => {
      const n = countField?.now() ?? 1;
      const each = priceField?.now() ?? most1;
      const missing = note?.(n, each) ?? null;
      setText(total, missing ?? (n > 0 && each > 0 ? marketText("total", { gold: goldText(n * each) }) : marketText("fillIn")));
      total.classList.toggle("is-missing", missing !== null);
      ok.disabled = missing !== null || n < 1 || each < 1 || this.store.busy;
    };
    const all =
      countField &&
      button(marketText("all"), "it-small", () => {
        countField.input.value = fmt(most);
        update();
      });
    update();
    return el(
      "div",
      "mk-form",
      {},
      el("div", "mk-fields", {}, countField?.el, all, priceField?.el, ok, side),
      total,
    );
  }
}

interface ItemTabs {
  el: HTMLDivElement;
  index: number;
  choose(i: number): void;
}

export class OwnStallView extends MarketView {
  facing: () => number;
  #name = el("input", "lx-input mk-name", {
    type: "text",
    placeholder: marketText("shopName"),
    attrs: { "aria-label": marketText("shopName"), autocomplete: "off" },
  });
  #status = el("p", "mk-status");
  #buttons = el("div", "mk-buttons");
  #find = el("input", "lx-input mk-find", {
    type: "text",
    placeholder: marketText("findItem"),
    attrs: { "aria-label": marketText("findItem"), autocomplete: "off" },
  });
  #tabs: ItemTabs;
  #buttonsKey = "";
  #renaming = false;

  constructor(store: MarketStore, asks: MarketAsks, facing: () => number) {
    super("stall", marketText("myShop"), store, asks);
    this.facing = facing;
    this.#tabs = createTabs([marketText("goods"), marketText("wanted"), marketText("sales")], () => {
      this.chosen = "";
      this.draw();
    }) as unknown as ItemTabs;
    this.#find.addEventListener("input", () => this.draw());
    this.#name.addEventListener("input", () => {
      this.#renaming = true;
      this.draw();
    });
    this.#name.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        this.#name.blur();
      }
    });
    this.top.append(this.#tabs.el, this.#find);
    this.foot.append(this.#status, this.#name, this.#buttons);
  }

  choose(tab: number, key = ""): void {
    this.#tabs.choose(tab);
    this.chosen = key;
  }

  override drawRest(): void {
    const { store } = this;
    const { mine, rules } = store;
    this.#name.maxLength = rules.name;
    if (mine.open && this.#name.value.trim() === mine.name) this.#renaming = false;
    if (!this.#renaming && document.activeElement !== this.#name && this.#name.value !== mine.name)
      this.#name.value = mine.name;
    this.#find.hidden = this.#tabs.index !== 1;
    if (this.#tabs.index === 2) store.seen();
    this.tick();
    const hasThings = mine.goods.length + mine.wanted.length > 0;
    const renamed = this.#name.value.trim() !== mine.name && this.#name.value.trim() !== "";
    const key = JSON.stringify([mine.open, hasThings, renamed, store.busy, mine.till, mine.shelf.length]);
    if (key === this.#buttonsKey) return;
    this.#buttonsKey = key;
    const btn = (label: string, main: boolean, run: () => void, enabled = true) => {
      const b = button(label, main ? "it-small is-main" : "it-small", run);
      b.disabled = !enabled || store.busy;
      return b;
    };
    this.#buttons.replaceChildren(
      ...(mine.open
        ? [
            ...(renamed
              ? [
                  btn(marketText("rename"), true, () => {
                    this.#renaming = false;
                    store.ask({ op: "rename", name: this.#name.value });
                  }),
                ]
              : []),
            btn(marketText("renew"), false, () => store.ask({ op: "renew" })),
            btn(marketText("closeShop"), false, () =>
              this.asks.ask(marketText("closeShop"), marketText("closeShopAsk"), marketText("closeShop"), () =>
                store.ask({ op: "close" }),
              ),
            ),
          ]
        : [
            btn(
              marketText("openShop"),
              true,
              () => {
                store.ask({ op: "open", name: this.#name.value, facing: this.facing() });
              },
              hasThings && this.#name.value.trim() !== "",
            ),
            ...(hasThings
              ? [
                  btn(marketText("takeAll"), false, () =>
                    this.asks.ask(marketText("takeAll"), marketText("takeAllAsk"), marketText("takeAll"), () =>
                      store.ask({ op: "empty" }),
                    ),
                  ),
                ]
              : []),
          ]),
    );
  }

  tick(): void {
    const { store } = this;
    const { mine } = store;
    const minutes = Math.ceil(store.secondsLeft / 60);
    const hours = Math.floor(minutes / 60);
    const place = store.here && !mine.open ? store.place() : null;
    setText(
      this.#status,
      store.here
        ? mine.open
          ? marketText(hours > 0 ? "openFor" : "openForMinutes", { hours, minutes: minutes % 60 })
          : place
            ? store.placeText(place)
            : ""
        : marketText("onlyMioden"),
    );
    this.#status.dataset.place = place ? place.why || "good" : "";
  }

  page(): ListPage {
    return [() => this.#goodsPage(), () => this.#wantedPage(), () => this.#salesPage()][this.#tabs.index]!();
  }

  #goodsPage(): ListPage {
    const { store } = this;
    const { items, mine, rules } = store;
    const { chosen } = this;
    const good = mine.goods.find((g) => `g${g.id}` === chosen);
    const slot = chosen.startsWith("b") ? Number(chosen.slice(1)) : -1;
    const inBag = items.bag[slot] ?? null;
    return {
      sections: [
        {
          title: marketText("inYourShop", { n: mine.goods.length, all: rules.goods }),
          none: marketText("nothingYet"),
          rows: mine.goods.map((g) => ({
            key: `g${g.id}`,
            item: g.item,
            name: items.nameOf(g.item),
            note: g.sale ? (g.item.count > 1 ? marketText("each") : marketText("isForSale")) : marketText("displayOnly"),
            price: g.sale ? goldText(g.price) : "",
          })),
        },
        {
          title: marketText("inYourBag"),
          none: marketText("nothingToSell"),
          rows: items.bag.flatMap((it, i) =>
            it && isShopItem(items.info(it) as never)
              ? [{ key: `b${i}`, item: it, name: items.nameOf(it), note: marketText("isInBag"), price: "", dim: true }]
              : [],
          ),
        },
      ],
      detailKey: good ?? inBag ?? "",
      detail: () =>
        good
          ? [
              this.card(good.item),
              this.form({
                most: 1,
                price: good.sale ? good.price : 0,
                most1: rules.maxPrice,
                label: good.sale ? marketText("changePrice") : marketText("sell"),
                note: (_n, p) => (good.sale && p === good.price ? "" : null),
                run: (_n, p) => store.ask({ op: "price", id: good.id, price: p, sale: true }),
              }),
              this.actions(
                { label: marketText("takeBack"), run: () => store.ask({ op: "take", id: good.id }) },
                ...(good.sale
                  ? [
                      {
                        label: marketText("onlyDisplayIt"),
                        run: () => store.ask({ op: "price", id: good.id, price: 0, sale: false }),
                      },
                    ]
                  : []),
              ),
            ]
          : inBag
            ? [
                this.card(inBag),
                this.form({
                  most: inBag.count,
                  count: inBag.count,
                  price: 0,
                  most1: rules.maxPrice,
                  label: marketText("sell"),
                  run: (n, p) => store.put(slot, n, p),
                  beside: { label: marketText("onlyDisplayIt"), run: () => store.put(slot, inBag.count, null) },
                }),
              ]
            : [para(marketText("putHint"), "it-none")],
    };
  }

  #wantedPage(): ListPage {
    const { store } = this;
    const { items, mine, rules } = store;
    const { chosen } = this;
    const find = this.#find.value.trim();
    const order = mine.wanted.find((w) => `w${w.id}` === chosen);
    const id = chosen.startsWith("i") ? Number(chosen.slice(1)) : 0;
    const info = items.tables.item(id);
    const found =
      find.length < 2
        ? []
        : [...items.tables.items.values()].filter((it) => isShopItem(it as never) && it.name && matchesWords(it.name, find)).slice(0, 60);
    return {
      sections: [
        {
          title: marketText("yourOrders", { n: mine.wanted.length, all: rules.wanted }),
          none: marketText("orderHint"),
          rows: mine.wanted.map((w) => ({
            key: `w${w.id}`,
            item: this.plain(w.item),
            name: items.tables.item(w.item)?.name ?? "",
            note: marketText("boughtOf", { n: fmt(w.asked - w.left), all: fmt(w.asked) }),
            price: goldText(w.price),
          })),
        },
        {
          title: marketText("newOrder"),
          none: find.length < 2 ? marketText("typeName") : marketText("noSuchItem"),
          rows: found.map((it) => ({
            key: `i${it.id}`,
            item: this.plain(it.id),
            name: it.name,
            note: it.needs.level > 1 ? marketText("level", { level: it.needs.level }) : "",
            price: "",
            dim: true,
          })),
        },
      ],
      detailKey: order ?? id,
      detail: () =>
        order
          ? [
              this.card(this.plain(order.item), [
                para(marketText("stillWanted", { n: fmt(order.left) }), "is-need"),
                para(marketText("setAside", { gold: goldText(order.left * order.price) }), "is-price"),
              ]),
              this.actions({ label: marketText("cancelOrder"), run: () => store.ask({ op: "unwant", id: order.id }) }),
            ]
          : info
            ? [
                this.card(this.plain(id), info.type === 1 ? [para(marketText("onlyGood"), "is-quiet")] : []),
                this.form({
                  most: info.maxStack * rules.stacks,
                  price: 0,
                  most1: rules.maxPrice,
                  label: marketText("order"),
                  note: (n, p) => (n * p > (items.stats?.money ?? 0) ? marketText("notEnough", { gold: goldText(n * p) }) : null),
                  run: (n, p) => store.ask({ op: "want", item: id, count: n, price: p }),
                }),
              ]
            : [para(marketText("orderNote"), "it-none")],
    };
  }

  #salesPage(): ListPage {
    const { store } = this;
    const { mine } = store;
    const when = (at: number) =>
      new Date(at * 1000).toLocaleString(currentLanguage().locale, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      });
    return {
      sections: [
        {
          none: marketText("noDeals"),
          rows: [...mine.deals].reverse().map((d, i) => ({
            key: `d${mine.deals.length - i}`,
            item: this.plain(d.item, d.intensify, 0, d.count),
            name: marketText(d.sold ? "soldToShort" : "boughtShort", {
              name: d.who || marketText("somebody"),
              item: store.items.tables.item(d.item)?.name ?? "",
            }),
            note: when(d.at),
            price: `${d.sold ? "+" : "-"}${goldText(d.count * d.price)}`,
          })),
        },
      ],
      detailKey: [mine.till, mine.shelf],
      detail: () => [
        el(
          "div",
          "it-text",
          {},
          el("h3", "mk-first", {}, marketText("toCollect")),
          para(goldText(mine.till), "is-price"),
          el(
            "div",
            "mk-shelf",
            {},
            ...mine.shelf.map((it) => {
              const cell = this.picture(it);
              cell.title = store.items.nameOf(it);
              return cell;
            }),
          ),
          mine.shelf.length === 0 && para(marketText("noneBought"), "is-quiet"),
        ),
        this.actions({
          label: marketText("collect"),
          enabled: mine.till > 0 || mine.shelf.length > 0,
          run: () => store.ask({ op: "collect" }),
        }),
      ],
    };
  }
}

export class VisitStallView extends MarketView {
  #tabs: ItemTabs;
  #shopId = 0;

  constructor(store: MarketStore, asks: MarketAsks) {
    super("visit", marketText("shop"), store, asks);
    this.#tabs = createTabs([marketText("forSale"), marketText("wanted")], () => {
      this.chosen = "";
      this.draw();
    }) as unknown as ItemTabs;
    this.top.append(this.#tabs.el);
    this.foot.hidden = true;
  }

  choose(tab: number): void {
    this.#tabs.choose(tab);
  }

  override drawRest(): void {
    const { visited } = this.store;
    this.named(visited ? `${visited.name} (${visited.owner})` : "", visited?.owner);
    if (visited && visited.id !== this.#shopId) {
      this.#shopId = visited.id;
      if (visited.goods.length === 0) this.#tabs.choose(1);
      else this.#tabs.choose(0);
    }
  }

  page(): ListPage {
    const { store } = this;
    const { items, visited } = store;
    const money = items.stats?.money ?? 0;
    if (!visited) return { sections: [{ rows: [], none: "" }], detailKey: "", detail: () => [] };
    if (this.#tabs.index === 0) {
      const good = visited.goods.find((g) => String(g.id) === this.chosen);
      return {
        sections: [
          {
            none: marketText("nothingForSale"),
            rows: visited.goods.map((g) => ({
              key: String(g.id),
              item: g.item,
              name: items.nameOf(g.item),
              note: g.sale ? (g.item.count > 1 ? marketText("each") : "") : marketText("displayOnly"),
              price: g.sale ? goldText(g.price) : "",
              dim: g.sale && g.price > money,
            })),
          },
        ],
        detailKey: good ?? "",
        detail: () => (good ? this.#buyDetail(good, money) : []),
      };
    }
    const wanted = visited.wanted.find((w) => String(w.id) === this.chosen);
    return {
      sections: [
        {
          none: marketText("wantsNothing"),
          rows: visited.wanted.map((w) => ({
            key: String(w.id),
            item: this.plain(w.item),
            name: items.tables.item(w.item)?.name ?? "",
            note: marketText("wants", { n: fmt(w.left), have: fmt(items.countOf(w.item)) }),
            price: goldText(w.price),
            dim: store.offersFor(w).length === 0,
          })),
        },
      ],
      detailKey: wanted ? [wanted, store.offersFor(wanted)] : "",
      detail: () => (wanted ? this.#sellDetail(wanted) : []),
    };
  }

  #buyDetail(good: Good, money: number): Node[] {
    if (!good.sale) return [this.card(good.item, [para(marketText("onlyDisplay"), "is-quiet")])];
    const name = this.store.items.nameOf(good.item);
    return [
      this.card(good.item),
      this.form({
        most: good.item.count,
        price: null,
        most1: good.price,
        label: marketText("buy"),
        note: (n, p) => (n * p > money ? marketText("youLack", { gold: goldText(n * p - money) }) : null),
        run: (n) =>
          this.asks.ask(
            marketText("buy"),
            marketText("buyAsk", { item: countedName(n, name), gold: goldText(n * good.price) }),
            marketText("buy"),
            () => this.store.buy(good, n),
          ),
      }),
    ];
  }

  #sellDetail(wanted: Wanted): Node[] {
    const { items } = this.store;
    const name = items.tables.item(wanted.item)?.name ?? "";
    const offer = this.store
      .offersFor(wanted)
      .sort((a, b) => a.item.intensify - b.item.intensify || a.item.quality - b.item.quality || b.item.count - a.item.count)[0];
    return offer
      ? [
          this.card(offer.item, [para(marketText("wantedN", { n: fmt(wanted.left) }), "is-need")]),
          this.form({
            most: Math.min(offer.item.count, wanted.left),
            count: Math.min(offer.item.count, wanted.left),
            price: null,
            most1: wanted.price,
            label: marketText("sell"),
            run: (n) =>
              this.asks.ask(
                marketText("sell"),
                marketText(offer.item.intensify > 0 || offer.item.quality === 2 ? "sellAskBetter" : "sellAsk", {
                  item: countedName(n, items.nameOf(offer.item) || name),
                  gold: goldText(n * wanted.price),
                }),
                marketText("sell"),
                () => this.store.sell(wanted, offer.slot, n),
              ),
          }),
        ]
      : [
          this.card(this.plain(wanted.item), [
            para(marketText("wantedN", { n: fmt(wanted.left) }), "is-need"),
            para(items.countOf(wanted.item) > 0 ? marketText("yoursIsPoor") : marketText("youHaveNone"), "is-missing"),
          ]),
        ];
  }
}
