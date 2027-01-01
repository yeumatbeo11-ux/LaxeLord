import { isTextField } from "../../input/keyboard.js";
import { makeItem } from "@laxelore/protocol/item-codec.js";
import { watchTouch } from "../../ui/classes.js";
import { button, el } from "../../ui/dom.js";
import { quickBarLayout } from "../../ui/quick-bar-layout.js";
import { unscale, unscaledRect } from "../../ui/size.js";
import { attackCard, attackIcon, itemCard, skillCard } from "../social/card/item-card.js";
import { setIcon } from "../social/card/item-cell.js";
import { doesNothing, isEquipment, isUsable, sellPrice, storageFee } from "../social/card/item-rules.js";
import { canLearnAnySkill, nextSkillLevel, shownSkillLevel } from "../social/card/skill-rules.js";
import { goldText, itemText } from "../social/card/texts.js";
import { findThing, sameThing } from "../social/card/things.js";
import type { Item, ItemInfo, Thing } from "../social/card/types.js";
import type { QuickSlot } from "@laxelore/protocol/wire.js";
import { aboutTip, TIP_ID } from "./about.js";
import { bagWindow } from "./bag-window.js";
import { characterWindow } from "./character-window.js";
import { ItemDialogs, type AttackSlot } from "./dialogs.js";
import { itemIdLink, itemLinkText, spotLink, type ItemLink } from "./item-link.js";
import { shopWindow } from "./shop-window.js";
import { skillsWindow, type SkillPage, type SkillsWindow } from "./skills-window.js";
import { storageWindow } from "./storage-window.js";
import type { ItemStore, Place, Spot } from "./store.js";
import { createTabButton, type ItemWindowControl } from "./window.js";

export const TAB_HOVER_MS = 450;
export const MARKET_WINDOWS = ["stall", "visit", "market"];
export const DRAG_START_PX = 6;

export function pageTabAt(target: Element | null | undefined): { tab: HTMLElement; place: Place; page: number } | null {
  const tab = target?.closest<HTMLElement>(".it-tab[data-page]");
  return tab ? { tab, place: tab.dataset.place as Place, page: Number(tab.dataset.page) } : null;
}

export const isPick = (node: Element): boolean => node.closest(".is-pick") !== null;

export type UiThing = Thing | { t: "quick"; index: number };
type SpotThing = { t: "spot"; spot: Spot };

export const quickItemInfo = (store: ItemStore, thing: UiThing): ItemInfo | undefined => {
  const entry = thing.t === "quick" ? store.quick[thing.index] : void 0;
  return entry?.type === "item" ? store.tables.item(entry.id) : void 0;
};

export interface ItemAction {
  label: string;
  run: () => unknown;
  enabled?: boolean;
  drop?: boolean;
}

export interface ItemWindow {
  el: HTMLElement;
  draw(): void;
  tick?(): void;
}

export interface ItemsExtension {
  windows?: {
    name: string;
    title: string;
    key?: string;
    keyLabel?: string;
    pageOf?: string;
    make(windows: ItemWindowControl): ItemWindow;
  }[];
  overlay?: HTMLElement;
  cancel?(): boolean;
  tick?(): void;
  update?(): void;
  actions?(slot: number): ItemAction[];
  wornActions?(slot: number): ItemAction[];
  receive?(frame: { id: number; body: Uint8Array }): void;
  interact?(objectId: number): boolean;
}

export interface ItemsUiOptions {
  buttons?: boolean;
  keys?: boolean;
  quickDrag?: boolean | "always";
  quickSlotAt?(x: number, y: number): number | null;
}

export interface ItemChat {
  takesLinks: boolean;
  link(link: ItemLink): void;
}

interface Found {
  el: Element;
  thing: UiThing;
}

interface Drag {
  thing: UiThing;
  x: number;
  y: number;
  active: boolean;
  slot?: Element;
}

type Windows = {
  bag: ItemWindow;
  character: ItemWindow;
  skills: SkillsWindow;
  shop: ItemWindow;
  storage: ItemWindow;
} & Record<string, ItemWindow>;

export class ItemsUi {
  store: ItemStore;
  options: ItemsUiOptions;
  #windows: Windows;
  #keys = new Map([
    ["KeyI", "bag"],
    ["KeyC", "character"],
    ["KeyK", "skills"],
  ]);
  #extensions = new Set<ItemsExtension>();
  #control: ItemWindowControl;
  #open = new Set<string>();
  #dialogs = new ItemDialogs();
  #card = el("aside", "it-card lx-panel", { hidden: true });
  #tip = el("aside", "it-card it-tip lx-panel", { hidden: true, id: TIP_ID, attrs: { role: "tooltip" } });
  #ghost = el("div", "it-ghost", { hidden: true });
  #buttons: HTMLDivElement;
  #desk: HTMLDivElement;
  el: HTMLDivElement;
  attack: AttackSlot | null = null;
  chat: ItemChat | null = null;
  #enabled = true;
  #chosen: Found | null = null;
  #hover: Found | null = null;
  #moving = false;
  #drag: Drag | null = null;
  #dragged = false;
  #overTab: { tab: HTMLElement; timer: ReturnType<typeof setTimeout> } | null = null;
  #replaying = false;
  #abort = new AbortController();
  #queued = false;
  #teachers = "";

  constructor(store: ItemStore, options: ItemsUiOptions = {}) {
    this.store = store;
    this.options = options;
    const control = (this.#control = {
      close: (name) => this.close(name),
      open: (name) => this.open(name),
      amount: (title, max, label, done, start, note) => this.#dialogs.amount(title, max, label, done, start, note),
      ask: (title, body, label, yes) => this.#dialogs.ask(title, body, label, yes),
      link: (itemId) => this.#linkButton(() => itemIdLink(store, itemId)),
      sort: (place) => {
        if (MARKET_WINDOWS.some((name) => this.#open.has(name))) store.say("toast", itemText("sortShop"));
        else store.sort(place);
      },
    } satisfies ItemWindowControl);
    this.#windows = {
      bag: bagWindow(store, control),
      character: characterWindow(store, control),
      skills: skillsWindow(store, control, () => this.attack?.on === true),
      shop: shopWindow(store, control),
      storage: storageWindow(store, control),
    } as Windows;
    for (const window of Object.values(this.#windows)) window.el.hidden = true;
    const { bag, ...rest } = this.#windows;
    this.#desk = el("div", "it-desk", {}, ...Object.values(rest).map((window) => window.el), this.#card, bag.el);
    this.#buttons = el(
      "div",
      "it-buttons",
      { hidden: options.buttons === false },
      this.#button("character", itemText("character"), "C"),
      this.#button("bag", itemText("inventory"), "I"),
    );
    this.el = el("div", "lx-ui it-root", {}, this.#buttons, this.#desk, this.#tip, this.#ghost, this.#dialogs.el);
  }

  #button(name: string, label: string, key = ""): HTMLButtonElement {
    return el("button", `it-open is-${name}`, {
      type: "button",
      title: key ? `${label} (${key})` : label,
      onclick: () => this.toggle(name),
      attrs: { "aria-label": label },
    });
  }

  skillPage(label: string | Node, page: HTMLElement): SkillPage {
    return this.#windows.skills.add(label, page);
  }

  extend(extension: ItemsExtension): void {
    this.#extensions.add(extension);
    for (const { name, title, key, keyLabel, pageOf, make } of extension.windows ?? []) {
      const window = (this.#windows[name] = make(this.#control));
      window.el.hidden = true;
      this.#desk.insertBefore(window.el, this.#card);
      if (pageOf)
        this.#windows[pageOf]!.el.querySelector(".it-tabs")!.append(createTabButton(title, () => this.open(name), `to-${name}`));
      else this.#buttons.append(this.#button(name, title, keyLabel));
      if (key) this.#keys.set(key, name);
    }
    if (extension.overlay) this.el.insertBefore(extension.overlay, this.#buttons);
    this.update();
  }

  mount(parent: HTMLElement): void {
    this.unmount();
    this.#abort = new AbortController();
    const { signal } = this.#abort;
    const win = parent.ownerDocument.defaultView!;
    const root = this.el;
    watchTouch(win, (touch) => root.classList.toggle("is-touch", touch), signal);
    win.addEventListener("keydown", (event) => this.#key(event), { signal });
    win.addEventListener("resize", () => this.#choose(null), { signal });
    root.addEventListener("pointerdown", (event) => this.#pointerDown(event), { signal });
    win.addEventListener("pointerdown", (event) => this.#quickDown(event), { capture: true, signal });
    win.addEventListener("pointermove", (event) => this.#pointerMove(event), { signal });
    win.addEventListener("pointerup", (event) => this.#pointerUp(event), { signal });
    win.addEventListener("pointercancel", () => this.#dragEnd(), { signal });
    win.addEventListener("blur", () => this.#dragEnd(), { signal });
    root.addEventListener(
      "pointerover",
      (event) => {
        if (event.pointerType === "mouse") this.#hoverOver(findThing(event.target));
      },
      { signal },
    );
    root.addEventListener("pointerleave", () => this.#hoverOver(null), { signal });
    root.addEventListener(
      "focusin",
      (event) => {
        const found = findThing(event.target);
        if (found?.thing.t === "about" && (event.target as Element).matches(".lx-about:focus-visible")) this.#hoverOver(found);
      },
      { signal },
    );
    root.addEventListener(
      "focusout",
      () => {
        if (this.#hover?.thing.t === "about") this.#hoverOver(null);
      },
      { signal },
    );
    root.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Tab" && event.target instanceof Element && event.target.closest(".it-line")) event.stopPropagation();
      },
      { signal },
    );
    root.addEventListener("click", (event) => this.#click(event), { signal });
    root.addEventListener("click", (event) => this.#shiftClick(event), { capture: true, signal });
    root.addEventListener(
      "dblclick",
      (event) => {
        const found = findThing(event.target);
        if (found && !event.shiftKey && !this.#touch && !isPick(found.el)) this.#act(found.thing);
      },
      { signal },
    );
    root.addEventListener(
      "contextmenu",
      (event) => {
        if (isTextField(event.target)) return;
        event.preventDefault();
        const found = findThing(event.target);
        if (found && !this.#touch && !isPick(found.el)) this.#act(found.thing);
      },
      { signal },
    );
    root.addEventListener(
      "mousedown",
      (event) => {
        if (!(event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement)) event.preventDefault();
      },
      { signal },
    );
    let select: HTMLSelectElement | null = null;
    root.addEventListener(
      "pointerdown",
      (event) => {
        select = event.target instanceof HTMLSelectElement ? event.target : null;
      },
      { signal },
    );
    root.addEventListener(
      "keydown",
      () => {
        select = null;
      },
      { capture: true, signal },
    );
    root.addEventListener(
      "change",
      (event) => {
        if (select === event.target && select instanceof HTMLSelectElement) select.blur();
      },
      { signal },
    );
    parent.append(root);
    this.update();
  }

  unmount(): void {
    this.#abort.abort();
    this.#dragEnd();
    this.el.remove();
  }

  get touch(): boolean {
    return this.#touch;
  }

  get #touch(): boolean {
    return this.el.classList.contains("is-touch");
  }

  setEnabled(on: boolean): void {
    this.#enabled = on;
    this.#buttons.hidden = !on || this.options.buttons === false;
    if (!on) this.closeAll();
  }

  get windows(): Record<string, HTMLElement> {
    return Object.fromEntries(Object.entries(this.#windows).map(([name, window]) => [name, window.el]));
  }

  get modal(): boolean {
    return this.#dialogs.open || this.#drag?.active === true;
  }

  get news(): { character: boolean; skills: boolean } {
    const { stats, tables, skills } = this.store;
    return { character: (stats?.statPoints ?? 0) > 0, skills: !!stats && canLearnAnySkill(tables, skills, stats) };
  }

  isOpen(name?: string): boolean {
    return name ? this.#open.has(name) : this.#open.size > 0 || this.#dialogs.open;
  }

  toggle(name: string): void {
    if (this.#open.has(name)) this.close(name);
    else this.open(name);
  }

  open(name: string): void {
    if (!this.#enabled || !this.#windows[name]) return;
    const trading = name === "shop" || name === "storage";
    if (name !== "bag")
      for (const other of [...this.#open])
        if (other !== name && other !== "bag") {
          if (trading) this.#open.delete(other);
          else this.close(other);
        }
    const traded = this.#open.has("shop") || this.#open.has("storage");
    if (this.#narrow && !traded) for (const other of [...this.#open]) if (other !== name && !trading) this.close(other);
    this.#open.add(name);
    this.#redraw();
    if (trading) this.open("bag");
  }

  get #narrow(): boolean {
    return this.el.clientWidth < (this.#touch ? 1200 : 900);
  }

  close(name: string): void {
    if (this.#open.delete(name) && (this.#redraw(), name === "shop" || name === "storage")) {
      this.store.closeTrade();
      if (this.#narrow) this.close("bag");
    }
  }

  closeAll(): void {
    this.#dialogs.close();
    for (const name of [...this.#open]) this.close(name);
  }

  unchoose(): boolean {
    if (!this.#chosen) return false;
    this.#choose(null);
    return true;
  }

  cancel(): boolean {
    if (this.#drag?.active) this.#dragEnd();
    else if (![...this.#extensions].some((extension) => extension.cancel?.())) {
      if (this.#dialogs.open) this.#dialogs.close();
      else if (this.#chosen) this.#choose(null);
      else if (this.#open.size > 0) this.close([...this.#open].at(-1)!);
      else return false;
    }
    return true;
  }

  #redraw(): void {
    this.#choose(null);
    this.#hoverOver(null);
    for (const [name, window] of Object.entries(this.#windows)) window.el.hidden = !this.#open.has(name);
    this.#desk.classList.toggle("is-trading", this.#open.has("shop") || this.#open.has("storage"));
    this.#draw();
  }

  update(): void {
    if (this.#queued) return;
    this.#queued = true;
    queueMicrotask(() => {
      this.#queued = false;
      this.#draw();
    });
  }

  tick(): void {
    const before = this.#teachers;
    this.#teachers = this.store.teachers.state;
    if (before !== this.#teachers) this.update();
    if (this.el.classList.contains("is-sorting") && !this.store.sorting) this.update();
    for (const name of this.#open) this.#windows[name]!.tick?.();
    for (const extension of this.#extensions) extension.tick?.();
  }

  #draw(): void {
    this.el.classList.toggle("is-sorting", this.store.sorting);
    for (const name of this.#open) this.#windows[name]!.draw();
    for (const extension of this.#extensions) extension.update?.();
    const { news } = this;
    this.#buttons.children[0]?.classList.toggle("has-news", news.character || news.skills);
    if (this.#chosen && (!this.#chosen.el.isConnected || !this.#cardOf(this.#chosen.thing))) this.#choose(null);
    if (this.#chosen) this.#drawCard();
    if (this.#hover && (!this.#hover.el.isConnected || !this.#cardOf(this.#hover.thing))) this.#hoverOver(null);
    this.#drawTip();
  }

  #cardOf(thing: UiThing): HTMLElement[] | null {
    const { store } = this;
    const { trade, stats } = store;
    if (thing.t === "skill") return skillCard(store, thing.skill);
    if (thing.t === "attack") return this.attack?.on ? attackCard() : null;
    if (thing.t === "about") return aboutTip(store, thing.what);
    if (thing.t === "quick") return null;
    if (thing.t === "item") {
      const info = store.tables.item(thing.id);
      const have = store.countOf(thing.id);
      return info
        ? [
            ...itemCard(store, { ...makeItem(thing.id), durability: info.durability }, info),
            el("p", "is-need", {}, have > 0 ? itemText("youHave", { n: have }) : itemText("youHaveNone")),
          ]
        : null;
    }
    if (thing.t === "given") return itemCard(store, thing.item as Item, store.info(thing.item as Item));
    if (thing.t === "goods") {
      const goods = store.stock().find((other) => other.index === thing.index);
      if (!goods) return null;
      const item = { id: goods.info.id, count: 1, durability: goods.info.durability, intensify: 0, quality: 0, options: [], text: "" };
      return itemCard(store, item, goods.info, {
        label: itemText("price"),
        amount: goods.price,
        short: goods.price > (stats?.money ?? 0),
      });
    }
    if (thing.t === "sold") {
      const sold = trade && store.soldTo(trade.npc.objectId)[thing.index];
      return sold
        ? itemCard(store, sold.item, store.info(sold.item), {
            label: itemText("buyBackFor"),
            amount: sold.price,
            short: sold.price > (stats?.money ?? 0),
          })
        : null;
    }
    const spot = (thing as SpotThing).spot;
    const item = store.at(spot);
    const info = store.info(item);
    if (!item) return null;
    const price = info
      ? trade?.kind === "shop" && spot.place === "bag" && info.price > 0
        ? { label: itemText("sellsFor"), amount: sellPrice(info, item.count, stats?.tendency, trade.npc.info, item.text) }
        : trade?.kind === "storage" && spot.place === "bag" && storageFee(info) > 0
          ? { label: itemText("storageFee"), amount: storageFee(info) }
          : void 0
      : void 0;
    return itemCard(store, item, info, price);
  }

  #pageMoves(thing: UiThing): { page: number; label: string; run: () => void }[] {
    if (thing.t !== "spot" || (thing.spot.place !== "bag" && thing.spot.place !== "storage")) return [];
    const { store } = this;
    const { place, slot } = thing.spot as Spot;
    return Array.from({ length: Math.ceil(store[place].length / 20) }, (_, page) => ({
      page,
      label: itemText("toPage", { n: page + 1 }),
      run: () => {
        if (store.moveToPage({ place, slot }, place, page)) this.#choose(null);
      },
    })).filter(({ page }) => page !== Math.floor(slot / 20));
  }

  #actions(thing: UiThing): ItemAction[] {
    const { store } = this;
    const { trade } = store;
    const toBar = (what: QuickSlot | "attack", name: string): ItemAction => ({
      label: itemText("quickBar"),
      run: () => this.#dialogs.quick(store, what, name, this.attack),
    });
    if (thing.t === "attack") return [toBar("attack", itemText("defaultAttack"))];
    if (thing.t === "about") return [];
    if (thing.t === "skill") {
      const { skill } = thing;
      const level = shownSkillLevel(store.skills, skill);
      const next = store.stats && nextSkillLevel(skill, store.skills, store.stats);
      return [
        ...(next?.next && store.teachers.near("skills")
          ? [
              {
                label: itemText(level > 0 ? "raiseLevel" : "learn"),
                enabled: next.problems.length === 0,
                run: () => store.learn(skill),
              },
            ]
          : []),
        ...(level > 0 && !skill.passive ? [toBar({ type: "skill", id: skill.baseId * 10 + level - 1 }, skill.name)] : []),
      ];
    }
    if (thing.t === "goods") {
      const goods = store.stock().find((other) => other.index === thing.index);
      if (!goods) return [];
      const most = store.mostToBuy(goods.info, goods.price);
      return [
        { label: itemText("buy"), enabled: most > 0, run: () => store.buy(thing.index) },
        ...(goods.info.maxStack > 1
          ? [
              {
                label: itemText("buySeveral"),
                enabled: most > 1,
                run: () =>
                  this.#dialogs.amount(
                    goods.info.name,
                    most,
                    itemText("buy"),
                    (n) => store.buy(thing.index, n),
                    1,
                    (n) => goldText(n * goods.price),
                  ),
              },
            ]
          : []),
      ];
    }
    if (thing.t === "item" || thing.t === "given" || thing.t === "quick") return [];
    if (thing.t === "sold") return [{ label: itemText("buyBack"), run: () => store.buyBack(thing.index) }];
    const spot = thing.spot as Spot;
    const item = store.at(spot);
    const info = store.info(item);
    if (!item) return [];
    const name = store.nameOf(item);
    const wearable = !!info && isEquipment(info);
    const repairCost = trade?.kind === "shop" && wearable ? store.repairCost([spot]) : 0;
    const repair =
      repairCost > 0 ? [{ label: itemText("repair", { price: goldText(repairCost) }), run: () => store.repair(spot) }] : [];
    if (spot.place === "equip")
      return [
        { label: itemText("takeOff"), run: () => store.moveTo(spot, "bag") },
        ...(trade ? [] : [...this.#extensions].flatMap((extension) => extension.wornActions?.(spot.slot) ?? [])),
        ...repair,
      ];
    const amount = (title: string, label: string, done: (n: number) => void, start = 1): void =>
      this.#dialogs.amount(title, item.count, label, done, start);
    const moves: ItemAction[] = [
      ...(this.#touch ? [{ label: itemText("move"), run: () => this.#startMove() }] : []),
      ...(item.count > 1
        ? [
            {
              label: itemText("split"),
              run: () =>
                amount(
                  itemText("splitItem", { name }),
                  itemText("split"),
                  (n) => this.#split(spot.slot, spot.place, n),
                  Math.floor(item.count / 2),
                ),
            },
          ]
        : []),
    ];
    if (spot.place === "storage") return [{ label: itemText("takeOut"), run: () => store.moveTo(spot, "bag") }, ...moves];
    const drop: ItemAction = {
      label: itemText("drop"),
      drop: true,
      run: () =>
        item.count > 1
          ? amount(itemText("dropItem", { name }), itemText("drop"), (n) => store.drop(spot.slot, n), item.count)
          : this.#dialogs.ask(itemText("drop"), itemText("dropAsk", { name }), itemText("drop"), () => store.drop(spot.slot)),
    };
    const use = wearable
      ? [{ label: itemText("wear"), run: () => store.wear(spot.slot) }]
      : info && isUsable(info)
        ? [{ label: itemText("use"), run: () => store.use(spot.slot) }]
        : [];
    const sellable =
      trade?.kind === "shop" && info && info.maxStack > 1
        ? store.alike(spot.slot).reduce((sum, i) => sum + store.bag[i]!.count, 0)
        : item.count;
    const sell =
      trade?.kind === "shop" && info && info.price > 0
        ? [
            { label: item.count > 1 ? itemText("sellAll") : itemText("sell"), run: () => store.sell(spot.slot) },
            ...(sellable > 1
              ? [
                  {
                    label: itemText("sellSome"),
                    run: () =>
                      this.#dialogs.amount(
                        itemText("sellItem", { name }),
                        sellable,
                        itemText("sell"),
                        (n) => store.sell(spot.slot, n),
                        1,
                        (n) => goldText(sellPrice(info, n, store.stats?.tendency, trade.npc.info)),
                      ),
                  },
                ]
              : []),
          ]
        : [];
    const keep = trade?.kind === "storage" ? [{ label: itemText("store"), run: () => store.moveTo(spot, "storage") }] : [];
    const bar = !trade && info && !wearable && isUsable(info) ? [toBar({ type: "item", id: item.id }, name)] : [];
    return trade
      ? [...sell, ...keep, ...repair, ...use, ...moves]
      : [
          ...use,
          ...bar,
          ...[...this.#extensions].flatMap((extension) => extension.actions?.(spot.slot) ?? []),
          ...moves,
          drop,
        ];
  }

  #split(slot: number, place: Place, count: number): void {
    const free = this.store[place].indexOf(null);
    this.store.move({ place, slot }, { place, slot: free < 0 ? slot : free }, count);
  }

  #act(thing: UiThing): void {
    const [first] = this.#actions(thing);
    const slot = thing.t !== "quick" && "spot" in thing && thing.spot.place === "bag" && !this.store.trade ? thing.spot.slot : -1;
    const info = slot >= 0 ? this.store.info(this.store.bag[slot] ?? null) : void 0;
    if (info && (doesNothing(info) || first?.drop)) this.store.use(slot);
    else if (first && first.enabled !== false) first.run();
  }

  #linkOf(thing: UiThing): ItemLink | null {
    const { store } = this;
    if (!this.chat?.takesLinks) return null;
    if (thing.t === "spot") return spotLink(store, thing.spot as Spot);
    const itemId =
      thing.t === "item"
        ? thing.id
        : thing.t === "goods"
          ? store.stock().find((other) => other.index === thing.index)?.info.id
          : thing.t === "sold" && store.trade
            ? store.soldTo(store.trade.npc.objectId)[thing.index]?.item.id
            : void 0;
    return itemId === void 0 ? null : itemIdLink(store, itemId);
  }

  #linkButton(get: () => ItemLink | null): HTMLButtonElement | null {
    if (!this.chat?.takesLinks || !get()) return null;
    const link = button(itemLinkText("linkInChat"), "it-small", () => {
      const found = get();
      this.#choose(null);
      if (found) this.chat?.link(found);
    });
    if (!this.#touch) link.title = itemLinkText("orShift");
    return link;
  }

  #shiftClick(event: MouseEvent): void {
    const found = event.shiftKey && !this.#dragged && !this.#moving ? findThing(event.target) : null;
    const link = found && this.#linkOf(found.thing);
    if (link) {
      event.preventDefault();
      event.stopPropagation();
      this.#choose(null);
      this.chat!.link(link);
    }
  }

  #choose(found: Found | null): void {
    this.#chosen?.el.classList.remove("is-chosen");
    this.#moving = false;
    this.el.classList.remove("is-moving");
    this.#chosen = found;
    this.#card.hidden = !found;
    if (found) {
      found.el.classList.add("is-chosen");
      this.#hoverOver(null);
      this.#drawCard();
    }
  }

  #drawCard(): void {
    const { thing, el: target } = this.#chosen!;
    const actions = this.#actions(thing);
    const text = this.#moving ? [el("p", "it-hint", {}, itemText("tapPlace"))] : (this.#cardOf(thing) ?? []);
    this.#card.replaceChildren(
      el("div", "it-text", {}, ...text),
      el(
        "div",
        "it-actions",
        {},
        ...(this.#moving
          ? [
              ...this.#pageMoves(thing).map((move) => button(move.label, "it-small", move.run)),
              button(itemText("cancel"), "it-small", () => this.#choose(null)),
            ]
          : actions.map((action, i) => {
              const b = button(action.label, i === 0 ? "it-small is-main" : "it-small", () => action.run());
              b.disabled = action.enabled === false;
              return b;
            })),
        !this.#moving && this.#linkButton(() => this.#linkOf(thing)),
      ),
    );
    this.#card.classList.remove("is-over");
    this.#card.style.width = "";
    const over = this.#touch && thing.t === "about" && this.#card.offsetWidth < 240;
    this.#card.classList.toggle("is-over", over);
    if (this.#touch && !over) this.#card.style.removeProperty("left");
    else this.#place(this.#card, target);
  }

  #hoverOver(found: Found | null): void {
    if (found && (this.#drag?.active || this.#touch || sameThing(found.thing as Thing, (this.#chosen?.thing ?? null) as Thing | null)))
      found = null;
    if (found?.el !== this.#hover?.el) {
      this.#hover = found;
      this.#drawTip();
    }
  }

  #drawTip(): void {
    const found = this.#hover;
    const text = found && this.#cardOf(found.thing);
    this.#tip.hidden = !text;
    if (found && text) {
      this.#tip.replaceChildren(el("div", "it-text", {}, ...text));
      this.#place(this.#tip, found.el);
    }
  }

  #place(card: HTMLElement, target: Element): void {
    const at = unscaledRect(target);
    const window = unscaledRect(target.closest(".it-window") ?? target);
    const area = unscaledRect(this.el);
    card.style.width = "";
    let { offsetWidth: width, offsetHeight: height } = card;
    const right = window.right + 4 + width <= area.right - 4;
    const beside = right || window.left - 4 - width >= area.left || !target.matches(".it-line, .it-load");
    const left = at.left - area.left > area.right - at.right;
    const room = (left ? at.left - area.left : area.right - at.right) - 4 - 4;
    if (!beside && width > room) {
      card.style.width = `${room}px`;
      ({ offsetWidth: width, offsetHeight: height } = card);
    }
    const x = beside
      ? right
        ? window.right + 4
        : Math.max(area.left + 4, window.left - 4 - width)
      : left
        ? at.left - 4 - width
        : at.right + 4;
    card.style.left = `${x - area.left}px`;
    card.style.top = `${Math.max(4, Math.min(at.top - area.top - 8, area.height - height - 8))}px`;
  }

  #click(event: MouseEvent): void {
    if (this.#dragged) {
      this.#dragged = false;
      return;
    }
    const target = event.target as Element;
    const found = findThing(event.target);
    if (found?.thing.t === "about" && this.#chosen?.thing.t === "about" && target.closest(".it-add")) return;
    if ((found?.thing.t === "about" && target.closest(".it-add")) || (found && isPick(found.el))) return this.#choose(null);
    if (this.#moving && event.target instanceof Element && pageTabAt(event.target)) return;
    if (!found) {
      if (event.target instanceof Element && event.target.isConnected && !event.target.closest(".it-card, .it-shade, .it-buttons"))
        this.#choose(null);
    } else if (this.#moving && this.#chosen?.thing.t === "spot" && found.thing.t === "spot") {
      const { spot } = this.#chosen.thing as SpotThing;
      this.#choose(null);
      this.store.move(spot, found.thing.spot as Spot);
    } else if (sameThing(found.thing, (this.#chosen?.thing ?? null) as Thing | null) || !this.#cardOf(found.thing))
      this.#choose(null);
    else this.#choose(found);
  }

  #startMove(): void {
    this.#moving = true;
    this.el.classList.add("is-moving");
    this.#drawCard();
  }

  #pointerDown(event: PointerEvent): void {
    this.#dragged = false;
    const found = findThing(event.target);
    if (
      found?.thing.t !== "about" &&
      event.pointerType === "mouse" &&
      event.button === 0 &&
      found &&
      found.thing.t !== "item" &&
      found.thing.t !== "given" &&
      !isPick(found.el) &&
      this.#cardOf(found.thing) &&
      (found.thing.t !== "skill" || shownSkillLevel(this.store.skills, found.thing.skill) !== 0)
    )
      this.#drag = { thing: found.thing, x: event.clientX, y: event.clientY, active: false };
  }

  #quickDown(event: PointerEvent): void {
    if (
      this.#replaying ||
      this.options.quickDrag === false ||
      !this.#enabled ||
      (this.#open.size === 0 && (this.options.quickDrag !== "always" || event.pointerType !== "mouse")) ||
      this.#dialogs.open ||
      event.button !== 0 ||
      this.#drag
    )
      return;
    const slot = event.target instanceof Element ? event.target.closest(".lx-quick-slot") : null;
    const index = slot ? this.#quickSlotAt(event.clientX, event.clientY, slot) : null;
    if (
      !slot ||
      index === null ||
      (index !== this.attack?.slot && (this.store.quick[index]?.type ?? "empty") === "empty")
    )
      return;
    event.stopPropagation();
    event.preventDefault();
    this.#drag = {
      thing: index === this.attack?.slot ? { t: "attack" } : { t: "quick", index },
      x: event.clientX,
      y: event.clientY,
      active: false,
      slot,
    };
  }

  #replay(slot: Element, { clientX, clientY, pointerId, pointerType }: PointerEvent): void {
    this.#replaying = true;
    for (const type of ["pointerdown", "pointerup"])
      slot.dispatchEvent(
        new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, clientX, clientY, pointerId, pointerType }),
      );
    this.#replaying = false;
  }

  #pointerMove(event: PointerEvent): void {
    const drag = this.#drag;
    if (!drag || (event.pointerType !== "mouse" && !drag.slot)) return;
    if (!drag.active) {
      if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < DRAG_START_PX) return;
      drag.active = true;
      this.#choose(null);
      this.#hoverOver(null);
      const { store } = this;
      const { thing } = drag;
      const icon = thing.t === "attack" ? attackIcon() : el("span", "it-icon");
      const info =
        thing.t === "spot"
          ? store.info(store.at(thing.spot as Spot))
          : thing.t === "goods"
            ? store.stock().find((other) => other.index === thing.index)?.info
            : thing.t === "sold"
              ? store.info(store.soldTo(store.trade?.npc.objectId ?? 0)[thing.index]?.item)
              : quickItemInfo(store, thing);
      const entry = thing.t === "quick" ? store.quick[thing.index] : void 0;
      const skill = thing.t === "skill" ? thing.skill : entry?.type === "skill" ? store.tables.skill(entry.id) : void 0;
      if (skill) setIcon(icon, store.tables.icon(skill.icon), skill.name);
      else if (thing.t !== "attack") setIcon(icon, info ? store.tables.icon(store.iconOf(info)) : null, info?.name);
      this.#ghost.replaceChildren(icon);
      this.#ghost.hidden = false;
      this.el.classList.add("is-dragging");
    }
    const area = unscaledRect(this.el);
    if (["spot", "goods", "sold"].includes(drag.thing.t))
      this.#hoverTab(pageTabAt(this.el.ownerDocument.elementFromPoint(event.clientX, event.clientY))?.tab ?? null);
    this.#ghost.style.transform = `translate(${unscale(event.clientX) - area.left}px, ${unscale(event.clientY) - area.top}px)`;
  }

  #hoverTab(tab: HTMLElement | null): void {
    if (tab === (this.#overTab?.tab ?? null)) return;
    if (this.#overTab) {
      clearTimeout(this.#overTab.timer);
      this.#overTab.tab.classList.remove("is-over");
    }
    this.#overTab = tab && { tab, timer: setTimeout(() => tab.click(), TAB_HOVER_MS) };
    tab?.classList.add("is-over");
  }

  #pointerUp(event: PointerEvent): void {
    const drag = this.#drag;
    if (!drag) return;
    this.#dragEnd();
    if (drag.active) {
      this.#dragged = true;
      setTimeout(() => {
        this.#dragged = false;
      });
      this.#drop(drag.thing, event.clientX, event.clientY, event.shiftKey, drag.slot !== void 0);
    } else if (drag.slot) this.#replay(drag.slot, event);
  }

  #dragEnd(): void {
    this.#drag = null;
    this.#hoverTab(null);
    this.#ghost.hidden = true;
    this.el.classList.remove("is-dragging");
  }

  #drop(thing: UiThing, x: number, y: number, shift: boolean, fromQuick: boolean): void {
    const { store } = this;
    const target = this.el.ownerDocument.elementFromPoint(x, y);
    const over = findThing(target)?.thing;
    const window = target?.closest(".it-window");
    const quick = window ? null : this.#quickSlotAt(x, y, target);
    if (thing.t === "attack") {
      if (quick === null) {
        if (fromQuick) this.attack?.takeOff();
      } else this.attack?.put(quick);
      return;
    }
    const onAttack = quick !== null && quick === this.attack?.slot;
    if (thing.t === "about") return;
    if (thing.t === "quick") {
      if (quick === null) store.setQuick(thing.index, { type: "empty", id: 0 });
      else if (store.swapQuick(thing.index, quick) && onAttack) this.attack!.giveWay(thing.index);
      return;
    }
    if (quick !== null) {
      let put = false;
      if (thing.t === "skill")
        put = store.setQuick(quick, { type: "skill", id: thing.skill.baseId * 10 + shownSkillLevel(store.skills, thing.skill) - 1 });
      else if (thing.t === "spot" && thing.spot.place === "bag")
        put = store.setQuick(quick, { type: "item", id: store.at(thing.spot as Spot)?.id ?? 0 });
      if (put && onAttack) this.attack!.giveWay();
      return;
    }
    if (thing.t === "skill" || thing.t === "item" || thing.t === "given") return;
    const toBag = window?.classList.contains("is-bag") === true;
    if (thing.t === "goods") {
      if (toBag) store.buy(thing.index);
      return;
    }
    if (thing.t === "sold") {
      if (toBag) store.buyBack(thing.index);
      return;
    }
    const spot = thing.spot as Spot;
    const item = store.at(spot);
    if (!item) return;
    const tab = pageTabAt(target);
    if (tab) {
      if (shift && item.count > 1)
        this.#dialogs.amount(
          itemText("splitItem", { name: store.nameOf(item) }),
          item.count,
          itemText("move"),
          (n) => store.moveToPage(spot, tab.place, tab.page, n),
          Math.floor(item.count / 2),
        );
      else store.moveToPage(spot, tab.place, tab.page);
    } else if (over?.t === "spot") {
      if (shift && item.count > 1)
        this.#dialogs.amount(
          itemText("splitItem", { name: store.nameOf(item) }),
          item.count,
          itemText("move"),
          (n) => store.move(spot, over.spot as Spot, n),
          Math.floor(item.count / 2),
        );
      else store.move(spot, over.spot as Spot);
    } else if (window?.classList.contains("is-shop")) {
      if (spot.place === "bag") store.sell(spot.slot);
    } else if (window?.classList.contains("is-storage")) {
      if (spot.place === "bag") store.moveTo(spot, "storage");
    } else if (toBag) {
      if (spot.place !== "bag") store.moveTo(spot, "bag");
    } else if (!(window || this.el.contains(target) || spot.place !== "bag" || store.trade))
      this.#actions(thing)
        .find((action) => action.drop)
        ?.run();
  }

  #quickSlotAt(x: number, y: number, target: Element | null): number | null {
    if (this.options.quickSlotAt) return this.options.quickSlotAt(x, y);
    const slot = target?.closest<HTMLElement>(".lx-quick-slot");
    return slot?.parentElement
      ? quickBarLayout.first + Number(slot.parentElement.dataset.row ?? 0) * 10 + [...slot.parentElement.children].indexOf(slot)
      : null;
  }

  #key(event: KeyboardEvent): void {
    const name = this.#keys.get(event.code);
    const { target } = event;
    if (
      !name ||
      this.options.keys === false ||
      !this.#enabled ||
      this.#dialogs.open ||
      event.repeat ||
      event.defaultPrevented ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey ||
      (target instanceof Element && target.matches("input, textarea, select, [contenteditable]"))
    )
      return;
    event.preventDefault();
    this.toggle(name);
  }
}
