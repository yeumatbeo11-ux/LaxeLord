import { button, el, setText, setVar } from "../../../ui/dom.js";
import { andList, lower, number, pair, signed, unitList } from "../../../i18n/i18n.js";
import { makeItem } from "@laxelore/protocol/item-codec.js";
import { createItemWindow, createTabButton, createTabs } from "../../items/window.js";
import { craftedSetLines } from "../card/item-card.js";
import { setIcon } from "../card/item-cell.js";
import { unmetNeeds } from "../card/item-rules.js";
import { countedName, goldText, itemText } from "../card/texts.js";
import { tagThing } from "../card/things.js";
import type { Item, ItemInfo, Thing } from "../card/types.js";
import {
  apartSkill,
  betterKinds,
  canTakeApart,
  currentBonus,
  enhanceFee,
  enhanceOutlook,
  formatChance,
  hasMaterials,
  powderFromApart,
  stonesFor,
} from "./rules.js";
import { WORN_OFFSET, type CraftStore } from "./store.js";
import { AUTO_CRAFT_SCROLL, CraftSkill, ESSENCES } from "./tables.js";
import { craftText, type CraftTextKey } from "./texts.js";
import type { CraftAsks, CraftSkillInfo, Material, Recipe } from "./types.js";

export const CRAFT_TABS = ["recipes", "essences", "apart", "enhance"] as const;
export type CraftTab = (typeof CRAFT_TABS)[number];

export const tabNames = (): string[] => [
  craftText("recipes"),
  craftText("essences"),
  craftText("takeApart"),
  craftText("enhance"),
];

export const KIND_GROUPS = [
  "swords",
  "axes",
  "blunts",
  "claws",
  "scythes",
  "spears",
  "bows",
  "staffs",
  "shields",
  "armour",
  "gloves",
  "boots",
  "headgear",
  "sashes",
  "rings",
  "necklaces",
] as const;

const MAX_MAKE = 999;
const OTHER_GROUP = KIND_GROUPS.length;

export const kindGroup = (info: ItemInfo): number =>
  info.type === 1 && info.kind >= 1 && info.kind <= OTHER_GROUP ? info.kind - 1 : OTHER_GROUP;

const groupName = (group: number): string =>
  craftText(group === OTHER_GROUP ? "materialsAndMore" : KIND_GROUPS[group]!);

const folded = (text: string): string => lower(text).normalize("NFKD").replace(/\p{M}/gu, "");

const levelAnd = (level: number, state: string): string => (level > 1 ? craftText("levelAnd", { level, state }) : state);

const para = (text: string, className = ""): HTMLParagraphElement => el("p", className, {}, text);

const count = number;

interface Row {
  key: number;
  el: HTMLButtonElement;
  note: HTMLElement;
}

interface Group {
  group: number;
  keys: Set<number>;
  head: HTMLButtonElement;
  ready: HTMLElement;
  body: HTMLDivElement;
}

interface Action {
  at: string;
  label: string;
  enabled?: boolean;
  run(): void;
}

export class CraftWindow {
  store: CraftStore;
  asks: CraftAsks;
  el: HTMLElement;
  #list = el("div", "it-list cr-list is-pick");
  #detail = el("div", "cr-detail");
  #tabs: ReturnType<typeof createTabs>;
  #top: HTMLDivElement;
  #title: HTMLHeadingElement;
  #wasShown = false;
  #filter: HTMLSelectElement;
  #chosen: Record<CraftTab, number> = { recipes: -1, essences: 0, apart: -1, enhance: -1 };
  #chosenJson: Record<"apart" | "enhance", string> = { apart: "", enhance: "" };
  #sorted = 0;
  #stoneIndex = 0;
  #withStone = false;
  #find = el("input", "lx-input cr-find", {
    type: "search",
    placeholder: craftText("findRecipe"),
    attrs: { "aria-label": craftText("findRecipe"), autocomplete: "off", enterkeyhint: "search" },
  });
  #rows: Row[] = [];
  #groups: Group[] = [];
  #opened = new Set<number>();
  #closed = new Set<number>();
  #listKey = "";
  #detailKey = "";
  #makingBar: HTMLDivElement | null = null;

  constructor(store: CraftStore, asks: CraftAsks) {
    this.store = store;
    this.asks = asks;
    this.#tabs = createTabs(tabNames(), () => {
      store.outcome = null;
      this.draw();
    });
    const option = (value: string, label: string): HTMLOptionElement => el("option", "", { value }, label);
    const refilter = (): void => {
      this.#closed.clear();
      this.#list.scrollTop = 0;
      this.draw();
    };
    this.#filter = el(
      "select",
      "lx-drop cr-filter",
      { onchange: refilter, attrs: { "aria-label": craftText("whichRecipes") } },
      option("mine", craftText("forMyClass")),
      option("known", craftText("iHaveLearned")),
      option("ready", craftText("iCanMake")),
      option("all", craftText("everything")),
    );
    this.#tabs.el.prepend(createTabButton(itemText("skills"), () => asks.open("skills"), "cr-back"));
    this.#top = el("div", "it-top", {}, this.#tabs.el, this.#filter);
    ({ el: this.el, title: this.#title } = createItemWindow(
      "craft",
      craftText("crafting"),
      asks,
      this.#top,
      el("div", "cr-body", {}, el("div", "cr-side", {}, this.#find, this.#list), this.#detail),
    ));
    this.#find.addEventListener("input", refilter);
    this.#find.addEventListener("keydown", (event) => {
      if (event.key === "Escape" || event.key === "Enter") {
        event.stopPropagation();
        if (event.key === "Enter" || this.#find.value === "") this.#find.blur();
        else {
          event.preventDefault();
          this.#find.value = "";
          refilter();
        }
      }
    });
  }

  get tab(): CraftTab {
    return CRAFT_TABS[this.#tabs.index]!;
  }

  shown(): void {
    const visible = !this.el.hidden;
    if (this.#wasShown && !visible && this.#enhanceOnly) this.#tabs.choose(0);
    this.#wasShown = visible;
  }

  get #enhanceOnly(): boolean {
    return this.tab === "enhance" && this.store.items.teachers.tied("enhance");
  }

  choose(tab: CraftTab, key?: number): void {
    if (key !== undefined) {
      this.#chosen[tab] = key;
      this.#stoneIndex = 0;
    }
    this.#tabs.choose(CRAFT_TABS.indexOf(tab));
  }

  #pick(key: number): void {
    this.#chosen[this.tab] = key;
    this.#stoneIndex = 0;
    this.#withStone = false;
    this.store.outcome = null;
    this.draw();
  }

  draw(): void {
    const { store, tab } = this;
    const { items, outcome } = store;
    if (!items.stats) return;
    if (this.#sorted !== items.sorted) this.#afterSort();
    if (outcome?.t === "enhanced" && tab === "enhance") this.#chosen.enhance = outcome.slot;
    this.#filter.hidden = this.#find.hidden = tab !== "recipes";
    const enhanceOnly = this.#enhanceOnly;
    const title = craftText(enhanceOnly ? "enhance" : "crafting");
    this.#top.hidden = enhanceOnly;
    (this.#tabs.el.lastElementChild as HTMLElement).hidden = items.teachers.tied("enhance");
    setText(this.#title, title);
    this.#title.title = title;
    this.el.setAttribute("aria-label", title);
    this.#drawList();
    for (const key of ["apart", "enhance"] as const) this.#chosenJson[key] = JSON.stringify(items.bag[this.#chosen[key]] ?? null);
    const { bag, stats } = items;
    const detailKey = JSON.stringify([
      tab,
      store.odds,
      store.tables.own,
      this.#grades(),
      this.#chosen[tab],
      this.#stoneIndex,
      this.#withStone,
      stats.money,
      stats.level,
      store.knowsSkill(CraftSkill.combine),
      store.knowsSkill(CraftSkill.split),
      this.#rows.length,
      store.busy,
      store.series && [store.series.done, store.series.stopped],
      outcome,
      [...bag, ...items.equip].map((item) => item && [item.id, item.count, item.intensify, item.durability]),
      this.#knownMask(),
      items.teachers.state,
    ]);
    if (detailKey !== this.#detailKey) {
      this.#detailKey = detailKey;
      const scroll = this.#detail.querySelector(".it-text")?.scrollTop ?? 0;
      this.#makingBar = null;
      this.#detail.replaceChildren(
        ...{
          recipes: () => this.#recipeDetail(),
          essences: () => this.#essenceDetail(),
          apart: () => this.#apartDetail(),
          enhance: () => this.#enhanceDetail(),
        }[tab](),
      );
      this.#detail.querySelector(".it-text")?.scrollTo(0, scroll);
    }
    this.#drawMaking();
  }

  #afterSort(): void {
    const { store } = this;
    const { items } = store;
    this.#sorted = items.sorted;
    if (store.outcome?.t === "enhanced") store.outcome = null;
    for (const key of ["apart", "enhance"] as const) {
      if (this.#chosenJson[key] !== "null") {
        this.#chosen[key] = items.bag.findIndex((item) => item !== null && JSON.stringify(item) === this.#chosenJson[key]);
      }
    }
  }

  tick(): void {
    if (this.#enhanceOnly && !this.store.items.teachers.near("enhance")) this.asks.close("craft");
    else this.#drawMaking();
  }

  #drawMaking(): void {
    const { series } = this.store;
    if (this.#makingBar && series) setVar(this.#makingBar, "--f", (series.done / series.total).toFixed(3));
  }

  #knownMask(): string {
    return [...this.store.tables.skills, ...this.store.tables.recipes].map((entry) => (this.store.knows(entry) ? "1" : "0")).join("");
  }

  get #words(): string[] {
    return folded(this.#find.value).split(/\s+/).filter(Boolean);
  }

  get #filtering(): boolean {
    return this.#words.length > 0 || this.#filter.value === "known" || this.#filter.value === "ready";
  }

  #isOpen(group: number): boolean {
    return this.#filtering ? !this.#closed.has(group) : this.#opened.has(group);
  }

  #recipeList(): Recipe[] {
    const { store } = this;
    const { items } = store;
    const filter = this.#filter.value;
    const { stats } = items;
    const words = this.#words;
    const shows = (recipe: Recipe): boolean => {
      const product = items.tables.item(recipe.productId);
      if (!product || !stats) return false;
      if (words.length > 0) {
        const text = folded(`${product.name} ${groupName(kindGroup(product))}`);
        if (!words.every((word) => text.includes(word))) return false;
      }
      return filter === "known"
        ? store.knows(recipe)
        : filter === "ready"
          ? store.canMake(recipe) > 0
          : filter === "all" || !unmetNeeds(product, stats).includes("class");
    };
    const rank = (recipe: Recipe): number => (store.canMake(recipe) > 0 ? 0 : store.knows(recipe) ? 1 : 2);
    const group = (recipe: Recipe): number => kindGroup(items.tables.item(recipe.productId)!);
    return store.tables.recipes
      .filter(shows)
      .map((recipe) => ({ r: recipe, rank: rank(recipe), group: group(recipe) }))
      .sort((a, b) => a.group - b.group || a.rank - b.rank)
      .map(({ r }) => r);
  }

  #group(): void {
    const { store } = this;
    const { items } = store;
    const byGroup = new Map<number, Row[]>();
    for (const row of this.#rows) {
      const group = kindGroup(items.tables.item(store.tables.recipe(row.key)!.productId)!);
      byGroup.set(group, [...(byGroup.get(group) ?? []), row]);
    }
    this.#groups = [...byGroup].map(([group, rows]) => {
      const ready = el("b");
      const body = el("div", "cr-group", {}, ...rows.map((row) => row.el));
      const head = el(
        "button",
        "cr-head",
        {
          type: "button",
          onclick: () => {
            const open = !this.#isOpen(group);
            if (this.#filtering) {
              if (open) this.#closed.delete(group);
              else this.#closed.add(group);
            } else if (open) this.#opened.add(group);
            else this.#opened.delete(group);
            this.#applyOpen();
          },
        },
        el("span", "", {}, groupName(group)),
        ready,
        el("small", "", {}, count(rows.length)),
      );
      return { group, keys: new Set(rows.map((row) => row.key)), head, ready, body };
    });
    this.#list.replaceChildren(...this.#groups.flatMap((group) => [group.head, group.body]));
  }

  #applyOpen(): void {
    for (const { group, head, body } of this.#groups) {
      const open = this.#isOpen(group);
      head.setAttribute("aria-expanded", String(open));
      body.hidden = !open;
    }
  }

  #drawList(): void {
    const { store, tab } = this;
    const { items } = store;
    if (tab === "recipes") {
      const filter = this.#filter.value;
      const ready = filter === "ready" ? store.tables.recipes.filter((recipe) => store.canMake(recipe) > 0).map((recipe) => recipe.id) : [];
      const words = this.#words;
      const key = JSON.stringify([tab, filter, words, items.stats!.classId, this.#knownMask(), ready]);
      if (key !== this.#listKey) {
        this.#listKey = key;
        this.#setRows(
          this.#recipeList().map((recipe) => {
            const product = items.tables.item(recipe.productId)!;
            return { key: recipe.id, thing: { t: "item", id: recipe.productId }, item: makeItem(product.id), name: product.name };
          }),
          words.length > 0
            ? craftText("noRecipes")
            : craftText(filter === "ready" ? "lackForNow" : filter === "known" ? "noneLearned" : "noRecipes"),
        );
        if (this.#rows.length > 0) this.#group();
        else if (words.length > 0 && filter !== "all") {
          this.#list.append(
            button(craftText("everything"), "it-small", () => {
              this.#filter.value = "all";
              this.draw();
            }),
          );
        }
      }
      for (const row of this.#rows) {
        const recipe = store.tables.recipe(row.key)!;
        const known = store.knows(recipe);
        const times = store.canMake(recipe);
        const level = items.tables.item(recipe.productId)!.needs.level;
        setText(
          row.note,
          levelAnd(level, times > 0 ? craftText("canMake", { n: count(times) }) : craftText(known ? "lacksMaterials" : "notLearned")),
        );
        row.el.classList.toggle("is-ready", times > 0);
        row.el.classList.toggle("is-unknown", !known);
      }
      for (const { keys, ready: mark } of this.#groups) {
        const n = this.#rows.filter((row) => keys.has(row.key) && row.el.classList.contains("is-ready")).length;
        setText(mark, n > 0 ? count(n) : "");
        mark.title = n > 0 ? craftText("iCanMake") : "";
      }
      if (!this.#rows.some((row) => row.key === this.#chosen.recipes)) {
        const first = this.#rows.find((row) => row.el.classList.contains("is-ready")) ?? this.#rows[0];
        this.#chosen.recipes = first?.key ?? -1;
        const group = this.#groups.find((g) => g.keys.has(this.#chosen.recipes));
        if (group && !this.#filtering) this.#opened.add(group.group);
      }
      this.#applyOpen();
    } else if (tab === "essences") {
      if (this.#listKey !== tab) {
        this.#listKey = tab;
        this.#setRows(
          ESSENCES.map((essence, index) => ({
            key: index,
            thing: { t: "item", id: essence.shard },
            item: makeItem(essence.shard),
            name: craftText(`${essence.name}Essence`),
          })),
          "",
        );
      }
      this.#rows.forEach((row, index) =>
        setText(
          row.note,
          craftText("stock", { powder: items.countOf(ESSENCES[index]!.powder), shards: items.countOf(ESSENCES[index]!.shard) }),
        ),
      );
    } else {
      const pieces =
        tab === "enhance"
          ? store.pieces()
          : items.bag.flatMap((item, slot) => {
              const info = items.info(item);
              return item && info?.type === 1 ? [{ item, info, slot }] : [];
            });
      const key = JSON.stringify([tab, items.stats!.classId, pieces.map((piece) => [piece.slot, piece.item])]);
      if (key !== this.#listKey) {
        this.#listKey = key;
        this.#setRows(
          pieces.map(({ item, slot }) => ({
            key: slot,
            thing: {
              t: "spot",
              spot: slot < 1000 ? { place: "bag", slot } : { place: "equip", slot: slot - WORN_OFFSET },
            } as Thing,
            item,
            name: items.nameOf(item),
          })),
          craftText(tab === "apart" ? "noEquipment" : "noWeapon"),
        );
        pieces.forEach(({ item, info, slot }, index) => {
          const { note, el: row } = this.#rows[index]!;
          const possible = tab === "apart" ? canTakeApart(item, info) : stonesFor(item, info, store.tables).length > 0;
          setText(
            note,
            tab === "apart"
              ? possible
                ? craftText("level", { level: info.needs.level || 1 })
                : craftText("crafted")
              : possible
                ? craftText("toLevel", { n: item.intensify + 1 })
                : craftText("fullyEnhanced"),
          );
          row.classList.toggle("is-unknown", !possible);
          if (slot >= 1000) {
            row.classList.add("is-worn");
            setText(note, craftText("wornAnd", { state: note.textContent }));
          }
        });
      }
    }
    if (!this.#rows.some((row) => row.key === this.#chosen[tab])) this.#chosen[tab] = this.#rows[0]?.key ?? -1;
    for (const row of this.#rows) row.el.classList.toggle("is-chosen", row.key === this.#chosen[tab]);
  }

  #setRows(rows: { key: number; thing: Thing; item: Item; name: string }[], empty: string): void {
    this.#groups = [];
    this.#rows = rows.map(({ key, thing, item, name }) => {
      const note = el("small");
      return {
        key,
        el: tagThing(
          el(
            "button",
            "it-row cr-row",
            { type: "button", onclick: () => this.#pick(key) },
            this.#still(item),
            el("span", "it-name", {}, name, note),
          ),
          thing,
        ),
        note,
      };
    });
    this.#list.replaceChildren(...(rows.length > 0 ? this.#rows.map((row) => row.el) : [el("p", "it-none", {}, empty)]));
  }

  #still(item: Item, className = ""): HTMLSpanElement {
    const { items } = this.store;
    const info = items.info(item);
    const icon = el("span", "it-icon");
    const cell = el(
      "span",
      `it-cell it-still ${className}`.trim(),
      {},
      icon,
      el("span", "it-plus", {}, item.intensify > 0 ? signed(item.intensify) : ""),
    );
    setIcon(icon, info ? items.tables.icon(items.iconOf(info)) : null, info?.name);
    cell.dataset.grade = String(info?.grade ?? 0);
    return cell;
  }

  #given(item: Item): HTMLSpanElement {
    return tagThing(this.#still(item), { t: "given", item });
  }

  #header(item: Item, name: string, sub: string): HTMLElement {
    const title = el("strong", "", {}, name);
    title.dataset.grade = String(this.store.items.info(item)?.grade ?? 0);
    return el(
      "header",
      "",
      {},
      item.intensify === 0 && item.durability === 0 ? tagThing(this.#still(item), { t: "item", id: item.id }) : this.#given(item),
      el("div", "", {}, title, el("span", "", {}, sub)),
    );
  }

  #needs(materials: Material[], fee = 0, showHave = false): HTMLUListElement {
    const { items } = this.store;
    const money = items.stats?.money ?? 0;
    const entry = (icon: Node, name: string, have: number, need: number, text?: string): HTMLLIElement =>
      el(
        "li",
        have >= need ? "is-there" : "is-short",
        {},
        icon,
        el("span", "it-name", {}, name),
        el("b", "", {}, text ?? pair(count(have), count(need))),
      );
    return el(
      "ul",
      "cr-needs",
      {},
      ...materials.map(({ itemId, count: need }) => {
        const item = makeItem(itemId);
        const li = entry(
          this.#still(item),
          items.tables.item(itemId)?.name ?? craftText("itemNumber", { id: String(itemId) }),
          items.countOf(itemId),
          need,
        );
        return tagThing(li, { t: "item", id: itemId });
      }),
      ...(fee > 0
        ? [
            entry(
              el("span", "it-coin", { attrs: { "aria-hidden": "true" } }),
              craftText("fee"),
              money,
              fee,
              showHave ? pair(count(money), goldText(fee)) : goldText(fee),
            ),
          ]
        : []),
    );
  }

  #detailOf(lines: (Node | false | "")[], actions: Action[]): HTMLElement[] {
    const {
      outcome,
      series,
      items: { teachers },
    } = this.store;
    const away = [...new Set(actions.map((action) => action.at))].filter((at) => !teachers.near(at));
    const outcomeLine = this.#outcomeLine();
    const making =
      series && series.total > 1
        ? [
            el(
              "div",
              "cr-making",
              {},
              el(
                "span",
                "",
                {},
                series.stopped ? craftText("finishing") : craftText("makingOf", { n: series.done + 1, all: series.total }),
              ),
              (this.#makingBar = el("div", "cr-bar", { attrs: { role: "progressbar", "aria-label": craftText("making") } }, el("i"))),
            ),
          ]
        : [];
    const shown: (Action & { enabled: boolean })[] =
      making.length > 0
        ? [{ at: "", label: craftText("stop"), enabled: !series!.stopped, run: () => this.store.stopMaking() }]
        : actions
            .filter((action) => action.at !== "recipes" || teachers.near("recipes"))
            .map((action) => ({
              ...action,
              enabled: action.enabled !== false && !this.store.busy && !away.includes(action.at),
            }));
    return [
      ...(outcome && outcomeLine ? [outcomeLine] : []),
      el("div", "it-text", {}, ...lines.filter((line): line is Node => line !== false)),
      ...making,
      ...away.map((at) => para(teachers.line(at), "it-where")),
      el(
        "div",
        "it-actions",
        {},
        ...shown.map((action, index) => {
          const node = button(action.label, index === 0 ? "it-small is-main" : "it-small", () => action.run());
          node.disabled = !action.enabled;
          return node;
        }),
      ),
    ];
  }

  #outcomeLine(): HTMLElement | null {
    const { outcome, items } = this.store;
    const nameOf = (id: number): string => items.tables.item(id)?.name ?? craftText("itemNumber", { id });
    const said = (good: boolean, text: string): HTMLParagraphElement =>
      el("p", `cr-outcome ${good ? "is-good" : "is-bad"}`, { attrs: { role: "status" } }, text);
    switch (outcome?.t) {
      case "made":
        return (
          this.#better(outcome.items) ??
          this.#gave(
            outcome.items,
            craftText("made", {
              items: outcome.items
                .map(({ item, count: n }) => {
                  const name = countedName(nameOf(item.id), n);
                  return item.quality === 2
                    ? craftText("excellent", { item: name })
                    : item.quality === 1
                      ? craftText("poor", { item: name })
                      : name;
                })
                .join("; "),
            }),
          )
        );
      case "apart":
        return said(
          true,
          craftText("youGot", {
            items: andList(outcome.products.map((product) => itemText("counted", { name: nameOf(product.itemId), n: product.count }))),
          }),
        );
      case "learned":
        return said(true, this.store.learnedText(outcome.id));
      case "refused":
        return said(false, outcome.text);
      case "enhanced": {
        const { success, before, after } = outcome;
        return said(
          success,
          success
            ? craftText("enhanced", { n: after.intensify })
            : after.intensify < before.intensify
              ? craftText("fellBack", { n: after.intensify })
              : craftText("unharmed"),
        );
      }
      default:
        return null;
    }
  }

  #gave(made: { item: Item; count: number }[], text: string): HTMLDivElement {
    return el(
      "div",
      "cr-outcome is-good cr-gave",
      { attrs: { role: "status" } },
      ...made.map(({ item }) => this.#given(item)),
      el("span", "cr-words", {}, text),
    );
  }

  #better(made: { item: Item; count: number }[]): HTMLDivElement | null {
    const { store } = this;
    const { items } = store;
    const grade = ({ item }: { item: Item }): number => items.info(item)?.grade ?? 0;
    const named = ({ item, count: n }: { item: Item; count: number }): string => countedName(store.nameWithMake(item), n);
    const better = made.filter((entry) => grade(entry) > 0).sort((a, b) => grade(b) - grade(a));
    const plain = made.filter((entry) => grade(entry) === 0);
    if (!better[0]) return null;
    const names = better.map((entry) => {
      const node = tagThing(el("strong", "", {}, named(entry)), { t: "given", item: entry.item });
      node.dataset.grade = String(grade(entry));
      return node;
    });
    const box = el(
      "div",
      "cr-outcome is-better",
      { attrs: { role: "status" } },
      this.#given(better[0].item),
      el(
        "div",
        "",
        {},
        el("span", "", {}, craftText("betterCameOut")),
        ...names,
        ...(plain.length > 0
          ? [
              el("small", "", {}, craftText("made", { items: plain.map(named).join("; ") })),
              el("div", "cr-gave", {}, ...plain.map((entry) => this.#given(entry.item))),
            ]
          : []),
      ),
    );
    box.dataset.grade = String(grade(better[0]));
    return box;
  }

  #careful(materials: Material[], times = 1): HTMLParagraphElement[] {
    const { store } = this;
    const lost = store.treasures(materials, times);
    return lost.length > 0
      ? [para(craftText("careful", { items: unitList(lost.map((item) => store.nameWithMake(item))) }), "cr-warning")]
      : [];
  }

  #learnAction(entry: Recipe | CraftSkillInfo): Action {
    const { store } = this;
    const { items } = store;
    const { fee, learnItems } = entry;
    return {
      at: "recipes",
      label: craftText("learn"),
      enabled: (items.stats?.money ?? 0) >= fee && hasMaterials(items.bag, learnItems),
      run: () => {
        if (fee <= 0 && learnItems.length === 0) {
          store.learn(entry);
          return;
        }
        const cost = andList([
          ...learnItems.map((item) => `${count(item.count)} ${items.tables.item(item.itemId)?.name}`),
          ...(fee > 0 ? [goldText(fee)] : []),
        ]);
        this.asks.ask(
          "productId" in entry ? craftText("learnRecipe") : craftText("learn"),
          [para(store.costText(entry.id, cost)), ...(fee > 0 ? [this.#needs([], fee, true)] : []), ...this.#careful(learnItems)],
          craftText("learn"),
          () => store.learn(entry),
        );
      },
    };
  }

  #showKinds(): void {
    (
      this.#detail.querySelector(".cr-kinds") ??
      this.#detail.querySelector(".cr-stones")?.nextElementSibling?.nextElementSibling
    )?.scrollIntoView({ block: "nearest" });
  }

  #grades(): number[] {
    const recipe = this.store.tables.recipe(this.#chosen.recipes);
    return recipe ? this.store.oddsFor(recipe, this.#withStone).craftGrades : [];
  }

  #recipeDetail(): HTMLElement[] {
    const { store } = this;
    const { items, tables } = store;
    const recipe = tables.recipe(this.#chosen.recipes);
    const product = recipe && items.tables.item(recipe.productId);
    if (!recipe || !product) return [el("p", "it-none", {}, craftText("chooseRecipe"))];
    const known = store.knows(recipe);
    const stoneId = known ? store.stoneFor(recipe) : 0;
    const withStone = this.#withStone && stoneId > 0;
    const odds = store.oddsFor(recipe, withStone);
    const most = Math.min(MAX_MAKE, store.canMake(recipe, withStone));
    const equipment = product.type === 1;
    const better = betterKinds(product, items.tables, odds);
    const materials = withStone ? [...recipe.materials, { itemId: stoneId, count: 1 }] : recipe.materials;
    const stoneChoice =
      stoneId > 0
        ? [
            el(
              "div",
              "cr-stones",
              { attrs: { role: "group", "aria-label": items.tables.item(stoneId)?.name ?? "" } },
              ...[false, true].map((use) => {
                const choice = el(
                  "button",
                  "it-set",
                  {
                    type: "button",
                    onclick: () => {
                      this.#withStone = use;
                      this.draw();
                      this.#showKinds();
                    },
                  },
                  use ? (items.tables.item(stoneId)?.name ?? "") : craftText("noStone"),
                );
                choice.setAttribute("aria-pressed", String(use === withStone));
                return choice;
              }),
            ),
          ]
        : [];
    const chances = [
      para(
        odds.craftFail > 0 ? craftText("chance", { percent: formatChance(1 - odds.craftFail) }) : craftText("alwaysSucceeds"),
        odds.craftFail > 0 ? "is-price" : "is-effect",
      ),
      equipment &&
        odds.craftHigh + odds.craftLow > 0 &&
        para(
          odds.craftLow > 0
            ? craftText("qualities", { high: formatChance(odds.craftHigh), low: formatChance(odds.craftLow) })
            : craftText("excellentChance", { high: formatChance(odds.craftHigh) }),
          "is-quiet",
        ),
      ...(better.length > 0
        ? [
            el("h3", "", {}, craftText("orBetter")),
            el(
              "ul",
              "cr-needs cr-kinds",
              {},
              ...better.map((kind) => {
                const name = el("span", "it-name", {}, kind.info.name);
                name.dataset.grade = String(kind.info.grade);
                return tagThing(
                  el(
                    "li",
                    "",
                    {},
                    this.#still(makeItem(kind.info.id)),
                    name,
                    el("b", kind.chance > store.odds.craftGrades[kind.info.grade - 1]! ? "cr-up" : "", {}, formatChance(kind.chance)),
                  ),
                  { t: "item", id: kind.info.id },
                );
              }),
            ),
          ]
        : []),
    ];
    const makeTimes = (times: number): void => {
      const careful = this.#careful(recipe.materials, times);
      if (careful.length > 0) {
        this.asks.ask(craftText("makeItem", { item: product.name }), careful, craftText("make"), () =>
          store.make(recipe, times, withStone),
        );
      } else store.make(recipe, times, withStone);
    };
    return this.#detailOf(
      [
        this.#header(makeItem(product.id), product.name, levelAnd(product.needs.level, craftText("youHave", { n: items.countOf(product.id) }))),
        !known && el("h3", "", {}, craftText("toLearnIt")),
        !known && this.#needs(recipe.learnItems, recipe.fee),
        el("h3", "", {}, craftText("materials")),
        this.#needs(materials),
        ...stoneChoice,
        ...chances,
        ...craftedSetLines(items, product, true),
        known &&
          most > 1 &&
          !store.hasScroll &&
          para(craftText("withScroll", { scroll: items.tables.item(AUTO_CRAFT_SCROLL)?.name ?? "" }), "is-quiet"),
      ],
      known
        ? [
            { at: "make", label: craftText("make"), enabled: most > 0, run: () => makeTimes(1) },
            {
              at: "make",
              label: craftText("makeSeveral"),
              enabled: most > 1 && store.hasScroll,
              run: () =>
                this.asks.amount(product.name, most, craftText("make"), makeTimes, most, (n) =>
                  craftText("usesScroll", { scroll: items.tables.item(AUTO_CRAFT_SCROLL)?.name ?? "", n: count(n) }),
                ),
            },
          ]
        : [this.#learnAction(recipe)],
    );
  }

  #essenceDetail(): HTMLElement[] {
    const { store } = this;
    const { items, tables } = store;
    const essence = ESSENCES[this.#chosen.essences]!;
    const recipe = tables.recipeFor(essence.shard);
    const combine = tables.skill(CraftSkill.combine)!;
    const split = tables.skill(CraftSkill.split)!;
    if (!recipe) return [];
    const canCombine = store.knows(combine);
    const canSplit = store.knows(split);
    const powder = recipe.materials[0]?.count ?? 0;
    return this.#detailOf(
      [
        this.#header(makeItem(essence.shard), craftText(`${essence.name}Essence` as CraftTextKey), craftText("powderFrom")),
        el("h3", "", {}, craftText("combineHint", { n: powder })),
        this.#needs(recipe.materials, canCombine ? 0 : combine.fee),
        el("h3", "", {}, craftText("splitHint", { n: powder })),
        this.#needs([{ itemId: essence.shard, count: 1 }], canSplit ? 0 : split.fee),
        !(canCombine && canSplit) && para(craftText("learnOnce"), "is-quiet"),
      ],
      [
        canCombine
          ? {
              at: "make",
              label: craftText("combine"),
              enabled: hasMaterials(items.bag, recipe.materials),
              run: () => store.combine(essence),
            }
          : { ...this.#learnAction(combine), label: craftText("learnToCombine") },
        canSplit
          ? { at: "make", label: craftText("split"), enabled: items.countOf(essence.shard) > 0, run: () => store.split(essence) }
          : { ...this.#learnAction(split), label: craftText("learnToSplit") },
      ],
    );
  }

  #apartDetail(): HTMLElement[] {
    const { store } = this;
    const { items, tables } = store;
    const slot = this.#chosen.apart;
    const item = items.bag[slot];
    const info = items.info(item);
    if (!item || !info) return this.#detailOf([para(craftText("apartHint"))], []);
    const skill = tables.skill(apartSkill(info))!;
    const known = store.knows(skill);
    const possible = canTakeApart(item, info);
    const powder = powderFromApart(info, tables.odds);
    const valuable = item.intensify > 0 || item.quality === 2 || info.grade > 0;
    const cell = el("span", "it-cell it-still");
    const icon = el("span", "it-icon");
    setIcon(icon, tables.skillIcon(skill), skill.name);
    cell.append(icon);
    return this.#detailOf(
      [
        this.#header(item, items.nameOf(item), craftText("level", { level: info.needs.level || 1 })),
        possible ? para(craftText("givesPowder", { n: powder }), "is-effect") : para(craftText("eCrafted"), "is-missing"),
        possible && para(craftText("destroyed"), "cr-warning"),
        possible && !known && el("h3", "", {}, craftText("firstLearn")),
        possible &&
          !known &&
          el("div", "cr-skill", {}, cell, el("div", "", {}, el("strong", "", {}, skill.name), para(skill.desc, "is-quiet"))),
        possible && !known && this.#needs([], skill.fee),
      ],
      possible
        ? known
          ? [
              {
                at: "make",
                label: craftText("takeApart"),
                run: () =>
                  this.asks.ask(
                    craftText("takeApart"),
                    [
                      para(craftText("apartAsk", { item: items.nameOf(item) })),
                      ...(valuable ? [para(craftText("better"), "cr-warning")] : []),
                    ],
                    craftText("takeApart"),
                    () => store.takeApart(slot),
                  ),
              },
            ]
          : [this.#learnAction(skill)]
        : [],
    );
  }

  #enhanceDetail(): HTMLElement[] {
    const { store } = this;
    const { items, tables } = store;
    const slot = this.#chosen.enhance;
    const item = store.piece(slot);
    const info = items.info(item);
    if (!item || !info) return this.#detailOf([para(craftText("enhanceHint"))], []);
    store.stage?.load();
    const stones = stonesFor(item, info, tables);
    const stone = stones[Math.min(this.#stoneIndex, stones.length - 1)];
    const bonus = currentBonus(item, items.tables);
    const broken = info.durability > 0 && item.durability <= 0;
    const circle = el("div", "cr-circle", {}, this.#given(item));
    const bonusText = bonus ? craftText("bonus", { name: bonus.name, percent: bonus.percent }) : craftText("noBonus");
    if (!stone) {
      return this.#detailOf([circle, this.#nameOf(item), para(bonusText, "is-extra"), para(craftText("highest"), "is-quiet")], []);
    }
    const outlook = enhanceOutlook(item, stone, items.tables, tables.odds);
    const materials = [{ itemId: stone.stoneId, count: 1 }, ...stone.extra];
    const fee = enhanceFee(info);
    const changes = bonus !== null && bonus.name !== outlook.name;
    const risk =
      outlook.failLevel < item.intensify
        ? craftText("failsBack", { n: outlook.failLevel })
        : outlook.chance < 1
          ? craftText("failsStays")
          : "";
    const stoneChoice =
      stones.length > 1
        ? [
            el(
              "div",
              "cr-stones",
              { attrs: { role: "group", "aria-label": craftText("whichBonus") } },
              ...stones.map((other, index) => {
                const choice = el(
                  "button",
                  "it-set",
                  {
                    type: "button",
                    onclick: () => {
                      this.#stoneIndex = index;
                      this.draw();
                    },
                  },
                  enhanceOutlook(item, other, items.tables, tables.odds).name,
                );
                choice.setAttribute("aria-pressed", String(other === stone));
                return choice;
              }),
            ),
          ]
        : [];
    return this.#detailOf(
      [
        el(
          "div",
          "cr-step",
          {},
          circle,
          el(
            "div",
            "",
            {},
            this.#nameOf(item),
            para(craftText("now", { bonus: bonusText }), "is-quiet"),
            para(
              craftText("nextStep", { n: item.intensify + 1, bonus: outlook.name, from: outlook.from, to: outlook.to }),
              "is-effect",
            ),
            el(
              "p",
              "cr-chance",
              {},
              ...craftText("success")
                .split("{percent}")
                .flatMap((part, index) => (index ? [el("b", "", {}, formatChance(outlook.chance)), part] : [part])),
            ),
          ),
        ),
        ...stoneChoice,
        risk !== "" && para(risk, "cr-warning"),
        changes && para(craftText("bonusChanges", { old: bonus.name, new: outlook.name }), "cr-warning"),
        broken && para(craftText("broken"), "is-missing"),
        this.#needs(materials, fee),
      ],
      [
        {
          at: "enhance",
          label: craftText("enhanceTo", { n: item.intensify + 1 }),
          enabled: !broken && (items.stats?.money ?? 0) >= fee && hasMaterials(items.bag, materials),
          run: () =>
            this.asks.ask(
              craftText("enhance"),
              [
                para(craftText("enhanceAsk", { item: items.nameOf(item), n: item.intensify + 1, percent: formatChance(outlook.chance) })),
                ...(risk ? [para(risk, "cr-warning")] : []),
                ...this.#careful(materials),
              ],
              craftText("enhance"),
              () => store.enhance(slot, stone),
            ),
        },
      ],
    );
  }

  #nameOf(item: Item): HTMLElement {
    const name = el("strong", "cr-name", {}, this.store.items.nameOf(item));
    name.dataset.grade = String(this.store.items.info(item)?.grade ?? 0);
    return name;
  }
}
